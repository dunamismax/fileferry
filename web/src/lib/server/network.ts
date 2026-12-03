/**
 * Client network extraction and keyed hashing (`AGENTS.md` §8).
 *
 * Keys rate limits and anonymous quotas by IPv4 address or IPv6 /64 prefix,
 * trusting `X-Forwarded-For` strictly from loopback peers so remote clients
 * cannot spoof headers. Raw IP addresses are hashed with a keyed SHA-256
 * before entering limiters, logs, or PostgreSQL.
 */
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

function stripZone(ip: string): string {
	const zone = ip.indexOf('%');
	return zone === -1 ? ip : ip.slice(0, zone);
}

/** Expand an IPv6 address into 8 lowercase 16-bit hex groups, or return null if invalid. */
function expandIPv6(raw: string): number[] | null {
	const ip = stripZone(raw.trim().toLowerCase());
	if (!ip) return null;

	// Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1).
	let head = ip;
	let ipv4Tail: [number, number] | null = null;
	const lastColon = ip.lastIndexOf(':');
	if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
		const v4 = ip.slice(lastColon + 1);
		if (isIP(v4) !== 4) return null;
		const octets = v4.split('.').map(Number);
		ipv4Tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
		head = ip.slice(0, lastColon);
	}

	const halves = head.split('::');
	if (halves.length > 2) return null;

	const left = halves[0] ? halves[0].split(':') : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
	const targetGroups = ipv4Tail ? 6 : 8;

	if (halves.length === 1 && left.length !== targetGroups) return null;
	if (halves.length === 2 && left.length + right.length >= targetGroups) return null;

	const parseGroup = (part: string): number | null => {
		if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
		return parseInt(part, 16);
	};

	const groups: number[] = [];
	for (const part of left) {
		const n = parseGroup(part);
		if (n === null) return null;
		groups.push(n);
	}
	if (halves.length === 2) {
		const missing = targetGroups - left.length - right.length;
		for (let i = 0; i < missing; i += 1) groups.push(0);
	}
	for (const part of right) {
		const n = parseGroup(part);
		if (n === null) return null;
		groups.push(n);
	}
	if (ipv4Tail) {
		groups.push(ipv4Tail[0], ipv4Tail[1]);
	}
	return groups.length === 8 ? groups : null;
}

/** Normalize an IP address to canonical IPv4 or IPv6 /64 prefix, or null if invalid. */
export function normalizeNetwork(raw: string): string | null {
	const trimmed = stripZone(raw.trim());
	if (!trimmed) return null;

	const version = isIP(trimmed);
	if (version === 4) {
		return trimmed;
	}
	if (version === 6) {
		const groups = expandIPv6(trimmed);
		if (!groups) return null;
		// Unwrap IPv4-mapped IPv6 (::ffff:a.b.c.d) to canonical IPv4.
		if (
			groups[0] === 0 &&
			groups[1] === 0 &&
			groups[2] === 0 &&
			groups[3] === 0 &&
			groups[4] === 0 &&
			groups[5] === 0xffff
		) {
			return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
		}
		const prefix = groups
			.slice(0, 4)
			.map((g) => g.toString(16).padStart(4, '0'))
			.join(':');
		return `${prefix}::/64`;
	}
	return null;
}

/** True when `peer` is a loopback address (`127.0.0.0/8`, `::1`, or `::ffff:127.x.x.x`). */
export function isLoopback(peer: string | undefined): boolean {
	if (!peer) return false;
	const trimmed = stripZone(peer.trim());
	if (isIP(trimmed) === 4) {
		return trimmed.startsWith('127.');
	}
	if (isIP(trimmed) === 6) {
		const groups = expandIPv6(trimmed);
		if (!groups) return false;
		const isV6Loopback =
			groups[0] === 0 &&
			groups[1] === 0 &&
			groups[2] === 0 &&
			groups[3] === 0 &&
			groups[4] === 0 &&
			groups[5] === 0 &&
			groups[6] === 0 &&
			groups[7] === 1;
		if (isV6Loopback) return true;
		const isV4MappedLoopback =
			groups[0] === 0 &&
			groups[1] === 0 &&
			groups[2] === 0 &&
			groups[3] === 0 &&
			groups[4] === 0 &&
			groups[5] === 0xffff &&
			groups[6] >> 8 === 127;
		return isV4MappedLoopback;
	}
	return false;
}

/**
 * Determine the client's rate-limit network bucket (IPv4 or IPv6 /64).
 * Trusts `X-Forwarded-For` only when `peer` is a loopback proxy (Caddy on ubuntu-vm).
 */
export function networkOf(
	peer: string | undefined,
	forwardedFor?: string | string[] | undefined
): string {
	if (isLoopback(peer) && forwardedFor) {
		const raw = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor;
		const parts = raw
			.split(',')
			.map((part) => part.trim())
			.filter(Boolean);
		// Take the rightmost valid entry appended by our trusted loopback proxy (Caddy),
		// falling back to left-to-right if only one address is present.
		for (let i = parts.length - 1; i >= 0; i -= 1) {
			const normalized = normalizeNetwork(parts[i]);
			if (normalized) return normalized;
		}
	}
	if (peer) {
		const normalized = normalizeNetwork(peer);
		if (normalized) return normalized;
	}
	return 'unknown';
}

/** Keyed SHA-256 hash of a normalized network bucket so raw IPs never leave request handling. */
export function hashNetwork(secret: Buffer | string, network: string): string {
	return createHmac('sha256', secret).update(`fileferry:net:v1:${network}`).digest('hex');
}
