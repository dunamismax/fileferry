import { describe, expect, it } from 'vitest';
import { hashNetwork, isLoopback, networkOf, normalizeNetwork } from './network.ts';

describe('network normalization and keyed hashing', () => {
	it('normalizes IPv4, IPv4-mapped IPv6, and IPv6 /64 prefixes', () => {
		expect(normalizeNetwork('203.0.113.42')).toBe('203.0.113.42');
		expect(normalizeNetwork('::ffff:203.0.113.42')).toBe('203.0.113.42');
		expect(normalizeNetwork('2001:db8:abcd:12::1')).toBe('2001:0db8:abcd:0012::/64');
		expect(normalizeNetwork('2001:0db8:abcd:0012:ffff:ffff:ffff:ffff')).toBe(
			'2001:0db8:abcd:0012::/64'
		);
		expect(normalizeNetwork('not-an-ip')).toBeNull();
	});

	it('detects loopback peers accurately', () => {
		expect(isLoopback('127.0.0.1')).toBe(true);
		expect(isLoopback('127.0.1.9')).toBe(true);
		expect(isLoopback('::1')).toBe(true);
		expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
		expect(isLoopback('203.0.113.10')).toBe(false);
		expect(isLoopback('2001:db8::1')).toBe(false);
	});

	it('trusts X-Forwarded-For only from loopback peers', () => {
		expect(networkOf('127.0.0.1', '198.51.100.7')).toBe('198.51.100.7');
		expect(networkOf('::1', '2001:db8:1:2::99')).toBe('2001:0db8:0001:0002::/64');
		expect(networkOf('::ffff:127.0.0.1', '192.0.2.1, 198.51.100.8')).toBe('198.51.100.8');

		// Non-loopback peer cannot spoof X-Forwarded-For.
		expect(networkOf('203.0.113.55', '198.51.100.7')).toBe('203.0.113.55');
	});

	it('hashes network buckets with keyed SHA-256 without exposing raw IPs', () => {
		const a = hashNetwork('secret-one-123456', networkOf('127.0.0.1', '2001:db8:5:6::1'));
		const b = hashNetwork('secret-one-123456', networkOf('127.0.0.1', '2001:db8:5:6::dead:beef'));
		const c = hashNetwork('secret-two-123456', networkOf('127.0.0.1', '2001:db8:5:6::1'));

		expect(a).toMatch(/^[0-9a-f]{64}$/);
		expect(a).toBe(b);
		expect(a).not.toBe(c);
		expect(a).not.toContain('2001');
	});
});
