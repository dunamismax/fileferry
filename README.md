<div align="center">

# FileFerry

**Zero-knowledge, end-to-end encrypted ephemeral file transfer. Drag a file, get
a link with `#k=<secret>` that the server never sees, burn after download, zero
sign-up.**

## [Send a file at fileferry.app &rarr;](https://fileferry.app)

[How it works](https://fileferry.app/how-it-works) &middot;
[Security &amp; cryptography](https://fileferry.app/security) &middot;
[Pricing (Free &amp; Pro)](https://fileferry.app/pricing) &middot;
[60-second self-hosting](https://fileferry.app/self-host)

MIT licensed &middot; Zero sign-up to send or receive &middot; Zero ads, analytics or trackers &middot; Self-host in 60 seconds

</div>

## Send files without trusting the server

**[fileferry.app](https://fileferry.app)** encrypts every file, filename,
folder structure, and optional note inside your browser before a single byte
leaves your device.

1. **Drop your files.** Drag one file, a batch of files, or an entire folder
   onto the Cargo Bay. No account, no email, no sign-up.
2. **Choose your policy.** Burn after 1 download (default) or set a download
   cap and expiry window. Add an optional passphrase for split-channel security.
3. **Share the `#k=` link.** Copy the link, show an on-device QR code, or send
   the link and key over separate channels. Because `#k=<secret>` lives in the
   URL fragment, browsers never transmit it to the server.
4. **Decrypt &amp; vanish.** The recipient's browser verifies integrity, decrypts
   the stream directly to disk (constant memory even for multi-gigabyte files),
   and once the download limit or timer hits zero, the server wipes the
   ciphertext immediately.

### Built for privacy, speed, and large files

- **True zero-knowledge encryption:** Everything — file contents, filenames,
  MIME types, folder paths, and optional sender notes — is encrypted client-side
  with **AES-256-GCM** using keys derived via **HKDF-SHA-256** from a 256-bit
  random secret in `#k=<secret>`.
- **Streaming chunked AEAD (FileFerry Container v1):** Files are split into
  5 MiB authenticated chunks using an online STREAM construction that binds
  `transferId`, chunk index, and final-chunk flag into every nonce and AAD.
  Constant memory during upload and download — even for 50 GB transfers — and
  mathematically immune to chunk reordering, truncation, or cross-transfer
  transplantation.
- **Zero-RAM large-file downloads:** Streams decrypted chunks straight to disk
  via the File System Access API on Chromium and a zero-cache streaming Service
  Worker on Firefox and Safari, with no plaintext ever cached in storage.
- **Multi-file &amp; folder bundles:** Drop multiple files or whole folders.
  Recipients see the decrypted file tree and can download everything as an
  on-the-fly streaming ZIP or pull individual files via random-access range
  decryption.
- **Safe burn-after-download:** Visiting a link or triggering a chat-app preview
  never burns the file. Downloads require a cryptographic `K_auth` proof derived
  from `#k=` and reserve an atomic server lease before decrementing the counter.
- **Optional passphrase &amp; 4-word safety code:** Layer an optional passphrase
  (PBKDF2-SHA-256, 600,000 iterations) onto `#k=`, and verify link integrity
  out of band with a 4-word BIP-39 fingerprint.
- **Verifiable web bundle:** Every release publishes `/crypto-files.json` with
  the SHA-256 hash of every JavaScript, stylesheet, and Service Worker file
  served on the upload and download routes.
- **Zero sign-up Free tier + $9/mo Pro + MIT self-host:** Use the Free tier
  anonymously, upgrade to optional Pro for 50 GB files, 30-day retention,
  active-transfer dashboard, and CLI/API keys — or self-host unlimited transfers
  on your own hardware under the MIT License.

## Plans on fileferry.app

| Feature | Free (No sign-up) | Pro ($9/mo) | Self-Hosted (MIT / Docker) |
| --- | --- | --- | --- |
| Account required | None | Optional Google sign-in | None (operator-configured) |
| Max transfer size | 2 GB | 50 GB | Operator-configured |
| Retention window | 1 h, 24 h, 72 h | 1 h to 30 days | Operator-configured |
| Max downloads | Burn after 1, 3, 5, 10 | Burn after 1 to Unlimited | Operator-configured |
| Multi-file, folders, passphrase, QR | Included | Included | Included |
| Zero-knowledge dashboard &amp; early burn | Local browser history | Cross-device dashboard | Local or optional accounts |
| CLI &amp; API tokens | — | Included | Included |
| Storage backend | Managed | Managed (S3/R2 direct) | Local disk or S3/R2/MinIO |

## Nobody in the middle

FileFerry's threat model assumes the server, object storage, and network may be
observed or compromised:

- **What the server never sees:** `#k=<secret>`, optional passphrases, file
  plaintext, filenames, MIME types, folder layouts, file counts, or sender
  notes.
- **What the server holds while a transfer is live:** an opaque `transferId`,
  encrypted ciphertext chunks, total ciphertext byte size, encrypted manifest
  bytes, `SHA-256(K_auth)` (for download authorization), `SHA-256(ownerToken)`
  (for early burn), download count/limit, and expiry timestamp.
- **What vanishes on burn or expiry:** every ciphertext chunk is unlinked from
  local disk or deleted from S3/R2 immediately on burn/expiry, and ciphertext
  directories are strictly excluded from all server backups.
- **Zero tracking:** no third-party analytics, ads, crash SDKs, or Caddy access
  logs. Download links (`/d/*`) always serve `X-Robots-Tag: noindex` and generic
  OpenGraph tags so messaging previews never leak details.

Full cryptographic specification, threat model, test vectors, and measured
benchmarks live in `docs/crypto.md` (built in Phase 1).

## Self-host in 60 seconds

FileFerry publishes prebuilt multi-arch (`linux/amd64`, `linux/arm64`) images to
GitHub Container Registry — zero compilation on a 1 GB VPS, home server, or
Raspberry Pi 4/5. Only standard HTTPS ports (`80/tcp`, `443/tcp+udp`) are
needed:

```sh
git clone https://github.com/dunamismax/fileferry.git
cd fileferry/deploy/docker
cp .env.example .env
# Edit .env: set FILEFERRY_DOMAIN and POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d
./doctor.sh
```

`./doctor.sh` verifies HTTPS headers, zero-access-log Caddy configuration,
`/healthz`, PostgreSQL 18 migrations, secret permissions, blob storage health,
and live encrypted upload/download round-trip checks. Pass `--build` to build
locally from source instead, or configure any S3-compatible bucket (Cloudflare
R2, MinIO, Backblaze B2, AWS S3) via `.env`.

Self-hosted deployments run with **no paywalls and no external billing
dependencies** out of the box. See `docs/self-hosting.md` (Phase 5) for
bare-metal Linux systemd + Caddy deployment, S3/R2 tuning, and backups.

## Architecture &amp; stack

FileFerry is a direct sibling to [HollerKey](https://github.com/dunamismax/hollerkey)
and shares its SvelteKit + zero-knowledge + self-hosted Docker engineering
playbook:

| Layer | Technology |
| --- | --- |
| Web app &amp; API server | SvelteKit 3, Svelte 5 (runes), strict TypeScript 6 on Node 26 (`adapter-node`, custom `web/server/` entry) |
| Cryptography | WebCrypto native **AES-256-GCM** (5 MiB STREAM chunks) + **HKDF-SHA-256** + **PBKDF2-SHA-256** + BIP-39 4-word code |
| Styling &amp; art | Tailwind CSS 4 tokenized Dark + Light vault theme; `pnpm art` deterministic SVG/icon generator |
| Database | PostgreSQL 18 + Drizzle ORM (`app` schema, forward-only SQL migrations) |
| Blob storage | Pluggable `BlobStore`: atomic local disk (default) or pure-Node SigV4 S3/R2 presigned direct transfers |
| Pro accounts &amp; billing | Optional Google OAuth 2.0/OIDC (PKCE) + Stripe ($9/mo Pro); completely disabled in self-host mode |
| Hosting | Prebuilt multi-arch Docker Compose kit (`deploy/docker/`) or Linux systemd + Caddy (`deploy/`) |
| Post-1.0 native apps | Native iOS/iPadOS (Swift 6 / SwiftUI) and Android (Kotlin / Jetpack Compose) sharing a Rust `fileferry-core` crate |

```text
fileferry/
├── web/        SvelteKit 3 app, Node API server, WebCrypto STREAM engine, and streaming SW
├── cli/        Official FileFerry CLI sharing Container v1 crypto (Phase 4)
├── deploy/     systemd unit, Caddy site, deploy script, and 60-second Docker Compose kit
├── docs/       crypto spec, protocol v1, design kit, self-hosting, roadmap, build history
├── licenses/   MIT license and every third-party notice
├── core/       (Post-1.0) Shared Rust fileferry-core crate + UniFFI bindings (Phase 7)
├── ios/        (Post-1.0) Native iPhone & iPad app + Share Extension (Phase 7)
└── android/    (Post-1.0) Native Android app + Share Sheet (Phase 8)
```

## Local development

Requires Node `26.13.1`, pnpm `12.18.0`, and PostgreSQL `18` (once Phase 0
scaffolding is committed):

```sh
cd web
pnpm install --frozen-lockfile
pnpm build
```

Automated verification suites:

```sh
(cd web && pnpm check && pnpm lint && pnpm test && pnpm build)
(cd web && pnpm e2e)
(cd web && pnpm crypto:check)
```

## Project documentation

- [BUILD.md](BUILD.md) — phased build plan from Phase 0 scaffolding through 1.0 web launch and post-1.0 mobile apps
- [AGENTS.md](AGENTS.md) — architecture invariants, crypto rules, testing workflow, and deployment contract
- `CONTRIBUTING.md` — local setup, PostgreSQL setup, and testing guide (added in Phase 0)
- `SECURITY.md` — private vulnerability reporting policy (added in Phase 0)

## Roadmap

1. **Web 1.0 (`v1.0.0`, Phases 0–6):** Complete zero-knowledge SvelteKit web
   app at `fileferry.app`, Free + $9/mo Pro tiers, official CLI, 60-second
   MIT/Docker self-hosting kit, and verified cryptographic/network-tap proofs.
2. **Native iOS &amp; iPadOS (Phase 7, post-1.0):** Shared Rust `fileferry-core`
   crate, Swift 6 / SwiftUI app, iOS Share Sheet Extension, background chunked
   transfers, QR scanner, and custom self-hosted server support.
3. **Native Android &amp; Beyond (Phase 8, post-1.0):** Kotlin / Jetpack Compose
   app sharing `fileferry-core`, Android Share Sheet, `WorkManager` background
   transfers, plus optional WebRTC P2P direct streaming and encrypted dropboxes.

## License

FileFerry is licensed under the **MIT License** (`LICENSE`). Third-party notices
live in `licenses/`, and every package bundled into the web client is served at
`https://fileferry.app/third-party-notices.txt`.
