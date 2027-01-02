import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { operatorCanTouchUjian, operatorHasNav, pesertaCanTouchUjian, requireCaller } from "../db/auth";
import { writeAuditLog } from "../db/audit";
import { uid } from "../db/id.server";
import { pesanGalat } from "../db/galat";
import { parseJson, stringifyJson, toNumber } from "../db/json";
import type { UserRow } from "../repos/mappers";
import { peringatanHasilTerbuka } from "../repos/result-release";
import { isExamManagerRole } from "@/lib/cbt/roles";
import { isClosedByDeadline } from "@/lib/cbt/state-machines";
import type { SesiUjian } from "@/lib/cbt/types";

/** An error whose message is meant for the user. */
class WaktuError extends Error {}

const MENIT = 60_000;
const waktuSchema = z.number().int().positive();
const alasanSchema = z.string().trim().min(1, "Alasan wajib diisi.").max(500);
const iso = (value: number | bigint | null | undefined) =>
	value === null || value === undefined ? null : new Date(Number(value)).toISOString();

/** Sama dengan hak memperpanjang jadwal; evaluator tidak termasuk. */
async function pengelolaUjian(ujianId: string): Promise<UserRow | null> {
	const caller = await requireCaller();
	if (!caller) return null;
	if (caller.role === "super_admin") return caller;
	return isExamManagerRole(caller.role) &&
		(await operatorHasNav(caller, "ujian")) &&
		(await operatorCanTouchUjian(caller, ujianId))
		? caller
		: null;
}

function gagal(err: unknown, label: string) {
	if (err instanceof WaktuError) return { ok: false as const, error: err.message };
	return { ok: false as const, error: pesanGalat(label, err, "Waktu ujian belum tersimpan. Muat ulang lalu coba lagi.") };
}

/** Jadwal paket terbit dapat diatur ulang selama belum mulai; sesudahnya waktu hanya dapat ditambah. */
export const ubahJadwalUjianServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			ujianId: z.string().min(1),
			beginAt: waktuSchema,
			endAt: waktuSchema,
			durasiMenit: z.number(),
			alasan: alasanSchema,
		}).strict(),
	)
	.handler(async ({ data }) => {
		try {
			const caller = await pengelolaUjian(data.ujianId);
			if (!caller) return { ok: false as const, error: "Forbidden" };
			if (!Number.isInteger(data.durasiMenit) || data.durasiMenit < 1) {
				throw new WaktuError("Durasi paket ujian harus minimal 1 menit.");
			}
			if (data.endAt <= data.beginAt) throw new WaktuError("Waktu selesai harus setelah waktu mulai.");
			if (data.endAt <= Date.now()) throw new WaktuError("Waktu selesai harus di masa mendatang.");

			await prisma.$transaction(async (tx) => {
				const ujian = await tx.ujian.findUnique({
					where: { id: data.ujianId },
					select: { status: true, beginAt: true, endAt: true, durasiMenit: true },
				});
				if (!ujian) throw new WaktuError("Paket ujian tidak ditemukan.");
				if (ujian.status !== "published") throw new WaktuError("Paket draft diubah lewat editor.");
				const updated = await tx.ujian.updateMany({
					where: { id: data.ujianId, status: "published", beginAt: { gt: BigInt(Date.now()) }, sesi: { none: {} } },
					data: { beginAt: BigInt(data.beginAt), endAt: BigInt(data.endAt), durasiMenit: data.durasiMenit },
				});
				if (updated.count !== 1) {
					throw new WaktuError(
						"Ujian sudah mulai, jadi waktunya hanya dapat ditambah. Gunakan Perpanjang Jadwal atau Waktu Khusus.",
					);
				}
				// Jam khusus yang sudah diberikan ikut bergeser; tanpa ini peserta itu diam-diam kehilangan waktunya.
				const geser = ujian.beginAt === null ? 0n : BigInt(data.beginAt) - ujian.beginAt;
				const khusus = geser === 0n ? { count: 0 } : await tx.waktuKhusus.updateMany({
					where: { ujianId: data.ujianId },
					data: { beginAt: { increment: geser }, endAt: { increment: geser } },
				});
				const audit = await writeAuditLog({
					userId: caller.id,
					userRole: caller.role,
					action: "ujian.ubahJadwal",
					entity: "ujian",
					entityId: data.ujianId,
					details: JSON.stringify({
						alasan: data.alasan,
						lama: { mulai: iso(ujian.beginAt), selesai: iso(ujian.endAt), durasiMenit: ujian.durasiMenit },
						baru: { mulai: iso(data.beginAt), selesai: iso(data.endAt), durasiMenit: data.durasiMenit },
						jamKhususDigeser: khusus.count || undefined,
					}),
				}, tx);
				if (!audit.ok) throw new Error(audit.error);
			});
			return { ok: true as const };
		} catch (err) {
			return gagal(err, "ubahJadwalUjianServer");
		}
	});

/** Tambahan menit untuk yang sedang mengerjakan atau ditutup otomatis karena waktu habis, atau jam masuk sendiri untuk yang belum mulai. */
export const beriWaktuKhususServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			ujianId: z.string().min(1),
			pesertaIds: z.array(z.string().min(1)).min(1).max(1000),
			alasan: alasanSchema,
			waktu: z.discriminatedUnion("jenis", [
				z.object({ jenis: z.literal("tambahan"), menit: z.number().int().min(1).max(600) }).strict(),
				z.object({ jenis: z.literal("jamMasuk"), beginAt: waktuSchema, endAt: waktuSchema }).strict(),
				z.object({ jenis: z.literal("batal") }).strict(),
			]),
			konfirmasiHasilTerbuka: z.boolean().optional(),
		}).strict(),
	)
	.handler(async ({ data }) => {
		try {
			const caller = await pengelolaUjian(data.ujianId);
			if (!caller) return { ok: false as const, error: "Forbidden" };
			const { ujianId, waktu } = data;
			const pesertaIds = [...new Set(data.pesertaIds)];
			const peserta = await prisma.user.findMany({
				where: { id: { in: pesertaIds } },
				select: { id: true, role: true, unitId: true, namaLengkap: true },
			});
			if (peserta.length !== pesertaIds.length) throw new WaktuError("Ada peserta yang tidak ditemukan.");
			for (const item of peserta) {
				if (!(await pesertaCanTouchUjian(item, ujianId))) {
					throw new WaktuError(`${item.namaLengkap} tidak terdaftar pada ujian ini, atau ujian belum terbit.`);
				}
			}
			const peringatan = waktu.jenis !== "batal" && !data.konfirmasiHasilTerbuka && (await peringatanHasilTerbuka(prisma, ujianId));
			if (peringatan) return { ok: false as const, hasilTerbuka: true, error: peringatan };

			await prisma.$transaction(async (tx) => {
				const now = Date.now();
				const ujian = await tx.ujian.findUniqueOrThrow({
					where: { id: ujianId },
					select: { beginAt: true, endAt: true },
				});
				const umum = { beginAt: toNumber(ujian.beginAt), endAt: toNumber(ujian.endAt) };
				if (waktu.jenis === "jamMasuk") {
					if (waktu.endAt <= waktu.beginAt) throw new WaktuError("Jam selesai harus setelah jam masuk.");
					if (waktu.endAt <= now) throw new WaktuError("Jam selesai khusus harus di masa mendatang.");
					if (umum.beginAt !== undefined && waktu.beginAt < umum.beginAt) {
						throw new WaktuError("Jam masuk khusus tidak boleh sebelum ujian mulai.");
					}
					if (umum.endAt === undefined || waktu.endAt <= umum.endAt) {
						throw new WaktuError("Jam selesai khusus harus setelah jadwal umum ujian berakhir.");
					}
				}
				const sesiById = new Map((await tx.sesiUjian.findMany({
					where: { ujianId, pesertaId: { in: pesertaIds } },
					select: { id: true, pesertaId: true, status: true, endsAt: true, selesaiAt: true, gradedAt: true, jawaban: true },
				})).map((item) => [item.pesertaId, item]));
				const khususById = new Map((await tx.waktuKhusus.findMany({
					where: { ujianId, pesertaId: { in: pesertaIds } },
				})).map((item) => [item.pesertaId, { beginAt: Number(item.beginAt), endAt: Number(item.endAt) }]));

				const perubahan = [];
				for (const { id, namaLengkap } of peserta) {
					const sesi = sesiById.get(id);
					if (waktu.jenis === "tambahan") {
						const dibukaLagi = !!sesi && isClosedByDeadline({
							status: sesi.status, endsAt: toNumber(sesi.endsAt), selesaiAt: toNumber(sesi.selesaiAt), gradedAt: toNumber(sesi.gradedAt),
						});
						if (!sesi || sesi.endsAt === null || (sesi.status !== "sedang" && !dibukaLagi)) {
							throw new WaktuError(
								`Tambahan menit hanya untuk peserta yang sedang mengerjakan, sedangkan ${namaLengkap} ` +
								(sesi ? "sudah mengumpulkan ujian." : "belum mulai. Beri jam masuk khusus."),
							);
						}
						// Waktu yang sudah habis ditambah mulai sekarang, supaya peserta benar-benar mendapat menitnya.
						const endsAt = Math.max(Number(sesi.endsAt), now) + waktu.menit * MENIT;
						const updated = await tx.sesiUjian.updateMany({
							where: { id: sesi.id, status: sesi.status, endsAt: sesi.endsAt, selesaiAt: sesi.selesaiAt, gradedAt: sesi.gradedAt },
							data: {
								endsAt: BigInt(endsAt), tambahanMenit: { increment: waktu.menit },
								...(dibukaLagi && {
									status: "sedang", selesaiAt: null, skorTotal: null, maxSkor: null,
									jawaban: stringifyJson(parseJson<SesiUjian["jawaban"]>(sesi.jawaban, []).map(
										({ soalId, jawabanIds, jawabanEssay, ragu }) => ({ soalId, jawabanIds, jawabanEssay, ragu }),
									)),
								}),
							},
						});
						if (updated.count !== 1) throw new WaktuError("Sesi peserta baru saja berubah. Muat ulang lalu coba lagi.");
						perubahan.push({ id, nama: namaLengkap, lama: { selesai: iso(sesi.endsAt) }, baru: { selesai: iso(endsAt) }, dibukaLagi: dibukaLagi || undefined });
						continue;
					}
					if (sesi) {
						throw new WaktuError(
							`Jam masuk khusus hanya dapat diatur untuk peserta yang belum mulai, sedangkan ${namaLengkap} ` +
							(sesi.status === "sedang" ? "sedang mengerjakan. Beri tambahan menit." : "sudah mengumpulkan ujian."),
						);
					}
					const khusus = khususById.get(id);
					if (waktu.jenis === "batal") {
						if (!khusus) throw new WaktuError(`${namaLengkap} tidak memiliki jam khusus.`);
						await tx.waktuKhusus.delete({ where: { ujianId_pesertaId: { ujianId, pesertaId: id } } });
						perubahan.push({ id, nama: namaLengkap, lama: { mulai: iso(khusus.beginAt), selesai: iso(khusus.endAt) }, baru: null });
						continue;
					}
					// Selama pesertanya belum mulai, jam khusus bebas diperbaiki, termasuk yang sudah dibuka.
					const isi = { beginAt: BigInt(waktu.beginAt), endAt: BigInt(waktu.endAt) };
					await tx.waktuKhusus.upsert({
						where: { ujianId_pesertaId: { ujianId, pesertaId: id } },
						update: isi,
						create: { id: uid("wk_"), ujianId, pesertaId: id, ...isi },
					});
					const lama = khusus ?? umum;
					perubahan.push({
						id, nama: namaLengkap,
						lama: { mulai: iso(lama.beginAt), selesai: iso(lama.endAt) },
						baru: { mulai: iso(waktu.beginAt), selesai: iso(waktu.endAt) },
					});
				}
				const audit = await writeAuditLog({
					userId: caller.id,
					userRole: caller.role,
					action: "ujian.waktuKhusus",
					entity: "ujian",
					entityId: ujianId,
					details: JSON.stringify({ jenis: waktu.jenis, alasan: data.alasan, peserta: perubahan }),
				}, tx);
				if (!audit.ok) throw new Error(audit.error);
			}, { maxWait: 10_000, timeout: 30_000 });
			return { ok: true as const };
		} catch (err) {
			return gagal(err, "beriWaktuKhususServer");
		}
	});
