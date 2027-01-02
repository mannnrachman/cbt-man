import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma";
import { requireCaller } from "../db/auth";
import { writeAuditLog } from "../db/audit";
import { pesanGalat } from "../db/galat";
import { stringifyJson } from "../db/json";
import { buildConfig, parseRoleAccess, type UserRow } from "../repos/mappers";
import { NAV_KEYS, type NavKey } from "@/lib/cbt/types";
import { zonaSah } from "@/lib/cbt/time";

export const getFullConfigServer = createServerFn({ method: "GET" }).handler(
	async () => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return null;
		const row = await prisma.appConfig.findUnique({ where: { id: "app" } });
		return row ? buildConfig(row) : null;
	}
);

async function auditConfig(tx: Prisma.TransactionClient, caller: UserRow, action: string, details: unknown) {
	const audit = await writeAuditLog({
		userId: caller.id,
		userRole: caller.role,
		action,
		entity: "config",
		entityId: "app",
		details: JSON.stringify(details),
	}, tx);
	if (!audit.ok) throw new Error(audit.error);
}

// Logo dapat berupa data URL puluhan KB; log cukup mencatat bahwa isinya berganti.
const auditValue = (value: unknown) =>
	typeof value === "string" && value.length > 300 ? `[${value.length} karakter]` : value;

const settingsSchema = z.object({
	appName: z.string(),
	appLogo: z.string().optional(),
	appDeskripsi: z.string(),
	pesanLogin: z.string(),
	mobileLock: z.boolean(),
	multiDevice: z.boolean(),
	zonaWaktu: z.string().refine(zonaSah, "Zona waktu tidak dikenal.").optional(),
});

/** Identitas dan pengaturan aplikasi. Hak akses role sengaja tidak diterima di sini. */
export const saveSettingsServer = createServerFn({ method: "POST" })
	.validator(settingsSchema)
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role !== "super_admin") return { ok: false as const, error: "Forbidden" };
			await prisma.$transaction(async (tx) => {
				const row = await tx.appConfig.findUnique({ where: { id: "app" } });
				const before = buildConfig(row);
				const changes = Object.fromEntries(
					(Object.keys(data) as (keyof typeof data)[])
						.filter((key) => data[key] !== undefined && data[key] !== before[key])
						.map((key) => [key, { from: auditValue(before[key]), to: auditValue(data[key]) }]),
				);
				await tx.appConfig.upsert({
					where: { id: "app" },
					update: data,
					create: { id: "app", ...data, roleAccess: stringifyJson(before.roleAccess) },
				});
				if (Object.keys(changes).length) await auditConfig(tx, caller, "config.settings", changes);
			});
			return { ok: true as const };
		} catch (error) {
			return { ok: false as const, error: pesanGalat("saveSettingsServer", error, "Pengaturan gagal disimpan.") };
		}
	});

/** Mengubah satu menu untuk satu role, berdasarkan isi database saat ini dan bukan salinan di browser. */
export const setRoleAccessServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			role: z.enum(["admin_prodi", "evaluator"]),
			key: z.enum(NAV_KEYS),
			allowed: z.boolean(),
		}),
	)
	.handler(async ({ data: { role, key, allowed } }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role !== "super_admin") return { ok: false as const, error: "Forbidden" };
			const roleAccess = await prisma.$transaction(async (tx) => {
				const row = await tx.appConfig.findUnique({ where: { id: "app" }, select: { roleAccess: true } });
				const current = parseRoleAccess(row?.roleAccess);
				const from = (current[role] ?? []) as NavKey[];
				if (from.includes(key) === allowed) return current;
				const to = allowed ? [...from, key] : from.filter((item) => item !== key);
				const next = { ...current, [role]: to };
				const value = stringifyJson(next);
				await tx.appConfig.upsert({
					where: { id: "app" },
					update: { roleAccess: value },
					create: { id: "app", roleAccess: value },
				});
				await auditConfig(tx, caller, "config.roleAccess", { role, from, to });
				return next;
			});
			return { ok: true as const, roleAccess };
		} catch (error) {
			return { ok: false as const, error: pesanGalat("setRoleAccessServer", error, "Hak akses role gagal disimpan.") };
		}
	});
