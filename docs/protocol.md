# FileFerry HTTP Transfer Protocol v1

This document specifies FileFerry's versioned HTTP API (`protocolVersion: 1`) shared across the SvelteKit web client, the official `fileferry` CLI (Phase 4), and future native iOS/Android clients (Phases 7–8).

The authoritative TypeScript wire types live in [`web/src/lib/protocol-v1.ts`](../web/src/lib/protocol-v1.ts) and are compile-time verified against runtime `valibot` schemas in [`web/src/lib/server/api/protocol.ts`](../web/src/lib/server/api/protocol.ts).

## General rules

- **Zero-knowledge transport:** `#k=<secret>`, passphrases, plaintext filenames, MIME types, folder paths, sender notes, and plaintext file bytes **never** appear in any URL, header, query parameter, or JSON body.
- **Custom Node API router:** `/api/*` is served directly by `web/server/api.ts` ahead of SvelteKit so browser clients, the CLI, Stripe webhooks, and future mobile clients follow one uniform contract.
- **Content type & caching:** All JSON API responses return `Content-Type: application/json; charset=utf-8` and `Cache-Control: no-store`.
- **Body size caps:** Default JSON endpoints enforce a `64 KiB` (`65,536` byte) request body limit (`413 Payload Too Large` on excess). Phase 2 chunk upload endpoints allow up to `5 MiB + framing` (`6 MiB` hard cap).
- **Origin protection:** Unsafe HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) enforce strict `Origin` and `Sec-Fetch-Site` validation (`403 Forbidden` on cross-origin browser requests or cookie-bearing requests without `Origin`).
- **Rate limiting:** Requests are rate-limited per keyed SHA-256 hash of the client's IPv4 address or IPv6 `/64` prefix (`X-Forwarded-For` is trusted strictly from loopback peers). Exceeded windows return `429 Too Many Requests` with `Retry-After`.
- **Candidate read-only mode:** When running with `FILEFERRY_CANDIDATE=1`, the server serves read-only probes (`/healthz`, `GET /api/config`), runs no reaper, creates no secret files, and rejects unsafe API requests with `503 Service Unavailable` (`code: "candidate_readonly"`).

## Error envelope

Every `4xx`/`5xx` JSON API response uses the `ApiError` shape:

```json
{
  "code": "bad_request",
  "message": "Human-readable explanation"
}
```

Defined `code` values: `bad_request`, `candidate_readonly`, `conflict`, `forbidden`, `gone`, `internal_error`, `method_not_allowed`, `not_found`, `payload_too_large`, `rate_limited`, `unauthorized`.

## Operational and discovery endpoints

### `GET /healthz`

Returns readiness status with a 2-second cached probe per dependency (never triggering per-request DB load):

```json
{
  "status": "ok",
  "revision": "0123456789abcdef0123456789abcdef01234567",
  "storage": "ok",
  "database": "ok"
}
```

Answers `200 OK` when all checks pass and `503 Service Unavailable` when shutting down or any check fails (`"error"`).

### `GET /crypto-files.json`

Served with `Cache-Control: no-store` once built (Phase 1.5), listing SHA-256 hashes of every JS, CSS, and Service Worker bundle served to clients.

### `GET /.well-known/apple-app-site-association` & `GET /.well-known/assetlinks.json`

Served when `FILEFERRY_APPLE_APP_IDS` or `FILEFERRY_ANDROID_PACKAGE` + `FILEFERRY_ANDROID_SHA256_CERT_FINGERPRINTS` are configured, scoping Universal Links / App Links strictly to `/d/*`.

## Protocol v1 endpoints

### `GET /api/config`

Returns the active server configuration (`ApiConfig`) so web, CLI, and mobile clients adapt seamlessly to `hosted` vs `selfhost` deployments without hardcoded limits:

```json
{
  "protocolVersion": 1,
  "mode": "selfhost",
  "storageMode": "proxy",
  "chunkSizeBytes": 5242880,
  "features": {
    "accounts": false,
    "billing": false,
    "directUpload": false
  },
  "free": {
    "maxTransferBytes": 2147483648,
    "maxRetentionSeconds": 259200,
    "defaultRetentionSeconds": 86400,
    "allowedRetentionSeconds": [3600, 86400, 259200],
    "maxDownloads": null,
    "defaultMaxDownloads": 1,
    "activeStorageQuotaBytes": null
  },
  "pro": null
}
```

### Transfer lifecycle endpoints

All transfer endpoints enforce strict schema validation (`Valibot`), constant-time token comparisons (`timingSafeEqual`), and zero plaintext metadata storage.

#### `POST /api/transfers`

Creates an `uploading` transfer session with a server-generated 128-bit base64url `transferId` and a one-time 256-bit base64url `ownerToken` (stored hashed as `SHA-256("fileferry-v1-owner:" || ownerToken)`). Validates tier size, chunk geometry, retention, and download caps.

Request (`CreateTransferRequest`):
- `chunkSize`: integer `1..5,242,880`
- `chunkCount`: integer `1..100,000`
- `totalCiphertextBytes`: exact sum of chunk ciphertext lengths (`plaintext + 16 * chunkCount`)
- `retentionSeconds`: integer `>= 60` within active tier's `maxRetentionSeconds`
- `maxDownloads`: positive integer within tier cap, or `null` (when tier permits unlimited downloads)
- `requiresPassphrase`: boolean
- `authHash`: optional 64 lowercase hex `SHA-256("fileferry-v1-auth-hash:" || K_auth)` (may instead be committed on `complete` after deriving keys from the returned `transferId`)

Response (`201 Created`, `CreateTransferResponse`): returns `transferId`, `ownerToken` (shown once), `storageMode` (`proxy | direct`), `chunkSize`, `chunkCount`, `maxDownloads`, `expiresAt`, and `uploadUrls` (presigned `PUT` URLs in `direct` mode for `<= 64` chunks, else `null`).

#### `PUT /api/transfers/:id/chunks/:index` (proxy mode)

Owner-authenticated (`X-FileFerry-Owner`). Uploads raw ciphertext bytes (`application/octet-stream`, exact expected chunk length `<= 5 MiB + 16 B`). Idempotent for safe retries and resume. Returns `ChunkUploadResponse` (`chunkIndex`, `ciphertextBytes`, `sha256`, `uploadedChunks`, `chunkCount`).

#### `POST /api/transfers/:id/chunks/:index/presign` & `POST /api/transfers/:id/chunks/:index/confirm` (direct S3 mode)

Owner-authenticated (`X-FileFerry-Owner`). `presign` issues a fresh SigV4 presigned `PUT` URL bound to exact `content-length`; `confirm` verifies the uploaded object's existence and exact byte length via `BlobStore.statChunk` and idempotently records the chunk in `transfer_chunks`.

#### `GET /api/transfers/:id/status`

Owner-authenticated (`X-FileFerry-Owner`). Returns `TransferStatusResponse` including sorted `uploadedChunkIndices` so interrupted uploads resume cleanly from the exact missing chunks.

#### `POST /api/transfers/:id/complete`

Owner-authenticated (`X-FileFerry-Owner`). Verifies every chunk `0..chunkCount-1` is present and matches `totalCiphertextBytes`, validates `encryptedManifest` (base64url) + `manifestIv` (12 bytes base64url) + 64-hex `authHash`, and atomically transitions the transfer to `ready`.

#### `GET /api/transfers/:id/meta`

Requires `X-FileFerry-Auth: <base64url(K_auth)>` (32 bytes). Constant-time verified against `auth_hash`. Returns `TransferMetaResponse` (`encryptedManifest`, `manifestIv`, `chunkSize`, `chunkCount`, `totalCiphertextBytes`, `downloadsUsed`, `maxDownloads`, `downloadsRemaining`, `expiresAt`, `requiresPassphrase`, `storageMode`). **Never increments `downloads_used`.** Failed proofs increment `failed_auth_attempts` (`X-FileFerry-Attempts-Remaining`, plus `X-FileFerry-Passphrase-Required: 1` when passphrase-protected) and immediately burn the transfer and delete blobs on the 10th failure (`410 Gone`).

#### `DELETE /api/transfers/:id`

Owner-authenticated (`X-FileFerry-Owner`). Immediately transitions the transfer to `burned`, invalidates active download leases, and wipes ciphertext blobs from `BlobStore`.

### Download lease endpoints (Phase 2.3)

- `POST /api/transfers/:id/claim` — atomic PostgreSQL burn-after-download lease reservation
- `GET /api/transfers/:id/chunks/:index` — lease-authenticated ciphertext chunk streaming
- `POST /api/transfers/:id/ack` — download completion acknowledgment & immediate wipe when cap reached
