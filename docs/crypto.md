# FileFerry Container v1 — Cryptographic Specification & Threat Model

This document is the authoritative specification for **FileFerry Container v1**, the zero-knowledge, end-to-end encrypted streaming format shared by the FileFerry web client, the official `fileferry` CLI, and post-1.0 native iOS and Android apps.

Every domain separator, byte layout, nonce formula, and AAD encoding below is frozen once deployed. Interoperability is enforced by the canonical test vector suite in [`web/src/lib/crypto/crypto-vectors.json`](../web/src/lib/crypto/crypto-vectors.json), generated deterministically by [`web/scripts/crypto-vectors.ts`](../web/scripts/crypto-vectors.ts).

---

## 1. Threat Model

### 1.1 Assumptions

FileFerry assumes that the **server, database, object storage (local disk or S3/R2), CDN/reverse proxy, and network path** may be passively observed, logged, subpoenaed, or actively compromised by an adversary who can inspect, tamper with, reorder, truncate, replay, or transplant stored ciphertext.

### 1.2 Security Goals

1. **Confidentiality of content and metadata (`D-1`).** File bytes, filenames, MIME types, folder structure, file count, and optional sender notes are encrypted strictly on the sender's device before transmission. The server never receives `#k=<secret>` or optional passphrases.
2. **Integrity, ordering, completeness, and transfer binding.** Any 1-bit modification to ciphertext or manifest, chunk reordering, missing or truncated final chunk, unexpected trailing chunk, or cross-transfer chunk transplantation causes authenticated decryption to abort cleanly before trusting the result.
3. **Safe, atomic burn-after-download (`D-3`).** Visiting `/d/<id>` or triggering link previews never decrements download counters. Reading encrypted metadata and claiming a download lease require cryptographic proof of `K_auth` derived from `#k=` (and optional passphrase). The server stores only `SHA-256("fileferry-v1-auth-hash:" || K_auth)` and locks/burns a transfer after 10 failed authorization attempts.
4. **Bounded memory (`O(1)` RAM) and zero persistent client caches (`D-4`).** Multi-gigabyte files encrypt and decrypt in 5 MiB (`5,242,880` B) chunks. Streaming downloads never write plaintext or key material to Service Worker `CacheStorage` or `IndexedDB`.
5. **Post-burn erasure (`D-6`).** Burned and expired ciphertext blobs are immediately deleted from storage and strictly excluded from all server and off-site backups.

### 1.3 Explicit Non-Goals

- **Compromised endpoint device or browser extension.** If malware or a malicious extension controls the sender's or recipient's browser, it can read plaintext or `#k=` directly.
- **Compromised recipient.** Once a recipient legitimately decrypts a file, FileFerry cannot prevent them from saving or redistributing it.
- **Compromised web server serving malicious JS on the fly.** Mitigated (not eliminated) by strict `script-src 'self'` CSP, zero third-party scripts, open-source reproducible builds, and `/crypto-files.json` SHA-256 bundle hashes; a dedicated attacker with root access to the serving origin could serve modified client JS until detected.
- **Traffic analysis and exact size hiding.** The server observes transfer creation/download timestamps, approximate total ciphertext size (exact plaintext size plus 16 bytes per chunk), chunk count, and the `transferId` being fetched. FileFerry does not pad files to power-of-two buckets or hide network timing.

---

## 2. Primitives & Parameters

All primitives are native WebCrypto (`SubtleCrypto`) algorithms requiring zero WebAssembly and zero third-party crypto packages:

| Parameter | Value |
| --- | --- |
| Container version | `1` |
| Symmetric AEAD | **AES-256-GCM** (256-bit key, 96-bit nonce, 128-bit authentication tag) |
| Key derivation (KDF) | **HKDF-SHA-256** (RFC 5869) |
| Optional passphrase KDF | **PBKDF2-SHA-256**, `600,000` iterations, 32-byte output |
| Master secret (`K_master`) | 32 cryptographically random bytes (`crypto.getRandomValues`), encoded as 43-char unpadded base64url (RFC 4648 §5) |
| Default chunk plaintext size (`CHUNK_SIZE`) | `5 * 1024 * 1024` = `5,242,880` bytes (5 MiB) |
| Max chunk ciphertext size | `5,242,880 + 16` = `5,242,896` bytes |
| Verification fingerprint | 4 words from the canonical BIP-39 English 2048-word list (44 bits) |

Zero plaintext fallback: clients MUST abort before uploading or downloading if `crypto.subtle` or `crypto.getRandomValues` is unavailable (non-secure context).

---

## 3. Master Secret & URL Fragment (`#k=`)

1. The sender generates a 256-bit random secret `K_master` (32 bytes) and encodes it using **unpadded base64url** (alphabet `A-Z`, `a-z`, `0-9`, `-`, `_`; exact length 43 characters).
2. The share URL has the form:
   ```text
   https://fileferry.app/d/<transferId>#k=<base64url(K_master)>
   ```
3. Browsers never transmit URL fragments in HTTP requests or `Referer` headers. Clients MUST NEVER copy `#k=` into any URL path, query parameter, HTTP header, request body, or console log.
4. Strict base64url decoders MUST reject padding (`=`), standard base64 characters (`+`, `/`), whitespace, lengths other than 43 characters for `K_master`, and non-zero unused trailing bits.

---

## 4. Key Schedule

Every transfer has a unique server-generated `transferId` (128-bit random unpadded base64url, 22 characters; container implementations accept ASCII `[A-Za-z0-9_-]{1,128}`).

### 4.1 Optional Passphrase Mixing (PBKDF2-SHA-256)

When the sender sets an optional non-empty passphrase:

1. Normalize the passphrase to **Unicode NFC** (`passphrase.normalize('NFC')`) and encode as UTF-8 bytes.
2. Derive 32 bytes:
   ```text
   salt_pass = UTF-8("fileferry-v1-passphrase:" || transferId)
   K_pass    = PBKDF2-SHA-256(password = UTF-8(NFC(passphrase)), salt = salt_pass, iterations = 600_000, dkLen = 32)
   ```
3. Construct the HKDF input keying material (`IKM`):
   - **Without passphrase:** `IKM = K_master` (32 bytes)
   - **With passphrase:** `IKM = K_master || K_pass` (64 bytes)

Clients run PBKDF2 inside a Web Worker so the main thread stays responsive during the 600,000 iterations.

### 4.2 HKDF-SHA-256 Subkey Derivation

Using `salt = UTF-8(transferId)` and the `IKM` above:

| Output | Length | HKDF `info` (UTF-8) | Purpose |
| --- | --- | --- | --- |
| `K_meta` | 32 bytes | `"fileferry-v1-meta:" \|\| transferId` | AES-256-GCM key for the encrypted manifest |
| `K_data` | 32 bytes | `"fileferry-v1-data:" \|\| transferId` | AES-256-GCM key for STREAM file chunks |
| `noncePrefix` | 12 bytes | `"fileferry-v1-nonce:" \|\| transferId` | 96-bit base nonce XORed per chunk |
| `K_auth` | 32 bytes | `"fileferry-v1-auth:" \|\| transferId` | Client download authorization proof |
| `verifyBytes` | 6 bytes | `"fileferry-v1-verify:" \|\| transferId` | Source entropy for the 4-word BIP-39 code |

WebCrypto clients import `K_meta` and `K_data` with `extractable: false` and a single usage (`["encrypt"]` on upload or `["decrypt"]` on download, never both), and zero (`fill(0)`) raw key buffers immediately after import.

### 4.3 Download Authorization Proof (`K_auth`)

- After creating an upload session (`POST /api/transfers`) and receiving the server-assigned `transferId`, the sender derives `K_auth` and computes:
  ```text
  authHash = lowercase_hex(SHA-256(UTF-8("fileferry-v1-auth-hash:") || K_auth))
  ```
  and commits `authHash` (64 lowercase hex characters) alongside `encryptedManifest` and `manifestIv` in `POST /api/transfers/:id/complete` (callers may also pre-supply `authHash` at creation if already bound).
- To fetch encrypted metadata (`GET /api/transfers/:id/meta`) or claim a download lease (`POST /api/transfers/:id/claim`), the recipient sends header:
  ```text
  X-FileFerry-Auth: <unpadded-base64url(K_auth)>
  ```
- The server decodes the 32-byte `K_auth`, computes `SHA-256(UTF-8("fileferry-v1-auth-hash:") || K_auth)`, and compares it in constant time (`timingSafeEqual`) against `transfers.auth_hash`.
- Because `K_auth` is derived independently via HKDF from `IKM`, possessing `K_auth` reveals nothing about `K_meta` or `K_data`, while proving knowledge of both `#k=` and any passphrase before the server releases the encrypted manifest or decrements `downloads_used`.

### 4.4 4-Word BIP-39 Verification Fingerprint

The 4-word safety code allows sender and recipient to verify out of band (e.g., over voice or chat) that they share the same `transferId`, `#k=`, and passphrase without speaking the secret itself.

From the 6-byte `verifyBytes = [b0, b1, b2, b3, b4, b5]`, extract four consecutive 11-bit unsigned big-endian integers from the top 44 bits (low 4 bits of `b5` are ignored):

```text
i0 = (b0 << 3) | (b1 >>> 5)                          // bits  0..10
i1 = ((b1 & 0x1f) << 6) | (b2 >>> 2)                 // bits 11..21
i2 = ((b2 & 0x03) << 9) | (b3 << 1) | (b4 >>> 7)     // bits 22..32
i3 = ((b4 & 0x7f) << 4) | (b5 >>> 4)                 // bits 33..43
```

Each index `i ∈ [0, 2047]` selects `WORDS[i]` from the canonical BIP-39 English 2048-word list (`web/src/lib/crypto/words.json`, SHA-256 `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`).

---

## 5. STREAM Chunked AEAD Format

All files in a transfer are concatenated logically in manifest order into a single byte stream of length `totalSize` (`>= 0`). The stream is split into fixed-size chunks of `chunkSize` bytes (default `5,242,880` bytes):

- **Chunk count:**
  - If `totalSize === 0`, `totalChunks = 1`: chunk `0` has 0 plaintext bytes and `isFinal = 1`, producing a 16-byte GCM authentication tag.
  - If `totalSize > 0`, `totalChunks = ceil(totalSize / chunkSize)`. Chunks `0 .. totalChunks - 2` each contain exactly `chunkSize` plaintext bytes with `isFinal = 0`; chunk `totalChunks - 1` contains `1 .. chunkSize` plaintext bytes with `isFinal = 1`.
- **Per-chunk 96-bit nonce (12 bytes):**
  ```text
  counterMask = 0x00 || 0x00 || 0x00 || uint64_be(chunkIndex) || uint8(isFinal)
  nonce       = noncePrefix XOR counterMask
  ```
  where `isFinal` is `0x01` for the final chunk and `0x00` for all non-final chunks.
- **Per-chunk Additional Authenticated Data (AAD):**
  ```text
  AAD = UTF-8("fileferry-v1-chunk:") || UTF-8(transferId) || uint64_be(chunkIndex) || uint8(isFinal)
  ```
- **Chunk ciphertext:**
  ```text
  ciphertext = AES-256-GCM-Encrypt(key = K_data, iv = nonce, plaintext = chunkPlaintext, aad = AAD)
  ```
  WebCrypto appends the 16-byte authentication tag directly to the ciphertext (`ciphertext.byteLength === plaintext.byteLength + 16`).

### 5.1 Decryption Validation Rules

Decryptors MUST enforce all of the following and abort immediately on violation:

1. Reject any transfer with `totalChunks < 1`.
2. Reject any chunk whose ciphertext length is `< 16` or `> chunkSize + 16`.
3. Reject any non-final chunk (`chunkIndex < totalChunks - 1`) whose decrypted plaintext length is not equal to `chunkSize`.
4. Reject any transfer where chunk `totalChunks - 1` does not authenticate with `isFinal = 1`, or where any chunk appears after `isFinal = 1`.
5. Authenticate every chunk **before** emitting its plaintext bytes to disk or to a streaming response.

---

## 6. Encrypted Manifest

### 6.1 Encryption

- **AAD:** `UTF-8("fileferry-v1-manifest:") || UTF-8(transferId)`
- **IV (`manifestIv`):** Fresh 12-byte random nonce from `crypto.getRandomValues` (stored in `transfers.manifest_iv`).
- **Plaintext:** UTF-8 JSON encoding of the Manifest v1 object below.
- **Ciphertext:** `AES-256-GCM-Encrypt(key = K_meta, iv = manifestIv, plaintext = UTF-8(json), aad = manifestAad)` (stored in `transfers.encrypted_manifest`).

### 6.2 Schema (Version 1)

```json
{
  "version": 1,
  "chunkSize": 5242880,
  "totalSize": 10485897,
  "totalChunks": 3,
  "createdAt": "2026-12-03T12:00:00.000Z",
  "note": "Optional sender note",
  "bundleSha256": "lowercase-64-char-hex",
  "files": [
    {
      "path": "folder/report.pdf",
      "size": 10485897,
      "mime": "application/pdf",
      "byteOffset": 0,
      "sha256": "lowercase-64-char-hex"
    }
  ]
}
```

Invariants enforced on parse:

- `version === 1`.
- `chunkSize` is a positive integer `<= 5,242,880`.
- `files` is a non-empty array whose entries are packed contiguously from `byteOffset = 0`: `files[0].byteOffset === 0`, `files[i].byteOffset === files[i - 1].byteOffset + files[i - 1].size`, and `sum(files[i].size) === totalSize`.
- `totalChunks === (totalSize === 0 ? 1 : Math.ceil(totalSize / chunkSize))`.
- Every `sha256` (and optional `bundleSha256`) is 64 lowercase hexadecimal characters.

### 6.3 Filename & Relative Path Sanitization

Recipients NEVER trust decrypted `path` values directly. Before displaying, saving to disk, or writing entries into a client-side ZIP archive, `sanitizeRelativePath()` enforces:

1. Reject/strip null bytes (`\x00`), ASCII control characters (`0x00–0x1F`, `0x7F`), and Unicode bidirectional override/isolate characters (`U+202A–U+202E`, `U+2066–U+2069`, `U+200E`, `U+200F`, `U+061C`).
2. Normalize `\` to `/`, strip leading/trailing slashes and Windows drive prefixes (`^[A-Za-z]:`).
3. Split into path segments; drop empty segments, `.` segments, and reject any `..` traversal segment.
4. Strip trailing dots and spaces from each segment (Windows filesystem safety).
5. Prefix Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, case-insensitive, with or without extension) with `_`.
6. Clamp each segment to 255 UTF-8 bytes and total path length to 1,024 characters; fall back to `file` when nothing remains.
7. Deduplicate colliding file paths (case-insensitively) and file-vs-directory prefix collisions deterministically (`name (2).ext`, etc.).

---

## 7. Random-Access Single-File Decryption

Because files are packed sequentially at `[byteOffset, byteOffset + size)` in the logical plaintext stream, downloading a single file from a multi-file bundle only fetches and decrypts the overlapping encrypted chunks:

- If `size === 0`, zero chunks need to be decrypted (empty file; still verify `sha256` matches empty SHA-256 `e3b0c442...`).
- Otherwise:
  - `startChunk = Math.floor(byteOffset / chunkSize)`
  - `endChunk = Math.floor((byteOffset + size - 1) / chunkSize)`
  - Within `startChunk`, slice starting at `firstChunkOffset = byteOffset - startChunk * chunkSize`.
  - Within `endChunk`, slice ending at `lastChunkEnd = (byteOffset + size) - endChunk * chunkSize`.

Every fetched chunk is fully AES-256-GCM authenticated before slicing.

---

## 8. Canonical Test Vectors

[`web/src/lib/crypto/crypto-vectors.json`](../web/src/lib/crypto/crypto-vectors.json) contains deterministic test vectors covering:

1. `empty-file` — 0-byte file (`chunkSize = 5 MiB`, 1 final empty chunk with 16-byte GCM tag)
2. `one-byte-file` — 1-byte file (`0x42`, `chunkSize = 5 MiB`)
3. `multi-chunk-small` — 3-chunk stream (`chunkSize = 64`, 2 full chunks + 22-byte tail, inline ciphertext)
4. `multi-file-folder-bundle` — 3 files across nested folders + empty file + sender note + encrypted manifest
5. `passphrase-protected` — PBKDF2-SHA-256 (600,000 iterations) passphrase mixing + 4-word BIP-39 code
6. `exact-5mib-boundary` — exact `5,242,880`-byte deterministic pattern (`chunkSize = 5 MiB`, 1 final chunk verified by ciphertext SHA-256 and 16-byte GCM tag)
7. `multi-chunk-5mib` — `10,485,897`-byte deterministic pattern (2 full 5 MiB chunks + 137-byte tail, every chunk verified by ciphertext SHA-256 and 16-byte GCM tag)
8. Negative vectors — 1-bit ciphertext flip, 1-bit manifest flip, swapped chunks, truncated final chunk, extra trailing chunk, wrong `transferId`, and wrong passphrase.

Deterministic large-file pattern generator (`pattern-u8-v1`): byte `i` (`0 <= i < length`) equals `((i * 251 + seed) & 0xff)`.

Regenerate vectors from `web/` with:

```sh
node scripts/crypto-vectors.ts
```

---

## 9. Measured Benchmarks

*(Populated in Phase 5 (`P5.3`) by `pnpm transfer:load`.)*
