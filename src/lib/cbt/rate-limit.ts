import { getRequestHeaders } from "@tanstack/start-server-core";

// In-memory rate limiter for login attempts and other sensitive operations.
// Single-node deployment (per PRD v2), so no Redis needed.
// ponytail: Spec mentions sliding window, but fixed window is used here intentionally. It requires far less memory/CPU. Upgrade path: use Redis + sliding window if absolutely necessary.
// Max 5 attempts per 10 minutes per key (IP or username).

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
/**
 * Token ujian diketik di lab yang diawasi, jadi salah ketik hanya perlu jeda sebentar. Batas ini tetap
 * ada agar token pendek tidak dapat ditebak oleh skrip.
 */
const TOKEN_MAX_ATTEMPTS = 10;
const TOKEN_WINDOW_MS = 60 * 1000;
/** Satu lab sering keluar lewat satu IP; lima salah ketik tidak boleh mengunci seruangan. */
export const MAX_LOGIN_PER_IP = 60;
const MAX_KEYS = 5000; // Cap map size to prevent memory leaks

type Bucket = number[]; // Array of timestamps

const buckets = new Map<string, Bucket>();

const isTokenKey = (key: string) => key.startsWith("claimToken:");
const maxAttempts = (key: string) =>
	isTokenKey(key) ? TOKEN_MAX_ATTEMPTS : key.startsWith("login:ip:") ? MAX_LOGIN_PER_IP : MAX_ATTEMPTS;
const windowMs = (key: string) => (isTokenKey(key) ? TOKEN_WINDOW_MS : WINDOW_MS);

function getWindow(key: string, now: number): Bucket {
	let bucket = buckets.get(key);
	if (bucket) {
		// LRU behavior: remove and re-add to push to end of map iteration order
		buckets.delete(key);
	} else {
		bucket = [];
	}
	
	// Remove old timestamps outside the sliding window
	const cutoff = now - windowMs(key);
	bucket = bucket.filter((t) => t > cutoff);
	
	buckets.set(key, bucket);
	
	// Enforce max size (remove oldest / least recently used)
	if (buckets.size > MAX_KEYS) {
		const firstKey = buckets.keys().next().value;
		if (firstKey !== undefined) {
			buckets.delete(firstKey);
		}
	}
	
	return bucket;
}

function limitedResult(key: string, bucket: Bucket, now: number): {
	ok: false;
	error: string;
	retryAfter: number;
} {
	const oldest = bucket[0];
	const retryAfter = Math.max(1, Math.ceil((oldest + windowMs(key) - now) / 1000));
	return {
		ok: false,
		error: isTokenKey(key)
			? `Terlalu banyak percobaan token. Tunggu ${retryAfter} detik lalu coba lagi, dan tanyakan token yang benar ke pengawas ruangan.`
			: `Terlalu banyak percobaan. Coba lagi dalam ${retryAfter} detik.`,
		retryAfter,
	};
}

export function checkRateLimit(
	identifier: string,
	prefix: string,
	options?: { record?: boolean },
): {
	ok: boolean;
	error?: string;
	retryAfter?: number;
} {
	const key = `${prefix}:${identifier}`;
	const now = Date.now();
	const bucket = getWindow(key, now);

	if (bucket.length >= maxAttempts(key)) {
		return limitedResult(key, bucket, now);
	}

	if (options?.record !== false) {
		bucket.push(now);
	}
	return { ok: true };
}

export function recordRateLimit(identifier: string, prefix: string): void {
	const key = `${prefix}:${identifier}`;
	const now = Date.now();
	const bucket = getWindow(key, now);
	if (bucket.length < maxAttempts(key)) {
		bucket.push(now);
	}
}

export function clearRateLimit(identifier: string, prefix: string): void {
	const key = `${prefix}:${identifier}`;
	buckets.delete(key);
}

/** Percobaan yang hasilnya belum diketahui, per kunci. */
const berjalan = new Map<string, number>();
let antrean: (() => void)[] = [];

/**
 * Pesan jatah sebelum memeriksa, supaya percobaan yang datang serentak tidak melewati batas. Bila sisa
 * jatah masih dipakai percobaan lain, tunggu hasilnya dan jangan menolak: satu lab dapat login bersamaan.
 * Catat hasilnya lebih dulu, lalu selalu panggil `release`.
 */
export async function reserveRateLimit(
	targets: { identifier: string; prefix: string }[],
): Promise<{ ok: true; release: () => void } | { ok: false; error?: string }> {
	const keys = targets.map(({ identifier, prefix }) => `${prefix}:${identifier}`);
	for (;;) {
		for (const { identifier, prefix } of targets) {
			const check = checkRateLimit(identifier, prefix, { record: false });
			if (!check.ok) return { ok: false, error: check.error };
		}
		if (keys.every((key) => (buckets.get(key)?.length ?? 0) + (berjalan.get(key) ?? 0) < maxAttempts(key))) break;
		await new Promise<void>((resolve) => antrean.push(resolve));
	}
	for (const key of keys) berjalan.set(key, (berjalan.get(key) ?? 0) + 1);
	return {
		ok: true,
		release: () => {
			for (const key of keys) {
				const sisa = (berjalan.get(key) ?? 1) - 1;
				if (sisa > 0) berjalan.set(key, sisa);
				else berjalan.delete(key);
			}
			const menunggu = antrean;
			antrean = [];
			for (const lanjut of menunggu) lanjut();
		},
	};
}

export function getRateLimitStatus(
	identifier: string,
	prefix: string,
): { count: number; resetAt: number } | null {
	const key = `${prefix}:${identifier}`;
	const bucket = buckets.get(key);
	if (!bucket || bucket.length === 0) return null;
	const oldest = bucket[0];
	return { count: bucket.length, resetAt: oldest + windowMs(key) };
}

// Cleanup old buckets periodically
setInterval(
	() => {
		const now = Date.now();
		const cutoff = now - WINDOW_MS;
		for (const [key, bucket] of buckets.entries()) {
			const valid = bucket.filter((t) => t > cutoff);
			if (valid.length === 0) {
				buckets.delete(key);
			} else {
				buckets.set(key, valid);
			}
		}
	},
	5 * 60 * 1000,
); // every 5 minutes

/**
 * Generate a simple device fingerprint from request headers.
 * Used for multi-device session enforcement.
 */
export async function getDeviceFingerprint(): Promise<string> {
	const headers = getRequestHeaders();
	const ua = headers.get("user-agent") ?? "";
	const accept = headers.get("accept") ?? "";
	const acceptLang = headers.get("accept-language") ?? "";
	// Simple hash of headers
	let hash = 0;
	for (const s of [ua, accept, acceptLang]) {
		for (let i = 0; i < s.length; i++) {
			hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
		}
	}
	return Math.abs(hash).toString(36);
}
