import { setImmediate } from "node:timers/promises";
import type { SesiRingkas, SesiUjian, Soal } from "@/lib/cbt/types";
import { esaiSesi, hitungEsaiBelumDinilai } from "@/lib/cbt/scoring";
import { prisma } from "@/lib/server/db/prisma";
import { parseJson, toNumber } from "@/lib/server/db/json";

type JumlahEsai = Pick<SesiRingkas, "jumlahEsai" | "esaiBelumDinilai">;
type VersiSesi = { status: string; gradedAt: bigint | null };

/** Satu sesi memuat sekitar 60 KB salinan soal, jadi satu kelompok menahan server sekitar 10 ms. */
const SESI_PER_KELOMPOK = 50;

/** Salinan soal tidak berubah dan nilai esai hanya berubah bersama `gradedAt`, jadi cukup dihitung sekali. */
const jumlahEsaiSesi = new Map<string, JumlahEsai & { versi: string }>();
const versi = (row: VersiSesi) => `${row.status}:${row.gradedAt}`;

/** Jenis soal dari bank, hanya untuk sesi lama yang belum punya salinan soal. */
async function jenisDariBank(soalIds: string[]): Promise<Map<string, Soal>> {
	if (soalIds.length === 0) return new Map();
	const rows = await prisma.soal.findMany({
		where: { id: { in: [...new Set(soalIds)] } },
		select: { id: true, tipe: true },
	});
	return new Map(rows.map((row) => [row.id, row as Soal]));
}

async function hitungJumlahEsai(rows: (VersiSesi & { id: string })[]): Promise<Map<string, JumlahEsai>> {
	const hasil = new Map<string, JumlahEsai>();
	const belumDihitung: string[] = [];
	for (const row of rows) {
		const tersimpan = jumlahEsaiSesi.get(row.id);
		if (tersimpan?.versi === versi(row)) hasil.set(row.id, tersimpan);
		else belumDihitung.push(row.id);
	}
	for (let i = 0; i < belumDihitung.length; i += SESI_PER_KELOMPOK) {
		// SQLite berjalan sinkron, jadi `await` pada query saja tidak memberi giliran kepada peserta.
		await setImmediate();
		const isi = (await prisma.sesiUjian.findMany({
			where: { id: { in: belumDihitung.slice(i, i + SESI_PER_KELOMPOK) } },
			select: { id: true, status: true, gradedAt: true, soalSnapshot: true, jawaban: true },
		})).map((row) => ({
			...row,
			soalSnapshot: parseJson<Soal[]>(row.soalSnapshot, []),
			jawaban: parseJson<SesiUjian["jawaban"]>(row.jawaban, []),
		}));
		const bank = await jenisDariBank(
			isi.flatMap((sesi) => (sesi.soalSnapshot.length > 0 ? [] : sesi.jawaban.map((j) => j.soalId))),
		);
		for (const sesi of isi) {
			const jumlah = {
				jumlahEsai: esaiSesi(sesi, (id) => bank.get(id)).length,
				esaiBelumDinilai: hitungEsaiBelumDinilai(sesi, (id) => bank.get(id)),
			};
			hasil.set(sesi.id, jumlah);
			// Isi bank dapat berubah kapan saja, jadi hitungan dari bank tidak disimpan.
			if (sesi.soalSnapshot.length > 0) jumlahEsaiSesi.set(sesi.id, { ...jumlah, versi: versi(sesi) });
		}
	}
	return hasil;
}

let antrean: Promise<unknown> = Promise.resolve();

/**
 * Sesi tanpa salinan soal, jawaban, dan urutan opsi. `ujianIds` kosong berarti tidak ada sesi;
 * tanpa `ujianIds` berarti semua sesi.
 */
export async function muatRingkasanSesi(ujianIds?: string[]): Promise<SesiRingkas[]> {
	const rows = await prisma.sesiUjian.findMany({
		where: ujianIds && { ujianId: { in: ujianIds } },
		select: {
			id: true, ujianId: true, pesertaId: true, status: true, mulaiAt: true, selesaiAt: true, endsAt: true, tambahanMenit: true,
			pelanggaran: true, skorTotal: true, maxSkor: true, gradedAt: true, gradedBy: true, createdAt: true,
		},
		orderBy: { createdAt: "asc" },
	});
	// Bergantian: staf yang membuka panel bersamaan memakai hitungan yang sama, bukan menghitung ulang.
	const giliran = antrean.then(() => hitungJumlahEsai(rows));
	antrean = giliran.catch(() => undefined);
	const jumlah = await giliran;
	return rows.flatMap((row) => {
		const esai = jumlah.get(row.id);
		// Sesi dihapus saat sedang dihitung.
		if (!esai) return [];
		return [{
			id: row.id,
			ujianId: row.ujianId,
			pesertaId: row.pesertaId,
			status: row.status,
			mulaiAt: toNumber(row.mulaiAt),
			selesaiAt: toNumber(row.selesaiAt),
			endsAt: toNumber(row.endsAt),
			tambahanMenit: row.tambahanMenit,
			pelanggaran: row.pelanggaran,
			skorTotal: row.skorTotal ?? undefined,
			maxSkor: row.maxSkor ?? undefined,
			gradedAt: toNumber(row.gradedAt),
			gradedBy: row.gradedBy ?? undefined,
			createdAt: Number(row.createdAt),
			jumlahEsai: esai.jumlahEsai,
			esaiBelumDinilai: esai.esaiBelumDinilai,
		}];
	});
}
