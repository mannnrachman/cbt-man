import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { LEMBAR_JAWABAN_KEYS, operatorCanTouchUjian, operatorHasAnyNav, requireCaller } from "../db/auth";
import { writeAuditLog } from "../db/audit";
import { pesanGalat } from "../db/galat";
import { stringifyJson } from "../db/json";
import { mapSesi, mapSoal } from "../repos/mappers";
import { isOperatorRole } from "@/lib/cbt/roles";
import { esaiSesi, recomputeSkor } from "@/lib/cbt/scoring";
import type { SesiUjian } from "@/lib/cbt/types";

const gradeEssaySchema = z
	.object({
		sesiId: z.string().min(1),
		soalId: z.string().min(1),
		skor: z.number(),
		catatan: z.string(),
		// Nilai dan catatan yang dilihat penilai saat mulai mengisi.
		sebelumnya: z.object({ skor: z.number().nullable(), catatan: z.string() }).strict(),
	})
	.strict();

type GradeResult = {
	ok: boolean;
	error: string;
	/** Keadaan terbaru di database; hanya ada bila nilai tersimpan atau ditolak karena sudah berubah. */
	sesi?: {
		skorTotal?: number;
		maxSkor?: number;
		nilai: Pick<SesiUjian["jawaban"][number], "soalId" | "skor" | "catatanGrader">[];
	};
};

const gagal = (error: string): GradeResult => ({ ok: false, error });

function keadaan(sesi: SesiUjian): GradeResult["sesi"] {
	return {
		skorTotal: sesi.skorTotal,
		maxSkor: sesi.maxSkor,
		nilai: sesi.jawaban.map(({ soalId, skor, catatanGrader }) => ({ soalId, skor, catatanGrader })),
	};
}

export const gradeEssayServer = createServerFn({ method: "POST" })
	.validator(gradeEssaySchema)
	.handler(async ({ data }): Promise<GradeResult> => {
		try {
			const caller = await requireCaller();
			if (!caller) return gagal("Sesi login Anda telah berakhir. Masuk kembali lalu simpan ulang nilainya.");

			// Diperiksa sebelum transaksi karena helper akses memakai koneksi database yang sama.
			// Ujian sebuah sesi tidak pernah berubah, jadi hasilnya tetap berlaku di dalam transaksi.
			const target = await prisma.sesiUjian.findUnique({
				where: { id: data.sesiId },
				select: { ujianId: true },
			});
			const allowed =
				!!target &&
				(caller.role === "super_admin" ||
					(isOperatorRole(caller.role) &&
						(await operatorHasAnyNav(caller, LEMBAR_JAWABAN_KEYS)) &&
						(await operatorCanTouchUjian(caller, target.ujianId))));
			if (!allowed) return gagal("Anda tidak memiliki akses untuk menilai sesi ini.");

			return await prisma.$transaction(async (tx) => {
				const row = await tx.sesiUjian.findUnique({
					where: { id: data.sesiId },
					include: { ujian: { select: { poinBenar: true } } },
				});
				if (!row) return gagal("Sesi ujian tidak ditemukan.");
				if (row.status !== "selesai") return gagal("Sesi belum selesai untuk dievaluasi.");

				const sesi = mapSesi(row);
				const bank = new Map(
					(sesi.soalSnapshot.length > 0
						? []
						: await tx.soal.findMany({ where: { id: data.soalId }, include: { jawaban: true } })
					).map((soal) => [soal.id, mapSoal(soal)]),
				);
				const lama = esaiSesi(sesi, (id) => bank.get(id)).find((j) => j.soalId === data.soalId);
				if (!lama) return gagal("Soal ini bukan esai pada sesi tersebut.");

				const { poinBenar } = row.ujian;
				if (!Number.isFinite(data.skor) || data.skor < 0 || data.skor > poinBenar) {
					return gagal(`Nilai harus berupa angka 0 sampai ${poinBenar}.`);
				}
				if (
					(lama.skor ?? null) !== data.sebelumnya.skor ||
					(lama.catatanGrader ?? "") !== data.sebelumnya.catatan
				) {
					return {
						...gagal(
							`Penilaian esai ini sudah berubah sejak halaman dibuka. Nilai terbaru: ${lama.skor ?? "belum dinilai"}.`,
						),
						sesi: keadaan(sesi),
					};
				}

				const dinilai = {
					...sesi,
					jawaban: sesi.jawaban.map((j) =>
						j.soalId === data.soalId ? { ...j, skor: data.skor, catatanGrader: data.catatan } : j,
					),
				};
				const total = recomputeSkor(dinilai, row.ujian);
				// Skor maksimum ditetapkan saat ujian dikumpulkan; menilai esai tidak mengubahnya.
				const baru = { ...total, maxSkor: sesi.maxSkor ?? total.maxSkor };
				await tx.sesiUjian.update({
					where: { id: sesi.id },
					data: {
						jawaban: stringifyJson(baru.jawaban),
						skorTotal: baru.skorTotal,
						maxSkor: baru.maxSkor,
						gradedAt: BigInt(Date.now()),
						gradedBy: caller.id,
					},
				});
				const audit = await writeAuditLog(
					{
						userId: caller.id,
						userRole: caller.role,
						action: "sesi.gradeEssay",
						entity: "sesi",
						entityId: sesi.id,
						details: JSON.stringify({
							ujianId: sesi.ujianId,
							soalId: data.soalId,
							skorLama: lama.skor ?? null,
							skorBaru: data.skor,
						}),
					},
					tx,
				);
				if (!audit.ok) throw new Error(audit.error);
				return { ok: true, error: "", sesi: keadaan(baru) };
			});
		} catch (err) {
			return gagal(pesanGalat("gradeEssayServer", err, "Nilai gagal disimpan. Coba lagi."));
		}
	});
