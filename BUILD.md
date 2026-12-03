# FileFerry build tracker

What needs to be built from Phase 0 scaffolding through the 1.0 web launch (and post-1.0 native iOS and Android apps), and where work stands. Start with **Now**, then read [AGENTS.md](AGENTS.md) for how to work. The [phase overview](#phase-overview) gives the order, and every open step has concrete acceptance criteria.

**Finished work is not kept here.** Once a step or phase is done and recorded (`Evidence:`, `CI:`, and where applicable `Deployed:`), move it word for word to `docs/build-history.md`, along with older handoff entries. Agents do not read `docs/build-history.md` during normal work: durable conventions stay in [AGENTS.md](AGENTS.md) and `docs/` (see [How to keep this file](#how-to-keep-this-file)).

**Jump to:** [Now](#now) · [The 1.0 product](#the-10-product) · [How to keep this file](#how-to-keep-this-file) · [Settled decisions](#settled-decisions) · [Open questions](#open-questions) · [Phase overview](#phase-overview) · [Phase 0](#phase-0--foundation-scaffold-visual-kit-and-live-infrastructure) · [Phase 1](#phase-1--zero-knowledge-crypto-engine-and-container-v1) · [Phase 2](#phase-2--transfer-engine-storage-and-atomic-burn-after-download) · [Phase 3](#phase-3--the-svelte-5-web-app) · [Phase 4](#phase-4--pro-accounts-9mo-stripe-billing-dashboard-and-cli) · [Phase 5](#phase-5--60-second-mitdocker-self-hosting-and-operations-hardening) · [Phase 6](#phase-6--polish-documentation-and-10-web-release) · [Release checklist](#10-release-checklist) · [Phase 7 (Post-1.0 iOS)](#phase-7--after-10--native-ios-and-ipados-app) · [Phase 8 (Post-1.0 Android & Beyond)](#phase-8--after-10--native-android-app-and-beyond) · [Handoff log](#handoff-log)

## Now

| | |
| --- | --- |
| **Current phase** | [Phase 0 · Foundation, scaffold, visual kit, and live infrastructure](#phase-0--foundation-scaffold-visual-kit-and-live-infrastructure) — `P0.1`, `P0.2`, and `P0.3` completed; ready for `P0.4` (live `fileferry.app` hosting on `ubuntu-vm`) and `P0.5` (Tactile Vault visual kit + `pnpm art`). |
| **Next step** | **`P0.4`** (Live `fileferry.app` hosting on `ubuntu-vm` on `127.0.0.1:4327`, standing approval granted in `D-14`) and **`P0.5`** (Tactile Vault Dark + Light visual design kit and `pnpm art` generator). First orient by checking `gh run list --limit 3` to fill in `CI:` for `P0.1`–`P0.3` and move them to `docs/build-history.md` once green. |
| **In progress** | None. |
| **Background run** | None. |
| **Blockers** | None for Phases 0–3 (standing approvals in `D-14` clear `P0.1` pushes and `P0.4` `ubuntu-vm` provisioning & deploys on `127.0.0.1:4327`). **Remaining owner gates ahead:** (1) `P4.1` / `P4.2` live Google OAuth client credentials & live Stripe $9/mo Pro keys/webhook on `ubuntu-vm` (`Q-3`, `Q-4` — all code & tests run locally via mocked OIDC/webhook harnesses without blocking); (2) `P5.2` optional Cloudflare R2 credentials (`Q-2`); (3) `P6.2` `v1.0.0` tag & release notes. |
| **Live site** | DNS for `fileferry.app` already points to `ubuntu-vm`; app not yet deployed (ready to provision on `127.0.0.1:4327` in `P0.4` under `D-14` standing approval). |
| **`main`** | `P0.1` (`5577d69`), `P0.2` (`27f1c58`), and `P0.3` (`c2f01a1`) committed and pushed to GitHub + Codeberg (`origin`). |
| **Last updated** | 2026-12-03 (`P0.1`–`P0.3` complete: web scaffold, strict CSP, PG18 Drizzle schema + migrator, custom API server + protocol v1 + rate limits + candidate mode.) |

## The 1.0 product

FileFerry 1.0 is the cleanest, fastest, most trustworthy zero-knowledge, end-to-end encrypted ephemeral file transfer web platform on the internet — live at [fileferry.app](https://fileferry.app), turnkey to self-host in 60 seconds with MIT-licensed prebuilt multi-arch Docker images or bare-metal Linux, and backed by an official CLI sharing the exact same cryptography.

Someone opens `fileferry.app`, drags a file, a batch of files, or an entire folder straight onto the Cargo Bay with **zero sign-up**, picks a burn-after-download or retention policy (plus an optional passphrase), and watches the browser encrypt and stream 5 MiB **AES-256-GCM** chunks in constant memory (`O(1)` RAM) to produce a `#k=<secret>` link the server never sees. Recipients open `/d/<id>#k=<secret>` (which never triggers burns on link previews or visits), verify the decrypted filenames, folder tree, size, countdown, and optional 4-word BIP-39 safety code, and stream-decrypt single files or an on-the-fly streaming ZIP straight to disk without blowing up browser memory — across Chromium, Firefox, and Safari. Once downloads hit the cap or the timer runs out, ciphertext vanishes immediately from storage and is never retained in backups. Free anonymous users get generous limits (2 GB, up to 72 h); Pro subscribers ($9/mo via optional Sign in with Google + Stripe) unlock 50 GB transfers, up to 30-day retention, unlimited download links, a zero-knowledge active-transfer dashboard, and CLI/API keys; and self-hosters get the entire MIT-licensed stack with zero paywalls, zero external dependencies (local disk default or optional S3/R2/MinIO), and a 60-second Docker Compose kit with `./doctor.sh` diagnostics.

Native **iOS & iPadOS** (Phase 7) and **Android** (Phase 8) apps come **after 1.0** ships on the web, reusing FileFerry Container v1 (`crypto-vectors.json`) and HTTP Transfer Protocol v1 (`protocol-v1.ts`) through a shared Rust `fileferry-core` crate.

The [1.0 release checklist](#10-release-checklist) defines "done" precisely.

## How to keep this file

1. **Orient.** Read **Now**, then [AGENTS.md](AGENTS.md). Run `git status --short --branch` and `git log -5 --oneline`. Preserve unrelated work in the tree.
2. **Choose.** The owner's current request comes first. Otherwise take **Next step**, or the first unchecked step in the current phase whose dependencies are checked. Phase entry conditions apply to every step under that heading.
3. **Claim.** Put the step ID, a one-line goal, and today's date under **In progress** in **Now**. Claim one step at a time. When it is done and committed on targeted checks, claim the next ready step in the same session (target 2–3 medium steps per run, running the full local gate once per session before pushing, `D-16`).
4. **Build and verify.** Indented checkboxes under each step are its **Done when** criteria. Verify every one through the real entry point (browser against `node build/start.js`, CLI, Docker kit, or live site) as well as automated tests. Follow the two-tier testing gate in [AGENTS.md](AGENTS.md#4-git).
5. **Record.** Tick each verified criterion, then tick the step. Add an `Evidence:` line with the commit hash and the checks actually run (1–2 sentences; link longer write-ups in `docs/`). For partial work, leave the step unchecked and add a `Remaining:` line stating what is left and why.
6. **Move finished work out.** Once a ticked step's record is complete (`CI:` green and, once live hosting exists, `Deployed:`), cut the whole step from here and paste it under the marker line at the top of `docs/build-history.md` under a dated heading. Do not read `docs/build-history.md` during normal work. Durable facts, conventions, and pitfalls go in `AGENTS.md` or `docs/`, never only in a moved record.
7. **Advance.** Update **Now** (next step, in progress, blockers, live site, `main`, date). When a phase's exit criteria are all ticked, tick the phase in the [phase overview](#phase-overview) and advance **Current phase**.
8. **Hand off.** Prepend a concise entry to the [handoff log](#handoff-log). Keep the newest three entries here and move older ones to `docs/build-history.md`.

**Changing the plan.** You may split a step (`P2.2` -> `P2.2a`, `P2.2b`), add a step discovered to be necessary, or reword a criterion that proved wrong; explain why in the handoff log. Never delete an unfinished step, lower acceptance criteria, reorder phases, or alter a settled decision without owner approval — raise an open question instead.

**Step format.** `- [ ] **P<phase>.<step> · Title** · Depends on: <step IDs or none>` optionally followed by `· **Owner gate:** <action>`. Indented checkboxes list verification criteria; below them go `Evidence:`, `CI:`, `Deployed:`, and (if partial) `Remaining:`.

**Ticking.** Tick a box only when the work is committed, the tests pass, and the behavior has been verified through its real entry point. Never delete a ticked item (move finished steps to `docs/build-history.md`).

## Settled decisions

Build on these; change one only with the owner's explicit approval.

| ID | Decision |
| --- | --- |
| D-1 | **Zero-knowledge end-to-end encryption with zero plaintext fallback.** FileFerry Container v1 encrypts all file bytes, filenames, MIME types, folder paths, and optional sender notes strictly client-side with WebCrypto **AES-256-GCM** in 5 MiB (`5_242_880` B) STREAM chunks, using non-extractable keys derived via **HKDF-SHA-256** from a 256-bit random secret stored solely in the URL `#k=<secret>` fragment. Every chunk binds `transferId`, `chunkIndex`, and `isFinal` into both its 96-bit nonce and AAD to prevent reordering, truncation, and cross-transfer transplantation. Optional passphrases mix in 32 bytes from PBKDF2-SHA-256 (600,000 iterations, Web Worker). Every transfer derives a 4-word BIP-39 verification fingerprint. |
| D-2 | **Zero sign-up by default, zero tracking.** Free sending and receiving require no account, email, or sign-up. Zero third-party analytics, ads, attribution, or crash-reporting SDKs. Caddy writes zero access logs for `fileferry.app`. Download URLs (`/d/*`) always send `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`, and leak-free generic OpenGraph metadata. |
| D-3 | **Safe, atomic burn-after-download.** Visiting `/d/<id>` or unfurling a link preview never burns or decrements a transfer. Reading encrypted metadata (`GET /api/transfers/:id/meta`) and reserving a download (`POST /api/transfers/:id/claim`) both require cryptographic proof of `K_auth` (derived from `#k=`, stored hashed on server with constant-time comparison and max 10 failed attempts). `claim` atomically increments `downloads_used` in PostgreSQL and issues a signed time-bounded download lease so large downloads finish cleanly even on the final slot; `ack` or lease expiry wipes ciphertext immediately. |
| D-4 | **Constant-memory (`O(1)` RAM) streaming for huge files & multi-file bundles.** Browser uploads and downloads process 5 MiB encrypted chunks in bounded memory so 50 GB transfers never OOM a tab: Chromium writes decrypted chunks straight to disk via the File System Access API (`showSaveFilePicker`); Firefox and Safari stream via a zero-cache Service Worker (`/_ff-stream/<token>` over `MessageChannel`, `Cache-Control: no-store`, zero CacheStorage/IndexedDB persistence); small files also support Blob fallback. Multi-file/folder drops pack files sequentially in the encrypted stream with byte offsets in the encrypted manifest, enabling both single-file random-access decryption and client-side streaming ZIP download. |
| D-5 | **Free tier + optional $9/mo Pro (Google OAuth + Stripe) + paywall-free MIT self-host.** Free anonymous tier: up to 2 GB/transfer, 1 h / 24 h / 72 h retention, burn-after-1 (default) / 3 / 5 / 10 downloads. Optional Pro tier ($9/mo via Sign in with Google OAuth 2.0/OIDC PKCE — sole sign-in method, modeled on FeltPrep's `auth.rs` with zero passwords/SMTP + `FILEFERRY_OWNER_EMAILS` super-admin role + Stripe): up to 50 GB/transfer, 1 h–30 d retention, burn-after-1 to Unlimited downloads, 250 GB active storage quota, cross-device zero-knowledge active-transfer dashboard, and CLI/API keys. In `selfhost` mode (or when OAuth/Stripe env vars are unset), accounts and billing are cleanly disabled with operator-configured limits and zero paywalls; partial env sets fail fast at startup. |
| D-6 | **Pluggable `BlobStore` (`LocalDiskBlobStore` + pure-Node SigV4 `S3BlobStore`).** Self-hosting works out of the box on atomic local disk (`/var/lib/fileferry/blobs`, mode `0700`) with zero external services. `S3BlobStore` talks directly to Cloudflare R2, S3, Backblaze B2, or MinIO via pure `node:crypto` SigV4 (no AWS SDK dependency) and supports presigned direct-to-bucket chunk uploads/downloads for large Pro files. Ciphertext blobs are **strictly excluded** from all backups so burned/expired transfers truly vanish. |
| D-7 | **Infrastructure stack.** SvelteKit 3 · Svelte 5 (runes) · strict TypeScript 6 · Tailwind CSS 4 · PostgreSQL 18 + Drizzle ORM (`pg` driver) · Node 26 (`adapter-node`, custom `web/server/api.ts` ahead of SvelteKit) · Caddy. No Python in the serving or build stack. Exact dependency pins (`saveExact`, `engineStrict`, `--frozen-lockfile`) matching `ubuntu-vm`'s web platform contract. |
| D-8 | **Strict CSP, minimal permissions, and verifiable web bundles.** `script-src 'self'` (zero `'wasm-unsafe-eval'`, zero inline `<script>` or `style="..."` verified by `check-inline-code.js` and `announcerWithoutInlineStyle`), `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and Caddy never setting CSP on HTML/assets (avoiding Chromium 304 CSP overwrite). Every build publishes `/crypto-files.json` listing SHA-256 hashes of all JS/CSS/SW files served on upload/download pages. |
| D-9 | **Tactile Vault visual design kit (Dark + Light, WCAG 2.2 AA).** Tokenized Tailwind CSS 4 theme (`web/src/styles/theme.css`, `kit.css`, `sprites.css`) with explicitly redeclared `--breakpoint-sm`/`-md`/`-lg`, Dark (default) and Light themes (`data-theme` set before paint), WCAG 2.2 AA contrast enforced in both themes by `theme.spec.ts` and `@axe-core/playwright`, deterministic `pnpm art` SVG/icon generator, and zero layout shift or looping `transform` animations. |
| D-10 | **MIT License & 60-second self-hosting.** Licensed under the MIT License (`LICENSE`). Ships both `ubuntu-vm` systemd + Caddy scripts (`deploy/`) and a turnkey Docker Compose kit (`deploy/docker/`) with prebuilt multi-arch (`linux/amd64`, `linux/arm64`) GHCR images and `./doctor.sh` end-to-end diagnostics. Third-party notices live in `licenses/` and `/third-party-notices.txt`. |
| D-11 | **Web 1.0 first; native iOS & Android apps come after 1.0.** Phases 0–6 deliver the complete `v1.0.0` web platform, CLI, `fileferry.app` launch, and Docker self-hosting kit. Native iOS/iPadOS (Phase 7) and Android (Phase 8) apps are built after `v1.0.0` on a shared Rust `fileferry-core` crate passing 100% of `crypto-vectors.json` and speaking HTTP Transfer Protocol v1 (`protocol-v1.ts`). |
| D-12 | **Single-source protocol & canonical test vectors.** `web/src/lib/protocol-v1.ts` (matched at compile time to `valibot` schemas in `server/api/protocol.ts`) and `web/src/lib/crypto/crypto-vectors.json` (generated by `scripts/crypto-vectors.ts`) are the authoritative wire/crypto contracts shared across Web, CLI, and future mobile apps. |
| D-13 | **Technical decisions, downloads, and installs are pre-approved.** Agents download, install, and pin official toolchains, npm packages, and Docker images as needed, recording third-party licenses in `licenses/` and summarizing additions in the handoff. |
| D-14 | **Owner gates and standing approvals (settled, owner, 2026-12-03).** Always require explicit owner approval in the current conversation for: (1) tagging releases (`v1.0.0`) and publishing release notes; (2) creating or wiring live Google OAuth, Stripe, or paid Cloudflare R2/S3 credentials (`deploy/set-stripe-keys.sh`, etc.); (3) changing settled decisions, deleting unfinished steps, lowering acceptance criteria, or reordering phases. **Standing approvals (owner, 2026-12-03):** (a) push `main` to `origin` (GitHub + Codeberg) once the session's full local gate passes; (b) administer `ubuntu-vm` over SSH for FileFerry (PostgreSQL 18 DBs, systemd unit, Caddy site on `127.0.0.1:4327`, monitoring, DB-only backup registration under the host web platform contract, recording every host change here); (c) deploy `main` to `https://fileferry.app` via `deploy/update.sh` (including the first `P0.4` deploy and routine deploys) once the full local gate passes, without waiting on CI. |
| D-15 | **Measure over assume.** Zero-knowledge isolation (`#k=` and plaintext absent from network/logs/DB), tamper/truncation refusal, atomic burn-after-download races, streaming memory bounds, throughput benchmarks, and WCAG 2.2 AA accessibility are verified by automated suites (`pnpm crypto:check`, `races.spec.ts`, `a11y.e2e.ts`, `pnpm transfer:load`) and recorded measurements — never assumed. |
| D-16 | **Multi-step sessions & single batched owner verification.** Target **2–3 medium steps per build run**, committing each step on targeted fast checks and running the full local gate once per session before pushing (`AGENTS.md` §4). Never block waiting on CI. Batch real-device, live-checkout, and self-host hardware checks into one owner session (`P5.4`) ahead of `v1.0.0`. |

## Open questions

**None open** — the owner answered `Q-1`–`Q-9` on 2026-12-03. They stay here because steps refer to them by ID. Treat each answer as settled, like a `D-n`: change one only with the owner's explicit approval. Add a new row, with a default, when a new question comes up.

| ID | Question | Answer (owner, 2026-12-03) | Used by |
| --- | --- | --- | --- |
| Q-1 | **Loopback port on `ubuntu-vm` for `fileferry-web`:** (`4320`–`4326` are taken by existing sites, including `feltprep-api` on `4326`). | **`127.0.0.1:4327`** (still verify free with `ss -tlnp` on `ubuntu-vm` before first bind at `P0.4`). | P0.4 |
| Q-2 | **Production blob storage for `fileferry.app`:** local disk on `ubuntu-vm` vs Cloudflare R2? | **Local disk (`/var/lib/fileferry/blobs`, excluded from backups) through Phases 0–4; build `S3BlobStore` in `P2.1` and optionally wire Cloudflare R2 in `P5.2` when ready.** | P2.1, P5.2 |
| Q-3 | **Stripe live/test credentials for $9/mo Pro** (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID_PRO`)? | **Build & test Phase 4 completely with local signed-webhook harness / Stripe test mode + `deploy/set-stripe-keys.sh`, then wire live Stripe keys on `ubuntu-vm` ahead of `v1.0.0` (`P5.4`).** | P4.2, P5.4 |
| Q-4 | **Pro account sign-in method** (`P4.1`)? | **Sign in with Google ONLY (Google OAuth 2.0 / OIDC Authorization Code + PKCE `S256`, JWKS-verified `id_token`, `ff_oauth` + `ff_session` cookies, `FILEFERRY_OWNER_EMAILS` super-admin owner role) — modeled on FeltPrep's login pattern (`feltprep/server/src/auth.rs` & `routes/auth.rs`).** Zero passwords, zero email OTP/magic-link, zero SMTP. | P4.1 |
| Q-5 | **Standing approvals (`D-14`)** for pushing `main`, routine deploys to `fileferry.app`, and `ubuntu-vm` administration? | **Granted (owner, 2026-12-03):** (1) push `main` to `origin` (GitHub + Codeberg) once full local gate passes; (2) administer `ubuntu-vm` over SSH for FileFerry (PG18 DBs, systemd, Caddy on `127.0.0.1:4327`, monitoring, DB-only backups); (3) deploy `main` to `https://fileferry.app` via `deploy/update.sh` (first `P0.4` deploy + routine deploys once local gate passes, without waiting on CI). `v1.0.0` tag/release notes and live Google OAuth / Stripe / R2 secrets stay explicit owner gates. | P0.1, P0.4 |
| Q-6 | **Free vs Pro exact limits on `fileferry.app`:** | **Free (anonymous):** `2 GB`, up to `72 h`, max `10` downloads (`Burn after 1` default). **Pro ($9/mo):** `50 GB`, up to `30 days`, `Unlimited` downloads (until expiry), `250 GB` active storage quota (`owner` role exempt via `FILEFERRY_OWNER_EMAILS`). All limits env-configurable for self-hosters. | P2.2, P3.5, P4.2 |
| Q-7 | **Public support & security contact channel** for `/privacy`, `/terms`, `/support`, and `SECURITY.md`? | **Publish `support@fileferry.app` and `security@fileferry.app` alongside GitHub (`github.com/dunamismax/fileferry/issues`) and Codeberg (`codeberg.org/dunamismax/fileferry/issues`) issue trackers** and GitHub Private Vulnerability Reporting. | P0.1, P3.5 |
| Q-8 | **Codeberg mirror alongside GitHub (`origin`)?** | **Yes — configure `origin` with two push URLs** (GitHub `https://github.com/dunamismax/fileferry.git` + Codeberg `https://codeberg.org/dunamismax/fileferry.git`) so one push updates both. | P0.1, P6.2 |
| Q-9 | **Post-1.0 mobile app identifiers** (iOS Bundle ID / Android Application ID)? | **iOS:** `com.fileferry.app` (team `D9QMP3LP8H`); **Android:** `app.fileferry.android`. | P7.2, P8.1 |

## Phase overview

**Web 1.0 (`v1.0.0`):**

- [ ] **Phase 0 · Foundation, scaffold, visual kit, and live infrastructure.** Repository bootstrap, MIT license, fast path-filtered CI, PostgreSQL 18 + Drizzle schema, custom Node API server skeleton, live `fileferry.app` shell on `ubuntu-vm`, and the Dark + Light tactile vault visual kit (`pnpm art`).
- [ ] **Phase 1 · Zero-knowledge crypto engine and Container v1.** FileFerry Container v1 spec (`docs/crypto.md`), HKDF key hierarchy, 5 MiB STREAM AES-256-GCM in a Web Worker, optional PBKDF2 passphrase, 4-word BIP-39 code, multi-file encrypted manifest & streaming ZIP, zero-RAM streaming downloads (FS Access API + zero-cache Service Worker), canonical test vectors, `/crypto-files.json`, and automated network-tap proofs (`pnpm crypto:check`).
- [ ] **Phase 2 · Transfer engine, storage, and atomic burn-after-download.** Pluggable `LocalDiskBlobStore` + pure-Node SigV4 `S3BlobStore` (R2/S3/MinIO), resumable chunked transfer API, atomic PostgreSQL burn-after-download leases + race proofs (`races.spec.ts`), orphan/expiry reaper, and abuse/rate-limit protection.
- [ ] **Phase 3 · The Svelte 5 web app.** Full-viewport Encrypted Cargo Bay (`/`), resumable parallel upload telemetry, Share Card + QR + split-channel copy + local history, zero-knowledge `/d/[id]` recipient experience (folder tree, single-file & streaming ZIP downloads, safe opt-in preview, tamper/burn states, telemetry sheet), WCAG 2.2 AA accessibility & PWA, and SSR public pages.
- [ ] **Phase 4 · Pro accounts ($9/mo), Stripe billing, dashboard, and CLI.** Optional Sign in with Google OAuth 2.0/OIDC (PKCE, disabled by default for self-hosters), Stripe $9/mo Checkout/Portal/webhooks, Pro zero-knowledge active-transfer dashboard + scoped API keys, and the official `fileferry` CLI sharing Container v1 crypto.
- [ ] **Phase 5 · 60-second MIT/Docker self-hosting and operations hardening.** Turnkey Docker Compose kit (`deploy/docker/`) with prebuilt multi-arch GHCR images and `./doctor.sh`, observability & verified DB-only backup restore drill (excluding blobs), optional R2 production wiring, load benchmarks (`pnpm transfer:load`), security audit, and the single batched owner verification session (`P5.4`).
- [ ] **Phase 6 · Polish, documentation, and 1.0 web release.** Visual craft polish, high-DPI Dark & Light screenshots, refreshed `README.md` / `CHANGELOG.md` / docs / third-party notices, and `v1.0.0` release.

**Post-1.0 (not gating `v1.0.0` — mobile apps come last):**

- [ ] **Phase 7 · After 1.0 · Native iOS and iPadOS app.** Shared Rust `fileferry-core` crate + UniFFI XCFramework passing 100% of `crypto-vectors.json`, Swift 6 / SwiftUI app, iOS Share Extension, background `URLSession` chunked transfers, QR scanner, Universal Links, custom self-hosted server support, and TestFlight / App Store release.
- [ ] **Phase 8 · After 1.0 · Native Android app and beyond.** Kotlin / Jetpack Compose Android app sharing `fileferry-core` via UniFFI/JNI, Android Share Sheet, `WorkManager` background transfers, App Links, plus optional WebRTC P2P direct streaming, Encrypted Dropboxes, and PAKE spoken codes.

---

## Phase 0 · Foundation, scaffold, visual kit, and live infrastructure

**Goal:** Stand up a clean, strictly typed, tested, deployable FileFerry repository, its Dark + Light tactile vault visual kit, and a live `https://fileferry.app` shell on `ubuntu-vm` before writing cryptography or transfer features.

**Exit criteria**
- [ ] Every step `P0.1`–`P0.5` is ticked.
- [ ] CI passes on `main` (typecheck, lint, shellcheck, unit + PG18 DB tests, build, Playwright across Chromium, Firefox, WebKit).
- [ ] `https://fileferry.app` answers `/healthz` with the deployed commit SHA over HTTPS behind zero-access-log Caddy on `ubuntu-vm`.

- [x] **P0.1 · Repository scaffold, MIT license, toolchain pins, and fast path-filtered CI** · Depends on: none
  - [x] Initialize `web/` on the exact pinned toolchain from `AGENTS.md` §14 (Node `26.13.1`, pnpm `12.18.0`, SvelteKit `3.4.0`, Svelte `5.58.1`, `@sveltejs/adapter-node` `6.0.5`, Tailwind CSS `4.3.5`, TypeScript `6.0.3`, Vite `8.3.8`, Vitest `5.1.1`, Playwright `1.65.1`, `@axe-core/playwright` `4.14.1`, Drizzle ORM `0.45.4`, `drizzle-kit` `0.31.11`, `pg` `8.23.1`, `valibot` `1.5.0`, `uqr` `0.1.3`, ESLint, Prettier). Configure `web/pnpm-workspace.yaml` (`saveExact: true`, `engineStrict: true`), `web/.node-version`, and `web/package.json` (`#lib/*` imports).
  - [x] Create `web/vite.config.ts` (strict hash CSP with `script-src 'self'` and zero `'wasm-unsafe-eval'`, `announcerWithoutInlineStyle`, runes mode forced for project files, `assetsInlineLimit` keeping `.js`/`.svg` external, Vitest `unit` + `db` projects), `web/vite.server.config.ts` (zero-`node_modules` `build/start.js`), `web/scripts/check-inline-code.js`, `web/eslint.config.js`, `web/prettier.config.js`, and `web/playwright.config.ts` (6 projects: Chromium, Firefox, WebKit desktop + phone).
  - [x] Build minimal Phase 0 Node entry (`web/server/app.ts`, `index.ts`) serving SvelteKit + `/healthz` + strict security headers (`Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`) and a placeholder `/` shell page; add baseline `web/e2e/site.e2e.ts` checking headers, CSP, immutable asset caching, `/healthz`, zero overflow, and axe WCAG 2.2 AA.
  - [x] Add `LICENSE` (MIT), `licenses/` directory, `.gitignore` (excluding `artifacts/`, `web/build/`, `web/.svelte-kit/`, `.env`, local blob dirs), `CONTRIBUTING.md`, `SECURITY.md`, `docs/roadmap.md`, and `docs/build-history.md` (with marker line).
  - [x] Add `scripts/ci-changes.sh`, `scripts/ci-changes.test.sh`, and `.github/workflows/test.yml` with path-filtered `changes`, `quick` (shellcheck, check, lint, Vitest with `postgres:18`, build), and `e2e` (Chromium/Firefox/WebKit desktop & phone) jobs. Verify `pnpm check && pnpm lint && pnpm test && pnpm build`, `pnpm e2e --project chromium --project chromium-phone`, and `scripts/ci-changes.test.sh` pass locally.
  - Evidence: `5577d69` — `shellcheck -S warning scripts/*.sh`, `scripts/ci-changes.test.sh` (7/7), `pnpm check`, `pnpm lint`, `pnpm test` (3/3), `pnpm build` (CSP check green), `pnpm e2e --project chromium --project chromium-phone` (4/4) all passed.
  - CI: pending

- [x] **P0.2 · PostgreSQL 18, Drizzle schema, migrator bundle, and parallel test-DB cloning** · Depends on: P0.1
  - [x] Build `web/src/lib/server/db/schema.ts`, `pool.ts` (`createPool` logging error codes only), `migrate.ts` (PostgreSQL advisory lock, `drizzle.__drizzle_migrations` tracking matching host contract), `time.ts` (`epochOf`), and per-worker template-cloning test harness (`FILEFERRY_TEST_DATABASE_URL` guard requiring `test` in DB name, `retryRefused` on `DROP DATABASE`, skipping locally when unset and failing in `CI`).
  - [x] Define unqualified core tables (using host `search_path` / `app` schema):
    - `transfers` (`id`, `owner_user_id` nullable, `status` [`uploading|ready|burned|expired`], `auth_hash`, `owner_token_hash`, `encrypted_manifest` bytea, `manifest_iv` bytea, `requires_passphrase` boolean, `failed_auth_attempts` integer, `chunk_size` integer, `chunk_count` integer, `uploaded_chunks` integer, `total_ciphertext_bytes` bigint, `max_downloads` integer nullable, `downloads_used` integer, `storage_backend` [`local|s3`], `storage_prefix`, `uploader_network_hash`, `expires_at`, `created_at`, `completed_at`, `burned_at`) — zero plaintext filename, MIME, note, or key columns.
    - `transfer_chunks` (`transfer_id`, `chunk_index`, `ciphertext_bytes`, `sha256`, `uploaded_at`, PK `(transfer_id, chunk_index)`).
    - `download_leases` (`id`, `transfer_id`, `token_hash`, `expires_at`, `acked_at`, `created_at`).
  - [x] Generate `web/drizzle/0000_initial.sql` (zero `"public".` prefixes), bundle `web/scripts/db-migrate.ts` as `build/migrate.js` via `vite.server.config.ts`, and verify parallel `*.db.spec.ts` runs (migration idempotency, advisory-lock concurrency, `SET ROLE`, constraint checks, `epochOf`, `/healthz` returning `503` when DB is unreachable) and zero-`node_modules` `node build/migrate.js`.
  - Evidence: `27f1c58` — `pnpm check`, `pnpm lint`, `FILEFERRY_TEST_DATABASE_URL=... pnpm test` (18/18 incl. parallel `migrate.db.spec.ts` & `schema.db.spec.ts`), `pnpm build` (`build/migrate.js`), standalone zero-`node_modules` `node migrate.js` apply + idempotency verified, and `pnpm e2e e2e/site.e2e.ts --project chromium --project chromium-phone` (6/6 incl. `/healthz` 503 on unreachable DB).
  - CI: pending

- [x] **P0.3 · Custom Node API server, protocol v1 skeleton, rate limiting, and candidate mode** · Depends on: P0.2
  - [x] Build `web/src/lib/server/network.ts` (`networkOf`: IPv4 address + IPv6 `/64` prefix, trusting `X-Forwarded-For` strictly from loopback peers, keyed SHA-256 hashing so raw IPs never enter limiters or logs) and `web/src/lib/server/api/` (`limits.ts` with delete-before-set map pruning, `origin.ts`, `validate.ts` with `valibot`, `site.ts`, `runtime.ts`, `protocol.ts`).
  - [x] Define `web/src/lib/protocol-v1.ts` (starting with `GET /api/config` DTOs and error envelope, compile-time checked against `server/api/protocol.ts`) and create `docs/protocol.md`.
  - [x] Wire `web/server/api.ts` ahead of SvelteKit in `web/server/app.ts`: `GET /api/config` (protocol version, active free/pro limits, accounts/billing enabled flags, storage direct-upload capability), `GET /healthz` (cached 2 s probe returning `revision`, `database`, `storage`), `GET /crypto-files.json` (served when built), `GET /.well-known/apple-app-site-association` & `/.well-known/assetlinks.json` (when configured for post-1.0 apps), `64 KiB` default JSON body cap, strict `originAllowed()` on unsafe browser methods, and `FILEFERRY_CANDIDATE=1` read-only mode (no reaper, no mutations, no secret creation).
  - [x] Verify `/api/config`, origin refusal (`403`), rate limiter eviction/IPv6 `/64` behavior, candidate mode, and `/healthz` caching with Vitest and Playwright against `node build/start.js`.
  - Evidence: `c2f01a1` — full local gate passed: `shellcheck -S warning scripts/*.sh`, `scripts/ci-changes.test.sh` (7/7), `pnpm check`, `pnpm lint`, `FILEFERRY_TEST_DATABASE_URL=... pnpm test` (9 files / 33 tests incl. parallel PG18 DB tests), `pnpm build` (CSP check green), and `pnpm e2e --project chromium --project chromium-phone` (10/10 across `site.e2e.ts` & `api.e2e.ts`).
  - CI: pending

- [ ] **P0.4 · Live `fileferry.app` hosting on `ubuntu-vm`** · Depends on: P0.3 · *Owner gate cleared 2026-12-03 (`D-14`, `Q-1`, `Q-5`): port `127.0.0.1:4327` (verify free with `ss -tlnp`), standing approval for host administration & deploys.*
  - [ ] Author `deploy/setup-database.sh` (4 least-privilege PG18 roles: `fileferry_owner`, `fileferry_migration`, `fileferry_web`, `fileferry_test`, root-only `0600` env files in `/etc/web-apps/fileferry/`, site secret in `/var/lib/fileferry/secret`, blob dir `/var/lib/fileferry/blobs` `0700`), `deploy/fileferry-web.service` (systemd sandbox with `DynamicUser=yes`, `LoadCredential=secret`, `ReadWritePaths=/var/lib/fileferry/blobs`, `PORT=4327`), `deploy/fileferry.app.caddy` (`www.fileferry.app` 301 -> `fileferry.app`, zero access log, never setting CSP on pages/assets, `64KB` default JSON body cap + `10MB` chunk upload route with `flush_interval -1`, rate-limit zones), `deploy/update.sh` (fix-forward pipeline with `with-deploy-lock`, candidate check on `4400-4499`, `caddy-apply`, release pruning), `deploy/smoke.sh`, and `deploy/ci-status.mjs`. Pass `shellcheck -S warning` on all scripts.
  - [ ] Verify `127.0.0.1:4327` is free on `ubuntu-vm` (`ss -tlnp`), validate Caddy/systemd configs (`caddy-apply --check`, `systemd-analyze verify`), and provision `fileferry` & `fileferry_test` databases via `deploy/setup-database.sh`. Confirm existing sites (`hollerkey.com`, `feltprep.com`, `cfromthegroundup.com`, `rivermindpoker.com`, `fieldcadence.app`) remain healthy.
  - [ ] Deploy Phase 0 shell to `https://fileferry.app` via `deploy/update.sh`, add `web/playwright.live.config.ts` and `web/e2e/site.live.ts` (`pnpm e2e:live`), and verify HTTPS, HSTS, `www.fileferry.app` 301, 304 CSP preservation, `/healthz` matching commit SHA, `deploy/smoke.sh`, and `pnpm e2e:live`.

- [ ] **P0.5 · Tactile Vault visual design kit (Dark + Light) and `pnpm art` generator** · Depends on: P0.1
  - [ ] Write `docs/design.md` defining FileFerry's Dark (default) + Light maritime-vault aesthetic: obsidian/slate cargo hull surfaces, maritime teal/cyan verified-E2EE accents, warm amber burn/expiry badges, crimson destructive/tamper states, monospaced transfer telemetry, zero-layout-shift rules, and WCAG 2.2 AA contrast targets in both themes.
  - [ ] Build `web/src/styles/theme.css` (explicitly redeclaring `--breakpoint-sm`/`-md`/`-lg` after `--*: initial` + `[data-theme='dark']` and `[data-theme='light']` custom properties exposed through `@theme inline`), `kit.css` (vault cards, drop bay states, tactile buttons, status tags, progress bar segments, monospaced LCD readouts, fields), `sprites.css`, and `contrast.ts`; add pre-paint theme bootstrap in `app.html` (hash-whitelisted by SvelteKit CSP).
  - [ ] Build deterministic `web/scripts/art/` (`palette.js`, `ui.js`, `icons.js`, `png.js`) generating original FileFerry SVG glyphs (vault lock, cargo ferry mark, upload/download arrows, burn flame, folder, file types, QR, key, shield, copy, check, warning, sun/moon), favicons, Apple touch icon, and PWA 192/512/maskable icons via `pnpm art`.
  - [ ] Add unlinked `noindex` `/style` preview page (showing Dark and Light kits side-by-side / toggleable), `theme.spec.ts` (asserting WCAG 2.2 AA contrast for every pair in both themes, explicit breakpoints present, zero infinite `transform` animations), `art.spec.ts` (drift & safe-zone checks), and `web/playwright.visual.config.ts` + `e2e/visual/scenes.visual.ts` + `scripts/visual-compare.ts` (`pnpm visual`). Verify in Chromium, Firefox, WebKit.

---

## Phase 1 · Zero-knowledge crypto engine and Container v1

**Goal:** Design, implement, and mathematically verify FileFerry Container v1 in pure WebCrypto TypeScript (`web/src/lib/crypto/`) so zero plaintext or key material can ever reach the server, huge multi-gigabyte files stream in `O(1)` memory across all three browser engines, and canonical test vectors guarantee future CLI/iOS/Android interoperability.

**Exit criteria**
- [ ] Every step `P1.1`–`P1.5` is ticked.
- [ ] `pnpm crypto:check` passes in Chromium, Firefox, and WebKit (vectors, zero-knowledge network tap proof, tamper/reorder/truncation refusals, FS Access + Service Worker streaming downloads).
- [ ] `/crypto-files.json` publishes verified SHA-256 hashes of every serving JS/CSS/SW file.

- [ ] **P1.1 · Container v1 specification, HKDF key hierarchy, BIP-39 code, and canonical test vectors** · Depends on: P0.1
  - [ ] Write `docs/crypto.md` specifying FileFerry Container v1 in full: threat model (including explicit non-goals), 256-bit `#k=<base64url>` secret generation, HKDF-SHA-256 key schedule (`K_meta`, `K_data`, `noncePrefix`, `K_auth`, 4-word BIP-39 `verify` code), PBKDF2-SHA-256 (600,000 iterations) optional passphrase mixing, 5 MiB STREAM AEAD chunk format (nonce XOR + AAD binding `transferId`, `chunkIndex`, `isFinal`), encrypted manifest schema, filename sanitization rules, and `K_auth` download authorization.
  - [ ] Implement `web/src/lib/crypto/constants.ts`, `base64url.ts`, `hkdf.ts`, `passphrase.ts`, `verify-code.ts`, and `words.json` (BIP-39 English 2048-word list, with notice in `licenses/bip39-wordlist.txt`). Ensure zero Svelte/DOM/Node-only imports so modules run in browsers, Workers, Node, and CLI.
  - [ ] Write `web/scripts/crypto-vectors.ts` generating deterministic `web/src/lib/crypto/crypto-vectors.json` covering: empty file (0 bytes), 1-byte file, exact 5 MiB boundary, multi-chunk (2+ chunks + tail), multi-file folder bundle, passphrase-protected transfer, 4-word safety code, and negative vectors (1-bit ciphertext flip, swapped chunks, truncated final chunk, extra trailing chunk, wrong `transferId`, wrong passphrase). Verify 100% pass in Vitest.

- [ ] **P1.2 · Streaming chunked AES-256-GCM engine and Web Worker offload** · Depends on: P1.1
  - [ ] Implement `web/src/lib/crypto/stream.ts`: `encryptChunk()`, `decryptChunk()`, `encryptManifest()`, `decryptManifest()`, non-extractable `CryptoKey` import with immediate raw-buffer zeroization (`fill(0)`), strict `isFinal` validation, and zero plaintext fallback (`canEncrypt()` check).
  - [ ] Implement `web/src/lib/crypto/crypto.worker.ts` and a clean Promise/Transferable worker client (`worker-client.ts`) that offloads chunk encryption/decryption and 600,000-iteration PBKDF2 passphrase derivation off the UI thread using transferable `ArrayBuffer`s (zero-copy handoff) so 60 fps UI animations and cancel buttons never stutter even on mobile devices.
  - [ ] Verify unit tests for chunk boundaries, streaming memory ceiling (multi-chunk synthetic stream), every negative tamper/reorder/truncation/transplant case, and worker fallback/cancellation.

- [ ] **P1.3 · Multi-file & folder encrypted manifest, path sanitization, and streaming client-side ZIP** · Depends on: P1.2
  - [ ] Implement `web/src/lib/crypto/manifest.ts`: builds and parses the v1 encrypted JSON manifest (`{ version: 1, chunkSize, totalSize, totalChunks, createdAt, note?, files: [{ path, size, mime, byteOffset, sha256 }] }`), computes per-file and bundle streaming SHA-256 digests, and enforces strict path sanitization (`sanitizeRelativePath` blocking `..`, leading `/`, null bytes, Windows drive letters, RTL override chars, reserved names, and duplicate collisions).
  - [ ] Implement `web/src/lib/crypto/range.ts`: given a single file's `{ byteOffset, size }`, computes the exact encrypted chunk range (`[startChunk..endChunk]`) and byte slice needed to decrypt and download that individual file from a multi-file bundle without decrypting unrelated files.
  - [ ] Implement `web/src/lib/crypto/zip-stream.ts`: pure TypeScript streaming store-mode ZIP64-capable generator (`ReadableStream<Uint8Array>`) that packs decrypted file streams on the fly with CRC-32 and `O(1)` memory (zero buffering of whole archives in RAM; store mode avoids double-compression waste and maximizes throughput on already-compressed media/archives). Verify extracted ZIPs with Node/system `unzip` across single files, nested folders, Unicode filenames, and empty files.

- [ ] **P1.4 · Zero-RAM streaming downloads (File System Access API + Zero-Cache Streaming Service Worker)** · Depends on: P1.3
  - [ ] Build `web/src/service-worker/` (with its own `tsconfig.json` typechecked by `pnpm check`): handles two things only — (1) `/_ff-stream/<token>` streaming download responses fed via `MessageChannel` (`ReadableStream` with pull backpressure, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, RFC 5987 `Content-Disposition: attachment`, aborting cleanly on auth error or client cancel, writing **zero bytes** to CacheStorage or IndexedDB); and (2) caching only the static `/offline` fallback page and its CSS/art when offline (never caching `/d/*` or `/api/*`).
  - [ ] Build `web/src/lib/transfer/save-stream.ts` implementing the 3-tier streaming sink: (1) Chromium `showSaveFilePicker()` -> `FileSystemWritableFileStream`; (2) Service Worker `/_ff-stream/` streaming download for Firefox, Safari, and when picker is declined/unavailable; (3) direct Blob download fallback for small files (`<= 64 MiB`) if Service Worker is unavailable (e.g., private browsing restrictions).
  - [ ] Verify that auth failure on chunk N aborts the stream and alerts the user without silently saving a truncated file.

- [ ] **P1.5 · Cryptographic network-tap proof (`pnpm crypto:check`) and `/crypto-files.json`** · Depends on: P1.4, P0.3
  - [ ] Build `web/scripts/crypto-files.js` (invoked by `pnpm build`) generating `build/crypto-files.json` with SHA-256 hashes of every JS, CSS, and Service Worker file emitted into the client build, served at `GET /crypto-files.json` with `cache-control: no-store` and verified by unit/e2e tests.
  - [ ] Add `web/playwright.crypto.config.ts` and `web/e2e/crypto/` (`pnpm crypto:check`) running across Chromium, Firefox, and WebKit:
    - Runs 100% of `crypto-vectors.json` inside each real browser engine;
    - Performs a full end-to-end encrypted upload + download while a network interceptor asserts `#k=`, optional passphrase, plaintext filename, MIME type, folder path, sender note, and plaintext file bytes NEVER appear in any URL, header, body, console output, or server log;
    - Verifies Service Worker CacheStorage and IndexedDB contain zero transfer data after streaming download;
    - Injects a 1-bit flip, chunk swap, and final-chunk truncation at the proxy and proves decryption rejects every single one cleanly.
  - [ ] Wire `crypto` job into `.github/workflows/test.yml` and `scripts/ci-changes.sh` (+ test case in `scripts/ci-changes.test.sh`).

---

## Phase 2 · Transfer engine, storage, and atomic burn-after-download

**Goal:** Build the authoritative server-side transfer lifecycle, pluggable local-disk and pure-Node SigV4 S3/R2 storage backends, atomic burn-after-download leases proven under high concurrency, orphan/expiry reaping, and multi-layer abuse protection.

**Exit criteria**
- [ ] Every step `P2.1`–`P2.4` is ticked.
- [ ] `races.spec.ts` passes under randomized concurrency proving zero double-downloads on burn-after-1 links.
- [ ] Both `LocalDiskBlobStore` and `S3BlobStore` (against mock/local S3 endpoint) pass full upload -> range/chunk download -> immediate delete verification.

- [ ] **P2.1 · Pluggable `BlobStore` (`LocalDiskBlobStore` + pure-Node SigV4 `S3BlobStore`)** · Depends on: P0.3
  - [ ] Define `BlobStore` interface (`web/src/lib/server/storage/blob-store.ts`): `putChunk`, `getChunkStream`, `deleteTransfer`, `presignUploadChunk?`, `presignDownloadChunk?`, `healthCheck`, and `mode` (`proxy | direct`).
  - [ ] Implement `LocalDiskBlobStore` (`local-disk.ts`): stores chunks at `<root>/<prefix>/<transferId>/<index>.bin`, writes via temp file + atomic `rename`, enforces exact byte-length bounds and strict path validation (zero path traversal), streams reads with backpressure (`fs.createReadStream`), removes all chunk files and empty parent dirs on `deleteTransfer`, and verifies writability in `healthCheck`.
  - [ ] Implement `S3BlobStore` (`s3-sigv4.ts`): pure `node:crypto` AWS Signature Version 4 (zero AWS SDK bloat) compatible with Cloudflare R2, AWS S3, Backblaze B2, and MinIO; supports both presigned PUT/GET URLs (for direct browser-to-bucket 5 MiB chunk streaming!) and server-side batch deletion (`DeleteObjects`). Wire dynamic `connect-src` addition of `STORAGE_PUBLIC_ORIGIN` in `hooks.server.ts` ONLY when direct S3 mode is enabled.
  - [ ] Verify both implementations with unit & integration tests (including SigV4 canonical test vectors, partial-write cleanup, missing-chunk 404, and full mock S3 server round-trip).

- [ ] **P2.2 · Resumable chunked transfer API (`protocol-v1.ts` + `transfers/service.ts`)** · Depends on: P2.1, P0.2
  - [ ] Add transfer lifecycle endpoints in `web/server/api.ts`, `web/src/lib/protocol-v1.ts`, `web/src/lib/server/api/protocol.ts`, and `docs/protocol.md`:
    - `POST /api/transfers` — validates tier limits (size, chunkCount, retention, maxDownloads), creates `uploading` transfer row with 128-bit base62/base64url `transferId`, stores `authHash` (`SHA-256("fileferry-v1-auth-hash:" || K_auth)`), generates 256-bit `ownerToken` (returning raw token once, storing `ownerTokenHash`), and returns upload mode (`proxy` or presigned chunk URLs).
    - `PUT /api/transfers/:id/chunks/:index` (proxy mode) and `POST /api/transfers/:id/chunks/:index/confirm` (direct S3 mode) — requires valid `X-FileFerry-Owner`, enforces `<= 5 MiB + 16 B` ciphertext size and chunk index bounds, idempotent for safe retries/resume, records row in `transfer_chunks`.
    - `GET /api/transfers/:id/status` (owner-authenticated) — returns uploaded chunk indices for resumable upload recovery after network drop.
    - `POST /api/transfers/:id/complete` — requires valid `X-FileFerry-Owner`, verifies all `0..chunkCount-1` chunks exist, stores `encryptedManifest` + `manifestIv`, atomically transitions status to `ready`.
    - `GET /api/transfers/:id/meta` — requires `X-FileFerry-Auth` (`K_auth`, constant-time verified against `auth_hash`; increments `failed_auth_attempts` and locks/burns after 10 failures), returns encrypted manifest, `chunkCount`, `totalCiphertextBytes`, `downloadsRemaining`, `expiresAt`, `requiresPassphrase` — NEVER increments `downloads_used`.
    - `DELETE /api/transfers/:id` — requires `X-FileFerry-Owner` (or authenticated Pro owner in Phase 4), immediately marks `burned`, invalidates active leases, and deletes ciphertext blobs from `BlobStore`.
  - [ ] Verify full upload, resume-after-partial-upload, auth refusal, 10-failure lockout, and owner early burn in `*.db.spec.ts` and Playwright API tests.

- [ ] **P2.3 · Atomic burn-after-download leases, concurrency race proofs, and background reaper** · Depends on: P2.2
  - [ ] Implement `POST /api/transfers/:id/claim`: verifies `X-FileFerry-Auth`, atomically executes `UPDATE transfers SET downloads_used = downloads_used + 1 WHERE id = $1 AND status = 'ready' AND expires_at > now() AND (max_downloads IS NULL OR downloads_used < max_downloads) RETURNING ...`, inserts a signed time-bounded `download_leases` row (15 min minimum, scaling cleanly up to 2 h for multi-GB transfers), and returns the lease token (plus presigned chunk GET URLs in direct S3 mode).
  - [ ] Implement `GET /api/transfers/:id/chunks/:index` (proxy mode): validates signed `X-FileFerry-Lease` (not expired, not acked, transfer not manually burned), streams ciphertext chunk with `Cache-Control: no-store`.
  - [ ] Implement `POST /api/transfers/:id/ack`: marks lease acked; if `downloads_used >= max_downloads` and zero un-acked active leases remain, transitions transfer to `burned` and deletes all blobs immediately.
  - [ ] Build `web/src/lib/server/transfers/reaper.ts` (disabled in `FILEFERRY_CANDIDATE=1`!): runs on startup and every 60 s to purge expired transfers, burned transfers with elapsed leases, and abandoned `uploading` transfers older than 24 h, verifying blobs are removed from `BlobStore`.
  - [ ] Write `web/src/lib/server/transfers/races.spec.ts` proving under 20 concurrent `claim` calls on a burn-after-1 transfer that **exactly 1** succeeds and 19 receive `410 Gone`, and concurrent `DELETE` (burn) during an active lease immediately invalidates subsequent chunk reads.

- [ ] **P2.4 · Per-network rate limits, anonymous quotas, and leak-free `/d/*` metadata** · Depends on: P2.3
  - [ ] Enforce layered rate limits keyed by `networkOf` (IPv4 + IPv6 `/64` keyed hash) for transfer creation, chunk uploads, `K_auth` checks, and `claim` calls; enforce anonymous daily transfer count & active-byte quotas (configurable via env, generous for real users, stopping storage-fill abuse).
  - [ ] Add server-side head writer (`serverHead`) for `/d/[id]` returning `X-Robots-Tag: noindex`, `<meta name="robots" content="noindex">`, `Referrer-Policy: no-referrer`, and generic leak-free OpenGraph tags ("Encrypted file via FileFerry — End-to-end encrypted transfer") regardless of whether the ID exists or is burned (zero oracle!).
  - [ ] Verify rate limits, quota enforcement, zero existence oracle on `/d/<random>`, and zero burn on social/bot HEAD/GET requests to `/d/[id]` in Vitest and Playwright.

---

## Phase 3 · The Svelte 5 web app

**Goal:** Build the best-in-class, zero-clutter, lightning-fast Svelte 5 web experience for `fileferry.app` — from instant full-window drag-and-drop encryption to zero-RAM streaming decryption, WCAG 2.2 AA accessibility in Dark & Light themes, PWA installability, and verifiable SSR public pages.

**Exit criteria**
- [ ] Every step `P3.1`–`P3.5` is ticked.
- [ ] Full upload -> share -> burn-after-download -> verify-burned E2E flows pass across Chromium, Firefox, and WebKit (desktop + phone).
- [ ] Zero `@axe-core/playwright` WCAG 2.2 AA violations across every route and modal in both Dark and Light themes.

- [ ] **P3.1 · Instant Encrypted Cargo Bay (`/`) and resumable parallel upload telemetry** · Depends on: P0.5, P1.3, P2.4
  - [ ] Build `/` (`web/src/routes/+page.svelte`) putting the tactile **Encrypted Cargo Bay** immediately above the fold: full-window drag-and-drop overlay, file picker, folder picker (`webkitdirectory` + recursive `webkitGetAsEntry` traversal preserving relative paths), clipboard paste (`Ctrl/Cmd+V`), and file list review (add/remove files, total size check against tier limit, optional encrypted sender note).
  - [ ] Build clean policy controls right inside the Cargo Bay: **Expires in** (`1h`, `24h` default, `72h`; Pro options `7d`, `14d`, `30d` visibly labeled), **Downloads** (`Burn after 1` default, `3`, `5`, `10`; Pro `Unlimited`), and optional **Passphrase** toggle (with show/hide and strength indicator).
  - [ ] Build `web/src/lib/transfer/uploader.svelte.ts` (Svelte 5 runes): generates 256-bit `K_master`, encrypts 5 MiB chunks via Web Worker, uploads 3–4 chunks in parallel with automatic exponential backoff retry on transient errors, supports **Pause / Resume** and **Cancel** (calling `DELETE` to clean partial uploads), and displays live monospaced telemetry (percentage, MB/s speed, ETA, `chunk X / Y`, `AES-256-GCM` lock status).
  - [ ] Verify single-file, multi-file, folder, passphrase-locked, pause/resume, cancel, and size-limit error flows in Playwright (desktop + phone).

- [ ] **P3.2 · Share Card, split-channel copy, on-device QR, Burn Now, and local history** · Depends on: P3.1
  - [ ] Build the post-upload **Share Card**:
    - One-click **Copy Link** (`https://fileferry.app/d/<id>#k=<secret>`), Web Share API button where supported;
    - **Split-channel toggle:** copy URL without `#k=` separately from the decryption key (for sending link by email and key by SMS/Signal);
    - **On-device QR Code SVG** rendered with `uqr` (strictly client-side, toggling `#k=` inclusion cleanly);
    - **4-word BIP-39 Verification Fingerprint** with one-sentence explanation;
    - **Burn Now** destructive action (with confirmation) calling `DELETE /api/transfers/:id` with `ownerToken` and immediately updating status to burned;
    - **Send Another** button resetting cleanly to the Cargo Bay.
  - [ ] Build a collapsible **Recent Transfers (This Browser)** drawer stored solely in `localStorage` (stores `transferId`, `ownerToken`, expiry timestamp, download cap, and optional local-only display label — NEVER stores `#k=` unless user explicitly copies/bookmarks it, or keeps `#k=` clear with a visible notice; includes one-click **Burn Now** and **Clear Local History**). Verify in Playwright that nothing in local history is sent to the server.

- [ ] **P3.3 · Zero-Knowledge Recipient Experience (`/d/[id]`)** · Depends on: P1.4, P2.4, P3.1
  - [ ] Build `/d/[id]` (`web/src/routes/d/[id]/+page.svelte`) and `web/src/lib/transfer/downloader.svelte.ts`:
    - Reads `#k=` solely from `window.location.hash` (never sent in HTTP); if `#k=` is missing (e.g., stripped by a mail client), displays a clean **Paste Decryption Key** input;
    - If `requiresPassphrase` is set (or initial `K_auth` indicates passphrase needed), displays a focused passphrase prompt with remaining-attempts warning;
    - Fetches encrypted manifest (`GET /meta`), decrypts locally via Web Worker, and displays: decrypted filename(s) & collapsible folder tree, total size, optional decrypted sender note, live expiry countdown, remaining downloads badge (warm amber **"Burns after this download"** when 1 left), and a tappable **Encrypted · AES-256-GCM** badge opening a **Verification & Telemetry Sheet** (4-word BIP-39 code, cipher suite, chunk count, transfer size, storage mode);
    - Primary **Decrypt & Download** button (single file streams directly via FS Access API / Streaming SW / Blob fallback; multi-file defaults to **Download All (ZIP)** streaming client-side ZIP + per-file **Download** buttons using random-access chunk range decryption!);
    - Optional **Preview** button for safe small (`<= 16 MiB`) images and plain text, strictly opt-in behind an explicit click and rendered safely (no untrusted HTML/SVG execution — SVG rendered as `<img>` only or download-only, zero active content!);
    - Crisp empty/error states for: **Already Burned**, **Expired**, **Not Found**, **Wrong Key / Passphrase**, **Tampered / Corrupted Ciphertext**, and **Network Dropped (Retry)**.
  - [ ] Verify every state and download path (single file, multi-file ZIP, individual file from bundle, passphrase, missing `#k=`, burn-after-1 second visitor sees Burned, tampered chunk alert) across Chromium, Firefox, and WebKit.

- [ ] **P3.4 · Keyboard control, WCAG 2.2 AA accessibility (Dark & Light), PWA, and responsive polish** · Depends on: P3.2, P3.3
  - [ ] Add full keyboard navigation, focus restoration on sheets/dialogs (`Escape` closes and returns focus), polite ARIA live regions announcing upload/download milestones (`Encrypting`, `Uploading`, `Ready`, `Decrypting`, `Download complete`, `Burned`), and a persistent **Dark / Light theme** switcher in the header.
  - [ ] Add `manifest.webmanifest`, installable PWA icons from `pnpm art`, and `/offline` fallback route served by the Service Worker when offline.
  - [ ] Add `web/e2e/a11y.e2e.ts` running `@axe-core/playwright` (WCAG 2.2 AA) across every route (`/`, `/d/[id]` states, `/style`, public pages) in **both Dark and Light themes** at desktop (`1280x800`) and phone (`390x844`) viewports, asserting zero horizontal overflow and zero layout shift during active upload/download progress updates.

- [ ] **P3.5 · Public SSR pages, verifiable `/crypto-files.json` explainer, and `policies.spec.ts`** · Depends on: P3.4
  - [ ] Create `web/src/lib/site/pages.ts` (titles, descriptions, canonical URLs, social cards) and `web/src/lib/site/policies.ts` (tier limits, retention windows, backup exclusion promise, cipher suite constants — verified against server config by `policies.spec.ts` so docs never drift from code!).
  - [ ] Build `ssr = true` public pages sharing one clean `PublicPage.svelte` layout (readable with JS disabled):
    - `/how-it-works` — visual walkthrough of `#k=` zero-knowledge encryption, 5 MiB STREAM chunks, and atomic burn-after-download;
    - `/security` — threat model, cipher suite, interactive/readable `/crypto-files.json` bundle integrity explainer, and link to `SECURITY.md`;
    - `/pricing` — transparent Free vs $9/mo Pro vs MIT Self-Host comparison (hiding Stripe CTA cleanly when billing is disabled on self-hosted instances!);
    - `/self-host` — 60-second Docker Compose quickstart, `./doctor.sh`, and S3/R2 notes;
    - `/privacy` — plain-English zero-tracking policy accurately describing PostgreSQL backup retention and strict blob backup exclusion;
    - `/terms` — plain-English terms + MIT license summary;
    - `/support` — `support@fileferry.app`, `security@fileferry.app`, GitHub & Codeberg issues, and GitHub Private Vulnerability Reporting (`Q-7`);
    - `/sitemap.xml` and `/robots.txt` (disallowing `/d/`, `/api/`, `/dashboard`, `/style`).
  - [ ] Verify every SSR route works with JavaScript disabled in Playwright, passes axe in both themes, and passes `policies.spec.ts`.

---

## Phase 4 · Pro accounts ($9/mo), Stripe billing, dashboard, and CLI

**Goal:** Add strictly optional Sign in with Google accounts (modeled on FeltPrep's Google OAuth 2.0 / OIDC PKCE pattern), $9/mo Stripe Pro subscriptions unlocking 50 GB transfers and 30-day retention, a zero-knowledge cross-device active-transfer dashboard, scoped API keys, and the official `fileferry` CLI — while keeping self-hosted deployments 100% functional with zero OAuth or Stripe configuration.

**Exit criteria**
- [ ] Every step `P4.1`–`P4.4` is ticked.
- [ ] `startup.e2e.ts` proves the server boots cleanly with Google OAuth/Stripe completely off (`selfhost` mode), fails loudly on any partial env set, and works end-to-end when fully configured.
- [ ] `fileferry` CLI uploads and downloads interoperate byte-for-byte with the web browser in both directions.

- [ ] **P4.1 · Optional Sign in with Google (OAuth 2.0 / OIDC PKCE) and account export/deletion** · Depends on: P0.3, P2.2 · **Owner gate (production only):** live Google OAuth Client ID/Secret on `ubuntu-vm` (`Q-4`; local development & CI tests run completely via mocked OIDC/JWKS server)
  - [ ] Add Drizzle migration (`0001_accounts.sql`) for `users` (`id`, `email` unique lowercase, `display_name`, `role` [`user|owner`], `created_at`), `oauth_identities` (`id`, `user_id`, `provider` CHECK `provider = 'google'`, `provider_subject`, `created_at`, unique `(provider, provider_subject)`), `sessions` (`id`, `user_id`, `token_hash` unique, `expires_at`, `created_at`), `subscriptions` (`user_id` PK, `stripe_customer_id`, `stripe_subscription_id`, `stripe_price_id`, `plan` [`free|pro`], `status`, `current_period_end`, `cancel_at_period_end`, `updated_at`), `stripe_webhook_events` (`event_id` PK, `event_type`, `received_at`), and `api_keys` (`id`, `user_id`, `name`, `key_prefix`, `key_hash`, `last_used_at`, `revoked_at`, `created_at`). Add nullable `owner_user_id` FK on `transfers`.
  - [ ] Implement `web/src/lib/server/auth/` modeled directly on FeltPrep (`feltprep/server/src/auth.rs` & `routes/auth.rs`):
    - `GET /api/auth/me` (mode, authenticated, `isOwner`, `plan`, user, subscription, storage usage);
    - `POST /api/auth/logout` (revokes hashed `ff_session` token in DB and clears cookie);
    - `GET /api/auth/google/start` (generates `state`, `nonce`, PKCE `S256` `code_verifier`/`code_challenge`, signs 600 s `ff_oauth` HMAC cookie scoped to `/api/auth/google`, validates safe `next` path, redirects to Google with `scope=openid email profile` & `prompt=select_account`);
    - `GET /api/auth/google/callback` (verifies signed `ff_oauth` cookie + `state`, exchanges code + PKCE `code_verifier`, verifies Google JWKS-signed `id_token` via pinned `jose` + `nonce` + `email_verified === true`, creates/links `users` + `oauth_identities`, promotes emails listed in `FILEFERRY_OWNER_EMAILS` to `owner` role, stores `SHA-256("fileferry:session:v1:" || token)` in `sessions`, sets `ff_session` `HttpOnly; SameSite=Lax; Secure` cookie, clears `ff_oauth`).
    - Strict startup validation: `FILEFERRY_MODE=selfhost` or all `GOOGLE_OAUTH_*` unset -> accounts cleanly off; partial set -> process exits non-zero before listening (`startup.e2e.ts`).
  - [ ] Build `/account` UI (Sign in with Google button, current plan & owner badge, export all stored account rows minus secret hashes — verified by `account-export.spec.ts` comparing against schema columns — and **Delete Account** immediately revoking sessions/API keys, scrubbing user rows, and burning active transfers owned by the user).
  - [ ] Verify all anonymous flows work unchanged with accounts OFF, and full Google OAuth PKCE flow (against local mock OIDC + JWKS test server) + export + delete works with accounts ON.

- [ ] **P4.2 · Stripe $9/mo Pro billing (Checkout, Billing Portal, signed webhooks, `set-stripe-keys.sh`)** · Depends on: P4.1 · **Owner gate (production only):** live `STRIPE_*` keys & webhook secret on `ubuntu-vm` (`Q-3`; local development & CI tests run completely via mocked/signed webhook suite)
  - [ ] Build `web/src/lib/server/billing/stripe.ts` (minimal direct HTTPS calls to Stripe REST API; verify `Stripe-Signature` HMAC-SHA256 against **exact raw request bytes** in `web/server/api.ts` before JSON parsing; constant-time signature comparison + 5 min timestamp tolerance + idempotent deduplication via `stripe_webhook_events`).
  - [ ] Implement endpoints: `POST /api/billing/checkout` (creates/reuses Stripe Customer, returns Checkout Session URL for $9/mo Pro), `POST /api/billing/portal` (returns Stripe Customer Portal URL to manage/cancel), and `POST /api/billing/webhook` (idempotently handles `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.payment_failed`). Enforce strict startup validation: all `STRIPE_*` vars unset -> billing cleanly off; partial set -> fails fast at startup.
  - [ ] Add `deploy/set-stripe-keys.sh` (and `deploy/set-google-oauth.sh`) modeled on FeltPrep's `deploy/set-stripe-keys.sh` so the owner can securely inject/rotate/remove live Stripe and Google OAuth credentials in `/etc/web-apps/fileferry/web.env` over SSH via hidden prompt under `with-deploy-lock` (zero secrets on command lines or in git).
  - [ ] Wire live Free vs Pro limit enforcement in `transfers/service.ts` (`Q-6`): Free/anonymous (`2 GB`, `72 h`, max `10` downloads); Pro (`50 GB`, `30 d`, `Unlimited` downloads, `250 GB` active storage quota; `owner` role exempt); self-host with billing off uses operator-configured env limits (`FILEFERRY_MAX_BYTES`, `FILEFERRY_MAX_TTL_SECONDS`, etc.).
  - [ ] Verify signed webhook replay/tamper rejection, idempotent state transitions, upgrade/downgrade/cancel limit enforcement, and `/pricing` + `/account` billing UI in Vitest and Playwright.

- [ ] **P4.3 · Zero-Knowledge Pro Dashboard (`/dashboard`) and scoped API keys** · Depends on: P4.2, P3.2
  - [ ] Build `/dashboard` for signed-in users: displays active & recently expired/burned transfers owned by the user (opaque `transferId` prefix, ciphertext size, downloads used / max, live expiry countdown, status badge, and instant **Burn Now** button across devices — strictly zero-knowledge: server has zero filenames or `#k=`), plus Pro storage quota bar (`used / 250 GB`).
  - [ ] Implement API key management (`POST /api/keys` returning `ff_live_<random>` once, `GET /api/keys`, `DELETE /api/keys/:id` revoking immediately) restricted to active Pro accounts (or any user/operator on self-hosted instances where billing is off). Wire `Authorization: Bearer ff_live_...` authentication in `web/server/api.ts`.
  - [ ] Verify cross-device early burn, quota calculation, API key creation/auth/revocation, and axe WCAG 2.2 AA in both themes.

- [ ] **P4.4 · Official `fileferry` CLI (`cli/`)** · Depends on: P4.3, P1.3
  - [ ] Build `cli/` (strict TypeScript on Node 26 sharing `web/src/lib/crypto/` Container v1 engine and `web/src/lib/protocol-v1.ts` DTOs):
    - `fileferry send <files/dirs...> [--expires 24h] [--downloads 1] [--passphrase] [--note "..."] [--server https://...] [--token ...]` — streams 5 MiB encrypted chunks with terminal progress bar and prints the `#k=` share link + 4-word verification code;
    - `fileferry receive <url#k=...> [--out <dir>] [--passphrase]` — verifies `K_auth`, prints decrypted file list & 4-word code, streams decrypted files to disk with strict path sanitization, and sends `ack`;
    - `fileferry burn <transferId> [--owner-token ... | --token ...]` — immediately destroys a transfer.
  - [ ] Verify full cross-interop in automated CI tests (`cli` job in `.github/workflows/test.yml`): CLI encrypts/uploads -> Playwright browser downloads & decrypts byte-for-byte; Playwright browser encrypts/uploads -> CLI downloads & decrypts byte-for-byte (both single file and multi-file folder + passphrase).

---

## Phase 5 · 60-second MIT/Docker self-hosting and operations hardening

**Goal:** Deliver a genuinely 60-second, zero-compilation Docker Compose self-hosting experience with prebuilt multi-arch images and `./doctor.sh`, harden production `fileferry.app` observability, backup isolation, and optional R2 storage, prove throughput & security under audit, and complete the single batched owner verification session.

**Exit criteria**
- [ ] Every step `P5.1`–`P5.4` is ticked.
- [ ] Fresh `docker compose up -d && ./doctor.sh` succeeds cleanly from scratch on local disk and with S3/MinIO.
- [ ] Security audit, throughput benchmarks, backup restore drill (zero ciphertext blobs in backups), and batched owner check (`P5.4`) are recorded.

- [ ] **P5.1 · 60-second Docker Compose kit, multi-arch GHCR workflow, and `docs/self-hosting.md`** · Depends on: P3.5, P4.1
  - [ ] Author `deploy/docker/Dockerfile` (multi-stage, non-root `node` user, minimal runtime image, `REVISION` build arg), `deploy/docker/compose.yaml` (Caddy `2.11.4`, PostgreSQL `18.6`, `keys` one-shot secret generator, `migrate` one-shot, `web` in `network_mode: service:caddy` so Caddy reaches Node over `127.0.0.1` preserving real client IPs, persistent `blobs` volume, optional S3/R2 env pass-through, paywall-free defaults), `deploy/docker/Caddyfile.example` (zero access log, no CSP on HTML/assets, streaming chunk route), `.env.example`, and `deploy/docker/doctor.sh` (verifies HTTPS headers, zero access log, `/healthz`, DB migrations, secret permissions, blob storage, and runs a live encrypted upload -> download -> burn self-test).
  - [ ] Add `.github/workflows/docker.yml` publishing prebuilt multi-arch (`linux/amd64`, `linux/arm64`) images to `ghcr.io/dunamismax/fileferry-web` on `v*` tags and `main` (manual/release).
  - [ ] Write `docs/self-hosting.md` covering 60-second Docker quickstart, `--build` from source, ARM/Raspberry Pi notes, Cloudflare R2 / MinIO / S3 configuration, custom size/retention env tuning, and bare-metal Linux systemd + Caddy setup.
  - [ ] Verify `docker compose up -d --build` + `./doctor.sh` end-to-end in a clean local test run and pass `shellcheck -S warning` on `doctor.sh`.

- [ ] **P5.2 · Observability, DB-only backup restore drill, and optional R2 production wiring** · Depends on: P0.4, P2.1, P4.2 · **Owner gate (optional):** Cloudflare R2 bucket credentials (`Q-2`) if enabling direct R2 on `fileferry.app`
  - [ ] Add admin/ops counter endpoint or root-only Unix socket (`node build/counts.js`) reporting strictly aggregate counts (active transfers, total ciphertext bytes, burns/day, error codes — zero IDs, filenames, or IPs).
  - [ ] Add `https://fileferry.app/healthz` monitoring check to `status.dunamismax.com` per `ubuntu-vm` host contract.
  - [ ] Register `fileferry-web` in `ubuntu-vm-backup` (`config/applications.json`, `config/paths.txt`) backing up PostgreSQL + systemd/Caddy config ONLY — **explicitly excluding `/var/lib/fileferry/blobs`** — and verify with `deploy/restore-drill.sh` and `ubuntu-vm-backup`'s `restore applications-verify`. Confirm `/privacy` matches actual host backup retention word for word.
  - [ ] If owner provides Cloudflare R2 credentials (`Q-2`), configure `S3BlobStore` on `ubuntu-vm` with R2 bucket CORS + lifecycle rule (belt-and-suspenders 35-day auto-expiry) and verify direct browser-to-R2 presigned chunk upload & download on `https://fileferry.app`.

- [ ] **P5.3 · Throughput benchmarks, security & cryptography audit, and third-party notices** · Depends on: P1.5, P4.4, P5.1
  - [ ] Build `web/scripts/transfer-load.ts` (`pnpm transfer:load`): benchmarks WebCrypto 5 MiB chunk throughput (MB/s), concurrent upload/download capacity, server RSS memory ceiling under streaming load, and reaper cleanup speed; record measured results in `docs/crypto.md`.
  - [ ] Conduct a full security & cryptography review covering: `#k=` fragment isolation, `K_auth` timing safety & 10-attempt lockout, chunk nonce uniqueness & `isFinal` truncation protection, zip-slip path sanitization, CSP + Caddy 304 behavior, Stripe raw-body webhook signature verification, Google OAuth PKCE/nonce/JWKS verification & startup guards, S3 SigV4 presigned URL scoping/expiry, and systemd sandboxing; fix every finding and add a regression test for each.
  - [ ] Add `web/scripts/third-party.js` (`pnpm notices`) generating `licenses/browser-packages.txt` and serving `/third-party-notices.txt`; audit every dependency in `licenses/`.

- [ ] **P5.4 · Single batched owner verification session** · Depends on: P5.1, P5.2, P5.3 · **Needs owner (one single batched session, `D-16`):**
  - [ ] Real desktop + iPhone Safari + Android Chrome E2E transfer on `https://fileferry.app` (including a multi-hundred-MB or multi-GB file, multi-file folder ZIP download, passphrase lock, QR scan, and burn-after-download verification).
  - [ ] Real Stripe $9/mo Pro checkout, Pro dashboard early burn, CLI `fileferry send` / `receive`, and subscription cancellation via Billing Portal (once live Stripe keys are configured per `Q-3`).
  - [ ] Clean-slate self-hosting check with `deploy/docker/` + `./doctor.sh`.

---

## Phase 6 · Polish, documentation, and 1.0 web release

**Goal:** Polish every screen, capture high-DPI Dark & Light screenshots, finalize documentation and release notes, and ship FileFerry `v1.0.0`.

**Exit criteria**
- [ ] Every item in the [1.0 release checklist](#10-release-checklist) is ticked.

- [ ] **P6.1 · Visual craft polish, high-DPI screenshots, and final documentation** · Depends on: P5.3
  - [ ] Run a focused visual & UX polish pass across `/` (Cargo Bay, active upload telemetry, Share Card), `/d/[id]` (file list, streaming download, burn warning, verification sheet), `/dashboard`, `/pricing`, and mobile phone layouts; refresh `pnpm visual` baselines.
  - [ ] Capture 2x high-DPI Dark & Light screenshots into `docs/images/` (Cargo Bay, Share Card with QR & 4-word code, Recipient `/d/[id]` decrypted file list, and Design Kit) and embed them cleanly in `README.md` alongside CI status badge and measured benchmark table.
  - [ ] Finalize `CHANGELOG.md` (`v1.0.0`), `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/crypto.md`, `docs/protocol.md`, `docs/design.md`, `docs/self-hosting.md`, and `docs/roadmap.md`. Verify all internal links and bump `web/package.json` & `cli/package.json` to `1.0.0`.

- [ ] **P6.2 · `v1.0.0` release** · Depends on: P5.4, P6.1 · **Owner gate:** explicit owner approval to tag `v1.0.0` and publish release notes (`D-14`)
  - [ ] Verify every item in the [1.0 release checklist](#10-release-checklist) and confirm 100% green CI on `main`.
  - [ ] With explicit owner approval, create annotated tag `v1.0.0`, push to `origin` (triggering `.github/workflows/docker.yml` `v1.0.0` + `latest` multi-arch GHCR images), publish GitHub Release from `CHANGELOG.md`, deploy to `https://fileferry.app`, and run final `deploy/smoke.sh` + `pnpm e2e:live`.

---

## 1.0 release checklist

- [ ] Zero-knowledge E2E encryption (FileFerry Container v1: 256-bit `#k=` secret, HKDF-SHA-256, 5 MiB STREAM AES-256-GCM, optional PBKDF2 passphrase, 4-word BIP-39 fingerprint, encrypted metadata/filenames) proven by `crypto-vectors.json` and `pnpm crypto:check` network-tap proofs across Chromium, Firefox, and WebKit (`D-1`, `D-15`).
- [ ] Zero sign-up to send or receive on Free tier, zero tracking, zero Caddy access logs, leak-free `noindex` `/d/*` metadata (`D-2`).
- [ ] Safe, atomic burn-after-download (`K_auth` proof + PostgreSQL transactional lease; link visits/previews never burn) proven by `races.spec.ts`, with immediate blob wipe on burn/expiry and zero ciphertext in backups (`D-3`, `D-6`).
- [ ] Constant-memory (`O(1)` RAM) streaming uploads and downloads across Chromium (File System Access API), Firefox, and Safari (zero-cache Streaming Service Worker), plus multi-file/folder bundles with single-file range decryption and client-side streaming ZIP (`D-4`).
- [ ] Best-in-class Svelte 5 web app with Dark & Light themes, WCAG 2.2 AA (`@axe-core/playwright`), zero layout shift, strict CSP (`script-src 'self'`, zero `'wasm-unsafe-eval'`, zero inline styles/scripts), `/crypto-files.json` verifiable bundle manifest, PWA install, and SSR public pages (`D-8`, `D-9`).
- [ ] Optional Pro tier ($9/mo via Sign in with Google OAuth 2.0/OIDC PKCE + Stripe) with 50 GB / 30-day limits, zero-knowledge cross-device dashboard, scoped API keys, and official `fileferry` CLI (`D-5`).
- [ ] Turnkey 60-second MIT-licensed Docker Compose self-hosting kit (`ghcr.io` multi-arch + `--build` + `./doctor.sh` + local disk & S3/R2/MinIO support + zero paywalls) verified from scratch (`D-10`).
- [ ] `https://fileferry.app` live on `ubuntu-vm` with monitoring, verified DB-only backup restore drill, recorded load benchmarks, security audit, and completed owner verification (`P5.4`).
- [ ] CI passes 100% green on `main`, third-party notices audited, and `v1.0.0` tagged & published with owner approval.

---

## Phase 7 · After 1.0 · Native iOS and iPadOS app

*Begins **after** `v1.0.0` web release is complete (`D-11`). Never blocks 1.0.*

- [ ] **P7.1 · Shared Rust `fileferry-core` crate and Apple XCFramework (`core/`)** · Depends on: P6.2
  - [ ] Build `core/fileferry-core/` (pinned Rust, `aes-gcm`, `hkdf`, `pbkdf2`, `sha2`, `zeroize`, `uniffi`) implementing FileFerry Container v1 streaming encryption/decryption, manifest/path sanitization, streaming ZIP, and HTTP Transfer Protocol v1 client; prove 100% byte-for-byte parity with `web/src/lib/crypto/crypto-vectors.json` in CI.
  - [ ] Build reproducible `core/build-apple.sh` emitting `FileFerryCore.xcframework` (iOS device, iOS Simulator, macOS) + Swift package `FileFerryCore`.
- [ ] **P7.2 · Native Swift 6 / SwiftUI iPhone & iPad app (`ios/`)** · Depends on: P7.1
  - [ ] Build `ios/FileFerry` + `ios/FileFerryKit` (Swift 6 strict concurrency, warnings as errors, tokens/icons generated by `pnpm art`): native Cargo Bay, Files/Photos picker, **iOS Share Sheet Extension** ("Send via FileFerry" from any app), background `URLSession` chunked upload/download surviving screen lock, native QR scanner & generator, Universal Links (`https://fileferry.app/d/*`), Keychain storage for optional Pro API tokens, and custom `https://` self-hosted server support (confirm-first trust prompt).
  - [ ] Verify XCUITest + cross-play against live web client (iOS encrypts -> browser decrypts, browser encrypts -> iOS decrypts), upload via manual-signed `ios/release.sh` (never `-allowProvisioningUpdates`), and ship to TestFlight / App Store.

---

## Phase 8 · After 1.0 · Native Android app and beyond

*Begins **after** `v1.0.0` web release is complete (`D-11`). Never blocks 1.0.*

- [ ] **P8.1 · Native Kotlin / Jetpack Compose Android app (`android/`)** · Depends on: P7.1
  - [ ] Build Android JNI/UniFFI libraries from `core/fileferry-core/` (`arm64-v8a`, `armeabi-v7a`, `x86_64`) with reproducible Gradle build.
  - [ ] Build `android/` in Kotlin + Jetpack Compose: native Cargo Bay, Storage Access Framework picker, **Android Share Sheet** (`ACTION_SEND` / `ACTION_SEND_MULTIPLE`), `WorkManager` foreground-service background encrypted uploads/downloads, native QR scanner & generator, Android App Links (`https://fileferry.app/d/*`), EncryptedSharedPreferences / Keystore for Pro tokens, custom `https://` self-hosted server support, and Play Store / F-Droid / signed APK release.
- [ ] **P8.2 · Beyond 1.0 platform enhancements (optional, post-mobile)** · Depends on: P6.2
  - [ ] **WebRTC P2P Direct Ferry Mode:** optional live browser-to-browser streaming over WebRTC DataChannels (DTLS + Container v1) for unlimited file sizes with zero server storage when both peers are online simultaneously.
  - [ ] **Encrypted Dropboxes / File Request Links:** Pro users create a one-way upload link with an embedded public key (`X25519` / HPKE) so clients can send encrypted files back without needing a shared secret beforehand.
  - [ ] **PAKE Spoken Pickup Codes:** optional Magic-Wormhole-style SPAKE2 short spoken codes (`7-harbor-compass`) for reading a transfer code aloud over a phone call without sacrificing cryptographic strength.
  - [ ] **Desktop Menu-Bar Dropzone:** lightweight macOS/Linux/Windows tray app sharing `fileferry-core` for drag-to-menubar instant `#k=` links.

---

## Handoff log

Newest first. Keep three entries here and move older ones to `docs/build-history.md` at its marker line. Each entry gives the date, step IDs, what changed, checks run, and the next concrete action.

**2026-12-03 · Completed `P0.1`, `P0.2`, and `P0.3` (scaffold, PG18 Drizzle schema/migrator, custom API server & protocol v1).** Commits `5577d69` (`P0.1`), `27f1c58` (`P0.2`), and `c2f01a1` (`P0.3`). Initialized `web/` with exact pinned toolchain (`Node 26.13.1`, `pnpm 12.18.0`, SvelteKit `3.4.0`, Svelte `5.58.1`, Tailwind CSS `4.3.5`, TypeScript `6.0.3`, Vite `8.3.8`, Vitest `5.1.1`, Playwright `1.65.1`, `@axe-core/playwright` `4.14.1`, Drizzle ORM `0.45.4`, `pg` `8.23.1`, Valibot `1.5.0`, `uqr` `0.1.3`), strict hash CSP (`script-src 'self'`, zero `'wasm-unsafe-eval'`, `announcerWithoutInlineStyle`, `check-inline-code.js`), MIT `LICENSE`, root docs, and path-filtered CI (`scripts/ci-changes.sh` + `.github/workflows/test.yml`). Added unqualified PG18 Drizzle schema (`transfers`, `transfer_chunks`, `download_leases` with zero plaintext metadata columns), `0000_initial.sql` (stripped `"public".` FK prefixes), advisory-locked migrator + standalone zero-`node_modules` `build/migrate.js`, and parallel template-cloning test harness (`FILEFERRY_TEST_DATABASE_URL`, local `fileferry_test` created). Added `web/server/api.ts` ahead of SvelteKit with `protocol-v1.ts` compile-time checked against Valibot, `docs/protocol.md`, keyed IPv4 + IPv6 `/64` network hashing (loopback-only `X-Forwarded-For`), delete-before-set bounded rate limiter, strict Origin/CSRF checks (`403`), `64 KiB` JSON body cap (`413`), cached 2 s `/healthz`, `/crypto-files.json`, `/.well-known/*`, and read-only `FILEFERRY_CANDIDATE=1` mode. **Checks:** `shellcheck -S warning scripts/*.sh`, `scripts/ci-changes.test.sh` (7/7), `pnpm check`, `pnpm lint`, `FILEFERRY_TEST_DATABASE_URL=... pnpm test` (9 files / 33 tests incl. parallel PG18 DB specs), `pnpm build` (strict CSP check), standalone zero-`node_modules` `node build/migrate.js`, and `pnpm e2e --project chromium --project chromium-phone` (10/10 incl. axe WCAG 2.2 AA). **Next:** check `gh run list --limit 3` to confirm CI green for `P0.1`–`P0.3` and move them to `docs/build-history.md`, then execute **`P0.4`** (live `fileferry.app` hosting on `ubuntu-vm`, `127.0.0.1:4327`, standing approval in `D-14`) and **`P0.5`** (Tactile Vault Dark + Light design kit & `pnpm art`).

**2026-12-03 · Owner settled all open questions (`Q-1`–`Q-9`) and granted standing push/host/deploy approvals (`D-14`).** Reviewed `/Users/sawyer/github/feltprep` (`AGENTS.md`, `server/src/auth.rs`, `routes/auth.rs`, `migrations/0004_google_oauth_only.sql`, `0005_stripe_billing.sql`, `deploy/set-stripe-keys.sh`) and updated `README.md`, `AGENTS.md`, and `BUILD.md`: (1) switched optional Pro login from Better Auth to FeltPrep's exact **Sign in with Google ONLY** pattern (OAuth 2.0/OIDC Authorization Code + PKCE `S256`, JWKS-verified `id_token` via `jose`, `ff_oauth` + `ff_session` cookies, `FILEFERRY_OWNER_EMAILS` super-admin role, zero passwords/SMTP) plus `deploy/set-stripe-keys.sh` and `stripe_webhook_events`; (2) moved `fileferry-web`'s loopback port to **`127.0.0.1:4327`** (since `feltprep-api` already owns `127.0.0.1:4326` on `ubuntu-vm`); (3) recorded standing approvals in `D-14` for pushing `main` (GitHub + Codeberg mirror on `origin`), administering `ubuntu-vm` for FileFerry, and deploying `main` to `https://fileferry.app` via `deploy/update.sh` (`P0.4` owner gate cleared); (4) settled `support@fileferry.app` / `security@fileferry.app`, Free/Pro limits (`2 GB`/`72 h` vs `50 GB`/`30 d`), local disk blobs -> optional R2 at `P5.2`, and post-1.0 mobile IDs (`com.fileferry.app`, `app.fileferry.android`). **Next:** start **`P0.1`** (repository scaffold, MIT license, toolchain pins, and fast path-filtered CI).

**2026-12-03 · Initial foundational docs (`README.md`, `AGENTS.md`, `BUILD.md`).** Audited `/Users/sawyer/github/hollerkey` and `/Users/sawyer/github/c-from-the-ground-up` (`README.md`, `AGENTS.md`, `BUILD.md`, `web/package.json`, `web/vite.config.ts`, `deploy/`, `docs/design.md`, `docs/roadmap.md`, `docs/build-history.md`) and authored FileFerry's complete foundational files in `/Users/sawyer/github/fileferry`. Specified FileFerry Container v1 (256-bit `#k=` secret, HKDF-SHA-256, 5 MiB STREAM AES-256-GCM, optional PBKDF2-SHA-256 passphrase, 4-word BIP-39 fingerprint, encrypted multi-file manifest), zero-RAM browser streaming downloads (FS Access API + zero-cache Streaming Service Worker), pluggable `LocalDiskBlobStore` + pure-Node SigV4 `S3BlobStore`, atomic burn-after-download leases, Free + optional $9/mo Pro + paywall-free MIT/Docker self-host, and phased execution ordering Web 1.0 (`v1.0.0`, Phases 0–6) ahead of post-1.0 native iOS (Phase 7) and Android (Phase 8) apps. **Checks:** verified cross-references and GitHub Markdown anchors across all three files. **Next:** start **`P0.1`**.
