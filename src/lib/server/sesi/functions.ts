/* eslint-disable @typescript-eslint/no-explicit-any */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import {
	HAPUS_SESI_KEYS,
	PANTAU_KEYS,
	requireCaller,
	seedIfNeeded,
	operatorHasAnyNav,
	operatorCanTouchUjian,
	pesertaCanTouchUjian,
} from "../db/auth";
import { isExamManagerRole, isOperatorRole } from "@/lib/cbt/roles";
import type { SesiUjian } from "@/lib/cbt/types";
import { jadwalPribadi } from "@/lib/cbt/availability";
import { requireAuditLog, writeAuditLog } from "../db/audit";
import { deleteSessionsForUser } from "../db/session";
import { pesanGalat } from "../db/galat";
import { stringifyJson, toNumber, parseJson } from "../db/json";
import { setResponseHeader } from "@tanstack/start-server-core";
import { getClientIp, ipInRanges } from "@/lib/cbt/cidr";
import { angka, MAKS_KARAKTER_ESAI } from "@/lib/cbt/batas";
import { gradeAnswers } from "@/lib/cbt/scoring";
import { mergeParticipantAnswers, validateParticipantAnswers } from "@/lib/cbt/session-answers";
import { uid } from "@/lib/cbt/storage";
import { mapSoal, mapSesi, mapUjian, mapWaktuKhusus } from "../repos/mappers";
import { bacaKumpulanSoal, simpanSoalBeku } from "./soal-beku";
import { Prisma } from "@prisma/client";

const SUBMIT_GRACE_MS = 30_000;

const SESI_DIHAPUS = { ok: false as const, dihapus: true as const, error: "Pengerjaan ujian ini sudah dihapus pengawas." };

/** Tepat `endsAt` hanya dipakai penutupan karena waktu habis; lihat isClosedByDeadline. */
function waktuDitutup(endsAt: bigint | null): bigint {
	const now = BigInt(Date.now());
	return now === endsAt ? now + 1n : now;
}

/**
 * Nomor kiriman terakhir tiap layar, supaya kiriman lama yang terlambat tiba tidak menimpa yang lebih baru.
 * Cukup di memori: bila server dimulai ulang, kiriman lama itu ikut terputus.
 */
const kirimanTerakhir = new Map<string, Map<string, number>>();
const LAYAR_PER_SESI = 20;

function catatKiriman(sesiId: string, layar: { id: string; urutan: number }): void {
	const perLayar = kirimanTerakhir.get(sesiId) ?? new Map<string, number>();
	kirimanTerakhir.set(sesiId, perLayar);
	perLayar.set(layar.id, Math.max(layar.urutan, perLayar.get(layar.id) ?? 0));
	if (perLayar.size > LAYAR_PER_SESI) perLayar.delete(perLayar.keys().next().value!);
}

const idPayloadSchema = z.object({ id: z.string().min(1) }).strict();
const sesiMutationSchema = z
	.object({ action: z.literal("remove"), payload: idPayloadSchema })
	.strict();

// Authoritative server-side grading at submit time. The participant's client
// also computes a provisional grade for instant display, but the persisted
// score is always recomputed here from the DB soal/jawaban so a participant
// can never dictate their own `skor`/`skorTotal` (the rules live in the shared
// pure module src/lib/cbt/scoring.ts).
async function gradeSesiServerSide(item: SesiUjian): Promise<SesiUjian> {
	const ujianRow = await prisma.ujian.findUnique({ where: { id: item.ujianId } });
	if (!ujianRow) return { ...item, skorTotal: undefined, maxSkor: undefined };
	const soalById = new Map(
		(item.soalSnapshot.length > 0
			? item.soalSnapshot
			: (await prisma.soal.findMany({
					where: { id: { in: item.soalIds } },
					include: { jawaban: true },
				})).map(mapSoal)
		).map((soal) => [soal.id, soal] as const),
	);
	const { jawaban, skorTotal, maxSkor } = gradeAnswers(mapUjian(ujianRow), soalById, item.jawaban);
	return {
		...item,
		jawaban,
		skorTotal,
		maxSkor,
		selesaiAt: item.selesaiAt ?? Date.now(),
	};
}

/** `endsAt` sendiri yang menentukan: waktu khusus boleh melewati jadwal umum ujian. */
function sesiDeadline(row: { endsAt: bigint | null; ujian: { endAt: bigint | null } }): number {
	return toNumber(row.endsAt) ?? toNumber(row.ujian.endAt) ?? Infinity;
}

/** With `expiredBefore`, only a session whose deadline is still before that time is closed. */
async function closeSedangSesiWithServerGrade(sesiId: string, expiredBefore?: number): Promise<boolean> {
	for (let attempt = 0; attempt < 5; attempt++) {
		const row = await prisma.sesiUjian.findUnique({ where: { id: sesiId }, include: { ujian: true } });
		if (!row) return false;
		if (row.status === "selesai") return true;
		const deadline = sesiDeadline(row);
		if (expiredBefore !== undefined && deadline >= expiredBefore) return false;
		const scored = await gradeSesiServerSide(mapSesi(row));
		const updated = await prisma.sesiUjian.updateMany({
			// An autosave or a schedule extension may land while grading; then read and grade again.
			where: { id: sesiId, status: "sedang", jawaban: row.jawaban, endsAt: row.endsAt },
			data: {
				status: "selesai",
				selesaiAt: expiredBefore === undefined ? waktuDitutup(row.endsAt) : BigInt(deadline),
				jawaban: stringifyJson(scored.jawaban),
				skorTotal: scored.skorTotal ?? null,
				maxSkor: scored.maxSkor ?? null,
			},
		});
		if (updated.count === 1) return true;
	}
	return false;
}

const SWEEP_INTERVAL_MS = 15_000;
// A submit that arrives at the very end of the grace period may still be running.
const SWEEP_MARGIN_MS = 5_000;
let sweepRunning: Promise<void> | null = null;
let lastSweepAt = 0;

/** Close and grade sessions whose participant never submitted, e.g. because the PC was off. */
function sweepExpiredSesi(): Promise<void> {
	if (sweepRunning) return sweepRunning;
	if (Date.now() - lastSweepAt < SWEEP_INTERVAL_MS) return Promise.resolve();
	lastSweepAt = Date.now();
	sweepRunning = (async () => {
		const expiredBefore = Date.now() - SUBMIT_GRACE_MS - SWEEP_MARGIN_MS;
		const expired = { lt: BigInt(expiredBefore) };
		const rows = await prisma.sesiUjian.findMany({
			where: { status: "sedang", OR: [{ endsAt: expired }, { endsAt: null, ujian: { endAt: expired } }] },
			select: { id: true },
		});
		for (const { id } of rows) {
			await closeSedangSesiWithServerGrade(id, expiredBefore).catch((err) =>
				console.error("[sweepExpiredSesi]", id, err),
			);
		}
	})()
		.catch((err) => console.error("[sweepExpiredSesi]", err))
		.finally(() => {
			sweepRunning = null;
		});
	return sweepRunning;
}

// Called by /api/health, so it has no caller to check: it takes no input, returns no data, and only
// does what the schedule already demands. A plain export would pull Prisma into the browser bundle.
export const sweepExpiredSesiServer = createServerFn({ method: "POST" }).handler(async () => {
	await sweepExpiredSesi();
});

const participantAnswerSchema = z
	.object({
		soalId: z.string().min(1),
		jawabanIds: z.array(z.string()),
		jawabanEssay: z.string(),
		ragu: z.boolean(),
	})
	.strict();

export const getParticipantSesiStateServer = createServerFn({ method: "GET" })
	.validator(z.object({ sesiId: z.string().min(1) }))
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const caller = await requireCaller();
		if (!caller || caller.role !== "mahasiswa") {
			return { ok: false as const, error: "Forbidden" };
		}

		const sesi = await prisma.sesiUjian.findUnique({
			where: { id: data.sesiId },
			select: { id: true, ujianId: true, pesertaId: true, status: true, endsAt: true },
		});
		if (!sesi) return SESI_DIHAPUS;
		if (
			sesi.pesertaId !== caller.id ||
			!(await pesertaCanTouchUjian(caller, sesi.ujianId))
		) {
			return { ok: false as const, error: "Forbidden" };
		}

		const now = Date.now();
		const endsAt = toNumber(sesi.endsAt);
		const closed =
			sesi.status === "sedang" &&
			endsAt !== undefined &&
			now > endsAt + SUBMIT_GRACE_MS &&
			(await closeSedangSesiWithServerGrade(sesi.id, now - SUBMIT_GRACE_MS));
		void sweepExpiredSesi();
		return {
			ok: true as const,
			serverNow: Date.now(),
			sesi: { id: sesi.id, status: closed ? ("selesai" as const) : sesi.status, endsAt },
		};
	});

export const saveParticipantSesiServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			sesiId: z.string().min(1),
			action: z.enum(["save", "submit"]),
			// The browser submits because its countdown ended, not because the participant asked.
			timeUp: z.boolean().optional(),
			/** Ada bila `jawaban` hanya memuat soal yang diubah layar ini, masing-masing dengan `dasar`. */
			layar: z.object({ id: z.string().min(1).max(40), urutan: z.number().int().positive() }).strict().optional(),
			jawaban: z.array(participantAnswerSchema.extend({ dasar: z.array(participantAnswerSchema).optional() })),
		}),
	)
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role !== "mahasiswa") {
				return { ok: false as const, error: "Forbidden" };
			}

			const sesiRow = await prisma.sesiUjian.findUnique({
				where: { id: data.sesiId },
				include: { ujian: true },
			});
			if (!sesiRow) return SESI_DIHAPUS;
			if (
				sesiRow.pesertaId !== caller.id ||
				!(await pesertaCanTouchUjian(caller, sesiRow.ujianId))
			) {
				return { ok: false as const, error: "Forbidden" };
			}
			if (sesiRow.status !== "sedang") {
				return { ok: false as const, closed: true, error: "Ujian sudah disubmit oleh pengawas" };
			}
			const now = Date.now();
			const endsAt = toNumber(sesiRow.endsAt);
			const examEndAt = toNumber(sesiRow.ujian.endAt);
			const timedOut = endsAt !== undefined ? now > endsAt : examEndAt !== undefined && now > examEndAt;
			// Allow the client's final submit to arrive after the deadline; a plain
			// autosave after the deadline must still be rejected.
			const deadline = sesiDeadline(sesiRow);
			if (timedOut && (data.action !== "submit" || now > deadline + SUBMIT_GRACE_MS)) {
				const closed =
					now > deadline + SUBMIT_GRACE_MS &&
					(await closeSedangSesiWithServerGrade(data.sesiId, now - SUBMIT_GRACE_MS));
				return { ok: false as const, closed, error: "Ujian sudah berakhir" };
			}
			const timeUp = data.action === "submit" && data.timeUp === true;
			if (timeUp && now < deadline) {
				return {
					ok: false as const,
					error: "Waktu ujian belum habis",
					serverNow: now,
					endsAt: Number.isFinite(deadline) ? deadline : undefined,
				};
			}

			if (sesiRow.ujian.ipRange) {
				const ip = getClientIp();
				if (!ipInRanges(ip, sesiRow.ujian.ipRange)) {
					return {
						ok: false as const,
						error: "Akses ditolak: IP Anda tidak diizinkan untuk ujian ini.",
					};
				}
			}

			const soalIds = parseJson<string[]>(sesiRow.soalIds, []);
			const soalById = new Map(
			(sesiRow.soalSnapshot
				? parseJson<ReturnType<typeof mapSoal>[]>(sesiRow.soalSnapshot, [])
				: []
			).length > 0
				? parseJson<ReturnType<typeof mapSoal>[]>(sesiRow.soalSnapshot, []).map((soal) => [soal.id, soal] as const)
				: (await prisma.soal.findMany({
						where: { id: { in: soalIds } },
						include: { jawaban: true },
					})).map((row) => [row.id, mapSoal(row)] as const),
		);
			// Jawaban lama yang sudah melewati batas tetap dapat disimpan selama tidak bertambah panjang.
			const panjangLama = new Map(
				parseJson<SesiUjian["jawaban"]>(sesiRow.jawaban, []).map((item) => [item.soalId, item.jawabanEssay?.length ?? 0]),
			);
			const kepanjangan = data.jawaban.find((item) =>
				item.jawabanEssay.length > Math.max(MAKS_KARAKTER_ESAI, panjangLama.get(item.soalId) ?? 0));
			if (kepanjangan) {
				return {
					ok: false as const,
					error: `Jawaban esai nomor ${soalIds.indexOf(kepanjangan.soalId) + 1} melebihi ${angka(MAKS_KARAKTER_ESAI)} karakter. Pendekkan agar dapat disimpan.`,
				};
			}
			const { layar } = data;
			if (layar) catatKiriman(data.sesiId, layar);
			let tersimpan = sesiRow.jawaban;
			for (let attempt = 0; attempt < 5; attempt++) {
				if (layar && (kirimanTerakhir.get(data.sesiId)?.get(layar.id) ?? 0) > layar.urutan) {
					return { ok: false as const, error: "Jawaban yang lebih baru sudah diterima." };
				}
				const gabungan = mergeParticipantAnswers(
					soalIds, parseJson<SesiUjian["jawaban"]>(tersimpan, []), data.jawaban, layar ? undefined : { timeUp },
				);
				const jawaban = gabungan && validateParticipantAnswers(soalIds, soalById, gabungan.jawaban);
				if (!jawaban) {
					return { ok: false as const, error: "Jawaban ujian tidak valid." };
				}

				// Bila ada yang bentrok, layar memilih dulu versi yang berlaku, lalu mengumpulkan lagi.
				const kumpulkan = data.action === "submit" && !gabungan.bentrok;
				const updateData =
					kumpulkan
						? (() => {
								const graded = gradeAnswers(mapUjian(sesiRow.ujian), soalById, jawaban);
								return {
									status: "selesai" as const,
									// Hitung mundur yang habis bukan kemauan peserta, jadi pengawas tetap dapat menambah waktunya.
									selesaiAt: timeUp && sesiRow.endsAt !== null ? sesiRow.endsAt : waktuDitutup(sesiRow.endsAt),
									jawaban: stringifyJson(graded.jawaban),
									skorTotal: graded.skorTotal,
									maxSkor: graded.maxSkor,
								};
							})()
						: { jawaban: stringifyJson(jawaban) };

				const updated = await prisma.sesiUjian.updateMany({
					where: { id: data.sesiId, pesertaId: caller.id, status: "sedang", jawaban: tersimpan, ...(timeUp && { endsAt: sesiRow.endsAt }) },
					data: updateData,
				});
				if (updated.count !== 1) {
					const current = await prisma.sesiUjian.findUnique({
						where: { id: data.sesiId },
						select: { status: true, jawaban: true, endsAt: true },
					});
					if (!current) return SESI_DIHAPUS;
					if (current.status !== "sedang") return { ok: false as const, closed: true, error: "Ujian sudah disubmit oleh pengawas" };
					if (timeUp && current.endsAt !== sesiRow.endsAt) return { ok: false as const, error: "Waktu ujian baru saja diperpanjang" };
					tersimpan = current.jawaban;
					continue;
				}

				if (kumpulkan) kirimanTerakhir.delete(data.sesiId);
				else if (data.action === "submit") {
					return { ok: false as const, bentrok: true as const, tersimpan: jawaban, error: "Ada jawaban yang diubah dari layar lain." };
				}
				return { ok: true as const, tersimpan: jawaban };
			}
			return { ok: false as const, error: "Gagal menyimpan jawaban ujian." };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("saveParticipantSesiServer", err, "Gagal menyimpan jawaban ujian.") };
		}
	});

export const reportExamViolation = createServerFn({ method: "POST" })
	.validator(z.object({ sesiId: z.string().min(1) }))
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role !== "mahasiswa") {
				return { ok: false as const, error: "Forbidden" };
			}

			const sesiRow = await prisma.sesiUjian.findUnique({
				where: { id: data.sesiId },
				include: { ujian: true },
			});
			if (!sesiRow) return SESI_DIHAPUS;
			if (
				sesiRow.pesertaId !== caller.id ||
				!(await pesertaCanTouchUjian(caller, sesiRow.ujianId))
			) {
				return { ok: false as const, error: "Forbidden" };
			}
			if (sesiRow.status === "selesai") {
				return { ok: true as const, locked: true, pelanggaran: sesiRow.pelanggaran };
			}
			if (sesiRow.status !== "sedang") {
				return { ok: false as const, error: "Sesi tidak aktif." };
			}

			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: "sesi.examViolation",
				entity: "sesi",
				entityId: data.sesiId,
				details: JSON.stringify({ reason: "leave" }),
			});

			const incremented = await prisma.sesiUjian.updateMany({
				where: { id: data.sesiId, pesertaId: caller.id, status: "sedang" },
				data: { pelanggaran: { increment: 1 } },
			});
			if (incremented.count !== 1) {
				return { ok: false as const, error: "Ujian sudah disubmit oleh pengawas" };
			}

			const updated = await prisma.sesiUjian.findUnique({
				where: { id: data.sesiId },
				select: { pelanggaran: true },
			});
			const pelanggaran = updated?.pelanggaran ?? sesiRow.pelanggaran + 1;
			const maxPindahTab = sesiRow.ujian.maxPindahTab;
			const locked = maxPindahTab === 0 || pelanggaran > maxPindahTab;

			if (!locked) {
				return { ok: true as const, locked: false, pelanggaran };
			}

			const closed = await closeSedangSesiWithServerGrade(data.sesiId);
			if (!closed) {
				return { ok: false as const, error: "Gagal mengunci sesi ujian." };
			}
			await deleteSessionsForUser(caller.id);
			return { ok: true as const, locked: true, pelanggaran };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("reportExamViolation", err, "Gagal mencatat pelanggaran ujian.") };
		}
	});

export const mutateSesiServer = createServerFn({ method: "POST" })
	.validator(sesiMutationSchema)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			if (caller.role === "mahasiswa") {
				return { ok: false as const, error: "Forbidden" };
			}

			const { action, payload } = data;

			if (isOperatorRole(caller.role)) {
				if (!(await operatorHasAnyNav(caller, HAPUS_SESI_KEYS)))
					return { ok: false as const, error: "Forbidden" };
				if (caller.role === "evaluator") {
					return { ok: false as const, error: "Evaluator hanya dapat memperbarui penilaian." };
				}
				const ujianId = (
					await prisma.sesiUjian.findUnique({
						where: { id: payload.id },
						select: { ujianId: true },
					})
				)?.ujianId;
				if (!ujianId || !(await operatorCanTouchUjian(caller, ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: `sesi.${action}`,
				entity: "sesi",
				entityId: payload.id,
			});
			await prisma.$transaction(async (tx) => {
				const targetSesi = await tx.sesiUjian.findUnique({
					where: { id: payload.id },
					select: { ujianId: true, pesertaId: true },
				});
				await tx.sesiUjian.delete({ where: { id: payload.id } });
				if (targetSesi) {
					await tx.tokenClaim.deleteMany({
						where: { ujianId: targetSesi.ujianId, pesertaId: targetSesi.pesertaId },
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			return {
				ok: false as const,
				error: pesanGalat("mutateSesiServer", err, "Gagal menghapus sesi."),
			};
		}
	});

export const deleteAllExamSessionsServer = createServerFn({ method: "POST" })
	.validator(z.object({ ujianId: z.string().min(1) }))
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			if (caller.role !== "super_admin") {
				if (!isExamManagerRole(caller.role) ||
					!(await operatorHasAnyNav(caller, HAPUS_SESI_KEYS)) ||
					!(await operatorCanTouchUjian(caller, data.ujianId))) {
					return { ok: false as const, error: "Forbidden" };
				}
			}
			if (!(await prisma.ujian.findUnique({ where: { id: data.ujianId }, select: { id: true } }))) {
				return { ok: false as const, error: "Paket ujian tidak ditemukan." };
			}
			await prisma.$transaction(async (tx) => {
				const deleted = await tx.sesiUjian.deleteMany({ where: { ujianId: data.ujianId } });
				await tx.tokenClaim.deleteMany({ where: { ujianId: data.ujianId } });
				await tx.tokenUjian.updateMany({
					where: { ujianId: data.ujianId },
					data: { dipakaiOleh: null, dipakaiAt: null },
				});
				const auditResult = await writeAuditLog({
					userId: caller.id,
					userRole: caller.role,
					action: "sesi.deleteAll",
					entity: "ujian",
					entityId: data.ujianId,
					details: JSON.stringify({ deletedCount: deleted.count }),
				}, tx);
				if (!auditResult.ok) throw new Error(auditResult.error);
			});
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("deleteAllExamSessionsServer", err, "Gagal menghapus sesi ujian.") };
		}
	});

export const actionLiveSesiServer = createServerFn({ method: "POST" })
	.validator(z.object({ sesiId: z.string().min(1), action: z.enum(["forceSubmit", "resetPelanggaran"]) }))
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role === "mahasiswa") return { ok: false as const, error: "Forbidden" };
			const sesi = await prisma.sesiUjian.findUnique({
				where: { id: data.sesiId },
				select: { ujianId: true, status: true },
			});
			if (
				!sesi ||
				(caller.role !== "super_admin" &&
					// Evaluator hanya menilai; menghentikan ujian berjalan adalah wewenang pengelolanya.
					!(
						isExamManagerRole(caller.role) &&
						(await operatorHasAnyNav(caller, PANTAU_KEYS)) &&
						(await operatorCanTouchUjian(caller, sesi.ujianId))
					))
			) {
				return { ok: false as const, error: "Forbidden" };
			}
			await requireAuditLog({ userId: caller.id, userRole: caller.role, action: `sesi.${data.action}`, entity: "sesi", entityId: data.sesiId });
			if (data.action === "forceSubmit") {
				if (sesi.status === "selesai") return { ok: true as const };
				const closed = await closeSedangSesiWithServerGrade(data.sesiId);
				if (!closed) return { ok: false as const, error: "Gagal mengumpulkan sesi." };
			} else {
				await prisma.sesiUjian.update({
					where: { id: data.sesiId },
					data: { pelanggaran: 0 },
				});
			}
			return { ok: true as const };
		} catch (err) {
			return { ok: false as const, error: pesanGalat("actionLiveSesiServer", err, "Gagal memproses sesi.") };
		}
	});

export const getLiveOnlineSesis = createServerFn({ method: "GET" }).handler(
	async () => {
		const caller = await requireCaller();
		if (!caller || (caller.role !== "super_admin" && !(await operatorHasAnyNav(caller, PANTAU_KEYS)))) return [];
		const rows = await prisma.sesiUjian.findMany({
			where: { status: "sedang" },
			include: { peserta: true, ujian: true }
		});
		// ponytail: super_admin sees all live sessions; operators only see ujian they can touch.
		// If operator-all-read is intended by design, drop this filter.
		let scoped = rows;
		if (caller.role !== "super_admin") {
			const ujianIds = [...new Set(rows.map((r) => r.ujianId))];
			const canTouchEntries = await Promise.all(
				ujianIds.map(async (ujianId) => [ujianId, await operatorCanTouchUjian(caller, ujianId)] as const),
			);
			const canTouch = new Map(canTouchEntries);
			scoped = rows.filter((r) => canTouch.get(r.ujianId));
		}
		const khusus = new Map((await prisma.waktuKhusus.findMany({
			where: { ujianId: { in: [...new Set(scoped.map((r) => r.ujianId))] } },
		})).map((item) => [`${item.ujianId}:${item.pesertaId}`, mapWaktuKhusus(item)]));
		return scoped.map((r: any) => {
			const soalIds = parseJson<string[]>(r.soalIds, []);
			const jawaban = parseJson<any[]>(r.jawaban, []);
			const dijawab = jawaban.filter((j: any) => (j.jawabanIds && j.jawabanIds.length > 0) || (j.jawabanEssay && j.jawabanEssay.length > 0)).length;
			const totalSoal = soalIds.length || 1;
			return {
				id: r.id,
				ujianId: r.ujianId,
				pesertaId: r.pesertaId,
				status: r.status,
				mulaiAt: Number(r.mulaiAt),
				endsAt: Number(r.endsAt),
				tambahanMenit: r.tambahanMenit as number,
				jamKhusus: khusus.get(`${r.ujianId}:${r.pesertaId}`),
				pelanggaran: r.pelanggaran,
				user: r.peserta ? { namaLengkap: r.peserta.namaLengkap, username: r.peserta.username } : undefined,
				ujian: r.ujian ? { nama: r.ujian.nama } : undefined,
				dijawab,
				totalSoal,
			};
		});
	}
);

function shuffle<T>(arr: T[]): T[] {
	const a = arr.slice();
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

export const createSesiServer = createServerFn({ method: "POST" })
	.validator(z.object({ ujianId: z.string().min(1) }))
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller || caller.role !== "mahasiswa") return { ok: false as const, error: "Forbidden" };

			if (!(await pesertaCanTouchUjian(caller, data.ujianId))) {
				return { ok: false as const, error: "Peserta tidak terdaftar pada ujian ini." };
			}

			const ujianRow = await prisma.ujian.findUnique({
				where: { id: data.ujianId },
			});
			if (!ujianRow) return { ok: false as const, error: "Ujian tidak ditemukan." };

			const ujian = mapUjian(ujianRow);
			if (ujian.status !== "published") return { ok: false as const, error: "Ujian belum dipublikasikan." };

			// 1. Idempotent resume: jika sudah ada sesi yang sedang berlangsung
			const existing = await prisma.sesiUjian.findFirst({
				where: { ujianId: ujian.id, pesertaId: caller.id, status: { not: "selesai" } },
				select: { id: true },
			});
			if (existing) {
				return { ok: true as const, sesiId: existing.id };
			}

			// 2. Jika sudah pernah selesai
			const finished = await prisma.sesiUjian.findFirst({
				where: { ujianId: ujian.id, pesertaId: caller.id, status: "selesai" },
				select: { id: true },
			});
			if (finished) {
				return { ok: false as const, error: "Ujian sudah selesai dikerjakan." };
			}

			// 3. Validasi jadwal
			const now = Date.now();
			const khusus = await prisma.waktuKhusus.findUnique({
				where: { ujianId_pesertaId: { ujianId: ujian.id, pesertaId: caller.id } },
			});
			const jadwal = jadwalPribadi(ujian, khusus && mapWaktuKhusus(khusus), now);
			if (jadwal.beginAt !== undefined && now < jadwal.beginAt) {
				return { ok: false as const, error: "Ujian belum dimulai" };
			}
			if (jadwal.endAt !== undefined && now > jadwal.endAt) {
				return { ok: false as const, error: "Ujian sudah berakhir" };
			}

			// 4. Validasi IP Range
			if (ujian.ipRange) {
				const ip = getClientIp();
				if (!ipInRanges(ip, ujian.ipRange)) {
					return {
						ok: false as const,
						error: "Akses ditolak: IP Anda tidak diizinkan untuk ujian ini.",
					};
				}
			}

			// 5. Validasi Token
			if (ujian.tokenAktif) {
				const claimed = await prisma.tokenClaim.findUnique({
					where: { ujianId_pesertaId: { ujianId: ujian.id, pesertaId: caller.id } },
				});
				if (!claimed) {
					return {
						ok: false as const,
						error: "Akses ditolak: Anda belum mengklaim token untuk ujian ini.",
					};
				}
			}

			// 6. Pilih soal dari salinan ujian, atau dari bank bila ini sesi pertamanya
			const { soal: allSoal, beku } = await bacaKumpulanSoal(prisma, ujian);

			const soalPools = new Map<string, typeof allSoal>();
			for (const s of allSoal) {
				if (!soalPools.has(s.topikId)) soalPools.set(s.topikId, []);
				soalPools.get(s.topikId)!.push(s);
			}

			const soalTerpilih = [];
			const sourceTopikIds = new Set<string>();
			for (const ts of ujian.topicSets) {
				if (sourceTopikIds.has(ts.topikId)) {
					return {
						ok: false as const,
						error: "Sumber topik duplikat tidak dapat digunakan untuk membuat sesi.",
					};
				}
				sourceTopikIds.add(ts.topikId);
				let pool = soalPools.get(ts.topikId) || [];
				if (ts.tipe) pool = pool.filter((s) => s.tipe === ts.tipe);
				if (ts.kesulitan) pool = pool.filter((s) => s.kesulitan === ts.kesulitan);
				const chosen = (ts.acakSoal ? shuffle(pool) : pool).slice(0, ts.jumlah);
				if (chosen.length < ts.jumlah) {
					return {
						ok: false as const,
						error: `Bank soal untuk topik terkait ujian "${ujian.nama}" belum cukup.`,
					};
				}
				soalTerpilih.push(...chosen);
			}

			if (soalTerpilih.length === 0) {
				return {
					ok: false as const,
					error: `Bank soal untuk ujian "${ujian.nama}" belum cukup atau tidak cocok dengan filter topik.`,
				};
			}

			const jawabanOrder: Record<string, string[]> = {};
			for (const s of soalTerpilih) {
				const ids = s.jawaban.map((j) => j.id);
				jawabanOrder[s.id] = ujian.topicSets.find((ts) => ts.topikId === s.topikId)?.acakJawaban
					? shuffle(ids)
					: ids;
			}

			const sesiId = uid("se_");

			const sesiBaru = {
				data: {
					id: sesiId,
					ujianId: ujian.id,
					pesertaId: caller.id,
					status: "sedang" as const,
					mulaiAt: BigInt(now),
					soalIds: stringifyJson(soalTerpilih.map((s) => s.id)),
					soalSnapshot: stringifyJson(soalTerpilih),
					jawabanOrder: stringifyJson(jawabanOrder),
					jawaban: stringifyJson(
						soalTerpilih.map((s) => ({
							soalId: s.id,
							jawabanIds: [],
							jawabanEssay: "",
							ragu: false,
						})),
					),
					createdAt: BigInt(now),
				},
			};
			// Satu kelas dapat menekan mulai bersamaan, jadi antrean transaksinya boleh lama.
			const gagalMulai = await prisma.$transaction(async (tx) => {
				// Dibaca lagi di sini: waktu yang baru saja ditambah hanya mengubah sesi yang sudah ada.
				const terbaru = await tx.ujian.findUniqueOrThrow({
					where: { id: ujian.id },
					select: { status: true, beginAt: true, endAt: true, durasiMenit: true },
				});
				// Pengelola dapat mengembalikan paket ke draf selama belum ada sesi.
				if (terbaru.status !== "published") return "Ujian belum dipublikasikan.";
				const khususTerbaru = await tx.waktuKhusus.findUnique({
					where: { ujianId_pesertaId: { ujianId: ujian.id, pesertaId: caller.id } },
				});
				const umum = { beginAt: toNumber(terbaru.beginAt), endAt: toNumber(terbaru.endAt) };
				const batas = jadwalPribadi(umum, khususTerbaru && mapWaktuKhusus(khususTerbaru), now).endAt;
				if (batas !== undefined && now > batas) return "Ujian sudah berakhir";
				if (!beku && !(await simpanSoalBeku(tx, ujian.id, allSoal))) return "Soal ujian baru saja disiapkan. Tekan mulai sekali lagi.";
				const endsAt = BigInt(Math.min(now + terbaru.durasiMenit * 60_000, batas ?? Number.MAX_SAFE_INTEGER));
				await tx.sesiUjian.create({ data: { ...sesiBaru.data, endsAt } });
				return null;
			}, { maxWait: 30_000, timeout: 30_000 });
			if (gagalMulai) return { ok: false as const, error: gagalMulai };

			return { ok: true as const, sesiId };
		} catch (err) {
			if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
				const retryCaller = await requireCaller();
				if (!retryCaller) return { ok: false as const, error: "Forbidden" };
				const existing = await prisma.sesiUjian.findUnique({
					where: { ujianId_pesertaId: { ujianId: data.ujianId, pesertaId: retryCaller.id } },
					select: { id: true, status: true },
				});
				if (existing?.status !== "selesai") return { ok: true as const, sesiId: existing!.id };
				return { ok: false as const, error: "Ujian sudah selesai dikerjakan." };
			}
			return { ok: false as const, error: pesanGalat("createSesiServer", err, "Gagal membuat sesi ujian.") };
		}
	});
