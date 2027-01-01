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
import { requireAuditLog } from "../db/audit";

// Hanya kolomnya sendiri: relasi bersarang dari browser dapat memindahkan topik atau soal mata kuliah lain.
const modulColumns = (item: Modul) => ({ nama: item.nama, aktif: item.aktif, mataKuliahId: item.mataKuliahId });
const topikColumns = (item: Topik) => ({ modulId: item.modulId, mataKuliahId: item.mataKuliahId, nama: item.nama });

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
			
			const { action, payload } = data;
			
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
				if (action === "remove")
					await tx.modul.delete({ where: { id: String(payload.id) } });
				else if (action === "bulkSet") {
					await tx.modul.deleteMany();
					await tx.modul.createMany({ data: payload as Modul[] });
				} else {
					await tx.modul.upsert({
						where: { id: payload.id },
						update: modulColumns(payload),
						create: { id: payload.id, ...modulColumns(payload) },
					});
					await tx.topik.updateMany({
						where: { modulId: payload.id },
						data: { mataKuliahId: payload.mataKuliahId ?? null },
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			console.error("[mutateModulServer]", err);
			return {
				ok: false as const,
				error: "Gagal menyimpan modul",
			};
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
			
			const { action, payload } = data;
			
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
				if (action === "remove")
					await tx.topik.delete({ where: { id: String(payload.id) } });
				else if (action === "bulkSet") {
					await tx.topik.deleteMany();
					await tx.topik.createMany({ data: payload as Topik[] });
				} else
					await tx.topik.upsert({
						where: { id: payload.id },
						update: topikColumns(payload),
						create: { id: payload.id, ...topikColumns(payload) },
					});
			});
			return { ok: true as const };
		} catch (err) {
			return {
				ok: false as const,
				error: err instanceof Error ? err.message : String(err),
			};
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
			
			const { action, payload } = data;
			
			if (isExamManagerRole(caller.role)) {
				if (!(await operatorHasNav(caller, "modul")))
					return { ok: false as const, error: "Forbidden" };
				if (action === "bulkSet") return { ok: false as const, error: "Forbidden" };
				if (action === "remove") {
					const id = String((payload as { id?: string }).id ?? "");
					if (!(await operatorCanTouchSoal(caller, id))) return { ok: false as const, error: "Forbidden" };
				} else {
					const item = payload as Soal;
					const existing = await prisma.soal.findUnique({ where: { id: item.id }, select: { topikId: true } });
					if (!(await operatorCanTouchTopikId(caller, item.topikId))) return { ok: false as const, error: "Forbidden" };
					if (existing && !(await operatorCanTouchTopikId(caller, existing.topikId))) return { ok: false as const, error: "Forbidden" };
				}
			} else if (caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			await audit(caller, "soal", action, payload);

			await prisma.$transaction(async (tx) => {
				if (action === "remove")
					await tx.soal.delete({ where: { id: String(payload.id) } });
				else if (action === "bulkSet") {
					await tx.jawaban.deleteMany();
					await tx.soal.deleteMany();
					for (const item of payload as Soal[]) {
						await tx.soal.create({
							data: {
								id: item.id,
								topikId: item.topikId,
								detail: item.detail,
								tipe: item.tipe,
								kesulitan: item.kesulitan,
								audioFileId: item.audioFileId ?? null,
								audioPlayOnce: item.audioPlayOnce,
								pembahasan: item.pembahasan,
								createdAt: BigInt(item.createdAt),
								jawaban: { create: item.jawaban },
							},
						});
					}
				} else {
					const item = payload as Soal;
					await tx.soal.upsert({
						where: { id: item.id },
						update: {
							topikId: item.topikId,
							detail: item.detail,
							tipe: item.tipe,
							kesulitan: item.kesulitan,
							audioFileId: item.audioFileId ?? null,
							audioPlayOnce: item.audioPlayOnce,
							pembahasan: item.pembahasan,
							createdAt: BigInt(item.createdAt),
						},
						create: {
							id: item.id,
							topikId: item.topikId,
							detail: item.detail,
							tipe: item.tipe,
							kesulitan: item.kesulitan,
							audioFileId: item.audioFileId ?? null,
							audioPlayOnce: item.audioPlayOnce,
							pembahasan: item.pembahasan,
							createdAt: BigInt(item.createdAt),
						},
					});
					await tx.jawaban.deleteMany({ where: { soalId: item.id } });
					await tx.jawaban.createMany({
						data: item.jawaban.map((jawaban) => ({
							...jawaban,
							soalId: item.id,
						})),
					});
				}
			});
			return { ok: true as const };
		} catch (err) {
			console.error("[mutateSoalServer]", err);
			return {
				ok: false as const,
				error: "Gagal menyimpan soal",
			};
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
