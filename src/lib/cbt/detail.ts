// Isi lengkap yang tidak ikut data umum staf. Semua fungsi di sini gagal dengan pesan yang aman ditampilkan.
import { useQuery } from "@tanstack/react-query";
import { getPemakaianFileServer, getSesiAnalisisServer, getSoalTopikServer } from "@/lib/server/snapshot/detail";
import type { SesiAnalisis, Soal } from "./types";

type Ditolak = { ok: false; error: string };

export async function ambilDetail<T extends { ok: true }>(request: Promise<T | Ditolak>): Promise<T> {
	const hasil = await request.catch((error): Ditolak => {
		console.error("Data gagal dimuat", error);
		return { ok: false, error: "Data gagal dimuat. Periksa koneksi lalu coba lagi." };
	});
	if (!hasil.ok) throw new Error(hasil.error);
	return hasil;
}

export async function muatSoalTopik(topikId: string): Promise<Soal[]> {
	return (await ambilDetail(getSoalTopikServer({ data: { topikId } }))).soal;
}

export async function muatPemakaianFile(): Promise<Record<string, number>> {
	return (await ambilDetail(getPemakaianFileServer())).pemakaian;
}

/** Semua sesi selesai satu ujian. Satu bagian gagal berarti semuanya gagal, agar analisis tidak pernah sebagian. */
export async function muatSesiAnalisis(ujianId: string): Promise<SesiAnalisis[]> {
	const semua: SesiAnalisis[] = [];
	let setelah: string | undefined;
	do {
		const bagian = await ambilDetail(getSesiAnalisisServer({ data: { ujianId, setelah } }));
		for (const { soalKe, ...sesi } of bagian.sesi) {
			semua.push({ ...sesi, soalSnapshot: soalKe.map((i) => bagian.soal[i]) });
		}
		setelah = bagian.berikutnya;
	} while (setelah);
	return semua.sort((a, b) => a.createdAt - b.createdAt);
}

/** Selalu mengambil dari server saat halaman dibuka; data lama tidak pernah tampil sebagai data terbaru. */
export function useDetail<T>(kunci: string[], muat: () => Promise<T>) {
	return useQuery({
		queryKey: ["detail", ...kunci],
		queryFn: muat,
		gcTime: 0,
		retry: false,
		networkMode: "always",
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
}
