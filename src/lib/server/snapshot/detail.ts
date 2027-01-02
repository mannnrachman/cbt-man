// Isi lengkap yang tidak ikut data umum staf: diambil per topik, per sesi, atau per ujian saat dibutuhkan.
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/start-server-core";
import { z } from "zod";
import { isOperatorRole } from "@/lib/cbt/roles";
import { esaiSesi, hitungEsaiBelumDinilai } from "@/lib/cbt/scoring";
import type { NavKey, SesiAnalisis, SesiDetail, SesiUjian, Soal } from "@/lib/cbt/types";
import {
	LEMBAR_JAWABAN_KEYS,
	operatorCanTouchTopikId,
	operatorCanTouchUjian,
	operatorHasAnyNav,
	requireCaller,
} from "../db/auth";
import { parseJson } from "../db/json";
import { prisma } from "../db/prisma";
import { mapSesi, mapSoal, type UserRow } from "../repos/mappers";

type Ditolak = { ok: false; error: string };
const ditolak = (error: string): Ditolak => ({ ok: false, error });

/** Staf yang menunya mengizinkan; cakupan mata kuliahnya diperiksa terpisah. */
async function stafDenganMenu(menu: NavKey[]): Promise<UserRow | null> {
	setResponseHeader("Cache-Control", "private, no-store");
	const caller = await requireCaller();
	if (!caller) return null;
	if (caller.role === "super_admin") return caller;
	return isOperatorRole(caller.role) && (await operatorHasAnyNav(caller, menu)) ? caller : null;
}

async function bolehLihatUjian(caller: UserRow, ujianId: string): Promise<boolean> {
	return caller.role === "super_admin" || operatorCanTouchUjian(caller, ujianId);
}

/** Sesi lama belum punya salinan soal; untuk sesi itu saja dipakai isi bank saat ini. */
async function soalBank(sesi: Pick<SesiUjian, "soalSnapshot" | "jawaban">[]): Promise<Map<string, Soal>> {
	const ids = new Set(sesi.flatMap((s) => (s.soalSnapshot.length > 0 ? [] : s.jawaban.map((j) => j.soalId))));
	if (ids.size === 0) return new Map();
	const rows = await prisma.soal.findMany({ where: { id: { in: [...ids] } }, include: { jawaban: true } });
	return new Map(rows.map((row) => [row.id, mapSoal(row)]));
}

function denganSalinan<T extends Pick<SesiUjian, "soalSnapshot" | "jawaban">>(sesi: T, bank: Map<string, Soal>): T {
	if (sesi.soalSnapshot.length > 0) return sesi;
	return { ...sesi, soalSnapshot: sesi.jawaban.flatMap((j) => bank.get(j.soalId) ?? []) };
}

function jumlahEsai(sesi: Pick<SesiUjian, "soalSnapshot" | "jawaban">) {
	return { jumlahEsai: esaiSesi(sesi, () => undefined).length, esaiBelumDinilai: hitungEsaiBelumDinilai(sesi, () => undefined) };
}

export const getSoalTopikServer = createServerFn({ method: "GET" })
	.validator(z.object({ topikId: z.string().min(1) }).strict())
	.handler(async ({ data }): Promise<{ ok: true; soal: Soal[] } | Ditolak> => {
		const caller = await stafDenganMenu(["modul"]);
		if (!caller || !(await operatorCanTouchTopikId(caller, data.topikId))) {
			return ditolak("Anda tidak memiliki akses ke soal topik ini.");
		}
		const rows = await prisma.soal.findMany({
			where: { topikId: data.topikId },
			include: { jawaban: true },
			orderBy: { createdAt: "asc" },
		});
		return { ok: true, soal: rows.map(mapSoal) };
	});

export const getSesiDetailServer = createServerFn({ method: "GET" })
	.validator(z.object({ sesiId: z.string().min(1) }).strict())
	.handler(async ({ data }): Promise<{ ok: true; sesi: SesiDetail } | Ditolak> => {
		const caller = await stafDenganMenu(LEMBAR_JAWABAN_KEYS);
		const row = caller && (await prisma.sesiUjian.findUnique({ where: { id: data.sesiId } }));
		// Sesi yang tidak ada dan yang di luar cakupan dijawab sama.
		if (!row || !(await bolehLihatUjian(caller, row.ujianId))) {
			return ditolak("Sesi tidak ditemukan atau Anda tidak memiliki akses.");
		}
		const sesi = mapSesi(row);
		const lengkap = denganSalinan(sesi, await soalBank([sesi]));
		return { ok: true, sesi: { ...lengkap, ...jumlahEsai(lengkap) } };
	});

/** Satu sesi sekitar 60 KB di database; per bagian server hanya tertahan beberapa milidetik. */
const SESI_PER_BAGIAN = 50;

type BagianAnalisis = {
	ok: true;
	/** Tiap versi soal dikirim sekali; sesi menunjuknya lewat `soalKe`. */
	soal: Soal[];
	sesi: (Omit<SesiAnalisis, "soalSnapshot"> & { soalKe: number[] })[];
	/** Isi `setelah` untuk bagian berikutnya; kosong bila sudah semua. */
	berikutnya?: string;
};

/** Sesi selesai satu ujian untuk analisis butir soal, tanpa teks jawaban esai. */
export const getSesiAnalisisServer = createServerFn({ method: "GET" })
	.validator(z.object({ ujianId: z.string().min(1), setelah: z.string().optional() }).strict())
	.handler(async ({ data }): Promise<BagianAnalisis | Ditolak> => {
		const caller = await stafDenganMenu(["laporan"]);
		if (!caller || !(await bolehLihatUjian(caller, data.ujianId))) {
			return ditolak("Anda tidak memiliki akses ke hasil ujian ini.");
		}
		const rows = await prisma.sesiUjian.findMany({
			where: { ujianId: data.ujianId, status: "selesai", id: data.setelah ? { gt: data.setelah } : undefined },
			select: { id: true, pesertaId: true, skorTotal: true, createdAt: true, soalSnapshot: true, jawaban: true },
			orderBy: { id: "asc" },
			take: SESI_PER_BAGIAN,
		});
		const isi = rows.map((row) => ({
			...row,
			soalSnapshot: parseJson<Soal[]>(row.soalSnapshot, []),
			jawaban: parseJson<SesiUjian["jawaban"]>(row.jawaban, []),
		}));
		const bank = await soalBank(isi);
		const nomor = new Map<string, number>();
		const soal: Soal[] = [];
		const sesi = isi.map((item) => {
			const lengkap = denganSalinan(item, bank);
			return {
				id: item.id,
				pesertaId: item.pesertaId,
				skorTotal: item.skorTotal ?? undefined,
				createdAt: Number(item.createdAt),
				esaiBelumDinilai: jumlahEsai(lengkap).esaiBelumDinilai,
				jawaban: item.jawaban.map(({ soalId, jawabanIds, skor }) => ({ soalId, jawabanIds, skor })),
				soalKe: lengkap.soalSnapshot.map((s) => {
					const kunci = JSON.stringify(s);
					const ada = nomor.get(kunci);
					if (ada !== undefined) return ada;
					nomor.set(kunci, soal.length);
					return soal.push(s) - 1;
				}),
			};
		});
		return { ok: true, soal, sesi, berikutnya: rows.length === SESI_PER_BAGIAN ? rows.at(-1)?.id : undefined };
	});

/** Berapa soal dan petunjuk ujian yang memakai tiap file, dalam cakupan pemanggil. */
export const getPemakaianFileServer = createServerFn({ method: "GET" }).handler(
	async (): Promise<{ ok: true; pemakaian: Record<string, number> } | Ditolak> => {
		const caller = await stafDenganMenu(["files"]);
		if (!caller) return ditolak("Anda tidak memiliki akses ke pemakaian file.");
		const penanda = { contains: "file://" };
		const rows = await prisma.soal.findMany({
			where: {
				OR: [
					{ audioFileId: { not: null } },
					{ detail: penanda },
					{ pembahasan: penanda },
					{ jawaban: { some: { detail: penanda } } },
				],
			},
			select: { id: true, topikId: true, detail: true, pembahasan: true, audioFileId: true, jawaban: { select: { detail: true } } },
		});
		const topikIds = [...new Set(rows.map((row) => row.topikId))];
		const boleh = await Promise.all(topikIds.map((id) => operatorCanTouchTopikId(caller, id)));
		const topikBoleh = new Set(topikIds.filter((_, i) => boleh[i]));
		// Salinan soal ujian memakai file yang sama walaupun soalnya sudah diganti atau dihapus dari bank.
		const ujian = await prisma.ujian.findMany({
			where: { OR: [{ deskripsi: penanda }, { soalBeku: penanda }, { soalBeku: { contains: '"audioFileId":"' } }] },
			select: { id: true, deskripsi: true, soalBeku: true },
		});
		const beku: Soal[] = [];
		const petunjuk: Parameters<typeof fileDi>[0][] = [];
		for (const { id, deskripsi, soalBeku } of ujian) {
			if (!(await bolehLihatUjian(caller, id))) continue;
			beku.push(...parseJson<Soal[]>(soalBeku, []));
			petunjuk.push({ id, detail: deskripsi, jawaban: [] });
		}
		const fileDi = (soal: { id: string; detail: string; pembahasan?: string; audioFileId?: string | null; jawaban: { detail: string }[] }) => {
			const teks = [soal.detail, soal.pembahasan, ...soal.jawaban.map((j) => j.detail)].join(" ");
			const fileIds = Array.from(teks.matchAll(/file:\/\/([a-zA-Z0-9_-]+)/g), (cocok) => cocok[1]);
			return soal.audioFileId ? [...fileIds, soal.audioFileId] : fileIds;
		};
		const perSumber = (jenis: string, isi: Parameters<typeof fileDi>[0][]) => isi.flatMap((item) => {
			const jumlah = new Map<string, number>();
			for (const file of fileDi(item)) jumlah.set(file, (jumlah.get(file) ?? 0) + 1);
			return [...jumlah].map(([file, n]) => [`${jenis} ${item.id} ${file}`, { file, n }] as const);
		});
		// Soal yang sama di bank dan di salinan ujian dihitung sekali; soal berbeda yang memakai file sama tetap dihitung.
		const sumber = new Map([
			...perSumber("soal", beku),
			...perSumber("soal", rows.filter((row) => topikBoleh.has(row.topikId))),
			...perSumber("ujian", petunjuk),
		]);
		const pemakaian: Record<string, number> = {};
		for (const { file, n } of sumber.values()) pemakaian[file] = (pemakaian[file] ?? 0) + n;
		return { ok: true, pemakaian };
	},
);
