// Strictly local-only browser transfer history (`localStorage`, P3.2).
//
// Security invariant: NEVER persists `#k=` (`shareSecret`) or passphrases.
// Stores only `transferId`, `ownerToken` (for early Burn Now), expiry, download
// policy, and a local display label. Never transmitted to the server.

export const LOCAL_HISTORY_STORAGE_KEY = 'ff-recent-transfers-v1';
export const MAX_LOCAL_HISTORY_ENTRIES = 25;

export interface LocalTransferRecord {
	transferId: string;
	ownerToken: string;
	label: string;
	totalSize: number;
	fileCount: number;
	maxDownloads: number | null;
	expiresAt: string;
	createdAt: string;
	requiresPassphrase: boolean;
	burned: boolean;
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
	if (typeof window === 'undefined') return null;
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

function isValidRecord(raw: unknown): raw is LocalTransferRecord {
	if (!raw || typeof raw !== 'object') return false;
	const r = raw as Record<string, unknown>;
	return (
		typeof r.transferId === 'string' &&
		r.transferId.length > 0 &&
		typeof r.ownerToken === 'string' &&
		r.ownerToken.length > 0 &&
		typeof r.label === 'string' &&
		typeof r.totalSize === 'number' &&
		typeof r.fileCount === 'number' &&
		(r.maxDownloads === null || typeof r.maxDownloads === 'number') &&
		typeof r.expiresAt === 'string' &&
		typeof r.createdAt === 'string' &&
		typeof r.requiresPassphrase === 'boolean' &&
		typeof r.burned === 'boolean'
	);
}

function writeHistory(entries: LocalTransferRecord[], storage: StorageLike | null): void {
	if (!storage) return;
	try {
		storage.setItem(LOCAL_HISTORY_STORAGE_KEY, JSON.stringify(entries));
	} catch {
		// Ignore quota / private-browsing storage write errors.
	}
}

export function loadLocalHistory(
	storage: StorageLike | null = defaultStorage()
): LocalTransferRecord[] {
	if (!storage) return [];
	try {
		const raw = storage.getItem(LOCAL_HISTORY_STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(isValidRecord).slice(0, MAX_LOCAL_HISTORY_ENTRIES);
	} catch {
		return [];
	}
}

/**
 * Adds a completed transfer to browser-local history. Intentionally picks only
 * non-secret fields so `#k=` (`shareSecret`) can never leak into `localStorage`.
 */
export function recordLocalTransfer(
	input: Omit<LocalTransferRecord, 'burned'>,
	storage: StorageLike | null = defaultStorage()
): LocalTransferRecord[] {
	const sanitized: LocalTransferRecord = {
		transferId: input.transferId,
		ownerToken: input.ownerToken,
		label: input.label.slice(0, 160),
		totalSize: input.totalSize,
		fileCount: input.fileCount,
		maxDownloads: input.maxDownloads,
		expiresAt: input.expiresAt,
		createdAt: input.createdAt,
		requiresPassphrase: input.requiresPassphrase,
		burned: false
	};

	const existing = loadLocalHistory(storage).filter(
		(item) => item.transferId !== sanitized.transferId
	);
	const next = [sanitized, ...existing].slice(0, MAX_LOCAL_HISTORY_ENTRIES);
	writeHistory(next, storage);
	return next;
}

export function markLocalTransferBurned(
	transferId: string,
	storage: StorageLike | null = defaultStorage()
): LocalTransferRecord[] {
	const next = loadLocalHistory(storage).map((item) =>
		item.transferId === transferId ? { ...item, burned: true } : item
	);
	writeHistory(next, storage);
	return next;
}

export function removeLocalTransfer(
	transferId: string,
	storage: StorageLike | null = defaultStorage()
): LocalTransferRecord[] {
	const next = loadLocalHistory(storage).filter((item) => item.transferId !== transferId);
	writeHistory(next, storage);
	return next;
}

export function clearLocalHistory(
	storage: StorageLike | null = defaultStorage()
): LocalTransferRecord[] {
	if (storage) {
		try {
			storage.removeItem(LOCAL_HISTORY_STORAGE_KEY);
		} catch {
			// Ignore storage errors.
		}
	}
	return [];
}
