// Pure TypeScript streaming store-mode ZIP / ZIP64 generator (`ReadableStream<Uint8Array>`).
// Packs decrypted file streams on the fly with CRC-32 and O(1) memory (zero full-archive RAM
// buffering; store mode avoids double-compression waste and maximizes throughput).
// Strictly pure TypeScript (zero Svelte/DOM/Node-only imports).

import { utf8Encode } from './constants.ts';
import { sanitizeAndDeduplicatePaths } from './manifest.ts';

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_DATA_DESCRIPTOR = 0x08074b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_EOCD_LOCATOR = 0x07064b50;
const SIG_EOCD = 0x06054b50;

// General purpose bit flag: bit 3 (data descriptor) | bit 11 (UTF-8 filename).
const GP_FLAGS_STREAM_UTF8 = 0x0808;
const METHOD_STORE = 0;
const VERSION_STANDARD = 20;
const VERSION_ZIP64 = 45;
const ZIP64_EXTRA_TAG = 0x0001;
const UINT32_MAX = 0xffff_ffffn;
const UINT16_MAX = 0xffff;

// Standard IEEE 802.3 CRC-32 lookup table.
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
	let c = i;
	for (let k = 0; k < 8; k++) {
		c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	CRC32_TABLE[i] = c >>> 0;
}

export function crc32Update(crc: number, chunk: Uint8Array): number {
	let c = crc >>> 0;
	for (let i = 0; i < chunk.byteLength; i++) {
		c = CRC32_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
	}
	return c >>> 0;
}

export function crc32(data: Uint8Array): number {
	return (crc32Update(0xffff_ffff, data) ^ 0xffff_ffff) >>> 0;
}

export interface ZipStreamEntry {
	/** Relative path inside the ZIP archive (sanitized and deduplicated automatically). */
	path: string;
	/** Known plaintext byte length (used to select 32-bit vs ZIP64 descriptor upfront). */
	size?: number;
	/** Optional modification timestamp (defaults to UTC 2026-01-01 when omitted). */
	modifiedAt?: Date;
	/** Async or sync iterable yielding plaintext chunks for this file. */
	stream: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}

export interface ZipStreamOptions {
	/** Force ZIP64 records even for small archives (useful for ZIP64 interoperability testing). */
	forceZip64?: boolean;
}

interface CentralDirRecord {
	nameBytes: Uint8Array<ArrayBuffer>;
	crc32: number;
	size: bigint;
	localHeaderOffset: bigint;
	dosTime: number;
	dosDate: number;
	zip64: boolean;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
	const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
	const month = date.getUTCMonth() + 1;
	const day = date.getUTCDate();
	const hours = date.getUTCHours();
	const minutes = date.getUTCMinutes();
	const seconds = Math.floor(date.getUTCSeconds() / 2);

	const dosTime = (hours << 11) | (minutes << 5) | seconds;
	const dosDate = ((year - 1980) << 9) | (month << 5) | day;
	return { dosTime, dosDate };
}

function buildLocalFileHeader(params: {
	nameBytes: Uint8Array<ArrayBuffer>;
	dosTime: number;
	dosDate: number;
	zip64: boolean;
}): Uint8Array<ArrayBuffer> {
	const { nameBytes, dosTime, dosDate, zip64 } = params;
	// With data descriptor (bit 3), sizes and CRC are 0 in the local header (ZIP64 extra not
	// required in local header when sizes are 0, only versionNeeded = 45 so unzip reads 64-bit DD).
	const buf = new Uint8Array(30 + nameBytes.byteLength);
	const view = new DataView(buf.buffer);
	view.setUint32(0, SIG_LOCAL_FILE_HEADER, true);
	view.setUint16(4, zip64 ? VERSION_ZIP64 : VERSION_STANDARD, true);
	view.setUint16(6, GP_FLAGS_STREAM_UTF8, true);
	view.setUint16(8, METHOD_STORE, true);
	view.setUint16(10, dosTime, true);
	view.setUint16(12, dosDate, true);
	view.setUint32(14, 0, true); // crc32 (in data descriptor)
	view.setUint32(18, 0, true); // compressed size (in data descriptor)
	view.setUint32(22, 0, true); // uncompressed size (in data descriptor)
	view.setUint16(26, nameBytes.byteLength, true);
	view.setUint16(28, 0, true); // extra field length
	buf.set(nameBytes, 30);
	return buf;
}

function buildDataDescriptor(
	crcValue: number,
	size: bigint,
	zip64: boolean
): Uint8Array<ArrayBuffer> {
	if (zip64) {
		const buf = new Uint8Array(24);
		const view = new DataView(buf.buffer);
		view.setUint32(0, SIG_DATA_DESCRIPTOR, true);
		view.setUint32(4, crcValue, true);
		view.setBigUint64(8, size, true);
		view.setBigUint64(16, size, true);
		return buf;
	}
	const buf = new Uint8Array(16);
	const view = new DataView(buf.buffer);
	view.setUint32(0, SIG_DATA_DESCRIPTOR, true);
	view.setUint32(4, crcValue, true);
	view.setUint32(8, Number(size), true);
	view.setUint32(12, Number(size), true);
	return buf;
}

function buildCentralDirHeader(rec: CentralDirRecord): Uint8Array<ArrayBuffer> {
	const needsSize64 = rec.zip64 || rec.size >= UINT32_MAX;
	const needsOffset64 = rec.zip64 || rec.localHeaderOffset >= UINT32_MAX;
	const needsExtra = needsSize64 || needsOffset64;

	let extraPayloadBytes = 0;
	if (needsSize64) extraPayloadBytes += 16; // uncompressed (8) + compressed (8)
	if (needsOffset64) extraPayloadBytes += 8; // local header offset (8)
	const extraTotalBytes = needsExtra ? 4 + extraPayloadBytes : 0;

	const buf = new Uint8Array(46 + rec.nameBytes.byteLength + extraTotalBytes);
	const view = new DataView(buf.buffer);
	const version = needsExtra ? VERSION_ZIP64 : VERSION_STANDARD;

	view.setUint32(0, SIG_CENTRAL_DIR_HEADER, true);
	view.setUint16(4, (3 << 8) | version, true); // version made by: Unix + spec version
	view.setUint16(6, version, true);
	view.setUint16(8, GP_FLAGS_STREAM_UTF8, true);
	view.setUint16(10, METHOD_STORE, true);
	view.setUint16(12, rec.dosTime, true);
	view.setUint16(14, rec.dosDate, true);
	view.setUint32(16, rec.crc32, true);
	view.setUint32(20, needsSize64 ? 0xffff_ffff : Number(rec.size), true);
	view.setUint32(24, needsSize64 ? 0xffff_ffff : Number(rec.size), true);
	view.setUint16(28, rec.nameBytes.byteLength, true);
	view.setUint16(30, extraTotalBytes, true);
	view.setUint16(32, 0, true); // comment length
	view.setUint16(34, 0, true); // disk number start
	view.setUint16(36, 0, true); // internal file attributes
	view.setUint32(38, 0o100644 << 16, true); // Unix regular file 0644
	view.setUint32(42, needsOffset64 ? 0xffff_ffff : Number(rec.localHeaderOffset), true);

	buf.set(rec.nameBytes, 46);

	if (needsExtra) {
		let pos = 46 + rec.nameBytes.byteLength;
		view.setUint16(pos, ZIP64_EXTRA_TAG, true);
		pos += 2;
		view.setUint16(pos, extraPayloadBytes, true);
		pos += 2;
		if (needsSize64) {
			view.setBigUint64(pos, rec.size, true);
			pos += 8;
			view.setBigUint64(pos, rec.size, true);
			pos += 8;
		}
		if (needsOffset64) {
			view.setBigUint64(pos, rec.localHeaderOffset, true);
		}
	}

	return buf;
}

function buildEndRecords(params: {
	entryCount: number;
	centralDirSize: bigint;
	centralDirOffset: bigint;
	forceZip64: boolean;
}): Uint8Array<ArrayBuffer> {
	const { entryCount, centralDirSize, centralDirOffset, forceZip64 } = params;
	const needsZip64Eocd =
		forceZip64 ||
		entryCount >= UINT16_MAX ||
		centralDirSize >= UINT32_MAX ||
		centralDirOffset >= UINT32_MAX;

	const zip64Bytes = needsZip64Eocd ? 56 + 20 : 0;
	const buf = new Uint8Array(zip64Bytes + 22);
	const view = new DataView(buf.buffer);
	let pos = 0;

	if (needsZip64Eocd) {
		const zip64EocdOffset = centralDirOffset + centralDirSize;
		// ZIP64 End of Central Directory Record (56 bytes).
		view.setUint32(pos, SIG_ZIP64_EOCD, true);
		view.setBigUint64(pos + 4, 44n, true); // size of remaining record
		view.setUint16(pos + 12, (3 << 8) | VERSION_ZIP64, true);
		view.setUint16(pos + 14, VERSION_ZIP64, true);
		view.setUint32(pos + 16, 0, true); // disk number
		view.setUint32(pos + 20, 0, true); // disk with central dir
		view.setBigUint64(pos + 24, BigInt(entryCount), true);
		view.setBigUint64(pos + 32, BigInt(entryCount), true);
		view.setBigUint64(pos + 40, centralDirSize, true);
		view.setBigUint64(pos + 48, centralDirOffset, true);
		pos += 56;

		// ZIP64 End of Central Directory Locator (20 bytes).
		view.setUint32(pos, SIG_ZIP64_EOCD_LOCATOR, true);
		view.setUint32(pos + 4, 0, true); // disk with zip64 eocd
		view.setBigUint64(pos + 8, zip64EocdOffset, true);
		view.setUint32(pos + 16, 1, true); // total disks
		pos += 20;
	}

	// Standard End of Central Directory Record (22 bytes).
	view.setUint32(pos, SIG_EOCD, true);
	view.setUint16(pos + 4, 0, true); // disk number
	view.setUint16(pos + 6, 0, true); // disk with central dir
	view.setUint16(pos + 8, entryCount >= UINT16_MAX ? UINT16_MAX : entryCount, true);
	view.setUint16(pos + 10, entryCount >= UINT16_MAX ? UINT16_MAX : entryCount, true);
	view.setUint32(
		pos + 12,
		centralDirSize >= UINT32_MAX ? 0xffff_ffff : Number(centralDirSize),
		true
	);
	view.setUint32(
		pos + 16,
		centralDirOffset >= UINT32_MAX ? 0xffff_ffff : Number(centralDirOffset),
		true
	);
	view.setUint16(pos + 20, 0, true); // comment length
	return buf;
}

async function* generateZipChunks(
	entries: readonly ZipStreamEntry[],
	options: ZipStreamOptions
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	const safePaths = sanitizeAndDeduplicatePaths(entries.map((e) => e.path));
	const forceZip64 = options.forceZip64 ?? false;
	const defaultDate = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));

	const centralDir: CentralDirRecord[] = [];
	let offset = 0n;

	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		const nameBytes = utf8Encode(safePaths[i]!);
		const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? defaultDate);
		const expectedSize = entry.size !== undefined ? BigInt(entry.size) : undefined;
		const useZip64 =
			forceZip64 ||
			offset >= UINT32_MAX ||
			(expectedSize !== undefined && expectedSize >= UINT32_MAX);

		const localHeaderOffset = offset;
		const localHeader = buildLocalFileHeader({
			nameBytes,
			dosTime,
			dosDate,
			zip64: useZip64
		});
		yield localHeader;
		offset += BigInt(localHeader.byteLength);

		let runningCrc = 0xffff_ffff;
		let writtenSize = 0n;

		for await (const chunk of entry.stream) {
			if (chunk.byteLength === 0) continue;
			runningCrc = crc32Update(runningCrc, chunk);
			writtenSize += BigInt(chunk.byteLength);
			const copy =
				chunk.buffer instanceof ArrayBuffer
					? (chunk as Uint8Array<ArrayBuffer>)
					: new Uint8Array(chunk);
			yield copy;
			offset += BigInt(copy.byteLength);
		}

		if (expectedSize !== undefined && writtenSize !== expectedSize) {
			throw new RangeError(
				`ZIP entry "${safePaths[i]!}" yielded ${writtenSize} B, expected ${expectedSize} B.`
			);
		}
		if (!useZip64 && writtenSize >= UINT32_MAX) {
			throw new RangeError(
				`ZIP entry "${safePaths[i]!}" exceeded 4 GiB without declared size for ZIP64 framing.`
			);
		}

		const finalCrc = (runningCrc ^ 0xffff_ffff) >>> 0;
		const descriptor = buildDataDescriptor(finalCrc, writtenSize, useZip64);
		yield descriptor;
		offset += BigInt(descriptor.byteLength);

		centralDir.push({
			nameBytes,
			crc32: finalCrc,
			size: writtenSize,
			localHeaderOffset,
			dosTime,
			dosDate,
			zip64: useZip64
		});
	}

	const centralDirOffset = offset;
	let centralDirSize = 0n;

	for (const rec of centralDir) {
		const cdHeader = buildCentralDirHeader(rec);
		yield cdHeader;
		centralDirSize += BigInt(cdHeader.byteLength);
	}

	yield buildEndRecords({
		entryCount: centralDir.length,
		centralDirSize,
		centralDirOffset,
		forceZip64: forceZip64 || centralDir.some((r) => r.zip64)
	});
}

/**
 * Creates a pull-driven, O(1)-memory streaming store-mode ZIP/ZIP64 `ReadableStream`.
 * Sanitizes and deduplicates every entry path automatically.
 */
export function createZipStream(
	entries: readonly ZipStreamEntry[],
	options: ZipStreamOptions = {}
): ReadableStream<Uint8Array<ArrayBuffer>> {
	const iterator = generateZipChunks(entries, options)[Symbol.asyncIterator]();

	return new ReadableStream<Uint8Array<ArrayBuffer>>({
		async pull(controller) {
			try {
				const { done, value } = await iterator.next();
				if (done) {
					controller.close();
				} else {
					controller.enqueue(value);
				}
			} catch (error) {
				controller.error(error);
			}
		},
		async cancel() {
			await iterator.return?.(undefined);
		}
	});
}
