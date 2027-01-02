// Kapan nilai dan kunci boleh terbuka. Klien database diberikan pemanggil, supaya aturan yang sama
// dapat dipakai snapshot, akses file, dan perubahan jam ujian.
import type { prisma } from "../db/prisma";
import { isResultReleased } from "@/lib/cbt/state-machines";
import { toNumber } from "../db/json";

type Db = Pick<typeof prisma, "sesiUjian" | "waktuKhusus" | "ujian">;

/** Exams among `ujian` that nobody can work on any more, including with special time. */
export async function findReleasedExamIds(
	db: Db,
	ujian: readonly { id: string; endAt: bigint | null }[],
): Promise<Set<string>> {
	const ujianId = { in: ujian.map((item) => item.id) };
	const [running, windows] = await Promise.all([
		db.sesiUjian.findMany({
			where: { ujianId, status: "sedang" },
			select: { ujianId: true, status: true, endsAt: true },
		}),
		db.waktuKhusus.findMany({
			where: { ujianId, endAt: { gte: BigInt(Date.now()) } },
			select: { ujianId: true, pesertaId: true },
		}),
	]);
	// Jam khusus yang pesertanya sudah mengumpulkan tidak lagi menahan hasil peserta lain.
	const finished = windows.length === 0 ? [] : await db.sesiUjian.findMany({
		where: { ujianId, status: "selesai", pesertaId: { in: windows.map((item) => item.pesertaId) } },
		select: { ujianId: true, pesertaId: true },
	});
	const held = new Set(windows.filter((item) =>
		!finished.some((sesi) => sesi.ujianId === item.ujianId && sesi.pesertaId === item.pesertaId),
	).map((item) => item.ujianId));
	return new Set(ujian.filter((item) => !held.has(item.id) && isResultReleased(
		{ endAt: toNumber(item.endAt) },
		running.filter((sesi) => sesi.ujianId === item.id).map((sesi) => ({ ...sesi, endsAt: toNumber(sesi.endsAt) })),
	)).map((item) => item.id));
}

/** Warning to confirm before adding time to an exam whose results participants can already see. */
export async function peringatanHasilTerbuka(db: Db, ujianId: string): Promise<string | null> {
	const ujian = await db.ujian.findUnique({
		where: { id: ujianId },
		select: { id: true, endAt: true, showResult: true, showResultDetail: true },
	});
	if (!ujian?.showResult || !(await findReleasedExamIds(db, [ujian])).has(ujianId)) return null;
	const selesai = await db.sesiUjian.count({ where: { ujianId, status: "selesai" } });
	if (selesai === 0) return null;
	return (
		`Hasil ujian ini sudah terbuka untuk ${selesai} peserta, jadi ` +
		(ujian.showResultDetail
			? "soal dan kuncinya mungkin sudah beredar. "
			: "nilainya mungkin sudah dilihat. ") +
		"Bila dilanjutkan, hasil ditutup lagi sampai semua waktu peserta habis."
	);
}
