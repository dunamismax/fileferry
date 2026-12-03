#!/usr/bin/env bash
# Unit tests for scripts/ci-changes.sh.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
script="$root/scripts/ci-changes.sh"
pass=0
fail=0

assert_case() {
	local name=$1 expected=$2 input=$3 actual
	actual=$(printf '%s\n' "$input" | "$script" -)
	if [[ $actual == "$expected" ]]; then
		pass=$((pass + 1))
	else
		echo "FAIL: $name" >&2
		echo "  expected: $(printf '%s' "$expected" | tr '\n' ' ')" >&2
		echo "  actual:   $(printf '%s' "$actual" | tr '\n' ' ')" >&2
		fail=$((fail + 1))
	fi
}

assert_case "docs and markdown skip all" $'quick=false\ne2e=false\ncrypto=false' $'README.md\nBUILD.md\ndocs/roadmap.md\nLICENSE\nlicenses/README.md'
assert_case "non-crypto web code runs quick and e2e only" $'quick=true\ne2e=true\ncrypto=false' 'web/src/routes/+page.svelte'
assert_case "crypto engine change runs quick, e2e, and crypto" $'quick=true\ne2e=true\ncrypto=true' 'web/src/lib/crypto/stream.ts'
assert_case "service worker change runs quick, e2e, and crypto" $'quick=true\ne2e=true\ncrypto=true' 'web/src/service-worker/index.ts'
assert_case "transfer save sink change runs quick, e2e, and crypto" $'quick=true\ne2e=true\ncrypto=true' 'web/src/lib/transfer/save-stream.ts'
assert_case "crypto-files generator runs quick, e2e, and crypto" $'quick=true\ne2e=true\ncrypto=true' 'web/scripts/crypto-files.js'
assert_case "deploy scripts run quick only" $'quick=true\ne2e=false\ncrypto=false' 'deploy/update.sh'
assert_case "browser-packages notice runs quick and e2e" $'quick=true\ne2e=true\ncrypto=false' 'licenses/browser-packages.txt'
assert_case "CI workflow change runs all" $'quick=true\ne2e=true\ncrypto=true' '.github/workflows/test.yml'
assert_case "unknown root file runs all" $'quick=true\ne2e=true\ncrypto=true' 'mystery.txt'

# Missing or all-zero base runs everything conservatively.
zero_out=$("$script" 0000000000000000000000000000000000000000 HEAD 2> /dev/null)
if [[ $zero_out == $'quick=true\ne2e=true\ncrypto=true' ]]; then
	pass=$((pass + 1))
else
	echo "FAIL: all-zero base should run all" >&2
	fail=$((fail + 1))
fi

echo "ci-changes.test.sh: $pass passed, $fail failed"
((fail == 0))
