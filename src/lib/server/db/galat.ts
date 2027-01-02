import { isNotFound, isRedirect } from "@tanstack/react-router";

/** An error whose message is meant for the user. */
export class DataError extends Error {
	name = "DataError";
}

export const isDataError = (error: unknown): error is DataError =>
	(error as { name?: unknown } | null)?.name === "DataError";

/** Catat galat asli di log server dan kembalikan pesan yang aman, dengan kode untuk mencarinya di log. */
export function pesanGalat(label: string, error: unknown, pesan: string): string {
	if (isDataError(error)) return error.message;
	const kode = crypto.randomUUID().slice(0, 8).toUpperCase();
	console.error(`[${label}] kode ${kode}`, error);
	return `${pesan} (kode ${kode})`;
}

/** Untuk galat yang lolos dari server function: pesan asli tidak pernah sampai ke browser. */
export function galatUntukPengguna(label: string, error: unknown): unknown {
	if (error instanceof Response || isRedirect(error) || isNotFound(error) || isDataError(error)) return error;
	return new Error(pesanGalat(label, error, "Permintaan gagal diproses. Muat ulang halaman lalu coba lagi."));
}
