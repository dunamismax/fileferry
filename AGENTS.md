# Working on FileFerry

The working manual for every coding agent, and every person, who changes this repository. Read it before you change anything, then read **Now** in [BUILD.md](BUILD.md). `BUILD.md` says what to build and records where work stands; this file says how to work. When they disagree about what to build, `BUILD.md` wins. When they disagree about how to work, this file wins.

> **No AI attribution, ever.** Commit messages, tags, release notes, code, comments, docs and file headers never mention Claude, Anthropic, ChatGPT, OpenAI, Gemini or any other AI tool. No `Co-Authored-By` trailers, no "Generated with ..." lines, no tool signatures. Use the configured git identity and never change git config. Re-read every commit message before committing and remove anything your tooling added by default.

Contents:

1. [What FileFerry is](#1-what-fileferry-is)
2. [Session workflow](#2-session-workflow)
3. [Autonomy and owner gates](#3-autonomy-and-owner-gates)
4. [Git](#4-git)
5. [Parallel sessions and background runs](#5-parallel-sessions-and-background-runs)
6. [Stack and layout](#6-stack-and-layout)
7. [Commands](#7-commands)
8. [Conventions and invariants](#8-conventions-and-invariants)
9. [Testing pitfalls](#9-testing-pitfalls)
10. [The live server](#10-the-live-server)
11. [Security baseline](#11-security-baseline)
12. [Repository boundaries](#12-repository-boundaries)
13. [Documentation](#13-documentation)
14. [Toolchain](#14-toolchain)
15. [Context7 documentation lookup](#15-context7-documentation-lookup)

---

## 1. What FileFerry is

A zero-knowledge, end-to-end encrypted, ephemeral file transfer platform at https://fileferry.app, with a zero-sign-up Free tier, an optional $9/mo Pro tier for large files and longer retention, and a 60-second MIT-licensed Docker / Linux self-hosting kit. [BUILD.md](BUILD.md#the-10-product) defines the 1.0 web product; native iOS and Android apps come **after 1.0** (Phases 7–8).

**FileFerry stands on its own.** It is a direct sibling to HollerKey and shares its SvelteKit + zero-knowledge + self-hosted Docker engineering playbook, but FileFerry follows no other repository. Improve FileFerry on its own terms and never assume HollerKey's voice-specific patterns apply when a cleaner file-transfer design fits better.

These settled decisions (the `D-n` table in [BUILD.md](BUILD.md#settled-decisions)) settle most design questions. Change one only with the owner's explicit approval.

- **Zero-knowledge end-to-end encryption, zero plaintext fallback** (`D-1`). Every file payload, filename, MIME type, folder structure, and optional note is encrypted in the browser before upload using FileFerry Container v1 (**AES-256-GCM** in 5 MiB STREAM chunks with keys derived via **HKDF-SHA-256** from `#k=<secret>`, plus optional PBKDF2-SHA-256 passphrase). `#k=` lives strictly in the URL fragment and is never sent to the server. Any corrupted, truncated, reordered, or transplanted chunk aborts decryption cleanly.
- **Zero sign-up by default, zero tracking** (`D-2`). Sending and receiving on the Free tier require no account, email, or sign-up. Zero third-party analytics, ads, attribution, or crash-reporting SDKs. Zero Caddy access logs.
- **Safe, atomic burn-after-download** (`D-3`). Visiting `/d/<id>` or generating a chat-app link preview never decrements download counts or burns a transfer. Downloading requires cryptographic proof of `K_auth` (derived from `#k=`) and reserves a short-lived atomic download lease inside a PostgreSQL transaction. Once downloads hit the cap or expiry passes, ciphertext is wiped immediately.
- **Constant-memory streaming for multi-gigabyte files** (`D-4`). Uploads and downloads stream 5 MiB encrypted chunks in bounded memory (`O(1)` RAM) so 50 GB transfers work cleanly in browsers — using File System Access API on Chromium and a zero-cache streaming Service Worker on Firefox/Safari.
- **Free tier + optional $9/mo Pro + paywall-free MIT self-host** (`D-5`). Free anonymous transfers (2 GB, up to 72 h, burn-after-1 to 10 downloads); optional Pro ($9/mo via Stripe, 50 GB, up to 30 days, unlimited downloads, zero-knowledge dashboard, CLI/API keys); MIT-licensed self-hosting defaults to operator-configured limits with accounts and Stripe completely off when unconfigured.
- **Pluggable storage (`LocalDiskBlobStore` + `S3BlobStore`)** (`D-6`). Self-hosting works out of the box with atomic local disk storage and zero external services. Pure-Node AWS SigV4 `S3BlobStore` supports Cloudflare R2, S3, Backblaze B2, and MinIO with presigned direct chunk uploads/downloads for high-throughput Pro transfers. Ciphertext blobs are strictly excluded from all backups.
- **Web 1.0 first; native iOS & Android apps after 1.0** (`D-11`). Phases 0–6 ship the complete `v1.0.0` web app, CLI, `fileferry.app` launch, and Docker self-host kit. Phases 7–8 build native iOS/iPadOS (Swift 6 / SwiftUI) and Android (Kotlin / Jetpack Compose) apps on a shared Rust `fileferry-core` crate passing 100% of `crypto-vectors.json`.
- **Measure over assume** (`D-15`). Every zero-knowledge claim, tamper/truncation refusal, burn-after-download race guard, throughput figure, and accessibility claim is verified by automated tests (`pnpm crypto:check`, `races.spec.ts`, `a11y.e2e.ts`, `pnpm transfer:load`) and recorded measurements — never guessed.

## 2. Session workflow

[BUILD.md](BUILD.md#how-to-keep-this-file)'s **How to keep this file** is the full procedure. The essentials:

1. **Orient.** Read **Now** in `BUILD.md`, then run `git status --short --branch` and `git log -5 --oneline --decorate`. Preserve unrelated work in the tree. Check whether another session is running heavy checks ([section 5](#5-parallel-sessions-and-background-runs)). Once CI is live, check recent runs (`gh run list --limit 3`): a failed CI run is the session's first job, before any new step ([section 4](#4-git)).
2. **Choose.** The owner's current request comes first. Otherwise take **Next step**, or the first unchecked step in the current phase whose dependencies are checked. Claim it under **In progress** before you start.
3. **Build and verify.** Write tests with the code. When fixing a bug, write a failing test first. Verify every criterion of the step through the real entry point (the browser against `node build/start.js`, the CLI, the Docker kit, or the live site) as well as unit/integration tests. While working, run only the tests the change touches and commit each step; run the full local gate once per session before pushing (**Testing in two tiers**, [section 4](#4-git)).
4. **Record.** Tick verified criteria and add an `Evidence:` line with the commit and the checks actually run. For partial work, leave the step unchecked and add a `Remaining:` line. Update **Now**. **Never block waiting on CI or a deploy**: record completed steps as soon as the session's full local gate passes and the push is done, with `CI: pending (run <id>)` and (when live hosting exists) `Deployed: pending`. The next session (or coordinating session) fills in `CI:` from `gh run list` during **Orient** and moves the finished step to `docs/build-history.md` once both lines are complete.
5. **Hand off, then carry on.** Target **2–3 medium steps per build run** (`D-16`): after committing a step on targeted checks, claim the next ready step in the same session, and run the full local gate once before pushing and handing off. Prepend a dated entry to the handoff log (keep three; move older ones to `docs/build-history.md` at its marker line). Move each finished step whose record is complete (`CI:` green and, where applicable, `Deployed:`) out of `BUILD.md` the same way, so `BUILD.md` holds only what is left. Review the final working tree and diff, including new files. Stop only at an owner gate, a real blocker, or when the session's context has grown long enough that a fresh session would work better. When you stop, report what was done, what is next, and what waits on the owner.

Build on the settled decisions (`D-n`) and defaults in **Open questions** (`Q-n`). When a new question comes up, add a `Q-n` row with a sensible default and build with the default unless the step is blocked on an **Owner gate**.

## 3. Autonomy and owner gates

**Decide it yourself.** Libraries, code structure, algorithms, file layout, test strategy, and tuning are yours to choose. So is splitting a step (`P2.2` -> `P2.2a`, `P2.2b`), adding one you find is needed, or rewording a criterion that proved wrong; explain why in the handoff entry. Record durable lessons in this file or the relevant doc under `docs/`.

**Technical decisions, downloads, and installs are pre-approved** (`D-13`). Download, install, or use any library, framework, SDK, toolchain, or Docker image the build needs. Take each from its official source, pin it to an exact version where tooling allows, record its license in `licenses/` when it ships ([section 12](#12-repository-boundaries)), and note what was added and why in the handoff.

**Owner gates.** Get the owner's explicit approval, in the current conversation, for each separate action of:

- tagging a release (`v1.0.0`, etc.) or publishing release notes;
- a step marked **Owner gate**, creating or wiring live Google OAuth / Stripe / Cloudflare R2 credentials, or anything touching money or real identity;
- changing a settled decision (`D-n`), deleting an unfinished step, lowering acceptance criteria, or reordering phases (raise these as an open question instead).

Approval for one owner-gated action does not carry over to the next.

**Standing approvals** (`D-14`, owner, 2026-12-03). Do these without asking, each once its condition holds:

- push `main` to `origin` (GitHub + Codeberg) once the session's full local gate passes;
- administer `ubuntu-vm` over SSH for FileFerry alone (PostgreSQL 18 databases, systemd unit, Caddy site on `127.0.0.1:4327`, monitoring, DB-only backup registration), following **Server administration** below and recording every host change in `BUILD.md`;
- deploy `main` to `https://fileferry.app` with `deploy/update.sh` (including the first `P0.4` deploy and routine deploys) once the full local gate passes, without waiting for CI (`update.sh` skips Vitest when CI already passed the commit and runs it on the host otherwise).

**Server administration on `ubuntu-vm`.** Follow the host's web platform contract (`/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md`, which wins where it differs), keep every other site on the host working (`hollerkey.com`, `feltprep.com`, `cfromthegroundup.com`, `rivermindpoker.com`, `fieldcadence.app`, etc.), never reuse a port already bound by another service, and record every host change in `BUILD.md`.

**When blocked,** work on a ready prerequisite within the current phase, or record exactly what is needed under **Blockers** in `BUILD.md`, and stop only at an owner gate.

## 4. Git

- **`main` only.** Never create branches, worktrees, or pull requests, and never force-push.
- **Commit** verified work to `main` when a step or a coherent part of one is done, or when the owner asks. Push to `origin main` once the session's full local gate passes (`D-14` standing approval). Configure `origin` with two push URLs (GitHub + Codeberg) so one push updates both (`Q-8`).
- **Testing in two tiers:**
  - **While working on a step:** run only what the change touches — `pnpm check`, affected Vitest files (including `*.db.spec.ts` when schema/store changed), and Playwright in Chromium on the affected spec (`pnpm e2e e2e/<file> --project chromium --project chromium-phone`). Commit each step once it passes this tier and its criteria are verified, then move directly to the next ready step in the same session (target 2–3 medium steps per run, `D-16`).
  - **Once per session, before pushing (`D-16`):** run the full local gate once covering all commits in the session. Always: from `web/`, `pnpm check && pnpm lint`, Vitest with `FILEFERRY_TEST_DATABASE_URL` set, `pnpm build`, and `pnpm e2e --project chromium --project chromium-phone` with the test database set. Plus targeted suites for what changed in this session: `pnpm crypto:check` when `web/src/lib/crypto/`, `web/src/service-worker/`, or transfer upload/download code changed; `pnpm visual` when styles or markup changed; CLI tests (`pnpm --dir ../cli test`) when `cli/` or `protocol-v1.ts` changed; `shellcheck` when `deploy/` or `scripts/` changed. Fix failures forward with a new commit before pushing.
  - **Other browsers are CI's.** CI (`.github/workflows/test.yml`, `P0.1`) runs the jobs a push's changes call for, as `scripts/ci-changes.sh` reads the diff: `quick` (install, shellcheck, check, lint, Vitest with `postgres:18`, build — the job deploys rely on), `e2e (chromium|firefox|webkit)` (desktop and phone each), `crypto` (`pnpm crypto:check` across Chromium, Firefox, WebKit), and `cli` (from `P4.4`). A push of text alone (`*.md`, `docs/`, `licenses/`) runs only `changes`. Keep `scripts/ci-changes.sh` in step with this section and add a case to `scripts/ci-changes.test.sh` for every new rule. Run Firefox or WebKit locally only for a browser-specific change or to reproduce a CI failure.
- **Before committing:** check `git status` for stray files, ensure every intended change is staged, never commit anything `.gitignore` excludes (`artifacts/`, `web/build/`, `.env`, secrets, local blobs), and stage explicit paths if sharing the checkout (`git commit -- <paths>`).
- **Messages:** a short imperative summary line, then a brief body saying what changed and why, naming the `BUILD.md` step (`P1.2`) where there is one.
- **No AI attribution** (see the top of this file).

## 5. Parallel sessions and background runs

- **Claim one step at a time** under **In progress** in `BUILD.md`, and stay out of files owned by another active session's step. Keep edits to shared files (`BUILD.md`, `AGENTS.md`, `web/package.json`, `web/pnpm-lock.yaml`) small and right before committing.
- **Don't rebuild `web/build` while Playwright is running**, yours or another session's: it breaks the running test server.
- **One heavy test run at a time.** Check `pgrep -fl 'playwright|docker|cargo|xcodebuild'` and the system load average before starting Playwright, `pnpm crypto:check`, `pnpm visual`, `pnpm transfer:load`, or Docker builds.
- **Judge load-sensitive failures honestly.** Record the load average when reporting a failure, and investigate whether an apparent flake is a real race before retrying.

## 6. Stack and layout

FileFerry runs on **SvelteKit 3 · Svelte 5 (runes) · strict TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM · Node 26 (`adapter-node`, custom `web/server/`) · Caddy**, with optional **Google OAuth 2.0 / OIDC (PKCE)** + **Stripe** for Pro accounts on `fileferry.app` (modeled on FeltPrep's login pattern: zero passwords, zero SMTP, zero third-party auth framework bloat). There is **no Python** in this repository: shell scripts read JSON with Node (`node -p`), and CI/deploy helpers are plain Node (`deploy/ci-status.mjs`). The live host follows the web platform contract in `/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md`: pinned Node 26 and pnpm 12, exact dependency pins, host PostgreSQL 18 cluster, and fix-forward deploys.

| Layer | Service / Location |
| --- | --- |
| Pages, assets, `/api/*`, `/healthz` | `fileferry-web` (`127.0.0.1:4327`, Node 26, SvelteKit `adapter-node` + custom `web/server/api.ts`, behind Caddy) |
| Database & migrations | PostgreSQL 18 (`fileferry` / `app` schema), Drizzle ORM (`web/drizzle/`), migrated by `deploy/update.sh` (`build/migrate.js`) |
| Ciphertext blob storage | Pluggable `BlobStore`: atomic local disk (`/var/lib/fileferry/blobs`, excluded from backups) or pure-Node SigV4 S3/R2 presigned direct storage |
| Styling & art | Tailwind CSS 4 Dark + Light vault theme (`web/src/styles/theme.css` + `kit.css` + `sprites.css`); generated assets via `pnpm art` |
| Streaming download SW | `web/src/service-worker/` (zero-cache `MessageChannel` streaming decryptor for Firefox/Safari + offline notice only) |
| Official CLI (Phase 4) | `cli/` (strict TypeScript / Node 26 sharing Container v1 crypto and HTTP protocol v1) |
| Post-1.0 native apps (Phases 7–8) | `core/` (Rust `fileferry-core` + UniFFI), `ios/` (Swift 6 / SwiftUI), `android/` (Kotlin / Jetpack Compose) |

**Where new code goes:**

- Site, HTTP API, transfer lifecycle, storage backends, billing, auth, and database code: TypeScript in `web/`, with server-only modules under `web/src/lib/server/`.
- Cryptography & Container v1 engine: `web/src/lib/crypto/` (strictly pure TypeScript + WebCrypto `SubtleCrypto`, zero Svelte/DOM/Node-only imports so the exact same code runs in browsers, Web Workers, Service Worker, Node unit tests, and the CLI).
- Shared wire protocol: `web/src/lib/protocol-v1.ts` is the single source of truth for HTTP DTOs (and later mobile/CLI types). Keep it to type declarations, alphabetical, one union per line, matching runtime validators in `web/src/lib/server/api/protocol.ts`.
- Never break deployed older CLI or mobile clients once 1.0 ships: keep protocol versions explicit and backward-compatible.

**Target repository layout:**

```text
fileferry/
├── AGENTS.md, BUILD.md, CONTRIBUTING.md, README.md, SECURITY.md, CHANGELOG.md
├── LICENSE, licenses/                 MIT license and every third-party notice + browser-packages.txt
├── scripts/                           ci-changes.sh, ci-changes.test.sh
├── web/                               SvelteKit 3 app & API server (Node 26.13.1, pnpm 12.18.0)
│   ├── src/routes/                    Cargo Bay (/), Download (/d/[id]), Dashboard (/dashboard),
│   │                                  Account (/account), /style, /offline,
│   │                                  public SSR pages (/how-it-works, /security, /pricing, /self-host, /privacy, /terms, /support), /sitemap.xml
│   ├── src/lib/crypto/                Container v1 (constants.ts, hkdf.ts, stream.ts, manifest.ts,
│   │                                  passphrase.ts, verify-code.ts, words.json, zip-stream.ts,
│   │                                  crypto.worker.ts, crypto-vectors.json)
│   ├── src/lib/transfer/              Upload manager (resumable parallel chunks, speed/ETA),
│   │                                  Download manager (FS Access API, SW stream, Blob fallback, single-file range),
│   │                                  QR helper, local transfer history, display formatting
│   ├── src/lib/protocol-v1.ts         HTTP API DTO source of truth
│   ├── src/lib/site/                  pages.ts (titles, descriptions, canonicals), policies.ts (tiers & retention facts)
│   ├── src/lib/server/                db/ (Drizzle schema, pool, migrator, testing),
│   │                                  storage/ (blob-store.ts, local-disk.ts, s3-sigv4.ts),
│   │                                  transfers/ (service.ts, leases.ts, reaper.ts, quotas.ts),
│   │                                  auth/ (optional Google OAuth 2.0/OIDC PKCE, sessions, api-keys.ts),
│   │                                  billing/ (optional Stripe checkout, portal, webhook),
│   │                                  api/ (router, validate, protocol, limits, origin, site, runtime),
│   │                                  csp.ts, head.ts, network.ts
│   ├── src/service-worker/            Zero-cache streaming download SW + offline fallback (own tsconfig.json)
│   ├── src/styles/                    theme.css, kit.css, sprites.css, contrast.ts
│   ├── src/lib/art/, static/          Generated by pnpm art; never edit by hand
│   ├── server/                        Node entry (index.ts, app.ts, api.ts): SvelteKit + /api + /healthz + /crypto-files.json + /.well-known/*
│   ├── drizzle/                       SQL migrations (never edit an applied migration)
│   ├── scripts/                       art/, check-inline-code.js, crypto-files.js, third-party.js,
│   │                                  db-migrate.ts, crypto-vectors.ts, transfer-load.ts, visual-compare.ts
│   └── e2e/                           Playwright suites, crypto/ tap proofs, visual/ scenes, *.live.ts
├── cli/                               Official FileFerry CLI (Phase 4)
├── deploy/                            fileferry-web.service, fileferry.app.caddy, setup-database.sh,
│                                      update.sh, smoke.sh, restore-drill.sh, set-stripe-keys.sh, ci-status.mjs,
│                                      docker/ (Dockerfile, compose.yaml, Caddyfile.example, .env.example, doctor.sh)
├── docs/                              crypto.md, protocol.md, design.md, self-hosting.md, roadmap.md, build-history.md, images/
├── core/, ios/, android/              Post-1.0 native Rust core, iOS/iPadOS app, and Android app (Phases 7–8)
└── artifacts/                         Ignored by Git: measurements, screenshots, scratch outputs
```

## 7. Commands

### Web

From `web/`, using Node `26.13.1` (`web/.node-version`) and pnpm `12.18.0` (`packageManager`; on `ubuntu-vm`, prefix commands with `node-26`). Database tests (`*.db.spec.ts`) require `FILEFERRY_TEST_DATABASE_URL` pointing to a disposable PostgreSQL 18 database whose name contains `test`, with a role permitted `CREATEDB` so each Vitest worker clones from a migrated template and drops its clone.

```sh
pnpm install --frozen-lockfile
pnpm check && pnpm lint && pnpm test && pnpm build
pnpm format                      # satisfies Prettier half of pnpm lint
pnpm e2e                         # Chromium, Firefox, WebKit (desktop + phone)
pnpm e2e e2e/<file> --project chromium --project chromium-phone   # fast inner-loop tier (files BEFORE --project)
pnpm e2e:live                    # against https://fileferry.app (or LIVE_URL)
pnpm crypto:check                # canonical vectors, zero-knowledge network-tap proof, tamper/truncation, streaming downloads
pnpm visual                      # capture fixed Dark & Light visual scenes
pnpm visual:compare              # pixel-for-pixel visual diff against baseline commit
pnpm transfer:load               # throughput, chunk concurrency & memory benchmark (manual, quiet machine)
```

With `FILEFERRY_TEST_DATABASE_URL` set, `pnpm e2e` empties and migrates that database itself for its database-backed server, while Vitest uses per-worker clones. Never run `pnpm e2e` twice at once, and never point the variable at a database you want to keep.

### Database, art, vectors, and notices

From `web/`:

| Task | Command |
| --- | --- |
| Generate a Drizzle SQL migration from `schema.ts` | `pnpm db:generate` |
| Apply migrations (what production runs) | `pnpm db:migrate` |
| Generate web SVGs/icons + future mobile tokens | `pnpm art` (`pnpm art --preview <dir outside repo>` to inspect) |
| Regenerate Container v1 test vectors | `node scripts/crypto-vectors.ts` |
| Regenerate third-party browser package notices | `pnpm notices` |

### Shell & CI rules

From repository root:

```sh
shellcheck -S warning deploy/*.sh deploy/docker/*.sh scripts/*.sh
scripts/ci-changes.test.sh
```

## 8. Conventions and invariants

### Domain separators

Every string and identifier below is FileFerry's own. Never reuse another project's, and never change one once deployed — stored transfers, tokens, and test vectors depend on them byte for byte.

- **Separators in use:**
  - Auth/session cookies: `ff_session` (DB-backed session token, hashed with `SHA-256("fileferry:session:v1:" || token)`, `HttpOnly`, `SameSite=Lax`, `Secure` outside loopback) and `ff_oauth` (short-lived 600 s HMAC-SHA256 signed Google OAuth `state`/`nonce`/`code_verifier` cookie, `Path=/api/auth/google`).
  - Container v1 HKDF info strings (salt = UTF-8 `transferId`):
    - Manifest AEAD key: `"fileferry-v1-meta:" + transferId`
    - Chunk STREAM AEAD key: `"fileferry-v1-data:" + transferId`
    - Chunk STREAM 12-byte nonce prefix: `"fileferry-v1-nonce:" + transferId`
    - Download authorization proof: `"fileferry-v1-auth:" + transferId`
    - 4-word BIP-39 verification fingerprint: `"fileferry-v1-verify:" + transferId`
  - Server-stored auth proof hash: `SHA-256("fileferry-v1-auth-hash:" || K_auth)`
  - Server-stored owner burn token hash: `SHA-256("fileferry-v1-owner:" || ownerToken)`
  - Server-stored API key hash: `SHA-256("fileferry-v1-apikey:" || apiKey)`
  - Passphrase PBKDF2-SHA-256 salt: `"fileferry-v1-passphrase:" + transferId` (600,000 iterations)
  - Download lease HMAC prefix: `"fileferry-v1-lease:"`
  - Chunk AAD (raw bytes): `UTF-8("fileferry-v1-chunk:") || UTF-8(transferId) || uint64_be(chunkIndex) || uint8(isFinal)`
  - Manifest AAD (raw bytes): `UTF-8("fileferry-v1-manifest:") || UTF-8(transferId)`
  - Local streaming Service Worker route prefix: `/_ff-stream/`

### Cryptography & FileFerry Container v1

Every invariant below is non-negotiable; never weaken or bypass one:

- **Zero plaintext fallback (`D-1`).** No file byte, filename, MIME type, folder path, or sender note ever leaves the client unencrypted. Gate uploads and downloads on `crypto.subtle` availability (secure context).
- **256-bit master secret in `#k=` only.** Generate `K_master` with 32 bytes from `crypto.getRandomValues`. Encode as unpadded base64url (43 chars) in `#k=<secret>`. `#k=` MUST NEVER appear in any URL path, query string, HTTP header, `Referer`, POST body, server log, or database column. Verify on every PR via `pnpm crypto:check`.
- **Non-extractable WebCrypto keys.** Import `K_meta` and `K_data` into WebCrypto with `extractable: false` and single usage (`["encrypt"]` OR `["decrypt"]`, never both). Zero raw key buffers (`buf.fill(0)`) immediately after import.
- **STREAM chunked AEAD (`CHUNK_SIZE = 5 * 1024 * 1024` = 5,242,880 bytes plaintext).**
  - Why 5 MiB: maps 1-to-1 to S3/R2 multipart part minimum (5 MiB), executes in ~3 ms per chunk via hardware AES-GCM, keeps browser RAM `O(1)` (~20 MiB with 3–4 chunks in flight), and enables random-access decryption of single files in multi-file bundles.
  - Nonce (12 bytes): `noncePrefix XOR (0x000000 || uint64_be(chunkIndex) || uint8(isFinal))` where `isFinal` is `0x01` for the final chunk and `0x00` for all earlier chunks. Never reuse a `(key, nonce)` pair; `transferId` is fresh 128-bit random per transfer so every transfer has a unique key and nonce space.
  - Reject any transfer with `0` chunks, missing final chunk (`isFinal !== 1` on last chunk), unexpected trailing chunks after `isFinal === 1`, or chunk plaintext exceeding `CHUNK_SIZE`.
  - Authenticated manifest (`manifest.ts`) stores `{ version: 1, chunkSize, totalSize, totalChunks, createdAt, note?, files: [{ path, size, mime, byteOffset, sha256 }] }`. Validate and sanitize every decrypted file path on the recipient side (reject `..`, leading `/`, null bytes, Windows drive letters, and reserved device names before suggesting a filename or writing to ZIP!).
- **Passphrase mixing.** When an optional passphrase is set, derive 32 bytes via PBKDF2-SHA-256 (600,000 iterations, salt `"fileferry-v1-passphrase:" + transferId`) inside a Web Worker so the main thread never freezes, then set HKDF `IKM = K_master || K_pass` before deriving all subkeys (`K_meta`, `K_data`, `K_auth`, `noncePrefix`, `verify`). Server enforces max 10 failed `K_auth` attempts per transfer before locking/burning to defeat online guessing.
- **Zero-cache streaming downloads (`D-4`).**
  - Chromium: stream decrypted chunks directly to `FileSystemWritableFileStream` via `showSaveFilePicker()`.
  - Firefox / Safari / fallback: stream via `src/service-worker/` over a `MessageChannel` at `/_ff-stream/<random-token>` returning `Response(ReadableStream)` with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and RFC 5987 `Content-Disposition: attachment`. The Service Worker MUST NEVER write any transfer bytes or keys into CacheStorage or IndexedDB.
  - Verify chunk authentication **before** enqueuing plaintext bytes into the output stream; on any auth failure or truncation, abort/error the stream immediately and notify the user that the file is corrupted or incomplete.
- **Canonical test vectors (`crypto-vectors.json`).** Generated deterministically by `web/scripts/crypto-vectors.ts` covering empty file (0 bytes), tiny file, exact-chunk-boundary file (5 MiB), multi-chunk multi-file bundle, passphrase-protected transfer, 4-word BIP-39 code, and tamper/reorder/truncation negative vectors. Verified in Node, Chromium, Firefox, WebKit (and later Rust `fileferry-core`).

### Database

- Drizzle schema (`web/src/lib/server/db/schema.ts`) and `web/drizzle/` are the sole schema source. Keep columns in database order, preserve constraint names, and keep table names unqualified (`app` schema via `search_path` on `ubuntu-vm`, or `pgSchema('app')` consistently — follow HollerKey's unqualified tables with `search_path` so local, Docker, and `ubuntu-vm` all work identically). Strip `"public".` if `drizzle-kit generate` inserts it on foreign keys.
- Never edit an applied migration's SQL.
- Every migration must be backward-compatible with the currently serving release (expand-and-contract): add tables, nullable/defaulted columns, and indexes first; drop or rename only in a later release.
- Driver is `pg` (node-postgres) with `drizzle-orm/node-postgres`; never use `postgres.js` (host contract).
- Every PG pool comes from `createPool`, which attaches a `pool.on('error')` listener logging only the error code, never the message (which can contain connection strings).
- Read stored timestamps with `extract(epoch ...)::float8` (`epochOf`) so PostgreSQL microseconds survive to JSON.
- **No plaintext transfer metadata in DB:** never add columns for filename, MIME type, folder path, sender note, or decryption key.

### The TypeScript API server, storage, and billing

- **`/api/*` is handled in `web/server/api.ts` ahead of SvelteKit**, never in SvelteKit `+server.ts` routes: SvelteKit 3's CSRF check cannot be disabled and rejects non-browser clients (the CLI, Stripe webhooks, and future iOS/Android apps) plus loopback dev proxies. `web/server/api.ts` enforces:
  - Strict `originAllowed()` on browser-cookie endpoints;
  - Scoped `Authorization: Bearer <token>` on CLI/API endpoints;
  - Raw-body `Stripe-Signature` HMAC verification on `POST /api/billing/webhook` (capture exact raw bytes BEFORE any JSON parsing).
- **Atomic burn-after-download (`D-3`).**
  - `GET /api/transfers/:id/meta` validates `X-FileFerry-Auth` (`K_auth` via constant-time `timingSafeEqual` against stored `auth_hash`) and returns encrypted manifest + non-sensitive counters (`downloadsRemaining`, `expiresAt`, `totalCiphertextBytes`, `chunkCount`) WITHOUT decrementing `downloads_used`.
  - `POST /api/transfers/:id/claim` requires `X-FileFerry-Auth`, atomically increments `downloads_used` in a single `UPDATE ... WHERE status = 'ready' AND expires_at > now() AND (max_downloads IS NULL OR downloads_used < max_downloads) RETURNING ...` query, and returns a signed time-bounded download lease token.
  - `POST /api/transfers/:id/ack` (or lease expiry) deletes ciphertext blobs immediately when `max_downloads` has been reached and marks the row `burned`.
  - `races.spec.ts` must prove that 20 concurrent `claim` requests on a `max_downloads = 1` transfer grant **exactly 1** lease and reject 19 cleanly (`410 Gone`).
- **Blob storage (`BlobStore`).**
  - `LocalDiskBlobStore` writes every chunk to a `.tmp-<random>` file and atomically renames (`fs.rename`) into place; verifies expected ciphertext size; rejects path traversal; removes chunk files and empty transfer directories on delete.
  - `S3BlobStore` uses pure Node `node:crypto` AWS SigV4 (no AWS SDK dependency bloat), supports presigned PUT/GET URLs for direct browser-to-R2/S3 chunk streaming, and supports proxy fallback when configured.
  - Orphan reaper runs at startup (not in candidate mode!) and every 60 s to purge expired transfers, burned transfers whose leases elapsed, and abandoned incomplete uploads older than 24 h.
- **Optional Google OAuth accounts & Stripe (`D-5`, `Q-4`).**
  - **Sign in with Google** (Google OAuth 2.0 / OIDC Authorization Code + PKCE `S256`, JWKS-verified `id_token` + `email_verified === true`, modeled on FeltPrep's `server/src/auth.rs` & `routes/auth.rs`) is the **sole** sign-in method ever supported — zero passwords, zero email OTP/magic-links, zero SMTP dependency.
  - Both Google OAuth (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and Stripe (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID_PRO`) are strictly optional: under `FILEFERRY_MODE=selfhost` (or when all variables for a subsystem are unset), that subsystem is cleanly off with operator-configured limits and zero paywalls.
  - When a **partial** set of Google OAuth or Stripe env vars is provided, the server MUST refuse to start loudly at boot (`startup.e2e.ts` tests every partial combination).
  - `FILEFERRY_OWNER_EMAILS` (comma-separated lowercase emails, e.g. `stephenvsawyer@gmail.com`) grants the super-admin `owner` role with Pro entitlements and exempt quota without requiring a Stripe subscription.
  - Every core upload/download flow must work anonymously and with accounts and Stripe completely disabled.
- **Release candidate mode (`FILEFERRY_CANDIDATE=1`).** Starts beside the live server against the same DB to verify health before cutover. A candidate MUST NEVER run the orphan reaper, delete blobs, mutate transfers, handle webhooks, or create secret files — only read-only DB + storage connectivity checks and `/healthz`.
- **Network keying (`networkOf`).** Key rate limits and anonymous quotas by IPv4 address and IPv6 `/64` prefix, hashed with a keyed/ephemeral secret (`Site.network()`). Never log raw client IPs. Trust `X-Forwarded-For` ONLY from a loopback peer.
- **Errors in logs:** log failures by error name and code only — never raw error messages containing connection strings, tokens, or paths.
- **`/healthz`** returns `{"status":"ok","revision":"<commit>","database":"ok","storage":"ok"}` (or `503`) with `cache-control: no-store`, sharing one DB probe per 2 seconds so abusive polling cannot load PostgreSQL.

### Client, SvelteKit 3, Svelte 5, Tailwind CSS 4, CSP, and Art

- **SvelteKit 3, not 2.** There is no `svelte.config.js`; options live in `sveltekit({...})` in `vite.config.ts`. Import `#lib/...` **with the `.js` extension** (`import { ... } from '#lib/crypto/stream.js'`), never `$lib`. Inside `src/service-worker/`, `$service-worker` was removed in SvelteKit 3: import `immutable`/`assets` (paths without leading `/`) from `$app/manifest` and `version` from `$app/env`, and extend `"$app/tsconfig/service-worker"` in `src/service-worker/tsconfig.json`. Every `href` and `goto` goes through `resolve()` from `$app/paths` (except appending a `#k=` fragment to a resolved path with a one-line eslint comment explaining why).
- **Svelte 5 runes only:** `$props`, `$state`, `$derived`, `$effect`, `{@render ...}`. Force runes mode in `vite.config.ts` for project files. Build `#each` arrays in `<script>` with `$derived`, never inline. Never name a component variable `state` (collides with `$state`).
- **Strict CSP — zero `'wasm-unsafe-eval'`, zero inline styles/scripts.**
  - `default-src 'self'`, `style-src 'self'`, `script-src 'self'` (SvelteKit hash mode adds the bootstrap script hash automatically), `img-src 'self' data: blob:` (only `blob:` when safe preview is enabled, or `data:` for QR/icons), `connect-src 'self'` (+ `STORAGE_PUBLIC_ORIGIN` in `hooks.server.ts` ONLY when direct S3/R2 presigned mode is active), `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`.
  - Include `announcerWithoutInlineStyle()` in `vite.config.ts` and run `scripts/check-inline-code.js` in `pnpm build` so any inline `<script>` or `style="..."` fails the build. Animate with CSS classes, never Svelte JS transitions that inject inline styles.
  - **Caddy CSP trap:** Caddy must NEVER set CSP on HTML or asset responses from Node (only on `/api/*` and Caddy error pages). Node omits CSP on 304, and Chromium overwrites cached CSP with a 304's headers, which would strip SvelteKit's script hash and blank the page on reload.
- **Permissions-Policy:** `camera=(), microphone=(), geolocation=()` everywhere on web.
- **SSR vs CSR & privacy:** Public info pages (`/how-it-works`, `/security`, `/pricing`, `/self-host`, `/privacy`, `/terms`, `/support`) use `export const ssr = true` and read cleanly with JS disabled. Download links (`/d/*`) ALWAYS return `X-Robots-Tag: noindex`, `<meta name="robots" content="noindex">`, `Referrer-Policy: no-referrer`, and generic leak-free OpenGraph tags. Facts stated on `/pricing`, `/privacy`, `/terms`, and `/security` live in `src/lib/site/policies.ts` and are checked against actual server config by `policies.spec.ts`.
- **Tailwind CSS 4 rules:**
  - Configured in CSS (`web/src/app.css` + `web/src/styles/theme.css`). No `tailwind.config.js`.
  - When resetting Tailwind's default theme with `--*: initial`, **explicitly redeclare `--breakpoint-sm`, `--breakpoint-md`, and `--breakpoint-lg`** (`40rem`, `48rem`, `64rem`) and assert them in `theme.spec.ts` (hard-won HollerKey lesson: `--*: initial` wipes default breakpoints and silently kills `sm:`/`md:`/`lg:` utilities!).
  - Dark (default) and Light themes via `[data-theme='dark']` / `[data-theme='light']` set on `<html>` before paint. Both themes MUST pass WCAG 2.2 AA contrast in `theme.spec.ts` and `@axe-core/playwright` (`a11y.e2e.ts`). Dim text with a high-contrast palette token, never `opacity`.
  - Never run infinite `transform` CSS animations (breaks touch targets and Playwright click stability).
  - Name ARIA groups with `aria-label`, never `aria-labelledby` (crashes Firefox in Playwright).
  - Keep `@source` paths in `app.css` aligned with all Svelte component locations.
- **Generated art (`pnpm art`):** Never edit files under `web/src/lib/art/` or `web/static/icons/` by hand. Edit generators in `web/scripts/art/`, run `pnpm art`, and commit both.

## 9. Testing pitfalls

- **Playwright file arguments come before `--project`:** write `pnpm e2e e2e/x.e2e.ts --project chromium`, never `--project chromium e2e/x.e2e.ts`.
- **Browser globals inside `page.evaluate`:** never import a Node symbol with the same name as a browser global (`Blob`, `File`, `Crypto`, `fetch`) in a Playwright test file — alias the Node import.
- **Time-bounded waits:** bound async polls by wall-clock time as well as iterations so fast CI runs don't expire early.
- **Test database cleanup on `ubuntu-vm`:** another role may briefly hold a connection to a Vitest clone, causing `DROP DATABASE ... WITH (FORCE)` to fail with `42501`; implement `retryRefused` in `dropTestDatabase` and warn gracefully on leftover clones.
- **Playwright output isolation:** give `playwright.config.ts`, `playwright.crypto.config.ts`, `playwright.visual.config.ts`, and `playwright.live.config.ts` separate `test-results-*` directories, and keep `screenshots: false` on traces so WebKit does not time out in CI.
- **Service Worker testing in Playwright:** Firefox and WebKit require `serviceWorkers: 'allow'` and waiting for `navigator.serviceWorker.ready` (plus `controller` claim) before triggering a streaming download test. In WebKit, `page.route()` does not intercept requests passing through an active Service Worker; use a local Node HTTP proxy (see `WireTapProxy` in `web/e2e/crypto/crypto.spec.ts`) for wire-level interception across all three engines. Never assume `showSaveFilePicker` exists in Firefox/WebKit — test BOTH the File System Access API path (Chromium) and the Service Worker streaming path (Chromium with picker mocked off, Firefox, WebKit).
- **Large-file & memory tests:** verify chunk streaming in Vitest with synthetic multi-chunk streams (e.g., 3 × 5 MiB + partial tail = 16 MiB) and assert peak RSS stays bounded, rather than allocating multi-GB buffers in CI.
- **Shell `curl | grep -q` under `pipefail`:** never pipe `curl` directly into `grep -q` (causes curl exit 23 when grep closes early). Capture output to a variable or file, then match.
- **Visual baselines:** finish CSS entrance animations (`document.getAnimations()`) before screenshotting, and capture both Dark and Light themes at desktop and phone widths.

## 10. The live server

`https://fileferry.app` runs on the owner's `ubuntu-vm` under `/home/sawyer/github/ubuntu-vm-backup/docs/web-platform.md` (which wins over this file where they differ). DNS for `fileferry.app` is already pointed to `ubuntu-vm`.

- **Ports (verify free with `ss -tlnp` on `ubuntu-vm` at `P0.4` before first bind):**
  - `fileferry-web`: `127.0.0.1:4327` (`4320` rivermind-web, `4321` umami, `4322` fieldcadence, `4323` rivermind-voice, `4324` hollerkey-web, `4325` hollerkey-voice, `4326` feltprep-api)
  - Candidate deploy ports: `127.0.0.1:4400-4499` (ephemeral)
  - Public ports: standard host Caddy `80/tcp` and `443/tcp+udp` only (no extra firewall ports required).
- **Fix-forward deploy (`deploy/update.sh`):** Builds from `git archive` of `origin/main` as `sawyer`, checks GitHub CI via `deploy/ci-status.mjs` once without waiting (skipping host Vitest when CI already passed the commit), stages into `/srv/fileferry.app/<UTC>-<sha12>` inside `with-deploy-lock`, backs up and migrates PostgreSQL, starts and smokes `fileferry-web-candidate` on `4400-4499` (`FILEFERRY_CANDIDATE=1`), swaps `current` atomically, restarts `fileferry-web`, applies `fileferry.app.caddy` via `caddy-apply` if changed, smokes `https://fileferry.app`, and prunes old releases. Never roll `current` back; fix forward.
- **Systemd sandboxing (`deploy/fileferry-web.service`):** `DynamicUser=yes`, `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, `PrivateDevices=true`, `ReadWritePaths=/var/lib/fileferry/blobs`, `StateDirectory=fileferry`, `UMask=0077`, `LoadCredential=secret:/var/lib/fileferry/secret`. Never pass secrets on command lines (`ps` visibility); use root-only `0600` `/etc/web-apps/fileferry/*.env` files.
- **Database & secrets:** `fileferry` and `fileferry_test` provisioned by idempotent `deploy/setup-database.sh` (4 least-privilege roles: `fileferry_owner`, `fileferry_migration`, `fileferry_web`, `fileferry_test`).
- **Backups & privacy:** `/var/lib/fileferry/blobs` is **explicitly excluded** from all host and off-site backups so burned/expired ciphertext truly vanishes. Register `fileferry-web` in `ubuntu-vm-backup` (`config/applications.json`, `config/paths.txt`) for DB + config only, verify with `restore applications-verify`, and keep `/privacy` 100% accurate about PostgreSQL off-site backup retention.
- **No Caddy access log** for `fileferry.app`: it would record visitor IPs and `/d/<id>` paths (`D-2`).
- **Host access:** `sawyer` on `ubuntu-vm` has no passwordless `sudo`; host administration runs as `ssh root@ubuntu-vm` (wrapped in `with-deploy-lock`; git runs as `sawyer`; Caddy changes only via `caddy-apply`). Always verify existing sites remain healthy after host changes.

## 11. Security baseline

- Every client request is untrusted: validate schema with `valibot`, enforce payload limits (JSON `/api/*` `<= 64 KiB`; chunk PUT `<= 6 MiB` matching 5 MiB plaintext + GCM tag + framing), rate limits, and auth/ownership proofs.
- Reject cross-origin unsafe browser requests (`403`); verify Stripe webhooks via raw-body HMAC; hash all API keys, owner tokens, and `K_auth` proofs with SHA-256 and compare via `crypto.timingSafeEqual`.
- Strict CSP (`script-src 'self'`, zero `'wasm-unsafe-eval'`, zero inline styles/scripts), `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` on `/d/*`, `Strict-Transport-Security: max-age=31536000`.
- `#k=` stays strictly in the URL fragment; verify zero leakage via `pnpm crypto:check`.
- Sanitize every decrypted filename and relative folder path before saving or zipping (defend against zip-slip `../`, control characters, RTL overrides, and oversized path segments).
- Rate-limit failed `K_auth` / passphrase attempts per transfer (max 10 failures -> lock/burn) and per network hash (IPv4 + IPv6 `/64`).
- Secrets never enter Git. They live only in root-only host files or local untracked `.env` files.

## 12. Repository boundaries

- Preserve the **MIT License** (`LICENSE`) and every third-party license notice in `licenses/` (including `bip39-wordlist.txt` and `browser-packages.txt` generated by `pnpm notices` and served at `/third-party-notices.txt`).
- Never add a third-party library, font, art asset, or binary without recording its exact version and license in `licenses/`.
- Keep generated artifacts, local blobs, measurements, and build outputs (`artifacts/`, `web/build/`, `web/.svelte-kit/`, `.env`, `*.db-blobs/`) out of Git.

## 13. Documentation

| File | What belongs there |
| --- | --- |
| [BUILD.md](BUILD.md) | Phases, steps, acceptance criteria, evidence, decisions (`D-n`), open questions (`Q-n`), handoff log |
| `docs/build-history.md` | Finished steps, closed phases, and older handoffs moved out of `BUILD.md` word for word. **Do not read it** during normal work; paste at its marker line, newest first |
| `docs/roadmap.md` | High-level product direction and phase ordering rationale (Web 1.0 first, native iOS & Android post-1.0) |
| `CONTRIBUTING.md` | Local setup, PostgreSQL setup, testing, and deployment procedures |
| `SECURITY.md` | Private vulnerability reporting policy and scope |
| `docs/crypto.md` | Threat model, FileFerry Container v1 spec, HKDF/STREAM/passphrase/BIP-39 design, test vectors, and measured benchmarks |
| `docs/protocol.md` | HTTP Transfer Protocol v1, chunked upload/resume, atomic burn-after-download leases, storage presigning, and CLI/API contract |
| `docs/design.md` | Dark & Light vault design kit, WCAG 2.2 AA tokens, accessibility rules, and responsive layouts |
| `docs/self-hosting.md` | 60-second Docker Compose (`ghcr.io` + `doctor.sh`), S3/R2/MinIO configuration, and bare-metal Linux systemd + Caddy |
| `docs/images/` | High-DPI Dark & Light screenshots of `fileferry.app` for `README.md` (captured in Phase 6) |
| This file (`AGENTS.md`) | Durable conventions, verified commands, and recurring pitfalls |

Write plainly, in short sentences. Update this file at the end of a session when you discover a durable convention, verified command, or recurring pitfall; put session status and temporary workarounds in `BUILD.md`.

## 14. Toolchain

Pin every version exact (`saveExact: true`, `engineStrict: true`, `--frozen-lockfile`, `--locked`). Install only from lockfiles. Baseline versions match the `ubuntu-vm` host platform contract:

| Tool | Version | Where pinned |
| --- | --- | --- |
| Node.js | `26.13.1` | `web/.node-version`, `web/package.json` (`engines`), `/opt/node-26` on `ubuntu-vm` |
| pnpm | `12.18.0` | `web/package.json` (`packageManager`), `web/pnpm-workspace.yaml` |
| SvelteKit, Svelte | `3.4.0`, `5.58.1` | `web/package.json`, with `@sveltejs/adapter-node` `6.0.5` |
| Tailwind CSS | `4.3.5` | `web/package.json` (`@tailwindcss/vite`) |
| TypeScript, Vite, Vitest | `6.0.3`, `8.3.8`, `5.1.1` | `web/package.json` |
| Playwright, axe | `1.65.1`, `4.14.0` | `web/package.json` (Chromium, Firefox, WebKit) |
| Drizzle ORM, drizzle-kit, pg | `0.45.4`, `0.31.11`, `8.23.1` | `web/package.json` |
| jose | exact pin | `web/package.json` (Google OIDC JWKS `id_token` verification, Phase 4) |
| Valibot | `1.5.0` | `web/package.json` (server-only request validation) |
| uqr | `0.1.3` | `web/package.json` (on-device QR SVG display) |
| PostgreSQL | `18` | Host cluster on `ubuntu-vm`, `postgres:18` in CI, `postgres:18.6` in Docker kit |
| Caddy | `2.11.4` | Host Caddy on `ubuntu-vm`, `caddy:2.11.4` in Docker kit |
| Post-1.0 mobile (Phases 7–8) | Rust `1.99+`, Swift `6.2+` / iOS `26.0+`, Kotlin / Android API `28+` | Pinned when Phases 7–8 begin |

Look up current documentation rather than relying on memory ([section 15](#15-context7-documentation-lookup)).

## 15. Context7 documentation lookup

Use Context7 MCP whenever working with a library, framework, SDK, API, CLI tool, or platform service — including familiar ones (SvelteKit 3, Svelte 5, Tailwind CSS 4, Drizzle ORM, Google OIDC / `jose`, Stripe, Valibot, WebCrypto, Service Workers, File System Access API, Caddy). Prefer Context7 to web search for library docs.

1. Call `resolve-library-id` with the library name and topic unless an exact `/org/project` ID is known.
2. Select the best match by exact name, description relevance, source reputation (High/Medium), and benchmark score.
3. Call `query-docs` with a specific question; query distinct concepts separately.
4. Implement and answer directly from the fetched documentation.
