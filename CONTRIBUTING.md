# Contributing to FileFerry

Thank you for helping build FileFerry. Before making changes, read [AGENTS.md](AGENTS.md) for architecture invariants and conventions, and [BUILD.md](BUILD.md) for current phase status.

## Prerequisites

- **Node.js `26.13.1`** (`web/.node-version`)
- **pnpm `12.18.0`** (`packageManager` in `web/package.json`)
- **PostgreSQL 18** (for database tests and local persistence)
- **shellcheck** (for verifying scripts in `scripts/` and `deploy/`)

## Local setup

```sh
cd web
pnpm install --frozen-lockfile
```

### Disposable test database

Database tests (`*.db.spec.ts`) and database-backed Playwright tests use `FILEFERRY_TEST_DATABASE_URL`, which must point to a disposable PostgreSQL 18 database whose name contains `test` and whose role has `CREATEDB` permission:

```sh
createdb fileferry_test
export FILEFERRY_TEST_DATABASE_URL="postgresql://localhost:5432/fileferry_test"
```

Never point `FILEFERRY_TEST_DATABASE_URL` at a database you want to keep.

## Verification commands

Run from `web/`:

```sh
pnpm check && pnpm lint && pnpm test && pnpm build
pnpm e2e --project chromium --project chromium-phone
```

Run from repository root:

```sh
shellcheck -S warning scripts/*.sh
scripts/ci-changes.test.sh
```

## Security and cryptography rules

- Zero plaintext fallback: file bytes, filenames, MIME types, folder paths, and sender notes are encrypted client-side before upload.
- `#k=<secret>` lives strictly in the URL fragment and must never reach the server, logs, headers, or database.
- Keep `script-src 'self'` with zero `'wasm-unsafe-eval'` and zero inline styles or scripts (`scripts/check-inline-code.js` enforces this on every build).
- Pin all dependency versions exact (`saveExact: true`, `--frozen-lockfile`) and record shipped third-party licenses in `licenses/`.
