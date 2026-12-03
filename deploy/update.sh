#!/usr/bin/env bash
# Deploy fileferry.app on ubuntu-vm, fix-forward, following docs/web-platform.md
# in ubuntu-vm-backup (P0.4). Run as root:
#
#   bash /home/sawyer/github/fileferry/deploy/update.sh
#
# Deploys origin/main. Every step stops on the first failure; until step 5
# (switch) the running release is untouched. A failure after switch is fixed
# forward with a new commit and deploy.
#
# Outside the lock, as sawyer:
#   1. build      git archive origin/main into /home/sawyer/web-work/fileferry.app-<commit>,
#                 install with frozen lockfile on pinned Node 26 / pnpm 12.18.0,
#                 run check + lint (+ Vitest unless CI already passed quick for
#                 this commit via deploy/ci-status.mjs), and build.
# Inside one with-deploy-lock process, as root:
#   2. stage      copy build/, drizzle/, deploy/, REVISION, .node-version,
#                 package.json into /srv/fileferry.app/<UTC>-<commit12>
#   3. migrate    pg_dump to /var/backups/fileferry.app, run build/migrate.js
#                 with migration.env only, and verify Drizzle journal count
#   4. candidate  start fileferry-web-candidate on a free port in 4400-4499 with
#                 FILEFERRY_CANDIDATE=1, run deploy/smoke.sh --candidate, stop it
#   5. switch     install unit if changed, flip /srv/fileferry.app/current
#                 atomically, enable and restart fileferry-web.service
#   6. verify     /healthz answers with <commit>, deploy/smoke.sh passes on
#                 127.0.0.1:4327, and bin/web-live matches Node 26 + release
#   7. caddy      caddy-apply fileferry.app if fragment changed
#   8. record     log live commit, smoke https://fileferry.app, prune old
#                 releases (keep newest 5), and fast-forward sawyer's checkout
set -Eeuo pipefail

SITE=fileferry.app
UNIT=fileferry-web
PORT=4327
DB=fileferry
REPO=/home/sawyer/github/fileferry
RELEASES=/srv/$SITE
ENV_DIR=/etc/web-apps/$DB
SECRET=/var/lib/fileferry/secret
NODE=/opt/node-26/bin/node
NODE_REAL=/opt/node-v26.13.1-linux-x64/bin/node
WEB_LIVE=/home/sawyer/github/ubuntu-vm-backup/bin/web-live

step() { current_step=$*; printf '\n== %s: %s\n' "$SITE" "$*"; }
current_step="1. build"
trap 'printf "%s deploy stopped in step %s\n" "$SITE" "$current_step" >&2' ERR
die() { printf '%s deploy stopped: %s\n' "$SITE" "$*" >&2; exit 1; }

# Run a command as sawyer with one env file's variables in its environment,
# never passing secrets on command lines.
with_env_as_sawyer() {
	local file=$1; shift
	(
		set -a
		# shellcheck disable=SC1090
		. "$file"
		set +a
		vars=$(sed -n 's/^\([A-Z_][A-Z0-9_]*\)=.*/\1/p' "$file" | paste -sd, -)
		sudo -u sawyer --preserve-env="$vars" "$@"
	)
}

mode=${1:-start}
case $mode in
start)
	[[ $EUID -eq 0 ]] || die "run as root"
	sudo -u sawyer git -C "$REPO" fetch --quiet origin main
	commit=$(sudo -u sawyer git -C "$REPO" rev-parse origin/main)
	work=/home/sawyer/web-work/$SITE-$commit
	step "1. build $commit in $work"
	sudo -u sawyer bash -c 'set -e; rm -rf "$1"; mkdir -p "$1"; git -C "$2" archive "$3" | tar -x -C "$1"' \
		_ "$work" "$REPO" "$commit"
	exec bash "$work/deploy/update.sh" archived "$commit"
	;;

archived)
	commit=$2
	work=/home/sawyer/web-work/$SITE-$commit
	[[ -f $ENV_DIR/test.env ]] || die "no $ENV_DIR/test.env for the database tests"
	suites=run
	if [[ ${FILEFERRY_DEPLOY_SUITES:-} == always ]]; then
		echo "suites: run, as FILEFERRY_DEPLOY_SUITES=always asks"
	elif ci=$(sudo -u sawyer --preserve-env=FILEFERRY_CI_API,FILEFERRY_CI_JOBS,FILEFERRY_CI_WAIT \
		/usr/local/bin/node-26 node "$work/deploy/ci-status.mjs" "$commit"); then
		suites=skip
		echo "suites: skipped, since $ci"
	else
		echo "suites: run, since ${ci:-CI could not be checked}"
	fi
	with_env_as_sawyer "$ENV_DIR/test.env" bash "$work/deploy/update.sh" build "$commit" "$suites"
	exec /usr/local/sbin/with-deploy-lock bash "$work/deploy/update.sh" activate "$commit"
	;;

build)
	commit=$2
	suites=${3:-run}
	work=/home/sawyer/web-work/$SITE-$commit
	cd "$work/web"
	[[ $(id -un) == sawyer ]] || die "the build runs as sawyer"
	[[ $suites == run || $suites == skip ]] || die "suites must be run or skip, not $suites"
	[[ -n ${FILEFERRY_TEST_DATABASE_URL:-} ]] || die "no test database for the web suite"
	pnpm() { /usr/local/bin/node-26 pnpm "$@"; }
	[[ $(/usr/local/bin/node-26 node --version) == "v$(cat .node-version)" ]] || die "Node is not web/.node-version"
	pnpm install --frozen-lockfile
	pnpm run check
	pnpm run lint
	if [[ $suites == run ]]; then
		pnpm run test
	else
		echo "Vitest: passed in CI for $commit, not run again"
	fi
	pnpm run build
	for built in start.js migrate.js handler.js client; do
		[[ -e build/$built ]] || die "the build has no $built"
	done
	printf '%s\n' "$commit" > REVISION
	echo "1. build took ${SECONDS}s (suites: $suites)"
	;;

activate)
	commit=$2
	work=/home/sawyer/web-work/$SITE-$commit
	[[ $EUID -eq 0 ]] || die "run as root"
	[[ $(head -n 1 "$work/web/REVISION") == "$commit" ]] || die "the build in $work is not $commit"
	for file in "$ENV_DIR/web.env" "$ENV_DIR/migration.env"; do
		[[ -f $file ]] || die "no $file: run deploy/setup-database.sh"
	done
	[[ -s $SECRET ]] || die "no site secret at $SECRET: run deploy/setup-database.sh"

	candidate_unit=$UNIT-candidate
	candidate_file=/run/systemd/system/$candidate_unit.service
	stop_candidate() {
		if [[ -e $candidate_file ]]; then
			systemctl stop "$candidate_unit.service" 2>/dev/null || true
			rm -f "$candidate_file"
			systemctl daemon-reload
		fi
	}
	trap stop_candidate EXIT

	step "2. stage the release"
	release_name=$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:12}
	release=$RELEASES/$release_name
	staging=$release.staging
	install -d -m 0755 "$RELEASES"
	rm -rf "$staging"
	install -d -m 0755 "$staging"
	cp -R "$work/web/build" "$staging/build"
	cp -R "$work/web/drizzle" "$staging/drizzle"
	cp -R "$work/deploy" "$staging/deploy"
	cp "$work/web/REVISION" "$work/web/.node-version" "$work/web/package.json" "$staging/"
	chown -R root:root "$staging"
	chmod -R u=rwX,go=rX "$staging"
	mv -T "$staging" "$release"
	echo "staged $release"

	step "3. migrate the database"
	install -d -m 0700 "/var/backups/$SITE"
	dump=/var/backups/$SITE/pre-migrate-$commit.dump
	(umask 077 && runuser -u postgres -- pg_dump --format=custom "$DB" > "$dump")
	echo "dumped $DB to $dump ($(stat -c %s "$dump") bytes)"
	systemd-run --wait --collect --pipe --quiet --unit="$UNIT-migrate" \
		-p DynamicUser=yes -p User="$UNIT" -p Group="$UNIT" \
		-p EnvironmentFile="$ENV_DIR/migration.env" -p WorkingDirectory="$release" \
		-p NoNewPrivileges=true -p ProtectSystem=strict -p ProtectHome=true -p PrivateTmp=true \
		"$NODE" "$release/build/migrate.js" || die "the migration failed; the previous release is still serving"
	applied=$(runuser -u postgres -- psql -d "$DB" -Atc 'SELECT count(*) FROM drizzle.__drizzle_migrations')
	expected=$("$NODE" -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).entries.length' "$release/drizzle/meta/_journal.json")
	[[ $applied == "$expected" ]] || die "the database records $applied migrations, the release has $expected"
	echo "migrations: $applied of $expected applied"

	step "4. check the release as a candidate"
	used=$(ss -ltnH | awk '{print $4}' | sed 's/.*://' | sort -u)
	candidate_port=
	for port in $(seq 4400 4499); do
		grep -qx "$port" <<<"$used" && continue
		grep -rqs "127.0.0.1:$port\b" /etc/caddy/sites && continue
		candidate_port=$port
		break
	done
	[[ -n $candidate_port ]] || die "no free candidate port in 4400-4499"
	sed -e "s|/srv/$SITE/current|$release|g" \
		-e "s|\bPORT=$PORT\b|PORT=$candidate_port FILEFERRY_CANDIDATE=1|" \
		-e "s|^SyslogIdentifier=.*|SyslogIdentifier=$candidate_unit|" \
		-e "s|^Restart=.*|Restart=no|" \
		"$release/deploy/$UNIT.service" > "$candidate_file"
	grep -q "PORT=$candidate_port FILEFERRY_CANDIDATE=1" "$candidate_file" &&
		! grep -v '^[[:space:]]*#' "$candidate_file" | grep -q "/srv/$SITE/current\|PORT=$PORT\b" ||
		die "could not make the candidate unit from $release/deploy/$UNIT.service"
	systemctl daemon-reload
	systemctl start "$candidate_unit.service"
	healthy=
	for _ in $(seq 60); do
		body=$(curl -fsS --max-time 5 "http://127.0.0.1:$candidate_port/healthz" 2>/dev/null || true)
		if [[ $body == *'"status":"ok"'* ]]; then
			healthy=1
			break
		fi
		systemctl is-active --quiet "$candidate_unit.service" || break
		sleep 1
	done
	if [[ -z $healthy ]] || ! bash "$release/deploy/smoke.sh" --candidate \
		--revision "$commit" "http://127.0.0.1:$candidate_port"; then
		curl -sS --max-time 5 "http://127.0.0.1:$candidate_port/healthz" >&2 || true
		journalctl -u "$candidate_unit.service" -n 40 --no-pager >&2 || true
		die "the candidate failed its checks; the previous release is still serving"
	fi
	stop_candidate
	echo "candidate on port $candidate_port passed"

	step "5. switch to the release and restart"
	unit_file=/etc/systemd/system/$UNIT.service
	if ! cmp -s "$release/deploy/$UNIT.service" "$unit_file"; then
		systemd-analyze verify "$release/deploy/$UNIT.service"
		install -m 0644 "$release/deploy/$UNIT.service" "$unit_file"
		systemctl daemon-reload
		echo "installed $unit_file"
	fi
	ln -sfn "$release" "$RELEASES/current.next"
	mv -Tf "$RELEASES/current.next" "$RELEASES/current"
	systemctl enable --quiet "$UNIT.service"
	systemctl restart "$UNIT.service"

	step "6. verify what is live"
	live=
	for _ in $(seq 60); do
		body=$(curl -fsS --max-time 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null || true)
		if [[ $body == *"\"revision\":\"$commit\""* ]]; then
			live=1
			break
		fi
		sleep 1
	done
	if [[ -z $live ]]; then
		journalctl -u "$UNIT.service" -n 40 --no-pager >&2 || true
		die "$release is live and not answering with $commit: fix it in a new commit"
	fi
	bash "$release/deploy/smoke.sh" --revision "$commit" "http://127.0.0.1:$PORT" ||
		die "$release is live and fails the smoke check: fix it in a new commit"
	IFS=$'\t' read -r _ exe cwd revision _ < <("$WEB_LIVE" "$UNIT.service")
	[[ $exe == "$NODE_REAL" && $cwd == "$release" && $revision == "$commit" ]] ||
		die "the running process is $exe in $cwd at $revision, not $release on Node 26"
	echo "live: $exe in $cwd at $revision"

	step "7. Caddy"
	fragment=$release/deploy/$SITE.caddy
	if cmp -s "$fragment" "/etc/caddy/sites/$SITE.caddy"; then
		echo "the site's fragment is unchanged"
	else
		/usr/local/sbin/caddy-apply "$SITE" "$fragment"
	fi

	step "8. record"
	logger -t web-deploy "$SITE $commit live"
	# Caddy obtains a new domain's TLS certificate after reload on first deploy.
	for _ in $(seq 90); do
		curl -fsS --max-time 5 -o /dev/null "https://$SITE/healthz" 2>/dev/null && break
		sleep 2
	done
	bash "$release/deploy/smoke.sh" --revision "$commit" "https://$SITE"
	find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -name '20*Z-*' -printf '%f\n' | sort -r | tail -n +6 |
		while read -r old; do
			[[ $RELEASES/$old == "$release" ]] || rm -rf "${RELEASES:?}/$old"
		done
	if sudo -u sawyer git -C "$REPO" diff --quiet HEAD 2>/dev/null &&
		sudo -u sawyer git -C "$REPO" merge --ff-only --quiet "$commit" 2>/dev/null; then
		echo "the checkout is at $commit"
	else
		echo "the checkout was left where it is (not clean, or not behind $commit)"
	fi
	systemctl --no-pager --lines=5 status "$UNIT.service" || true
	;;

*)
	die "usage: update.sh"
	;;
esac
