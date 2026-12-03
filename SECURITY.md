# Security Policy

## Reporting a vulnerability

If you discover a security or cryptographic vulnerability in FileFerry, please do **not** open a public issue. Report it privately using either of these channels:

- **GitHub Private Vulnerability Reporting:** [github.com/dunamismax/fileferry/security/advisories/new](https://github.com/dunamismax/fileferry/security/advisories/new)
- **Email:** `security@fileferry.app`

Please include a clear description of the issue, steps to reproduce (or a proof of concept), and the affected version or commit SHA. We aim to acknowledge reports within 48 hours and coordinate a fix before public disclosure.

## Scope

In scope:

- FileFerry Container v1 cryptography (`web/src/lib/crypto/`) and `#k=` zero-knowledge isolation
- Atomic burn-after-download leases, `K_auth` verification, and blob deletion
- Streaming Service Worker (`web/src/service-worker/`) and zero-cache guarantees
- HTTP API validation, origin checks, rate limiting, CSP, and security headers
- Pro authentication (Google OAuth 2.0/OIDC PKCE), session management, and Stripe webhook verification
- Self-hosting Docker kit (`deploy/docker/`) and production server configuration (`deploy/`)

## Non-goals and threat model boundaries

FileFerry's full threat model and cryptographic specification live in `docs/crypto.md` (Phase 1). In brief:

- Compromise of a sender's or recipient's own device (malware, malicious browser extensions) is outside the transport threat model.
- A malicious server operator serving modified JavaScript could subvert client-side crypto; FileFerry mitigates this via strict CSP (`script-src 'self'`, zero inline scripts/styles), `/crypto-files.json` verifiable bundle hashes, open-source self-hosting, and the official CLI.
- Traffic analysis (observing transfer timing, approximate ciphertext byte size, and client IP by a network observer) is inherent to client-server HTTPS transfers.
