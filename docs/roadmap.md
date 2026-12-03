# FileFerry Roadmap

FileFerry ships the complete **Web 1.0** platform (`v1.0.0`, Phases 0–6) first, including the zero-knowledge SvelteKit web app at `fileferry.app`, Free + optional $9/mo Pro tiers, the official CLI, and the 60-second MIT-licensed Docker self-hosting kit. Native iOS/iPadOS and Android apps follow after `v1.0.0` (Phases 7–8), reusing the exact same Container v1 cryptography (`crypto-vectors.json`) and HTTP Transfer Protocol v1 (`protocol-v1.ts`).

## Web 1.0 (`v1.0.0`)

- **Phase 0 · Foundation, scaffold, visual kit, and live infrastructure.** Pinned Node 26 / SvelteKit 3 / Svelte 5 / Tailwind CSS 4 scaffold, fast path-filtered CI, PostgreSQL 18 + Drizzle schema & migrator, custom Node API server skeleton, live `fileferry.app` hosting on `ubuntu-vm`, and the Dark + Light tactile vault visual kit (`pnpm art`).
- **Phase 1 · Zero-knowledge crypto engine and Container v1.** Pure-TypeScript WebCrypto AES-256-GCM 5 MiB STREAM chunks, HKDF-SHA-256 key hierarchy, optional PBKDF2-SHA-256 passphrase, 4-word BIP-39 fingerprint, encrypted multi-file manifest & streaming ZIP, zero-RAM streaming downloads (File System Access API + zero-cache Streaming Service Worker), canonical test vectors, `/crypto-files.json`, and automated network-tap proofs (`pnpm crypto:check`).
- **Phase 2 · Transfer engine, storage, and atomic burn-after-download.** Pluggable `LocalDiskBlobStore` + pure-Node SigV4 `S3BlobStore` (Cloudflare R2, S3, B2, MinIO), resumable chunked upload API, atomic PostgreSQL burn-after-download leases proven under concurrency (`races.spec.ts`), background reaper, and rate limits.
- **Phase 3 · The Svelte 5 web app.** Full-viewport Cargo Bay (`/`), resumable parallel upload telemetry, Share Card with on-device QR & split-channel copy, zero-knowledge `/d/[id]` recipient experience (folder tree, single-file & streaming ZIP downloads, safe opt-in preview, tamper/burn states), WCAG 2.2 AA accessibility, PWA support, and SSR public pages.
- **Phase 4 · Pro accounts ($9/mo), Stripe billing, dashboard, and CLI.** Optional Sign in with Google OAuth 2.0/OIDC (PKCE, disabled by default for self-hosters), Stripe $9/mo Checkout/Portal/webhooks, Pro zero-knowledge active-transfer dashboard + scoped API keys, and the official `fileferry` CLI.
- **Phase 5 · 60-second MIT/Docker self-hosting and operations hardening.** Turnkey Docker Compose kit (`deploy/docker/`) with multi-arch GHCR images and `./doctor.sh`, DB-only backup restore drill (strictly excluding ciphertext blobs), optional R2 wiring, throughput benchmarks (`pnpm transfer:load`), security audit, and batched owner verification.
- **Phase 6 · Polish, documentation, and 1.0 web release.** Visual polish, high-DPI Dark & Light screenshots, finalized documentation and notices, and `v1.0.0` release.

## Post-1.0

- **Phase 7 · Native iOS and iPadOS app.** Shared Rust `fileferry-core` crate + UniFFI XCFramework passing 100% of `crypto-vectors.json`, Swift 6 / SwiftUI app (`com.fileferry.app`), iOS Share Sheet Extension, background `URLSession` transfers, QR scanner, Universal Links, and custom self-hosted server support.
- **Phase 8 · Native Android app and beyond.** Kotlin / Jetpack Compose app (`app.fileferry.android`) sharing `fileferry-core`, Android Share Sheet, `WorkManager` background transfers, App Links, plus optional WebRTC P2P direct streaming, Encrypted Dropboxes, PAKE spoken pickup codes, and desktop menu-bar dropzone.
