// Minimal deterministic 8-bit RGBA PNG encoder and decoder (zero external deps,
// Node `node:zlib` only). Used by `pnpm art`, `art.spec.ts`, and `visual-compare.ts`.
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

/** @param {Uint8Array} bytes */
function crc32(bytes) {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {string} type
 * @param {Uint8Array} data
 */
function chunk(type, data) {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	out.set(new TextEncoder().encode(type), 4);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/**
 * Encode an 8-bit RGBA image buffer into a deterministic PNG byte array.
 * @param {{ width: number; height: number; data: Uint8Array }} image
 * @returns {Uint8Array}
 */
export function encodePng({ width, height, data }) {
	const ihdr = new Uint8Array(13);
	const view = new DataView(ihdr.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, deflate, filter 0, non-interlaced
	const raw = new Uint8Array((width * 4 + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (width * 4 + 1)] = 0;
		raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
	}
	const idat = new Uint8Array(deflateSync(raw, { level: 9 }));
	const parts = [
		SIGNATURE,
		chunk('IHDR', ihdr),
		chunk('IDAT', idat),
		chunk('IEND', new Uint8Array())
	];
	const out = new Uint8Array(parts.reduce((acc, part) => acc + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/**
 * @param {number} filter
 * @param {Uint8Array} row
 * @param {Uint8Array | null} prior
 * @param {number} channels
 */
function unfilter(filter, row, prior, channels) {
	for (let i = 0; i < row.length; i++) {
		const a = i >= channels ? row[i - channels] : 0;
		const b = prior ? prior[i] : 0;
		const c = prior && i >= channels ? prior[i - channels] : 0;
		let add = 0;
		if (filter === 1) add = a;
		else if (filter === 2) add = b;
		else if (filter === 3) add = (a + b) >> 1;
		else if (filter === 4) {
			const p = a + b - c;
			const pa = Math.abs(p - a);
			const pb = Math.abs(p - b);
			const pc = Math.abs(p - c);
			add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
		} else if (filter !== 0) {
			throw new Error(`decodePng: unsupported filter ${filter}`);
		}
		row[i] = (row[i] + add) & 0xff;
	}
}

/**
 * Decode an 8-bit RGB or RGBA non-interlaced PNG into RGBA pixels.
 * @param {Uint8Array} png
 * @returns {{ width: number; height: number; data: Uint8Array }}
 */
export function decodePng(png) {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	let at = 8;
	let width = 0;
	let height = 0;
	let channels = 4;
	/** @type {Uint8Array[]} */
	const idat = [];
	while (at < png.length) {
		const length = view.getUint32(at);
		const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
		const payload = png.subarray(at + 8, at + 8 + length);
		if (type === 'IHDR') {
			width = view.getUint32(at + 8);
			height = view.getUint32(at + 12);
			const depth = payload[8];
			const colorType = payload[9];
			const interlace = payload[12];
			if (depth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
				throw new Error(`decodePng: unsupported format depth=${depth} color=${colorType}`);
			}
			channels = colorType === 2 ? 3 : 4;
		} else if (type === 'IDAT') {
			idat.push(payload);
		}
		at += 12 + length;
	}
	const joined = Buffer.concat(idat);
	const raw = inflateSync(joined);
	const stride = width * channels;
	const rows = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		const rowStart = y * (stride + 1);
		const row = rows.subarray(y * stride, (y + 1) * stride);
		row.set(raw.subarray(rowStart + 1, rowStart + 1 + stride));
		const prior = y ? rows.subarray((y - 1) * stride, y * stride) : null;
		unfilter(raw[rowStart], row, prior, channels);
	}
	if (channels === 4) return { width, height, data: rows };
	const rgba = new Uint8Array(width * height * 4).fill(255);
	for (let i = 0; i < width * height; i++) {
		rgba.set(rows.subarray(i * 3, i * 3 + 3), i * 4);
	}
	return { width, height, data: rgba };
}
