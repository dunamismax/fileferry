#!/usr/bin/env bash
# Decide which CI jobs a push or pull request calls for (.github/workflows/test.yml).
#
#   scripts/ci-changes.sh BASE HEAD   # files changed from BASE to HEAD
#   scripts/ci-changes.sh -           # list of changed files on stdin (for tests)
#
# Prints `name=true` or `name=false` per job group for $GITHUB_OUTPUT:
#   quick   install, shellcheck, check, lint, Vitest (with PostgreSQL 18), build
#   e2e     Playwright across Chromium, Firefox, and WebKit (desktop + phone)
#
# Text-only changes (*.md, docs/, licenses/, LICENSE) skip all heavy jobs.
# Unknown paths or missing/invalid BASE run all jobs conservatively.
set -euo pipefail

quick=false e2e=false
all() { quick=true e2e=true; }

if [[ ${1:-} == - ]]; then
	files=$(cat)
elif (($# == 2)) && [[ $1 =~ ^[0-9a-f]{40}$ && ! $1 =~ ^0+$ ]] &&
	git cat-file -e "$1^{commit}" 2> /dev/null; then
	files=$(git diff --name-only "$1" "$2")
else
	echo "ci-changes: no usable base (${1:-none}), running every job" >&2
	files=
	all
fi

while IFS= read -r file; do
	[[ -n $file ]] || continue
	case $file in
		# CI configuration itself: run everything.
		.github/* | scripts/ci-changes.sh | scripts/ci-changes.test.sh) all ;;
		# Third-party browser package list is checked at build time.
		licenses/browser-packages.txt) quick=true e2e=true ;;
		# Documentation, notices, and ignore files alone skip heavy jobs.
		*.md | docs/* | licenses/* | LICENSE | .gitignore | .gitattributes) ;;
		# Scripts and deployment assets: run quick (shellcheck + unit/build checks).
		scripts/* | deploy/*) quick=true ;;
		# Web application and server code: run quick and Playwright e2e.
		web/*) quick=true e2e=true ;;
		# Any unfamiliar path runs everything conservatively.
		*) all ;;
	esac
done <<< "$files"

printf 'quick=%s\ne2e=%s\n' "$quick" "$e2e"
