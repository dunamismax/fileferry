#!/usr/bin/env bash
# FileFerry smoke check: /healthz, main route, security headers, strict CSP,
# /d/* privacy headers, 404s, /api/config, cross-origin refusal, and public
# HTTPS / www redirect.
#
#   deploy/smoke.sh [--candidate] [--revision COMMIT] BASE_URL
#
# Exits non-zero at the first failure. Performs zero state mutations.
set -Eeuo pipefail

candidate=0
revision=
while (($#)); do
	case $1 in
		--candidate) candidate=1; shift ;;
		--revision) revision=$2; shift 2 ;;
		-*) echo "smoke: unknown option $1" >&2; exit 64 ;;
		*) break ;;
	esac
done
(($# == 1)) || { echo 'usage: smoke.sh [--candidate] [--revision COMMIT] BASE_URL' >&2; exit 64; }
base=${1%/}
public=0
[[ $base == https://* ]] && public=1

fail() { echo "smoke: $base: $*" >&2; exit 1; }
node=$(command -v node || echo /opt/node-26/bin/node)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

local_headers=()
((public)) || local_headers=(-H 'Host: fileferry.app' -H 'X-Forwarded-Proto: https')

fetch() {
	curl -sS --max-time 20 "${local_headers[@]}" -D "$work/headers" -o "$work/body" \
		-w '%{http_code}' "$base$1" || true
}
header() { grep -i "^$1:" "$work/headers" | head -n 1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

# 1. /healthz
status=$(fetch /healthz)
[[ $status == 200 ]] || fail "/healthz answered $status: $(head -c 300 "$work/body")"
[[ $(header cache-control) == *no-store* ]] || fail "/healthz may be cached"
"$node" - "$work/body" "$revision" <<'JS' || fail "/healthz: $(head -c 300 "$work/body")"
const [file, revision] = process.argv.slice(2);
const body = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
const fail = (message) => { console.error(message); process.exit(1); };
if (body.status !== 'ok') fail('status is not ok');
if (revision && body.revision !== revision) fail(`revision is ${body.revision}, not ${revision}`);
if (body.database !== 'ok') fail('database is not ok');
if (body.storage !== 'ok') fail('storage is not ok');
JS

# 2. Main page + strict CSP + security headers
status=$(fetch /)
[[ $status == 200 ]] || fail "/ answered $status"
[[ $(header content-type) == text/html* ]] || fail "/ is not HTML"
csp=$(header content-security-policy)
[[ $csp == *"default-src 'self'"* ]] || fail "/ lacks default-src 'self'"
[[ $csp == *"script-src 'self'"* ]] || fail "/ lacks script-src 'self'"
[[ $csp == *"frame-ancestors 'none'"* ]] || fail "/ may be framed"
[[ $csp != *wasm-unsafe-eval* ]] || fail "/ must not include wasm-unsafe-eval"
[[ $csp != *unsafe-inline* ]] || fail "/ must not include unsafe-inline"
[[ $(header x-content-type-options) == nosniff ]] || fail "/ lacks X-Content-Type-Options"
[[ $(header x-frame-options) == DENY ]] || fail "/ lacks X-Frame-Options"
[[ $(header referrer-policy) == strict-origin-when-cross-origin ]] || fail "/ lacks Referrer-Policy"
[[ $(header permissions-policy) == 'camera=(), microphone=(), geolocation=()' ]] ||
	fail "/ sends Permissions-Policy: $(header permissions-policy)"
((public)) && { [[ $(header strict-transport-security) == max-age=* ]] || fail "/ lacks HSTS"; }
grep -q '_app/immutable/entry/start\.' "$work/body" || fail "/ does not start the app"

# 3. 304 preserves page CSP (Caddy must not overwrite it)
etag=$(header etag)
if [[ -n $etag ]]; then
	status=$(curl -sS --max-time 20 "${local_headers[@]}" -H "If-None-Match: $etag" \
		-D "$work/headers304" -o /dev/null -w '%{http_code}' "$base/" || true)
	if [[ $status == 304 ]]; then
		csp304=$(grep -i '^content-security-policy:' "$work/headers304" | head -n 1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//' || true)
		[[ -z $csp304 || $csp304 == "$csp" ]] || fail "304 overwrote page CSP with: $csp304"
	fi
fi

# 4. /d/* privacy headers (no-referrer + noindex)
status=$(fetch /d/smoke-check-id)
[[ $(header x-robots-tag) == *noindex* ]] || fail "/d/* lacks X-Robots-Tag: noindex"
[[ $(header referrer-policy) == no-referrer ]] || fail "/d/* lacks Referrer-Policy: no-referrer (got $(header referrer-policy))"

# 5. Unknown routes & missing assets return 404
status=$(fetch "/no-such-page-$RANDOM")
[[ $status == 404 ]] || fail "unknown page answered $status, not 404"
status=$(fetch /_app/immutable/missing.js)
[[ $status == 404 ]] || fail "missing asset answered $status, not 404"

# 6. /api/config + cross-origin refusal (and candidate read-only mutation guard)
status=$(fetch /api/config)
[[ $status == 200 ]] || fail "/api/config answered $status"
grep -q '"protocolVersion":1' "$work/body" || fail "/api/config unexpected body: $(head -c 200 "$work/body")"
[[ $(header cache-control) == *no-store* ]] || fail "/api/config may be cached"
((public)) && { [[ $(header content-security-policy) == *"frame-ancestors 'none'"* ]] || fail "/api/config lacks CSP"; }

status=$(curl -sS --max-time 20 "${local_headers[@]}" -o /dev/null -w '%{http_code}' \
	-X POST -H 'Origin: https://elsewhere.invalid' -H 'Content-Type: application/json' \
	--data '{}' "$base/api/transfers" || true)
[[ $status == 403 ]] || fail "POST /api/transfers from another origin answered $status, not 403"

if ((candidate)); then
	status=$(curl -sS --max-time 20 "${local_headers[@]}" -o /dev/null -w '%{http_code}' \
		-X POST -H 'Origin: https://fileferry.app' -H 'Content-Type: application/json' \
		--data '{}' "$base/api/transfers" || true)
	[[ $status == 503 ]] || fail "candidate POST /api/transfers answered $status, not 503"
fi

# 7. Public www -> apex 301 redirect
if ((public)); then
	redir=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' \
		"https://www.${base#https://}/no-such-page?x=1" || true)
	[[ $redir == "301 $base/no-such-page?x=1" ]] || fail "www answered $redir"
fi

echo "smoke: $base ok"
