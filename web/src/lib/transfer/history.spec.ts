import { describe, expect, it } from 'vitest';
import {
	clearLocalHistory,
	LOCAL_HISTORY_STORAGE_KEY,
	loadLocalHistory,
	markLocalTransferBurned,
	recordLocalTransfer,
	type StorageLike
} from './history.ts';

function memoryStorage(): StorageLike & { dump(): string | null } {
	const map = new Map<string, string>();
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => {
			map.set(k, v);
		},
		removeItem: (k) => {
			map.delete(k);
		},
		dump: () => map.get(LOCAL_HISTORY_STORAGE_KEY) ?? null
	};
}

describe('local browser transfer history', () => {
	it('records, marks burned, clears, and never persists #k= decryption secrets', () => {
		const store = memoryStorage();
		const extra = {
			transferId: 'tx-123456',
			ownerToken: 'owner-token-secret',
			label: 'report.pdf',
			totalSize: 4096,
			fileCount: 1,
			maxDownloads: 1,
			expiresAt: '2026-12-05T00:00:00.000Z',
			createdAt: '2026-12-04T00:00:00.000Z',
			requiresPassphrase: false,
			// Even if extra properties were accidentally passed, recordLocalTransfer strips them.
			shareSecret: 'NEVER-PERSIST-THIS-KEY'
		};

		const list = recordLocalTransfer(extra, store);
		expect(list).toHaveLength(1);
		expect(list[0]?.burned).toBe(false);

		const rawJson = store.dump() ?? '';
		expect(rawJson).not.toContain('NEVER-PERSIST-THIS-KEY');
		expect(rawJson).not.toContain('#k=');
		expect(rawJson).not.toContain('shareSecret');

		const burnedList = markLocalTransferBurned('tx-123456', store);
		expect(burnedList[0]?.burned).toBe(true);
		expect(loadLocalHistory(store)[0]?.burned).toBe(true);

		expect(clearLocalHistory(store)).toEqual([]);
		expect(loadLocalHistory(store)).toEqual([]);
	});

	it('recovers cleanly from malformed JSON in localStorage', () => {
		const store = memoryStorage();
		store.setItem(LOCAL_HISTORY_STORAGE_KEY, '{not-json');
		expect(loadLocalHistory(store)).toEqual([]);
	});
});
