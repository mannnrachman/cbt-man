import { isIP } from "node:net";
import { getRequestHeaders, getRequestIP } from "@tanstack/start-server-core";

// CIDR utilities for IP range enforcement.
// Supports CIDR notation (e.g., "192.168.1.0/24") and comma-separated lists.

export function ipToNumber(ip: string): number {
	const parts = ip.split(".");
	if (parts.length !== 4) return NaN;
	let num = 0;
	for (let i = 0; i < 4; i++) {
		if (!/^\d+$/.test(parts[i])) return NaN;
		const octet = parseInt(parts[i], 10);
		if (isNaN(octet) || octet < 0 || octet > 255) return NaN;
		num = (num << 8) + octet;
	}
	return num >>> 0;
}

export function cidrToRange(
	cidr: string,
): { start: number; end: number } | null {
	const parts = cidr.split("/");
	if (parts.length > 2) return null;
	const ip = parts[0];
	const prefixStr = parts[1];
	
	if (!ip) return null;
	if (prefixStr === "") return null;
	
	if (prefixStr !== undefined && !/^\d+$/.test(prefixStr)) return null;
	const prefix = prefixStr !== undefined ? parseInt(prefixStr, 10) : 32;
	if (isNaN(prefix) || prefix < 0 || prefix > 32) return null;
	const base = ipToNumber(ip);
	if (isNaN(base)) return null;
	const mask = prefix === 0 ? 0 : 0xffffffff << (32 - prefix);
	const start = (base & mask) >>> 0;
	const end = (start | ~mask) >>> 0;
	return { start, end };
}

export function ipInRanges(ip: string, ranges: string): boolean {
	if (!ranges || !ranges.trim()) return true; // no restriction = allow all
	const clientNum = ipToNumber(ip);
	if (isNaN(clientNum)) return false;

	for (const range of ranges.split(",")) {
		const trimmed = range.trim();
		if (!trimmed) continue;
		const parsed = cidrToRange(trimmed);
		if (parsed && clientNum >= parsed.start && clientNum <= parsed.end) {
			return true;
		}
	}
	return false;
}

/**
 * Satu-satunya cara menentukan IP klien. Hanya alamat koneksi dan entri yang ditambahkan proxy
 * tepercaya yang dapat diandalkan; entri X-Forwarded-For di sebelah kirinya dapat diisi peserta.
 * "unknown" selalu ditolak oleh `ipInRanges`.
 */
export function resolveClientIp(
	forwardedFor: string | null,
	connectionIp: string | undefined,
	trustedHops = process.env.TRUSTED_PROXY_HOPS?.trim() || "0",
): string {
	if (!/^\d+$/.test(trustedHops)) return "unknown";
	const hops = Number(trustedHops);
	const raw =
		hops === 0 ? connectionIp : forwardedFor?.split(",").at(-hops)?.trim();
	const ip = raw?.replace(/^::ffff:(?=\d+\.)/i, "") ?? "";
	return isIP(ip) ? ip : "unknown";
}

export function getClientIp(): string {
	return resolveClientIp(
		getRequestHeaders().get("x-forwarded-for"),
		getRequestIP(),
	);
}
