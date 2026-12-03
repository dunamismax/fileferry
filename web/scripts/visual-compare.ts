// Pixel-for-pixel screenshot comparison for `pnpm visual` captures (P0.5):
//
//   pnpm visual:compare <before dir>... <after dir> [--diff <dir>]
//
// Every PNG must exist in `after` and at least one `before` directory at the
// same dimensions. Passing multiple `before` runs allows for engine-specific
// subpixel anti-aliasing differences where the `before` runs themselves vary.
// Exits 1 on any unexpected pixel difference.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

interface Image {
	width: number;
	height: number;
	data: Uint8Array;
}

const { decodePng, encodePng } = (await import(new URL('./art/png.js', import.meta.url).href)) as {
	decodePng: (bytes: Uint8Array) => Image;
	encodePng: (image: Image) => Uint8Array;
};

function pngsUnder(dir: string): string[] {
	return readdirSync(dir, { recursive: true })
		.map(String)
		.filter((path) => path.endsWith('.png'))
		.sort();
}

const args = process.argv.slice(2).filter((arg) => arg !== '--');
const diffAt = args.indexOf('--diff');
const diffDir = diffAt === -1 ? null : resolve(args.splice(diffAt, 2)[1] ?? 'visual-diff');
if (args.length < 2) {
	console.error('usage: pnpm visual:compare <before dir>... <after dir> [--diff <dir>]');
	process.exit(2);
}

const dirs = args.map((dir) => resolve(dir));
const after = dirs.pop()!;
const names = [...new Set([...dirs, after].flatMap(pngsUnder))].sort();
if (names.length === 0) {
	console.error('No screenshots to compare.');
	process.exit(2);
}

let failed = 0;
let pixels = 0;
let varying = 0;

for (const name of names) {
	const read = (dir: string) => {
		try {
			return readFileSync(resolve(dir, name));
		} catch {
			return null;
		}
	};
	const files = [after, ...dirs].map(read);
	if (files[0] === null || files.slice(1).every((file) => file === null)) {
		failed += 1;
		console.log(`${name}: missing ${files[0] === null ? 'after' : 'before'}`);
		continue;
	}
	const second = files[0];
	const firsts = files.slice(1).filter((file) => file !== null);
	const width = second.readUInt32BE(16);
	const height = second.readUInt32BE(20);
	pixels += width * height;
	if (firsts.some((first) => first.equals(second))) continue;
	if (
		firsts.some((first) => first.readUInt32BE(16) !== width || first.readUInt32BE(20) !== height)
	) {
		failed += 1;
		const sizes = firsts.map((first) => `${first.readUInt32BE(16)}x${first.readUInt32BE(20)}`);
		console.log(`${name}: ${sizes.join(', ')} before, ${width}x${height} after`);
		continue;
	}
	const b = decodePng(new Uint8Array(second)).data;
	const before = firsts.map((first) => decodePng(new Uint8Array(first)).data);
	let changed = 0;
	let left = width;
	let top = height;
	let right = -1;
	let bottom = -1;
	const marked = diffDir ? b.slice() : null;
	for (let i = 0; i < width * height; i++) {
		const at = i * 4;
		const same = (a: Uint8Array) =>
			a[at] === b[at] &&
			a[at + 1] === b[at + 1] &&
			a[at + 2] === b[at + 2] &&
			a[at + 3] === b[at + 3];
		if (same(before[0])) continue;
		if (before.some(same)) {
			varying += 1;
			continue;
		}
		changed += 1;
		const x = i % width;
		const y = (i - x) / width;
		left = Math.min(left, x);
		right = Math.max(right, x);
		top = Math.min(top, y);
		bottom = Math.max(bottom, y);
		marked?.set([255, 0, 255, 255], at);
	}
	if (changed === 0) continue;
	failed += 1;
	console.log(
		`${name}: ${changed} of ${width * height} pixels differ, within x ${left}-${right}, y ${top}-${bottom}`
	);
	if (diffDir && marked) {
		const path = resolve(diffDir, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, encodePng({ width, height, data: marked }));
	}
}

const allowed = varying ? ` (${varying} pixels matched another before run)` : '';
console.log(
	failed
		? `${failed} of ${names.length} screenshots differ.`
		: `${names.length} screenshots match, ${pixels.toLocaleString('en-US')} pixels total${allowed}.`
);
process.exit(failed ? 1 : 0);
