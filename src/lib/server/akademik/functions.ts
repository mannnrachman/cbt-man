/* eslint-disable @typescript-eslint/no-explicit-any */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { pesanGalat } from "../db/galat";
import { requireCaller, seedIfNeeded } from "../db/auth";
import { requireAuditLog } from "../db/audit";
import type { UnitAkademik, TahunAkademik, Semester, MataKuliah, PenawaranMataKuliah } from "@/lib/cbt/types";
import { mapPenawaran } from "../repos/mappers";
import { compareAndSetMembership } from "@/lib/cbt/penawaran-membership";
import {
	UnitAkademikSchema,
	TahunAkademikSchema,
	SemesterSchema,
	MataKuliahSchema,
	PenawaranMataKuliahSchema,
} from "@/lib/cbt/types";

async function audit(caller: any, entity: string, action: string, payload: any) {
	if (caller) {
		await requireAuditLog({
			userId: caller.id,
			userRole: caller.role,
			action: `${entity}.${action}`,
			entity,
			entityId:
				typeof payload === "object" && payload && "id" in payload
					? String((payload as { id?: unknown }).id ?? "")
					: undefined,
			details: JSON.stringify({ entity, action, hasPayload: !!payload }),
		});
	}
}

function isMissingRow(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "P2025";
}

async function requireSuperAdmin() {
	await seedIfNeeded();
	const caller = await requireCaller();
	if (!caller || caller.role !== "super_admin") {
		return null;
	}
	return caller;
}

// ---------------- 1. UNIT AKADEMIK ----------------
const MutateUnitAkademikSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("upsert"),
		payload: UnitAkademikSchema,
	}),
	z.object({
		action: z.literal("remove"),
		payload: z.object({ id: z.string().min(1) }),
	}),
]);

export const mutateUnitAkademikServer = createServerFn({ method: "POST" })
	.validator((d: unknown) => MutateUnitAkademikSchema.parse(d))
	.handler(async ({ data }) => {
		const caller = await requireSuperAdmin();
		if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
		try {
			const { action, payload } = data;
			await audit(caller, "unitAkademik", action, payload);
			if (action === "upsert") {
				const item = payload as UnitAkademik;
				await prisma.unitAkademik.upsert({
					where: { id: item.id },
					update: {
						nama: item.nama,
						tipe: item.tipe,
						parentId: item.parentId ?? null,
					},
					create: {
						id: item.id,
						nama: item.nama,
						tipe: item.tipe,
						parentId: item.parentId ?? null,
					},
				});
			} else if (action === "remove") {
				const id = payload.id;
				// Relational Integrity Checks
				const childCount = await prisma.unitAkademik.count({ where: { parentId: id } });
				if (childCount > 0) {
					return {
						ok: false as const,
						error: `Unit akademik tidak dapat dihapus karena masih memiliki ${childCount} sub-unit di bawahnya.`,
					};
				}

				const userCount = await prisma.user.count({ where: { unitId: id } });
				if (userCount > 0) {
					return {
						ok: false as const,
						error: `Unit akademik tidak dapat dihapus karena masih digunakan oleh ${userCount} Pengguna/Peserta.`,
					};
				}

				const matkulCount = await prisma.mataKuliah.count({ where: { unitId: id } });
				if (matkulCount > 0) {
					return {
						ok: false as const,
						error: `Unit akademik tidak dapat dihapus karena masih digunakan oleh ${matkulCount} Mata Kuliah.`,
					};
				}

				await prisma.unitAkademik.delete({ where: { id } });
			}
			return { ok: true as const };
		} catch (e: any) {
			if (isMissingRow(e)) return { ok: false as const, error: "Unit akademik tidak ditemukan." };
			return { ok: false as const, error: pesanGalat("mutateUnitAkademikServer", e, "Gagal memproses data Unit Akademik. Pastikan data valid.") };
		}
	});

// ---------------- 2. TAHUN AKADEMIK ----------------
const MutateTahunAkademikSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("upsert"),
		payload: TahunAkademikSchema,
	}),
	z.object({
		action: z.literal("remove"),
		payload: z.object({ id: z.string().min(1) }),
	}),
]);

export const mutateTahunAkademikServer = createServerFn({ method: "POST" })
	.validator((d: unknown) => MutateTahunAkademikSchema.parse(d))
	.handler(async ({ data }) => {
		try {
			const caller = await requireSuperAdmin();
			if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
			const { action, payload } = data;
			await audit(caller, "tahunAkademik", action, payload);

			if (action === "upsert") {
				const item = payload as TahunAkademik;
				if (item.aktif) {
					await prisma.$transaction([
						prisma.tahunAkademik.updateMany({
							where: { id: { not: item.id } },
							data: { aktif: false },
						}),
						prisma.tahunAkademik.upsert({
							where: { id: item.id },
							update: { nama: item.nama, aktif: item.aktif },
							create: { id: item.id, nama: item.nama, aktif: item.aktif },
						}),
					]);
				} else {
					await prisma.tahunAkademik.upsert({
						where: { id: item.id },
						update: { nama: item.nama, aktif: item.aktif },
						create: { id: item.id, nama: item.nama, aktif: item.aktif },
					});
				}
			} else if (action === "remove") {
				const id = payload.id;
				const semCount = await prisma.semester.count({ where: { tahunAkademikId: id } });
				if (semCount > 0) {
					return {
						ok: false as const,
						error: `Tahun Akademik tidak dapat dihapus karena masih memiliki ${semCount} Semester di bawahnya.`,
					};
				}
				await prisma.tahunAkademik.delete({ where: { id } });
			}
			return { ok: true as const };
		} catch (e: any) {
			if (isMissingRow(e)) return { ok: false as const, error: "Tahun Akademik tidak ditemukan." };
			return { ok: false as const, error: pesanGalat("mutateTahunAkademikServer", e, "Gagal memproses data Tahun Akademik.") };
		}
	});

// ---------------- 3. SEMESTER ----------------
const MutateSemesterSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("upsert"),
		payload: SemesterSchema,
	}),
	z.object({
		action: z.literal("remove"),
		payload: z.object({ id: z.string().min(1) }),
	}),
]);

export const mutateSemesterServer = createServerFn({ method: "POST" })
	.validator((d: unknown) => MutateSemesterSchema.parse(d))
	.handler(async ({ data }) => {
		try {
			const caller = await requireSuperAdmin();
			if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
			const { action, payload } = data;
			await audit(caller, "semester", action, payload);

			if (action === "upsert") {
				const item = payload as Semester;
				await prisma.semester.upsert({
					where: { id: item.id },
					update: { nama: item.nama, tahunAkademikId: item.tahunAkademikId },
					create: { id: item.id, nama: item.nama, tahunAkademikId: item.tahunAkademikId },
				});
			} else if (action === "remove") {
				const id = payload.id;
				const ujianCount = await prisma.ujian.count({ where: { semesterId: id } });
				const matkulCount = await prisma.mataKuliah.count({ where: { semesterId: id } });
				const kelasCount = await prisma.penawaranMataKuliah.count({ where: { semesterId: id } });
				if (ujianCount > 0 || matkulCount > 0 || kelasCount > 0) {
					return {
						ok: false as const,
						error: `Semester tidak dapat dihapus karena masih digunakan oleh ${ujianCount} Paket Ujian, ${matkulCount} Mata Kuliah, dan ${kelasCount} Kelas.`,
					};
				}
				await prisma.semester.delete({ where: { id } });
			}
			return { ok: true as const };
		} catch (e: any) {
			if (isMissingRow(e)) return { ok: false as const, error: "Semester tidak ditemukan." };
			return { ok: false as const, error: pesanGalat("mutateSemesterServer", e, "Gagal memproses data Semester.") };
		}
	});

// ---------------- 4. MATA KULIAH ----------------
const MutateMataKuliahSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("upsert"),
		payload: MataKuliahSchema,
	}),
	z.object({
		action: z.literal("remove"),
		payload: z.object({ id: z.string().min(1) }),
	}),
]);

export const mutateMataKuliahServer = createServerFn({ method: "POST" })
	.validator((d: unknown) => MutateMataKuliahSchema.parse(d))
	.handler(async ({ data }) => {
		try {
			const caller = await requireSuperAdmin();
			if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
			const { action, payload } = data;
			await audit(caller, "mataKuliah", action, payload);

			if (action === "upsert") {
				const item = payload as MataKuliah;
				await prisma.mataKuliah.upsert({
					where: { id: item.id },
					update: {
						kode: item.kode,
						nama: item.nama,
						sks: item.sks,
						unitId: item.unitId ?? null,
						semesterId: item.semesterId ?? null,
					},
					create: {
						id: item.id,
						kode: item.kode,
						nama: item.nama,
						sks: item.sks,
						unitId: item.unitId ?? null,
						semesterId: item.semesterId ?? null,
					},
				});
			} else if (action === "remove") {
				const id = payload.id;
				const used = await prisma.$transaction(async (tx) => {
					const counts: [number, string][] = [
						[await tx.penawaranMataKuliah.count({ where: { mataKuliahId: id } }), "kelas"],
						[await tx.modul.count({ where: { mataKuliahId: id } }), "modul"],
						[await tx.topik.count({ where: { mataKuliahId: id } }), "topik"],
						[await tx.ujian.count({ where: { OR: [{ mataKuliahId: id }, { penawaran: { mataKuliahId: id } }] } }), "paket ujian"],
					];
					const found = counts.filter(([count]) => count > 0);
					if (found.length === 0) await tx.mataKuliah.delete({ where: { id } });
					return found.map(([count, label]) => `${count} ${label}`).join(", ");
				});
				if (used) {
					return {
						ok: false as const,
						error: `Mata Kuliah tidak dapat dihapus karena masih memiliki ${used}.`,
					};
				}
			}
			return { ok: true as const };
		} catch (e: any) {
			if (isMissingRow(e)) return { ok: false as const, error: "Mata Kuliah tidak ditemukan." };
			return { ok: false as const, error: pesanGalat("mutateMataKuliahServer", e, "Gagal memproses data Mata Kuliah.") };
		}
	});

const MutatePenawaranSchema = z.discriminatedUnion("action", [
	 z.object({ action: z.literal("upsert"), payload: PenawaranMataKuliahSchema }),
	 z.object({ action: z.literal("remove"), payload: z.object({ id: z.string().min(1) }) }),
]);

export const mutatePenawaranMataKuliahServer = createServerFn({ method: "POST" })
	.validator((d: unknown) => MutatePenawaranSchema.parse(d))
	.handler(async ({ data }) => {
		try {
			const caller = await requireSuperAdmin();
			if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
			await audit(caller, "penawaranMataKuliah", data.action, data.payload);
			if (data.action === "upsert") {
				const item = data.payload as PenawaranMataKuliah;
				const current = await prisma.penawaranMataKuliah.findUnique({ where: { id: item.id } });
				// Form menyimpan data kelas lebih dulu, lalu anggotanya. Kelas yang tidak berubah
				// tidak boleh terkunci, supaya anggota selalu dapat ditambah.
				const changed = !current || current.mataKuliahId !== item.mataKuliahId
					|| current.semesterId !== (item.semesterId ?? null) || current.kodeKelas !== item.kodeKelas.trim();
				if (!changed) return { ok: true as const };
				const lockedExam = await prisma.ujian.findFirst({
					where: {
						penawaranId: item.id,
						status: "published",
						OR: [{ endAt: null }, { endAt: { gt: BigInt(Date.now()) } }],
					},
					select: { nama: true },
				});
				if (lockedExam) return { ok: false as const, error: `Data kelas tidak dapat diubah selama ujian "${lockedExam.nama}" belum berakhir. Anggota kelas tetap dapat ditambah.` };
				const mataKuliah = await prisma.mataKuliah.findUnique({ where: { id: item.mataKuliahId }, select: { id: true } });
				if (!mataKuliah) return { ok: false as const, error: "Mata Kuliah tidak ditemukan." };
				if (item.semesterId) {
					const semester = await prisma.semester.findUnique({ where: { id: item.semesterId }, select: { id: true } });
					if (!semester) return { ok: false as const, error: "Semester tidak ditemukan." };
				}
				await prisma.penawaranMataKuliah.upsert({
					where: { id: item.id },
					update: { mataKuliahId: item.mataKuliahId, semesterId: item.semesterId ?? null, kodeKelas: item.kodeKelas.trim() },
					create: { id: item.id, mataKuliahId: item.mataKuliahId, semesterId: item.semesterId ?? null, kodeKelas: item.kodeKelas.trim(), pengampuIds: JSON.stringify(item.pengampuIds), pesertaIds: JSON.stringify(item.pesertaIds), createdAt: BigInt(item.createdAt) },
				});
			} else {
				const used = await prisma.ujian.count({ where: { penawaranId: data.payload.id } });
				if (used) return { ok: false as const, error: "Penawaran tidak dapat dihapus karena masih digunakan paket ujian." };
				await prisma.penawaranMataKuliah.delete({ where: { id: data.payload.id } });
			}
			return { ok: true as const };
		} catch (error) {
			if (isMissingRow(error)) return { ok: false as const, error: "Kelas mata kuliah tidak ditemukan." };
			return { ok: false as const, error: pesanGalat("mutatePenawaranMataKuliahServer", error, "Gagal memproses penawaran mata kuliah.") };
		}
	});

export const getPenawaranMataKuliahList = createServerFn({ method: "GET" }).handler(async () => {
	try {
		const caller = await requireSuperAdmin();
		if (!caller) return { ok: false as const, error: "Forbidden" };
		const rows = await prisma.penawaranMataKuliah.findMany({ orderBy: { createdAt: "asc" } });
		return { ok: true as const, items: rows.map((row) => ({ id: row.id, mataKuliahId: row.mataKuliahId, semesterId: row.semesterId ?? undefined, kodeKelas: row.kodeKelas, pengampuIds: JSON.parse(row.pengampuIds || "[]"), pesertaIds: JSON.parse(row.pesertaIds || "[]"), createdAt: Number(row.createdAt) })) };
	} catch (error) {
		return { ok: false as const, error: pesanGalat("getPenawaranMataKuliahList", error, "Gagal memuat penawaran mata kuliah.") };
	}
});

export const getUnitAkademikList = createServerFn({ method: "GET" }).handler(
	async (): Promise<UnitAkademik[]> => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return [];
		const records = await prisma.unitAkademik.findMany();
		const results: UnitAkademik[] = [];
		for (const rec of records) {
			const parsed = UnitAkademikSchema.safeParse(rec);
			if (parsed.success) results.push(parsed.data);
		}
		return results;
	}
);

export const mutatePenawaranMembershipServer = createServerFn({ method: "POST" })
	.validator(z.object({
		id: z.string().min(1),
		expectedPengampuIds: z.array(z.string()),
		expectedPesertaIds: z.array(z.string()),
		pengampuIds: z.array(z.string()),
		pesertaIds: z.array(z.string()),
	}))
	.handler(async ({ data }) => {
		const caller = await requireSuperAdmin();
		if (!caller) return { ok: false as const, error: "Akses ditolak: Hanya Super Admin yang diizinkan." };
		try {
			const removedIds = data.expectedPesertaIds.filter((id) => !data.pesertaIds.includes(id));
			const running = removedIds.length === 0 ? [] : await prisma.sesiUjian.findMany({
				where: { status: "sedang", pesertaId: { in: removedIds }, ujian: { penawaranId: data.id } },
				select: { peserta: { select: { namaLengkap: true } } },
			});
			if (running.length > 0) {
				const nama = [...new Set(running.map((item) => item.peserta.namaLengkap))].join(", ");
				return { ok: false as const, error: `${nama} sedang mengerjakan ujian kelas ini dan belum dapat dikeluarkan.` };
			}
			await audit(caller, "penawaran", "membership", data);
			const row = await prisma.$transaction((tx) => compareAndSetMembership(
				async () => (await tx.penawaranMataKuliah.updateMany({
					where: {
						id: data.id,
						pengampuIds: JSON.stringify(data.expectedPengampuIds),
						pesertaIds: JSON.stringify(data.expectedPesertaIds),
					},
					data: {
						pengampuIds: JSON.stringify(data.pengampuIds),
						pesertaIds: JSON.stringify(data.pesertaIds),
					},
				})).count,
				() => tx.penawaranMataKuliah.findUnique({ where: { id: data.id } }),
			));
			if (!row) {
				return { ok: false as const, error: "Data anggota telah berubah. Muat ulang lalu coba lagi." };
			}
			return { ok: true as const, penawaran: mapPenawaran(row) };
		} catch (error) {
			return { ok: false as const, error: pesanGalat("mutatePenawaranMembershipServer", error, "Gagal memperbarui anggota kelas mata kuliah.") };
		}
	});
