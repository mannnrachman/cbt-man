/* eslint-disable @typescript-eslint/no-explicit-any */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { 
	requireCaller, 
	seedIfNeeded,
	operatorHasNav,
	operatorCanManageCourse,
	operatorCanManageModul,
	operatorCanTouchSoal,
	operatorCanTouchTopikId
} from "../db/auth";
import type { Modul, Topik, Soal } from "@/lib/cbt/types";
import { isExamManagerRole } from "@/lib/cbt/roles";
import { isExamEnded } from "@/lib/cbt/state-machines";
import { angka, MAKS_KARAKTER_SOAL, MAKS_SOAL_IMPOR, panjangSoal, SOAL_TERLALU_PANJANG } from "@/lib/cbt/batas";
import { kunciIsi, masalahSoal } from "@/lib/cbt/impor-soal";
import { adaIsi, plainText } from "@/lib/cbt/sanitize";
import { getKeyError } from "@/lib/cbt/scoring";
import { DataError, pesanGalat } from "../db/galat";
import { requireAuditLog, writeAuditLog } from "../db/audit";
import { parseJson, toNumber } from "../db/json";
import { pastikanFileBolehDipakai } from "../files/functions";
import {
	modulColumns,
	modulWriteSchema,
	parsePayload,
	soalColumns,
	soalWriteSchema,
	topikColumns,
	topikWriteSchema,
} from "../repos/write-schemas";
import type { Prisma } from "@prisma/client";

/**
 * Participants of one exam must all get the same questions and key, so the bank
 * content of a published exam stays fixed until it ends. `topikIds` undefined
 * means every topic. `koreksi` is an edit that keeps the question in its pool:
 * it stays possible until the exam begins, never once anyone may have started.
 * A make-up participant draws from the bank too while no frozen copy exists yet.
 */
async function assertTopikTidakTerkunci(
	tx: Prisma.TransactionClient,
	topikIds?: (string | undefined)[],
	koreksi = false,
) {
	const now = Date.now();
	const exams = await tx.ujian.findMany({
		where: { status: "published" },
		select: {
			id: true, nama: true, beginAt: true, endAt: true, topicSets: true, _count: { select: { sesi: true } },
			waktuKhusus: { where: { endAt: { gt: BigInt(now) } }, select: { beginAt: true }, orderBy: { beginAt: "asc" }, take: 1 },
		},
	});
	const beku = new Set((await tx.ujian.findMany({
		where: { id: { in: exams.filter((item) => item.waktuKhusus.length > 0).map((item) => item.id) }, soalBeku: { not: null } },
		select: { id: true },
	})).map((item) => item.id));
	const exam = exams.find((item) => {
		const berakhir = isExamEnded({ endAt: toNumber(item.endAt) }, now);
		const susulan = beku.has(item.id) ? undefined : item.waktuKhusus[0];
		if (berakhir && !susulan) return false;
		const mulai = berakhir ? susulan!.beginAt : item.beginAt;
		if (koreksi && mulai !== null && now < Number(mulai) && item._count.sesi === 0) return false;
		return parseJson<{ topikId: string }[]>(item.topicSets, []).some((set) => !topikIds || topikIds.includes(set.topikId));
	});
	if (exam) {
		throw new DataError(
			`Bank soal ini dipakai ujian "${exam.nama}" yang sudah terbit dan belum berakhir, jadi tidak dapat diubah. ` +
			"Isi dan kunci soal yang ada hanya dapat dikoreksi sebelum ujian mulai.",
		);
	}
}

const kunciSoal = (jawaban: { id: string; detail: string; benar: boolean }[]) =>
	jawaban.filter((item) => item.benar).map((item) => plainText(item.detail).slice(0, 80) || item.id).sort();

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

export const mutateModulServer = createServerFn({ method: "POST" })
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
			const payload = parsePayload("modul", modulWriteSchema, action, data.payload);
			
			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "modul")))
					return { ok: false as const, error: "Forbidden" };
				if (action === "bulkSet") return { ok: false as const, error: "Forbidden" };
				const id = String((payload as { id?: string }).id ?? "");
				const exists = (await prisma.modul.count({ where: { id } })) > 0;
				if (
					((action === "remove" || exists) && !(await operatorCanManageModul(caller, id))) ||
					(action === "upsert" && !operatorCanManageCourse(caller, (payload as Modul).mataKuliahId))
				) {
					return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await audit(caller, "modul", action, payload);

			await prisma.$transaction(async (tx) => {
				if (action === "remove") {
					const topik = await tx.topik.findMany({ where: { modulId: payload.id }, select: { id: true } });
					await assertTopikTidakTerkunci(tx, topik.map((item) => item.id));
					await tx.modul.delete({ where: { id: payload.id } });
				} else if (action === "bulkSet") {
					await assertTopikTidakTerkunci(tx);
					await tx.modul.deleteMany();
					await tx.modul.createMany({
						data: (payload as Modul[]).map((item) => ({ id: item.id, ...modulColumns(item) })),
					});
				} else {
					const item = payload as Modul;
					// Topics follow the course of their module, so changing it moves them.
					const topik = await tx.topik.findMany({ where: { modulId: item.id }, include: { modul: true } });
					await assertTopikTidakTerkunci(tx, topik
						.filter((row) => (row.mataKuliahId ?? row.modul.mataKuliahId) !== (item.mataKuliahId ?? null))
						.map((row) => row.id));
					await tx.modul.upsert({
						where: { id: item.id },
						update: modulColumns(item),
						create: { id: item.id, ...modulColumns(item) },
					});
					await tx.topik.updateMany({
						where: { modulId: payload.id },
						data: { mataKuliahId: payload.mataKuliahId ?? null },
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("mutateModulServer", err, "Gagal menyimpan modul") };
		}
	});

export const mutateTopikServer = createServerFn({ method: "POST" })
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
			const payload = parsePayload("topik", topikWriteSchema, action, data.payload);
			
			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "modul")))
					return { ok: false as const, error: "Forbidden" };
				if (action === "bulkSet") return { ok: false as const, error: "Forbidden" };
				const item = payload as Partial<Topik>;
				const existing = await prisma.topik.findUnique({
					where: { id: String(item.id ?? "") },
					select: { modulId: true },
				});
				if (
					((action === "remove" || existing) &&
						!(existing && (await operatorCanManageModul(caller, existing.modulId)))) ||
					(action === "upsert" &&
						(!(await operatorCanManageModul(caller, String(item.modulId ?? ""))) ||
							(item.mataKuliahId && !operatorCanManageCourse(caller, item.mataKuliahId))))
				) {
					return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await audit(caller, "topik", action, payload);

			await prisma.$transaction(async (tx) => {
				if (action === "remove") {
					await assertTopikTidakTerkunci(tx, [payload.id]);
					await tx.topik.delete({ where: { id: payload.id } });
				} else if (action === "bulkSet") {
					await assertTopikTidakTerkunci(tx);
					await tx.topik.deleteMany();
					await tx.topik.createMany({
						data: (payload as Topik[]).map((item) => ({ id: item.id, ...topikColumns(item) })),
					});
				} else {
					const item = payload as Topik;
					const existing = await tx.topik.findUnique({ where: { id: item.id }, include: { modul: true } });
					const pindah = existing && (existing.modulId !== item.modulId ||
						(item.mataKuliahId !== undefined &&
							item.mataKuliahId !== (existing.mataKuliahId ?? existing.modul.mataKuliahId)));
					if (pindah) await assertTopikTidakTerkunci(tx, [item.id]);
					await tx.topik.upsert({
						where: { id: item.id },
						update: topikColumns(item),
						create: { id: item.id, ...topikColumns(item) },
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("mutateTopikServer", err, "Gagal menyimpan topik") };
		}
	});

export const mutateSoalServer = createServerFn({ method: "POST" })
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
			const payload = parsePayload("soal", soalWriteSchema, action, data.payload);
			
			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "modul")))
					return { ok: false as const, error: "Forbidden" };
				if (action === "bulkSet") return { ok: false as const, error: "Forbidden" };
				if (action === "remove") {
					const id = String((payload as { id?: string }).id ?? "");
					if (!(await operatorCanTouchSoal(caller, id))) return { ok: false as const, error: "Forbidden" };
				} else {
					const item = payload as Soal;
					const existing = await prisma.soal.findUnique({ where: { id: item.id }, include: { jawaban: true } });
					if (!(await operatorCanTouchTopikId(caller, item.topikId))) return { ok: false as const, error: "Forbidden" };
					if (existing && !(await operatorCanTouchTopikId(caller, existing.topikId))) return { ok: false as const, error: "Forbidden" };
					const { data: kolom, jawaban } = soalColumns(item);
					await pastikanFileBolehDipakai(caller, [{ ...kolom, jawaban }], existing ? [existing] : []);
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await audit(caller, "soal", action, payload);

			await prisma.$transaction(async (tx) => {
				if (action === "bulkSet") {
					await assertTopikTidakTerkunci(tx);
					await tx.jawaban.deleteMany();
					await tx.soal.deleteMany();
					for (const item of payload as Soal[]) {
						const { data, jawaban } = soalColumns(item);
						await tx.soal.create({ data: { id: item.id, ...data, jawaban: { create: jawaban } } });
					}
					return;
				}
				const existing = await tx.soal.findUnique({ where: { id: payload.id }, include: { jawaban: true } });
				const koreksi = action === "upsert" && !!existing && existing.topikId === payload.topikId &&
					existing.tipe === payload.tipe && existing.kesulitan === payload.kesulitan && !getKeyError(payload);
				await assertTopikTidakTerkunci(tx, [existing?.topikId, payload.topikId], koreksi);
				if (action === "remove") {
					await tx.soal.delete({ where: { id: payload.id } });
				} else {
					const item = payload as Soal;
					// Soal lama yang sudah melewati batas tetap dapat dikoreksi selama tidak bertambah panjang.
					if (panjangSoal(item) > Math.max(MAKS_KARAKTER_SOAL, existing ? panjangSoal(existing) : 0)) {
						throw new DataError(SOAL_TERLALU_PANJANG);
					}
					const { data, jawaban } = soalColumns(item);
					// Soal lama yang telanjur punya pilihan kosong tetap dapat dipindahkan atau dikoreksi.
					const kosong = (rows: { detail: string }[]) => rows.filter((row) => !adaIsi(row.detail)).length;
					if (kosong(jawaban) > kosong(existing?.jawaban ?? [])) throw new DataError("Ada pilihan jawaban yang kosong.");
					await tx.soal.upsert({ where: { id: item.id }, update: data, create: { id: item.id, ...data } });
					await tx.jawaban.deleteMany({ where: { soalId: item.id } });
					await tx.jawaban.createMany({ data: jawaban.map((entry) => ({ ...entry, soalId: item.id })) });
					const kunciLama = kunciSoal(existing?.jawaban ?? []);
					const kunciBaru = kunciSoal(jawaban);
					if (existing && JSON.stringify(kunciLama) !== JSON.stringify(kunciBaru)) {
						const result = await writeAuditLog({
							userId: caller.id,
							userRole: caller.role,
							action: "soal.ubahKunci",
							entity: "soal",
							entityId: item.id,
							details: JSON.stringify({ topikId: item.topikId, kunciLama, kunciBaru }),
						}, tx);
						if (!result.ok) throw new Error(result.error);
					}
				}
			});
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("mutateSoalServer", err, "Gagal menyimpan soal") };
		}
	});

const SUDAH_BERUBAH = "Isi bank soal berubah saat impor diproses. Tidak ada soal yang disimpan. Pilih file lagi lalu ulangi.";

/**
 * Impor soal ke topik yang ada, atau satu bank lengkap bersama modul dan topiknya: semuanya tersimpan
 * atau tidak sama sekali. Mengirim ulang data yang sama aman, karena ID-nya dikenali.
 */
export const importSoalServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			soal: z.array(z.any()),
			bank: z.object({ modul: z.any(), topik: z.array(z.any()) }).strict().optional(),
		}).strict(),
	)
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			const soal: Soal[] = parsePayload("soal", soalWriteSchema, "bulkSet", data.soal);
			const modul: Modul | undefined = data.bank && parsePayload("modul", modulWriteSchema, "upsert", data.bank.modul);
			const topik: Topik[] = data.bank ? parsePayload("topik", topikWriteSchema, "bulkSet", data.bank.topik) : [];
			const topikIds = [...new Set(soal.map((item) => item.topikId))];
			if (caller.role !== "super_admin") {
				if (data.bank || !isExamManagerRole(caller.role) || !(await operatorHasNav(caller, "modul")))
					return { ok: false as const, error: "Forbidden" };
				for (const id of topikIds)
					if (!(await operatorCanTouchTopikId(caller, id))) return { ok: false as const, error: "Forbidden" };
			}

			if (soal.length > MAKS_SOAL_IMPOR) throw new DataError(`Sekali impor paling banyak ${angka(MAKS_SOAL_IMPOR)} soal. Bagi menjadi beberapa file.`);
			if (soal.length === 0 && !modul) throw new DataError("Tidak ada soal untuk disimpan.");
			const masalah = soal.flatMap((item, i) => {
				const pesan = masalahSoal(item);
				return pesan ? [`soal nomor ${i + 1}: ${pesan}`] : [];
			});
			if (masalah.length > 0) {
				throw new DataError(`Tidak ada soal yang disimpan. ${masalah.length} soal bermasalah, ${masalah.slice(0, 5).join("; ")}.`);
			}
			if (modul && (topik.some((item) => item.modulId !== modul.id) || topikIds.some((id) => !topik.some((item) => item.id === id)))) {
				throw new DataError("Ada topik atau soal yang tidak termasuk dalam bank ini.");
			}

			const ids = soal.map((item) => item.id);
			/** Kiriman sebelumnya sudah tersimpan, hanya jawabannya yang tidak sampai ke browser. */
			const sudahTersimpan = async (db: Pick<typeof prisma, "modul" | "soal">) => {
				if (modul) return (await db.modul.count({ where: { id: modul.id } })) > 0;
				const rows = await db.soal.findMany({ where: { id: { in: ids } }, select: { topikId: true } });
				if (rows.length > 0 && (rows.length !== ids.length || rows.some((row) => !topikIds.includes(row.topikId)))) throw new DataError(SUDAH_BERUBAH);
				return rows.length > 0;
			};
			if (await sudahTersimpan(prisma)) return { ok: true as const, jumlah: soal.length };

			// Pembersihan isi memakan waktu, jadi dikerjakan sebelum transaksi dan diselingi permintaan lain.
			const baris: ReturnType<typeof soalColumns>[] = [];
			for (const item of soal) {
				baris.push(soalColumns(item));
				if (baris.length % 25 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
			}
			await pastikanFileBolehDipakai(caller, baris.map(({ data: kolom, jawaban }) => ({ ...kolom, jawaban })));
			const lama = await prisma.soal.findMany({ where: { topikId: { in: topikIds } }, include: { jawaban: true } });
			const isi = new Set(lama.map((row) => kunciIsi(row as unknown as Soal)));
			// Topik di dalam satu bank boleh memuat soal yang sama.
			const ganda = modul ? [] : baris.flatMap(({ data: kolom, jawaban }, i) => {
				const kunci = kunciIsi({ ...kolom, jawaban });
				if (isi.has(kunci)) return [i + 1];
				isi.add(kunci);
				return [];
			});
			if (ganda.length > 0) {
				throw new DataError(`Tidak ada soal yang disimpan. Soal nomor ${ganda.slice(0, 10).join(", ")} sudah ada di topik ini. Pilih file lagi untuk memeriksa ulang.`);
			}

			await prisma.$transaction(async (tx) => {
				// Impor lain dapat selesai di antara pemeriksaan di atas dan transaksi ini.
				if (!modul && (await tx.soal.count({ where: { topikId: { in: topikIds } } })) !== lama.length) {
					if (await sudahTersimpan(tx)) return;
					throw new DataError(SUDAH_BERUBAH);
				}
				if (modul) {
					if (await sudahTersimpan(tx)) return;
					if (!modul.mataKuliahId || !(await tx.mataKuliah.findUnique({ where: { id: modul.mataKuliahId }, select: { id: true } }))) {
						throw new DataError("Mata kuliah pada file impor tidak ditemukan.");
					}
					await tx.modul.create({ data: { id: modul.id, ...modulColumns(modul) } });
					await tx.topik.createMany({ data: topik.map((item) => ({ id: item.id, ...topikColumns(item), mataKuliahId: modul.mataKuliahId })) });
				} else {
					await assertTopikTidakTerkunci(tx, topikIds);
				}
				const tersimpan = await tx.soal.createMany({ data: baris.map(({ data: kolom }, i) => ({ id: ids[i], ...kolom })) });
				await tx.jawaban.createMany({
					data: baris.flatMap(({ jawaban }, i) => jawaban.map((entry) => ({ ...entry, soalId: ids[i] }))),
				});
				if (tersimpan.count !== ids.length) throw new Error("Jumlah soal tersimpan tidak sesuai");
				await requireAuditLog({
					userId: caller.id, userRole: caller.role, action: "soal.import", entity: "soal",
					details: JSON.stringify({ nama: modul?.nama, jumlah: soal.length, topikIds }),
				}, tx);
			}, { maxWait: 30_000, timeout: 60_000 });
			return { ok: true as const, jumlah: soal.length };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("importSoalServer", err, "Impor gagal. Tidak ada soal yang disimpan. Coba lagi.") };
		}
	});

export const getModulsList = createServerFn({ method: "GET" }).handler(
	async () => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return [];
		return prisma.modul.findMany();
	}
);

export const getTopiksList = createServerFn({ method: "GET" }).handler(
	async () => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return [];
		return prisma.topik.findMany();
	}
);
