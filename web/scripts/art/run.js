#!/usr/bin/env node
// Deterministic FileFerry art generator (`pnpm art`).
//
//   node scripts/art/run.js                   # write generated SVG glyphs & icons into web/
//   node scripts/art/run.js --preview <dir>   # write into <dir> outside repo for inspection
//   node scripts/art/run.js --check           # exit 1 if tracked generated files drifted
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { renderFaviconSvg, renderIconPng } from './icons.js';
import { decodePng } from './png.js';
import { GLYPHS, renderGlyphsModule, renderGlyphSvg } from './ui.js';

const WEB = resolve(import.meta.dirname, '..', '..');

/**
 * Build the complete map of relative output paths -> file contents (string | Uint8Array).
 * @returns {Map<string, string | Uint8Array>}
 */
export function buildArtFiles() {
	/** @type {Map<string, string | Uint8Array>} */
	const files = new Map();

	// 1. Typed glyph manifest + standalone SVGs under src/lib/art/
	files.set('src/lib/art/glyphs.ts', renderGlyphsModule());
	for (const name of Object.keys(GLYPHS).sort()) {
		files.set(`src/lib/art/svg/${name}.svg`, renderGlyphSvg(name));
	}

	// 2. Favicon SVG + raster icons under static/
	files.set('static/favicon.svg', renderFaviconSvg());
	files.set('static/icons/favicon-32.png', renderIconPng(32, { rounded: true }));
	files.set('static/icons/apple-touch-icon.png', renderIconPng(180, { rounded: false }));
	files.set('static/icons/icon-192.png', renderIconPng(192, { rounded: true }));
	files.set('static/icons/icon-512.png', renderIconPng(512, { rounded: true }));
	files.set('static/icons/icon-maskable-512.png', renderIconPng(512, { maskable: true }));

	return files;
}

/**
 * Compare expected content with existing file on disk (comparing decoded pixels
 * for PNGs so zlib version differences never trigger false drift).
 * @param {string} absPath
 * @param {string | Uint8Array} expected
 */
function matchesOnDisk(absPath, expected) {
	try {
		if (typeof expected === 'string') {
			return readFileSync(absPath, 'utf8') === expected;
		}
		const actual = new Uint8Array(readFileSync(absPath));
		if (actual.length === expected.length && actual.every((b, i) => b === expected[i])) {
			return true;
		}
		if (absPath.endsWith('.png')) {
			const a = decodePng(actual);
			const b = decodePng(expected);
			return (
				a.width === b.width &&
				a.height === b.height &&
				a.data.length === b.data.length &&
				a.data.every((v, i) => v === b.data[i])
			);
		}
		return false;
	} catch {
		return false;
	}
}

const args = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
	const checkMode = args.includes('--check');
	const previewIdx = args.indexOf('--preview');
	const targetRoot =
		previewIdx !== -1 && args[previewIdx + 1] ? resolve(args[previewIdx + 1]) : WEB;

	const files = buildArtFiles();
	if (checkMode) {
		/** @type {string[]} */
		const drifted = [];
		for (const [rel, content] of files) {
			if (!matchesOnDisk(join(targetRoot, rel), content)) {
				drifted.push(rel);
			}
		}
		if (drifted.length) {
			console.error(`Art drift detected in ${drifted.length} file(s): ${drifted.join(', ')}`);
			process.exit(1);
		}
		console.log(`Art check passed: ${files.size} generated file(s) up to date.`);
	} else {
		for (const [rel, content] of files) {
			const abs = join(targetRoot, rel);
			mkdirSync(dirname(abs), { recursive: true });
			writeFileSync(abs, content);
		}
		console.log(`Generated ${files.size} art file(s) in ${targetRoot}.`);
	}
}
