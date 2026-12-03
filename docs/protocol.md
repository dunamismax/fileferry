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

Defined `code` values: `bad_request`, `candidate_readonly`, `forbidden`, `gone`, `internal_error`, `method_not_allowed`, `not_found`, `payload_too_large`, `rate_limited`, `unauthorized`.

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

### Upcoming transfer lifecycle endpoints (Phase 2)

- `POST /api/transfers` — create upload session (`uploading`), return `transferId`, one-time `ownerToken`, and upload mode (`proxy` or presigned URLs)
- `PUT /api/transfers/:id/chunks/:index` & `POST /api/transfers/:id/chunks/:index/confirm` — idempotent chunk upload / confirmation
- `GET /api/transfers/:id/status` — owner-authenticated resume state
- `POST /api/transfers/:id/complete` — finalize encrypted manifest & mark `ready`
- `GET /api/transfers/:id/meta` — `X-FileFerry-Auth` (`K_auth`) verified metadata read (never decrements downloads)
- `POST /api/transfers/:id/claim` — atomic PostgreSQL burn-after-download lease reservation
- `GET /api/transfers/:id/chunks/:index` — lease-authenticated ciphertext chunk streaming
- `POST /api/transfers/:id/ack` — download completion acknowledgment & immediate wipe when cap reached
- `DELETE /api/transfers/:id` — owner early burn & immediate blob deletion
