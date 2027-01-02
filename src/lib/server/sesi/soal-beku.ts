// Soal ujian disalin ke ujian itu bersama sesi pertama. Semua sesi berikutnya, termasuk setelah
// perpanjangan dan susulan, mengambil dari salinan itu walaupun bank soal sudah berubah.
import type { Soal, Ujian } from "@/lib/cbt/types";
import type { prisma } from "../db/prisma";
import { parseJson, stringifyJson } from "../db/json";
import { mapSoal } from "../repos/mappers";

type Db = Pick<typeof prisma, "ujian" | "soal">;

/** `beku` bernilai false bila ujian belum memiliki salinan dan soalnya masih dari bank. */
export async function bacaKumpulanSoal(
	db: Db,
	ujian: Pick<Ujian, "id" | "topicSets">,
): Promise<{ soal: Soal[]; beku: boolean }> {
	const row = await db.ujian.findUnique({ where: { id: ujian.id }, select: { soalBeku: true } });
	if (row?.soalBeku) return { soal: parseJson<Soal[]>(row.soalBeku, []), beku: true };
	const bank = await db.soal.findMany({
		where: { topikId: { in: ujian.topicSets.map((set) => set.topikId) } },
		include: { jawaban: true },
	});
	const soal = bank.map(mapSoal).filter((item) => ujian.topicSets.some((set) =>
		set.topikId === item.topikId &&
		(!set.tipe || set.tipe === item.tipe) &&
		(!set.kesulitan || set.kesulitan === item.kesulitan)));
	return { soal, beku: false };
}

/** False bila peserta lain lebih dulu menyimpan salinan yang isinya berbeda. */
export async function simpanSoalBeku(db: Db, ujianId: string, soal: Soal[]): Promise<boolean> {
	const soalBeku = stringifyJson(soal);
	const saved = await db.ujian.updateMany({ where: { id: ujianId, soalBeku: null }, data: { soalBeku } });
	if (saved.count === 1) return true;
	const row = await db.ujian.findUnique({ where: { id: ujianId }, select: { soalBeku: true } });
	return row?.soalBeku === soalBeku;
}
