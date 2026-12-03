/**
 * Deterministic generator for FileFerry Container v1 canonical test vectors
 * (`web/src/lib/crypto/crypto-vectors.json`).
 *
 * Run from `web/`:
 *   node scripts/crypto-vectors.ts           # regenerate crypto-vectors.json
 *   node scripts/crypto-vectors.ts --check   # verify committed JSON matches generator
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeMasterSecret } from '../src/lib/crypto/base64url.ts';
import {
	buildChunkAad,
	buildChunkNonce,
	buildManifestAad,
	CHUNK_SIZE,
	chunkCountForSize,
	CONTAINER_VERSION,
	fromHex,
	generatePatternBytes,
	PBKDF2_ITERATIONS,
	toHex,
	utf8Encode
} from '../src/lib/crypto/constants.ts';
import { deriveRawKeyMaterial } from '../src/lib/crypto/hkdf.ts';
import { derivePassphraseKey } from '../src/lib/crypto/passphrase.ts';

interface ManifestFileSpec {
	path: string;
	mime: string;
	bytes: Uint8Array<ArrayBuffer>;
}

interface InlineChunkVector {
	index: number;
	isFinal: boolean;
	nonceHex: string;
	aadHex: string;
	plaintextHex: string;
	ciphertextHex: string;
	ciphertextSha256: string;
}

interface PatternChunkVector {
	index: number;
	isFinal: boolean;
	nonceHex: string;
	aadHex: string;
	plaintextLength: number;
	ciphertextLength: number;
	ciphertextSha256: string;
	tagHex: string;
}

interface TransferVector {
	name: string;
	description: string;
	transferId: string;
	masterSecretHex: string;
	masterSecretBase64Url: string;
	passphrase: string | null;
	pbkdf2Iterations: number | null;
	passphraseKeyHex: string | null;
	derived: {
		metaKeyHex: string;
		dataKeyHex: string;
		noncePrefixHex: string;
		authProofHex: string;
		authProofBase64Url: string;
		authHashHex: string;
		verifyBytesHex: string;
		verifyWords: [string, string, string, string];
	};
	manifest: {
		json: string;
		ivHex: string;
		aadHex: string;
		ciphertextHex: string;
	};
	chunkSize: number;
	totalSize: number;
	totalChunks: number;
	payloadEncoding: 'inline' | 'pattern-u8-v1';
	patternSeed: number | null;
	chunks: (InlineChunkVector | PatternChunkVector)[];
}

interface NegativeVector {
	name: string;
	description: string;
	sourceVector: string;
	mutation:
		| { kind: 'bit_flip_chunk'; chunkIndex: number; byteOffset: number; bitMask: number }
		| { kind: 'bit_flip_manifest'; byteOffset: number; bitMask: number }
		| { kind: 'swap_chunks'; indexA: number; indexB: number }
		| { kind: 'truncate_final_chunk' }
		| { kind: 'extra_trailing_chunk'; chunkHex: string }
		| { kind: 'wrong_transfer_id'; wrongTransferId: string }
		| { kind: 'wrong_passphrase'; wrongPassphrase: string };
	expectedFailure: string;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return toHex(new Uint8Array(digest));
}

async function encryptAesGcm(
	rawKey: Uint8Array<ArrayBuffer>,
	iv: Uint8Array<ArrayBuffer>,
	plaintext: Uint8Array<ArrayBuffer>,
	aad: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
	const key = await crypto.subtle.importKey(
		'raw',
		rawKey,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt']
	);
	const ct = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
		key,
		plaintext
	);
	return new Uint8Array(ct);
}

async function buildInlineVector(spec: {
	name: string;
	description: string;
	transferId: string;
	masterSecretHex: string;
	manifestIvHex: string;
	createdAt: string;
	chunkSize: number;
	note?: string;
	passphrase?: string;
	files: ManifestFileSpec[];
}): Promise<TransferVector> {
	const masterSecret = fromHex(spec.masterSecretHex);
	const passphraseKey = spec.passphrase
		? await derivePassphraseKey(spec.passphrase, spec.transferId, PBKDF2_ITERATIONS)
		: undefined;

	const raw = await deriveRawKeyMaterial({
		masterSecret,
		transferId: spec.transferId,
		passphraseKey
	});

	let offset = 0;
	const manifestFiles = [];
	const payloadParts: Uint8Array<ArrayBuffer>[] = [];
	for (const file of spec.files) {
		const digest = await sha256Hex(file.bytes);
		manifestFiles.push({
			path: file.path,
			size: file.bytes.byteLength,
			mime: file.mime,
			byteOffset: offset,
			sha256: digest
		});
		offset += file.bytes.byteLength;
		payloadParts.push(file.bytes);
	}

	const totalSize = offset;
	const totalChunks = chunkCountForSize(totalSize, spec.chunkSize);
	const payload = new Uint8Array(totalSize);
	let cursor = 0;
	for (const part of payloadParts) {
		payload.set(part, cursor);
		cursor += part.byteLength;
	}
	const bundleSha256 = await sha256Hex(payload);

	const manifestObj: Record<string, unknown> = {
		version: CONTAINER_VERSION,
		chunkSize: spec.chunkSize,
		totalSize,
		totalChunks,
		createdAt: spec.createdAt,
		...(spec.note !== undefined ? { note: spec.note } : {}),
		bundleSha256,
		files: manifestFiles
	};
	const manifestJson = JSON.stringify(manifestObj);
	const manifestIv = fromHex(spec.manifestIvHex);
	const manifestAad = buildManifestAad(spec.transferId);
	const manifestCt = await encryptAesGcm(
		raw.metaKeyBytes,
		manifestIv,
		utf8Encode(manifestJson),
		manifestAad
	);

	const chunks: InlineChunkVector[] = [];
	for (let index = 0; index < totalChunks; index++) {
		const isFinal = index === totalChunks - 1;
		const start = index * spec.chunkSize;
		const end = Math.min(start + spec.chunkSize, totalSize);
		const slice = payload.slice(start, end);
		const nonce = buildChunkNonce(raw.noncePrefix, index, isFinal);
		const aad = buildChunkAad(spec.transferId, index, isFinal);
		const ct = await encryptAesGcm(raw.dataKeyBytes, nonce, slice, aad);
		chunks.push({
			index,
			isFinal,
			nonceHex: toHex(nonce),
			aadHex: toHex(aad),
			plaintextHex: toHex(slice),
			ciphertextHex: toHex(ct),
			ciphertextSha256: await sha256Hex(ct)
		});
	}

	return {
		name: spec.name,
		description: spec.description,
		transferId: spec.transferId,
		masterSecretHex: spec.masterSecretHex,
		masterSecretBase64Url: encodeMasterSecret(masterSecret),
		passphrase: spec.passphrase ?? null,
		pbkdf2Iterations: spec.passphrase ? PBKDF2_ITERATIONS : null,
		passphraseKeyHex: passphraseKey ? toHex(passphraseKey) : null,
		derived: {
			metaKeyHex: toHex(raw.metaKeyBytes),
			dataKeyHex: toHex(raw.dataKeyBytes),
			noncePrefixHex: toHex(raw.noncePrefix),
			authProofHex: toHex(raw.authProof),
			authProofBase64Url: raw.authProofBase64Url,
			authHashHex: raw.authHashHex,
			verifyBytesHex: toHex(raw.verifyBytes),
			verifyWords: [...raw.verifyWords] as [string, string, string, string]
		},
		manifest: {
			json: manifestJson,
			ivHex: spec.manifestIvHex,
			aadHex: toHex(manifestAad),
			ciphertextHex: toHex(manifestCt)
		},
		chunkSize: spec.chunkSize,
		totalSize,
		totalChunks,
		payloadEncoding: 'inline',
		patternSeed: null,
		chunks
	};
}

async function buildPatternVector(spec: {
	name: string;
	description: string;
	transferId: string;
	masterSecretHex: string;
	manifestIvHex: string;
	createdAt: string;
	fileName: string;
	mime: string;
	totalSize: number;
	seed: number;
	chunkSize: number;
}): Promise<TransferVector> {
	const masterSecret = fromHex(spec.masterSecretHex);
	const raw = await deriveRawKeyMaterial({
		masterSecret,
		transferId: spec.transferId
	});

	const payload = generatePatternBytes(spec.totalSize, spec.seed);
	const fileSha256 = await sha256Hex(payload);
	const totalChunks = chunkCountForSize(spec.totalSize, spec.chunkSize);

	const manifestObj = {
		version: CONTAINER_VERSION,
		chunkSize: spec.chunkSize,
		totalSize: spec.totalSize,
		totalChunks,
		createdAt: spec.createdAt,
		bundleSha256: fileSha256,
		files: [
			{
				path: spec.fileName,
				size: spec.totalSize,
				mime: spec.mime,
				byteOffset: 0,
				sha256: fileSha256
			}
		]
	};
	const manifestJson = JSON.stringify(manifestObj);
	const manifestIv = fromHex(spec.manifestIvHex);
	const manifestAad = buildManifestAad(spec.transferId);
	const manifestCt = await encryptAesGcm(
		raw.metaKeyBytes,
		manifestIv,
		utf8Encode(manifestJson),
		manifestAad
	);

	const chunks: PatternChunkVector[] = [];
	for (let index = 0; index < totalChunks; index++) {
		const isFinal = index === totalChunks - 1;
		const start = index * spec.chunkSize;
		const end = Math.min(start + spec.chunkSize, spec.totalSize);
		const slice = payload.slice(start, end);
		const nonce = buildChunkNonce(raw.noncePrefix, index, isFinal);
		const aad = buildChunkAad(spec.transferId, index, isFinal);
		const ct = await encryptAesGcm(raw.dataKeyBytes, nonce, slice, aad);
		chunks.push({
			index,
			isFinal,
			nonceHex: toHex(nonce),
			aadHex: toHex(aad),
			plaintextLength: slice.byteLength,
			ciphertextLength: ct.byteLength,
			ciphertextSha256: await sha256Hex(ct),
			tagHex: toHex(ct.subarray(ct.byteLength - 16))
		});
	}

	return {
		name: spec.name,
		description: spec.description,
		transferId: spec.transferId,
		masterSecretHex: spec.masterSecretHex,
		masterSecretBase64Url: encodeMasterSecret(masterSecret),
		passphrase: null,
		pbkdf2Iterations: null,
		passphraseKeyHex: null,
		derived: {
			metaKeyHex: toHex(raw.metaKeyBytes),
			dataKeyHex: toHex(raw.dataKeyBytes),
			noncePrefixHex: toHex(raw.noncePrefix),
			authProofHex: toHex(raw.authProof),
			authProofBase64Url: raw.authProofBase64Url,
			authHashHex: raw.authHashHex,
			verifyBytesHex: toHex(raw.verifyBytes),
			verifyWords: [...raw.verifyWords] as [string, string, string, string]
		},
		manifest: {
			json: manifestJson,
			ivHex: spec.manifestIvHex,
			aadHex: toHex(manifestAad),
			ciphertextHex: toHex(manifestCt)
		},
		chunkSize: spec.chunkSize,
		totalSize: spec.totalSize,
		totalChunks,
		payloadEncoding: 'pattern-u8-v1',
		patternSeed: spec.seed,
		chunks
	};
}

async function generateAllVectors() {
	const emptyFile = await buildInlineVector({
		name: 'empty-file',
		description: '0-byte file producing 1 final empty chunk (16-byte GCM authentication tag).',
		transferId: 'ff_vec_empty_000000001',
		masterSecretHex: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
		manifestIvHex: 'a0a1a2a3a4a5a6a7a8a9aaab',
		createdAt: '2026-12-03T00:00:00.000Z',
		chunkSize: CHUNK_SIZE,
		files: [{ path: 'empty.txt', mime: 'text/plain', bytes: new Uint8Array(0) }]
	});

	const oneByteFile = await buildInlineVector({
		name: 'one-byte-file',
		description: 'Single 1-byte file (0x42) encrypted as 1 final chunk.',
		transferId: 'ff_vec_onebyte_0000002',
		masterSecretHex: '1f1e1d1c1b1a191817161514131211100f0e0d0c0b0a09080706050403020100',
		manifestIvHex: 'b0b1b2b3b4b5b6b7b8b9babb',
		createdAt: '2026-12-03T00:01:00.000Z',
		chunkSize: CHUNK_SIZE,
		files: [{ path: 'byte.bin', mime: 'application/octet-stream', bytes: new Uint8Array([0x42]) }]
	});

	const multiChunkSmall = await buildInlineVector({
		name: 'multi-chunk-small',
		description: '150-byte payload split across 3 chunks (64 + 64 + 22) with inline ciphertext.',
		transferId: 'ff_vec_multichunk_0003',
		masterSecretHex: '2a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40414243444546474849',
		manifestIvHex: 'c0c1c2c3c4c5c6c7c8c9cacb',
		createdAt: '2026-12-03T00:02:00.000Z',
		chunkSize: 64,
		files: [
			{
				path: 'stream-sample.bin',
				mime: 'application/octet-stream',
				bytes: generatePatternBytes(150, 7)
			}
		]
	});

	const multiFileBundle = await buildInlineVector({
		name: 'multi-file-folder-bundle',
		description: 'Multi-file folder bundle with nested paths, an empty file, and sender note.',
		transferId: 'ff_vec_bundle_00000004',
		masterSecretHex: '55aa55aa55aa55aa0123456789abcdef55aa55aa55aa55aa0123456789abcdef',
		manifestIvHex: 'd0d1d2d3d4d5d6d7d8d9dadb',
		createdAt: '2026-12-03T00:03:00.000Z',
		chunkSize: 64,
		note: 'Verify 4-word safety code over Signal before opening.',
		files: [
			{
				path: 'docs/readme.txt',
				mime: 'text/plain; charset=utf-8',
				bytes: utf8Encode('FileFerry Container v1 multi-file bundle.\nLine two.\n')
			},
			{
				path: 'docs/empty.log',
				mime: 'text/plain',
				bytes: new Uint8Array(0)
			},
			{
				path: 'assets/logo.dat',
				mime: 'application/octet-stream',
				bytes: generatePatternBytes(90, 19)
			}
		]
	});

	const passphraseProtected = await buildInlineVector({
		name: 'passphrase-protected',
		description: 'Transfer protected with PBKDF2-SHA-256 (600,000 iterations) passphrase mixing.',
		transferId: 'ff_vec_passphrase_0005',
		masterSecretHex: '9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a0',
		manifestIvHex: 'e0e1e2e3e4e5e6e7e8e9eaeb',
		createdAt: '2026-12-03T00:04:00.000Z',
		chunkSize: CHUNK_SIZE,
		passphrase: 'harbor-lantern-99',
		note: 'Passphrase sent out of band.',
		files: [
			{
				path: 'vault/secret.txt',
				mime: 'text/plain',
				bytes: utf8Encode('Zero-knowledge cargo sealed with key + passphrase.')
			}
		]
	});

	const exact5MiB = await buildPatternVector({
		name: 'exact-5mib-boundary',
		description: 'Exact 5 MiB (5,242,880 bytes) single-chunk boundary vector.',
		transferId: 'ff_vec_exact5m_0000006',
		masterSecretHex: '3141592653589793238462643383279502884197169399375105820974944592',
		manifestIvHex: 'f0f1f2f3f4f5f6f7f8f9fafb',
		createdAt: '2026-12-03T00:05:00.000Z',
		fileName: 'exact-5mib.bin',
		mime: 'application/octet-stream',
		totalSize: CHUNK_SIZE,
		seed: 13,
		chunkSize: CHUNK_SIZE
	});

	const multiChunk5MiB = await buildPatternVector({
		name: 'multi-chunk-5mib',
		description: 'Multi-chunk 5 MiB stream: 2 full 5 MiB chunks + 137-byte final tail.',
		transferId: 'ff_vec_multi5m_0000007',
		masterSecretHex: '2718281828459045235360287471352662497757247093699959574966967627',
		manifestIvHex: '0102030405060708090a0b0c',
		createdAt: '2026-12-03T00:06:00.000Z',
		fileName: 'multi-5mib.bin',
		mime: 'application/octet-stream',
		totalSize: CHUNK_SIZE * 2 + 137,
		seed: 29,
		chunkSize: CHUNK_SIZE
	});

	// Build a valid-looking extra chunk (chunk index 3, isFinal=1) for extra-trailing-chunk test.
	const mcRaw = await deriveRawKeyMaterial({
		masterSecret: fromHex(multiChunkSmall.masterSecretHex),
		transferId: multiChunkSmall.transferId
	});
	const extraNonce = buildChunkNonce(mcRaw.noncePrefix, 3, true);
	const extraAad = buildChunkAad(multiChunkSmall.transferId, 3, true);
	const extraChunkCt = await encryptAesGcm(
		mcRaw.dataKeyBytes,
		extraNonce,
		utf8Encode('trailing'),
		extraAad
	);

	const negativeVectors: NegativeVector[] = [
		{
			name: 'bit-flip-ciphertext',
			description: '1-bit flip in chunk 0 ciphertext must abort AES-GCM authentication.',
			sourceVector: 'one-byte-file',
			mutation: { kind: 'bit_flip_chunk', chunkIndex: 0, byteOffset: 0, bitMask: 0x01 },
			expectedFailure: 'chunk_auth_failed'
		},
		{
			name: 'bit-flip-manifest',
			description: '1-bit flip in encrypted manifest must abort manifest decryption.',
			sourceVector: 'multi-file-folder-bundle',
			mutation: { kind: 'bit_flip_manifest', byteOffset: 4, bitMask: 0x80 },
			expectedFailure: 'manifest_auth_failed'
		},
		{
			name: 'swapped-chunks',
			description: 'Swapping chunk 0 and chunk 1 breaks nonce & AAD chunkIndex binding.',
			sourceVector: 'multi-chunk-small',
			mutation: { kind: 'swap_chunks', indexA: 0, indexB: 1 },
			expectedFailure: 'chunk_auth_failed'
		},
		{
			name: 'truncated-final-chunk',
			description: 'Dropping the final chunk leaves chunk 1 with isFinal=0, rejecting stream end.',
			sourceVector: 'multi-chunk-small',
			mutation: { kind: 'truncate_final_chunk' },
			expectedFailure: 'chunk_auth_failed'
		},
		{
			name: 'extra-trailing-chunk',
			description: 'Appending an extra chunk after isFinal=1 violates manifest totalChunks.',
			sourceVector: 'multi-chunk-small',
			mutation: { kind: 'extra_trailing_chunk', chunkHex: toHex(extraChunkCt) },
			expectedFailure: 'unexpected_trailing_chunk'
		},
		{
			name: 'wrong-transfer-id',
			description: 'Transplanting ciphertext under another transferId fails key and AAD binding.',
			sourceVector: 'one-byte-file',
			mutation: { kind: 'wrong_transfer_id', wrongTransferId: 'ff_vec_other_999999999' },
			expectedFailure: 'manifest_and_chunk_auth_failed'
		},
		{
			name: 'wrong-passphrase',
			description: 'Wrong passphrase yields distinct K_auth and fails manifest & chunk decryption.',
			sourceVector: 'passphrase-protected',
			mutation: { kind: 'wrong_passphrase', wrongPassphrase: 'harbor-lantern-98' },
			expectedFailure: 'auth_and_decryption_failed'
		}
	];

	return {
		format: 'fileferry-container-v1-vectors',
		version: CONTAINER_VERSION,
		chunkSizeDefault: CHUNK_SIZE,
		pbkdf2Iterations: PBKDF2_ITERATIONS,
		bip39WordlistSha256: '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda',
		vectors: [
			emptyFile,
			oneByteFile,
			multiChunkSmall,
			multiFileBundle,
			passphraseProtected,
			exact5MiB,
			multiChunk5MiB
		],
		negativeVectors
	};
}

const outPath = resolve(import.meta.dirname, '..', 'src', 'lib', 'crypto', 'crypto-vectors.json');
const checkMode = process.argv.includes('--check');

const payload = await generateAllVectors();
const serialized = JSON.stringify(payload, null, '\t') + '\n';

if (checkMode) {
	const current = readFileSync(outPath, 'utf8');
	if (current !== serialized) {
		console.error('crypto-vectors.json is out of date. Run: node scripts/crypto-vectors.ts');
		process.exit(1);
	}
	console.log(
		`crypto-vectors.json verified (${payload.vectors.length} positive, ${payload.negativeVectors.length} negative vectors).`
	);
} else {
	writeFileSync(outPath, serialized, 'utf8');
	console.log(
		`Wrote ${outPath} (${payload.vectors.length} positive, ${payload.negativeVectors.length} negative vectors, ${Buffer.byteLength(serialized)} bytes).`
	);
}
