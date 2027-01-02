/* eslint-disable @typescript-eslint/no-explicit-any */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { 
	requireCaller, 
	seedIfNeeded,
	operatorHasNav,
	operatorCanTouchUjian,
	operatorCanTouchUjianInput,
	pesertaCanTouchUjian,
} from "../db/auth";
import { getExamAudienceMode } from "@/lib/cbt/exam-audience";
import type { Ujian, TokenUjian } from "@/lib/cbt/types";
import { isExamManagerRole, isOperatorRole } from "@/lib/cbt/roles";
import { requireAuditLog, writeAuditLog } from "../db/audit";
import { DataError, pesanGalat } from "../db/galat";
import { stringifyJson, toBigInt, toNumber, parseJson } from "../db/json";
import { mapToken, mapUjian, mapWaktuKhusus, type UserRow } from "../repos/mappers";
import { isClosedByDeadline } from "@/lib/cbt/state-machines";
import { peringatanHasilTerbuka } from "../repos/result-release";
import { getExamAvailabilityStatus, isExamAvailable, jadwalPribadi } from "@/lib/cbt/availability";
import { pastikanFileBolehDipakai } from "../files/functions";
import { parsePayload, tokenWriteSchema, ujianColumns, ujianWriteSchema } from "../repos/write-schemas";
import { adaIsi, plainText } from "@/lib/cbt/sanitize";
import { getKeyError } from "@/lib/cbt/scoring";
import { uid } from "../db/id.server";
import { randomBytes } from "node:crypto";
import { checkRateLimit, clearRateLimit } from "@/lib/cbt/rate-limit";
import { getClientIp, ipInRanges } from "@/lib/cbt/cidr";

async function validateExamAudience(item: Pick<Ujian, "groupIds">, db: any = prisma) {
  if (!Array.isArray(item.groupIds) || item.groupIds.some((id) => typeof id !== "string")) {
    throw new DataError("Pilihan unit peserta tidak valid.");
  }
  if (item.groupIds.length === 0) return;
  const ids = [...new Set(item.groupIds)];
  const units = await db.unitAkademik.findMany({
    where: { id: { in: ids } },
    select: { id: true, tipe: true },
  });
  if (units.length !== ids.length || !getExamAudienceMode(units)) {
    throw new DataError("Pilih akses peserta per kelas atau per jurusan/prodi. Jenis unit tidak boleh dicampur.");
  }
}

async function getPublishError(item: Ujian, db: any = prisma): Promise<string | null> {
	if (item.status !== "draft") return "Paket ujian sudah dipublikasikan.";
	await validateExamAudience(item, db);
	if (item.topicSets.length === 0) return "Tambahkan minimal satu sumber soal.";
	if (!(item.poinBenar > 0)) return "Poin benar harus lebih dari 0.";
	if (!(item.poinSalah <= 0)) return "Poin salah harus 0 atau negatif, misalnya -1.";
	if (!(item.poinKosong < item.poinBenar)) return "Poin kosong harus lebih kecil dari poin benar.";
	if (item.beginAt === undefined || item.endAt === undefined) return "Atur waktu mulai dan selesai.";
	if (item.endAt <= item.beginAt) return "Waktu selesai harus setelah waktu mulai.";
	if (!item.penawaranId) return "Pilih kelas mata kuliah.";
	const penawaran = await db.penawaranMataKuliah.findUnique({ where: { id: item.penawaranId } });
	if (!penawaran || penawaran.mataKuliahId !== item.mataKuliahId || (penawaran.semesterId ?? undefined) !== item.semesterId) {
		return "Kelas mata kuliah tidak sesuai dengan paket.";
	}
	if (item.groupIds.length === 0 && parseJson<string[]>(penawaran.pesertaIds, []).length === 0) return "Pilih peserta pada kelas mata kuliah.";
	const topikIds = item.topicSets.map((set) => set.topikId);
	if (new Set(topikIds).size !== topikIds.length) return "Topik sumber soal tidak boleh duplikat.";
	const topiks: any[] = await db.topik.findMany({
		where: { id: { in: topikIds } },
		include: { modul: true, soal: { include: { jawaban: true }, orderBy: { createdAt: "asc" } } },
	});
	const topikById = new Map(topiks.map((topik) => [topik.id, topik]));
	for (const set of item.topicSets) {
		if (!Number.isInteger(set.jumlah) || set.jumlah < 1) return "Jumlah soal harus bilangan bulat positif.";
		const topik = topikById.get(set.topikId);
		if (!topik) return "Ada topik sumber soal yang tidak ditemukan.";
		const topikMataKuliahId = topik.mataKuliahId ?? topik.modul?.mataKuliahId;
		if (item.mataKuliahId && topikMataKuliahId !== item.mataKuliahId) {
			return `Topik "${topik.nama}" bukan bagian dari mata kuliah paket.`;
		}
		const pool = topik.soal.filter((soal: any) =>
			(!set.tipe || soal.tipe === set.tipe) && (!set.kesulitan || soal.kesulitan === set.kesulitan),
		);
		if (pool.length < set.jumlah) return `Soal pada topik "${topik.nama}" belum mencukupi.`;
		for (const soal of pool) {
			const error = getKeyError(soal) ??
				(soal.jawaban.some((item: { detail: string }) => !adaIsi(item.detail)) ? "memiliki pilihan jawaban yang kosong" : null);
			if (!error) continue;
			const teks = plainText(soal.detail).slice(0, 80);
			return `Soal nomor ${topik.soal.indexOf(soal) + 1} pada topik "${topik.nama}"${teks ? ` ("${teks}")` : ""} ${error}.`;
		}
	}
	return null;
}

async function audit(caller: any, entity: string, action: string, payload: any) {
	if (caller) {
		await requireAuditLog({
			userId: caller.id,
			userRole: caller.role,
			action: `${entity}.${action}`,
			entity,
			entityId: typeof payload === "object" && payload && "id" in payload
					? String((payload as { id?: unknown }).id ?? "")
					: undefined,
			details: JSON.stringify({ entity, action, hasPayload: !!payload }),
		});
	}
}

function validateUjianForSave(item: Ujian) {
	if (!item.nama.trim()) throw new DataError("Nama paket ujian wajib diisi.");
	if (!Number.isInteger(item.durasiMenit) || item.durasiMenit < 1) {
		throw new DataError("Durasi paket ujian harus minimal 1 menit.");
	}
	if (item.beginAt !== undefined && item.endAt !== undefined && item.endAt <= item.beginAt) {
		throw new DataError("Waktu selesai harus setelah waktu mulai.");
	}
	if (item.topicSets.some((set) => !Number.isInteger(set.jumlah) || set.jumlah < 1)) {
		throw new DataError("Jumlah soal pada setiap sumber harus minimal 1.");
	}
}

export const mutateUjianServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			action: z.enum(["upsert", "remove", "bulkSet", "publish", "unpublish"]),
			payload: z.any(),
		}),
	)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			
			const { action } = data;
			const payload = parsePayload("ujian", ujianWriteSchema, action, data.payload);
			
			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "ujian")))
					return { ok: false as const, error: "Forbidden" };
				if (action === "bulkSet") return { ok: false as const, error: "Forbidden" };
				if (action === "remove" || action === "publish" || action === "unpublish") {
					const id = String((payload as { id?: string }).id ?? "");
					if (!(await operatorCanTouchUjian(caller, id))) return { ok: false as const, error: "Forbidden" };
				} else {
					const item = payload as Ujian;
					const existing = await prisma.ujian.findUnique({ where: { id: item.id }, select: { deskripsi: true } });
					if ((existing && !(await operatorCanTouchUjian(caller, item.id)))
						|| !(await operatorCanTouchUjianInput(caller, item))) {
						return { ok: false as const, error: "Forbidden" };
					}
					await pastikanFileBolehDipakai(
						caller, [{ detail: ujianColumns(item).deskripsi }], existing ? [{ detail: existing.deskripsi }] : [],
					);
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await audit(caller, "ujian", action, payload);

			await prisma.$transaction(async (tx) => {
				if (action === "publish") {
					const row = await tx.ujian.findUnique({ where: { id: String(payload.id) } });
					if (!row) throw new DataError("Ujian tidak ditemukan.");
					if (row.status !== "draft") throw new DataError("Paket ujian sudah dipublikasikan.");
					if (await tx.sesiUjian.count({ where: { ujianId: row.id } }) > 0) {
						throw new DataError("Paket tidak dapat dipublikasikan karena sudah memiliki sesi peserta.");
					}
					const error = await getPublishError(mapUjian(row), tx);
					if (error) throw new DataError(error);
					const updated = await tx.ujian.updateMany({ where: { id: row.id, status: "draft" }, data: { status: "published" } });
					if (updated.count !== 1) throw new DataError("Paket ujian sudah dipublikasikan.");
				} else if (action === "unpublish") {
					const row = await tx.ujian.findUnique({ where: { id: String(payload.id) } });
					if (!row) throw new DataError("Ujian tidak ditemukan.");
					if (row.status !== "published") throw new DataError("Paket ujian masih berupa draf.");
					// Salinan soal bisa tersisa dari sesi yang sudah dihapus; ujian harus mengambil soalnya lagi dari bank.
					const updated = await tx.ujian.updateMany({
						where: { id: row.id, status: "published", sesi: { none: {} } }, data: { status: "draft", soalBeku: null },
					});
					if (updated.count !== 1) throw new DataError("Sudah ada peserta yang mulai, jadi paket tidak dapat dikembalikan ke draf.");
				} else if (action === "remove") {
					// Deleting an exam cascades to its sessions, so the results must be gone first.
					const deleted = await tx.ujian.deleteMany({ where: { id: payload.id, sesi: { none: {} } } });
					if (deleted.count !== 1) {
						const jumlah = await tx.sesiUjian.count({ where: { ujianId: payload.id } });
						if (jumlah === 0) throw new DataError("Ujian tidak ditemukan.");
						const berjalan = await tx.sesiUjian.count({ where: { ujianId: payload.id, status: "sedang" } });
						throw new DataError(
							`Ujian ini memiliki ${jumlah} hasil peserta${berjalan ? ` (${berjalan} masih sedang dikerjakan)` : ""}, ` +
							"jadi tidak dapat dihapus. Simpan ujian ini sebagai arsip nilai.",
						);
					}
				} else if (action === "bulkSet") {
					if (await tx.sesiUjian.count() > 0) {
						throw new DataError("Daftar ujian tidak dapat diganti karena masih ada hasil peserta.");
					}
					for (const item of payload as Ujian[]) {
						await validateExamAudience(item, tx);
					}
					await tx.ujian.deleteMany();
					for (const item of payload as Ujian[]) {
						await tx.ujian.create({
							data: {
								id: item.id,
								...ujianColumns(item),
								status: item.status,
								createdBy: item.createdBy,
								createdAt: BigInt(item.createdAt),
							},
						});
					}
				} else {
					const item = payload as Ujian;
					validateUjianForSave(item);
					await validateExamAudience(item, tx);
					const existing = await tx.ujian.findUnique({
						where: { id: item.id },
						select: {
							id: true,
							status: true,
							topicSets: true,
							poinBenar: true,
							poinSalah: true,
							poinKosong: true,
						},
					});
					if (existing?.status === "published") throw new DataError("Paket published tidak dapat diubah melalui editor.");
					if (existing && await tx.sesiUjian.count({ where: { ujianId: item.id } }) > 0) {
						throw new DataError("Paket tidak dapat diubah karena sudah memiliki sesi peserta.");
					}
					const writeData = ujianColumns(item);
					if (existing) {
						const updated = await tx.ujian.updateMany({ where: { id: item.id, status: "draft" }, data: writeData });
						if (updated.count !== 1) throw new DataError("Paket ujian sudah dipublikasikan atau tidak ditemukan.");
					} else {
						await tx.ujian.create({
							data: {
								id: item.id,
								...writeData,
								status: "draft",
								createdBy: caller.id,
								createdAt: BigInt(Date.now()),
							},
						});
					}
				}
			});
			return { ok: true as const };
		} catch (err) {
			return {
				ok: false as const,
				error: pesanGalat("mutateUjianServer", err, "Gagal menyimpan paket ujian."),
			};
		}
	});

class ExamScheduleValidationError extends Error {}

export const extendJadwalUjianServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			ujianId: z.string().min(1),
			newEndAt: z.number().int().positive(),
			alasan: z.string().trim().max(500).optional(),
			konfirmasiHasilTerbuka: z.boolean().optional(),
		}),
	)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };

			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "ujian"))) {
					return { ok: false as const, error: "Forbidden" };
				}
				if (!(await operatorCanTouchUjian(caller, data.ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			const peringatan = !data.konfirmasiHasilTerbuka && (await peringatanHasilTerbuka(prisma, data.ujianId));
			if (peringatan) return { ok: false as const, hasilTerbuka: true, error: peringatan };

			const tertutup = await prisma.$transaction(async (tx) => {
				const exam = await tx.ujian.findUnique({
					where: { id: data.ujianId },
					select: { id: true, status: true, beginAt: true, endAt: true },
				});
				if (!exam) throw new ExamScheduleValidationError("Paket ujian tidak ditemukan.");
				if (exam.status !== "published") throw new ExamScheduleValidationError("Hanya paket published yang dapat diperpanjang.");
				if (exam.endAt !== null && data.newEndAt <= Number(exam.endAt)) {
					throw new ExamScheduleValidationError("Waktu selesai baru harus lebih besar dari waktu selesai sebelumnya.");
				}
				if (exam.beginAt && data.newEndAt <= Number(exam.beginAt)) {
					throw new ExamScheduleValidationError("Waktu selesai baru harus setelah waktu mulai.");
				}
				if (data.newEndAt <= Date.now()) {
					throw new ExamScheduleValidationError("Waktu selesai baru harus di masa mendatang.");
				}

				const updated = await tx.ujian.updateMany({
					where: { id: data.ujianId, status: "published", endAt: exam.endAt },
					data: { endAt: BigInt(data.newEndAt) },
				});
				if (updated.count !== 1) throw new ExamScheduleValidationError("Jadwal ujian telah berubah. Muat ulang lalu coba lagi.");
				// Setelah jadwal umum berakhir, hanya waktu yang masih akan datang yang benar-benar bertambah;
				// tanpa itu, perpanjangan keesokan harinya memberi peserta susulan tambahan satu hari penuh.
				if (exam.endAt !== null) {
					const tambahan = data.newEndAt - Math.max(Number(exam.endAt), Date.now());
					await tx.sesiUjian.updateMany({
						where: { ujianId: data.ujianId, status: "sedang", endsAt: { not: null } },
						data: { endsAt: { increment: BigInt(tambahan) } },
					});
				}
				const auditResult = await writeAuditLog({
					userId: caller.id,
					userRole: caller.role,
					action: "ujian.extendJadwal",
					entity: "ujian",
					entityId: data.ujianId,
					details: JSON.stringify({
						alasan: data.alasan,
						lama: { selesai: exam.endAt === null ? null : new Date(Number(exam.endAt)).toISOString() },
						baru: { selesai: new Date(data.newEndAt).toISOString() },
					}),
				}, tx);
				if (!auditResult.ok) throw new Error(auditResult.error);

				// Memperpanjang jadwal tidak membuka sesi yang sudah ditutup: yang habis waktunya belum tentu terganggu.
				const selesai = await tx.sesiUjian.findMany({
					where: { ujianId: data.ujianId, status: "selesai", gradedAt: null },
					select: { status: true, endsAt: true, selesaiAt: true },
				});
				return selesai.filter((item) =>
					isClosedByDeadline({ status: item.status, endsAt: toNumber(item.endsAt), selesaiAt: toNumber(item.selesaiAt) })).length;
			});
			return { ok: true as const, tertutup };
		} catch (err) {
			if (err instanceof ExamScheduleValidationError) return { ok: false as const, error: err.message };
			return { ok: false as const, error: pesanGalat("extendJadwalUjianServer", err, "Gagal memperpanjang jadwal ujian. Muat ulang lalu coba lagi.") };
		}
	});

export const mutateTokenServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			action: z.enum(["upsert", "remove", "bulkSet"]),
			payload: z.any(),
		}),
	)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			
			const { action } = data;
			const payload = parsePayload("token", tokenWriteSchema, action, data.payload);
			
			if (isExamManagerRole(caller.role)) {
				if (action === "bulkSet" || !(await operatorHasNav(caller, "ujian")))
					return { ok: false as const, error: "Forbidden" };
				const existing = await prisma.tokenUjian.findUnique({
					where: { id: payload.id },
					select: { ujianId: true },
				});
				if (action === "remove" ? !existing : !(await operatorCanTouchUjian(caller, payload.ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
				if (existing && !(await operatorCanTouchUjian(caller, existing.ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: `token.${action}`,
				entity: "token",
				entityId: typeof payload === "object" && payload && "id" in payload ? String(payload.id) : undefined,
			});
			await prisma.$transaction(async (tx) => {
				if (action === "remove")
					await tx.tokenUjian.delete({ where: { id: String(payload.id) } });
				else if (action === "bulkSet") {
					await tx.tokenUjian.deleteMany();
					await tx.tokenUjian.createMany({
						data: (payload as TokenUjian[]).map((item) => ({
							id: item.id,
							ujianId: item.ujianId,
							kode: item.kode,
							dipakaiOleh: item.dipakaiOleh ?? null,
							dipakaiAt: toBigInt(item.dipakaiAt),
							expireAt: toBigInt(item.expireAt),
						})),
					});
				} else {
					const item = payload as TokenUjian;
					await tx.tokenUjian.upsert({
						where: { id: item.id },
						update: {
							ujianId: item.ujianId,
							kode: item.kode,
							dipakaiOleh: item.dipakaiOleh ?? null,
							dipakaiAt: toBigInt(item.dipakaiAt),
						},
						create: {
							id: item.id,
							ujianId: item.ujianId,
							kode: item.kode,
							dipakaiOleh: item.dipakaiOleh ?? null,
							dipakaiAt: toBigInt(item.dipakaiAt),
						},
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			return {
				ok: false as const,
				error: pesanGalat("mutateTokenServer", err, "Gagal menyimpan token."),
			};
		}
	});

const TOKEN_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; 
const DEFAULT_TOKEN_LENGTH = 6;
const MAX_TOKEN_COLLISION_RETRIES = 5;

function generateTokenCode(length: number = DEFAULT_TOKEN_LENGTH): string {
	const bytes = randomBytes(length);
	let out = "";
	for (let i = 0; i < length; i++) {
		const byte = bytes[i];
		if (byte === undefined) throw new Error("randomBytes returned short buffer");
		out += TOKEN_CHARSET.charAt(byte % TOKEN_CHARSET.length);
	}
	return out;
}

export function isValidTokenCode(code: string): boolean {
	if (code.length === 0) return false;
	for (const ch of code) {
		if (!TOKEN_CHARSET.includes(ch)) return false;
	}
	return true;
}

/** Token dikelola di menu Paket Ujian, jadi menu itu harus terbuka untuk rolenya. */
const bolehKelolaToken = async (caller: UserRow) =>
	caller.role === "super_admin" || (isExamManagerRole(caller.role) && (await operatorHasNav(caller, "ujian")));

const MAX_TOKEN_ROWS = 10_000;

export const generateExamTokensServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			ujianId: z.string().min(1),
			jumlah: z.number().int().min(1).max(500).default(10),
			length: z.number().int().min(4).max(32).optional(),
			customKode: z.string().trim().min(1).max(30).optional(),
			expireAtMs: z.number().int().positive().optional(),
			applyToAll: z.boolean().optional(),
		}),
	)
	.handler(async ({ data }) => {
		await seedIfNeeded();
		const caller = await requireCaller();
		if (!caller) return { ok: false as const, error: "Unauthorized" };
		if (!(await bolehKelolaToken(caller)) ||
			(caller.role !== "super_admin" && !(await operatorCanTouchUjian(caller, data.ujianId)))) {
			return { ok: false as const, error: "Forbidden" };
		}

		const exam = await prisma.ujian.findUnique({ where: { id: data.ujianId } });
		if (!exam) return { ok: false as const, error: "Ujian tidak ditemukan" };

		const target = new Set([data.ujianId]);
		if (data.applyToAll) {
			const now = BigInt(Date.now());
			const belumBerakhir = await prisma.ujian.findMany({
				where: {
					OR: [
						{ endAt: null },
						{ endAt: { gt: now } },
						// Masih ada yang mengerjakan atau akan ujian dengan waktu khusus.
						{ waktuKhusus: { some: { endAt: { gt: now } } } },
						{ sesi: { some: { status: "sedang" } } },
					],
				},
				select: { id: true },
			});
			for (const { id } of belumBerakhir) {
				if (caller.role === "super_admin" || (await operatorCanTouchUjian(caller, id))) target.add(id);
			}
		}
		const targetUjianIds = [...target];
		if (!data.customKode && data.jumlah * targetUjianIds.length > MAX_TOKEN_ROWS) {
			return { ok: false as const, error: `${data.jumlah} kode untuk ${targetUjianIds.length} ujian terlalu banyak. Kurangi jumlah kode atau buat untuk ujian ini saja.` };
		}

		const expireAt = data.expireAtMs ? toBigInt(data.expireAtMs) : null;
		await requireAuditLog({
			userId: caller.id,
			userRole: caller.role,
			action: "token.generate",
			entity: "token",
			entityId: data.ujianId,
			details: JSON.stringify({ phase: "attempt", applyToAll: !!data.applyToAll }),
		});

		if (data.customKode) {
			const code = data.customKode.trim().toUpperCase();
			const tokens = await prisma.$transaction(async (tx) => {
				const rows = [];
				for (const ujianId of targetUjianIds) {
					rows.push(
						await tx.tokenUjian.upsert({
							where: { ujianId_kode: { ujianId, kode: code } },
							create: { id: uid("tk_"), ujianId, kode: code, expireAt },
							update: { expireAt },
						}),
					);
				}
				return rows;
			});
			return { ok: true as const, jumlahUjian: targetUjianIds.length, tokens: tokens.filter((token) => token.ujianId === data.ujianId).map(mapToken) };
		}

		const length = data.length ?? DEFAULT_TOKEN_LENGTH;
		const maxAttempts = data.jumlah * (1 + MAX_TOKEN_COLLISION_RETRIES);
		const tokens = await prisma.$transaction(async (tx) => {
			const used = new Set(
				(await tx.tokenUjian.findMany({ where: { ujianId: { in: targetUjianIds } }, select: { kode: true } })).map((row) => row.kode),
			);
			const codes: string[] = [];
			for (let attempts = 0; codes.length < data.jumlah && attempts < maxAttempts; attempts++) {
				const code = generateTokenCode(length);
				if (used.has(code)) continue;
				used.add(code);
				codes.push(code);
			}
			if (codes.length < data.jumlah) return null;
			const rows = targetUjianIds.flatMap((ujianId) => codes.map((kode) => ({
				id: uid("tk_"), ujianId, kode, dipakaiOleh: null, dipakaiAt: null, expireAt,
			})));
			await tx.tokenUjian.createMany({ data: rows });
			return rows.filter((row) => row.ujianId === data.ujianId);
		});
		if (!tokens) {
			return { ok: false as const, error: `Gagal membuat token unik setelah ${maxAttempts} percobaan; tidak ada token yang dibuat.` };
		}
		return { ok: true as const, jumlahUjian: targetUjianIds.length, tokens: tokens.map(mapToken) };
	});

export const deleteExamTokenServer = createServerFn({ method: "POST" })
	.validator(z.object({ id: z.string().min(1) }))
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Unauthorized" };
			if (!(await bolehKelolaToken(caller))) return { ok: false as const, error: "Forbidden" };

			const token = await prisma.tokenUjian.findUnique({
				where: { id: data.id },
				select: { ujianId: true },
			});
			if (!token) return { ok: false as const, error: "Token tidak ditemukan" };

			if (isExamManagerRole(caller.role)) {
				if (!(await operatorCanTouchUjian(caller, token.ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
			}

			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: "token.remove",
				entity: "token",
				entityId: data.id,
			});
			await prisma.tokenUjian.delete({ where: { id: data.id } });
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("deleteExamTokenServer", err, "Gagal menghapus token.") };
		}
	});

export const claimExamToken = createServerFn({ method: "POST" })
	.validator(
		z.object({
			ujianId: z.string().min(1),
			kode: z.string().trim().min(1).max(30),
		}),
	)
	.handler(async ({ data }) => {
		const caller = await requireCaller();
		if (!caller) return { ok: false as const, error: "Unauthorized" };
		if (caller.role !== "mahasiswa")
			return { ok: false as const, error: "Forbidden" };
		if (!(await pesertaCanTouchUjian(caller, data.ujianId))) {
			return { ok: false as const, error: "Forbidden" };
		}

		const rateCheck = checkRateLimit(caller.id, "claimToken");
		if (!rateCheck.ok) {
			return { ok: false as const, error: rateCheck.error };
		}

		const ujian = await prisma.ujian.findUnique({
			where: { id: data.ujianId },
			select: {
				ipRange: true, beginAt: true, endAt: true,
				waktuKhusus: { where: { pesertaId: caller.id } },
			},
		});
		if (ujian) {
			const umum = { beginAt: toNumber(ujian.beginAt), endAt: toNumber(ujian.endAt) };
			const jadwal = jadwalPribadi(umum, ujian.waktuKhusus.map(mapWaktuKhusus)[0]);
			if (!isExamAvailable(jadwal)) {
				const belum = getExamAvailabilityStatus(jadwal) === "upcoming";
				return { ok: false as const, error: belum ? "Ujian belum dimulai" : "Ujian sudah berakhir" };
			}
		}
		if (ujian?.ipRange) {
			const ip = getClientIp();
			if (!ipInRanges(ip, ujian.ipRange)) {
				return {
					ok: false as const,
					error: "Akses ditolak: IP Anda tidak diizinkan untuk ujian ini.",
				};
			}
		}

		const kode = data.kode.trim().toUpperCase();
		const now = Date.now();

		const token = await prisma.tokenUjian.findFirst({
			where: {
				ujianId: data.ujianId,
				kode,
			},
		});

		if (!token) {
			return { ok: false as const, error: "Token tidak valid untuk ujian ini" };
		}

		if (token.expireAt) {
			const expireMs = Number(token.expireAt);
			if (now > expireMs) {
				return { ok: false as const, error: "Token sudah kedaluwarsa" };
			}
		}
		await requireAuditLog({
			userId: caller.id,
			userRole: caller.role,
			action: "token.claim",
			entity: "token",
			entityId: token.id,
			details: JSON.stringify({ phase: "attempt", ujianId: data.ujianId }),
		});

		// Reusable / Master token claim: atomic upsert to TokenClaim
		await prisma.tokenClaim.upsert({
			where: {
				ujianId_pesertaId: { ujianId: data.ujianId, pesertaId: caller.id },
			},
			create: {
				id: uid("tc_"),
				ujianId: data.ujianId,
				pesertaId: caller.id,
				kode,
				claimedAt: BigInt(now),
			},
			update: {
				kode,
				claimedAt: BigInt(now),
			},
		});

		// Also update legacy single-use token field if not claimed by another
		if (!token.dipakaiOleh || token.dipakaiOleh === caller.id) {
			await prisma.tokenUjian.update({
				where: { id: token.id },
				data: { dipakaiOleh: caller.id, dipakaiAt: BigInt(now) },
			});
		}

		clearRateLimit(caller.id, "claimToken");
		return {
			ok: true as const,
			// Token dipakai bersama; pemakai sebelumnya bukan urusan peserta ini.
			token: { ...mapToken(token), dipakaiOleh: undefined, dipakaiAt: undefined },
		};
	});

export const fetchUjianByIdServer = createServerFn({ method: "POST" })
	.validator(z.object({ id: z.string().min(1) }))
	.handler(async ({ data }) => {
		await seedIfNeeded();
		const caller = await requireCaller();
		if (!caller) return { ok: false as const, error: "Unauthorized" };

		const row = await prisma.ujian.findUnique({ where: { id: data.id } });
		if (!row) return { ok: false as const, error: "Not found" };

		if (isOperatorRole(caller.role)) {
			if (!(await operatorCanTouchUjian(caller, row.id))) return { ok: false as const, error: "Forbidden" };
		} else if (caller.role !== "super_admin") {
			// Peserta memakai snapshotnya sendiri, yang menutup pengaturan hasil sampai waktunya.
			return { ok: false as const, error: "Forbidden" };
		}

		return { ok: true as const, ujian: mapUjian(row) };
	});
