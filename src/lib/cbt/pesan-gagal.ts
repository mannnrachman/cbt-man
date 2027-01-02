/** Pesan galat untuk ditampilkan. Pesan dari server sudah aman; galat jaringan berasal dari browser. */
export function pesanGagal(error: unknown): string {
	const jaringan = !(error instanceof Error) || error instanceof TypeError || error.name === "TimeoutError" || error.name === "AbortError";
	return jaringan ? "Koneksi ke server terputus. Periksa koneksi lalu coba lagi." : error.message;
}
