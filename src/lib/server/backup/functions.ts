import { createServerFn } from "@tanstack/react-start";
import { prisma } from "../db/prisma";
import { DataError } from "../db/galat";
import { requireAdminResult, requireCaller } from "../db/auth";
import { writeAuditLog } from "../db/audit";
import { stringifyJson } from "../db/json";
import { parseRoleAccess } from "../repos/mappers";
import {
	finalizeFileRestore,
	promoteFileRestore,
	rollbackFileRestore,
	stageFileRestore,
	withFileOperationLock,
} from "../files/functions";
import { deleteExamData } from "./archive";

export const exportTokenClaimsServer = createServerFn({ method: "GET" }).handler(async () => {
	const auth = await requireAdminResult();
	if (!auth.ok) throw new DataError(auth.error);
	return prisma.tokenClaim.findMany({
		select: { id: true, ujianId: true, pesertaId: true, kode: true, claimedAt: true },
	});
});

/**
 * Mengosongkan semua data kecuali akun dan sesi Super Admin yang menjalankannya, serta audit log.
 * Akun itu membuat situs tetap dapat dibuka tanpa seed ulang, yang gagal bila ADMIN_PASSWORD kosong.
 */
export const resetAllDataServer = createServerFn({ method: "POST" }).handler(
	async () => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return { ok: false as const, error: "Forbidden" };
		const entry = { userId: caller.id, userRole: caller.role, action: "backup.reset", entity: "backup" };
		const audit = await writeAuditLog({
			...entry,
			details: JSON.stringify({ phase: "attempt", destructive: true }),
		});
		if (!audit.ok) return { ok: false as const, error: audit.error };
		// Folder unggahan pengganti disiapkan lebih dulu: bila disk tidak dapat ditulis, tidak ada yang terhapus.
		const plan = await stageFileRestore([]);
		await withFileOperationLock(async () => {
			try {
				await prisma.$transaction(async (tx) => {
					await deleteExamData(tx);
					await tx.semester.deleteMany();
					await tx.tahunAkademik.deleteMany();
					await tx.user.deleteMany({ where: { id: { not: caller.id } } });
					const kept = await tx.user.updateMany({
						where: { id: caller.id, role: "super_admin", aktif: true },
						data: { unitId: null, allowedTopikIds: "[]", mataKuliahIds: "[]" },
					});
					if (kept.count !== 1) throw new DataError("Akun Super Admin yang menjalankan reset tidak lagi aktif");
					await tx.unitAkademik.deleteMany();
					await tx.appConfig.deleteMany();
					// Seed tidak berjalan lagi karena masih ada pengguna, jadi pengaturan bawaan dibuat di sini.
					await tx.appConfig.create({ data: { id: "app", roleAccess: stringifyJson(parseRoleAccess(null)) } });
					const folder = await promoteFileRestore(plan);
					const completed = await writeAuditLog({ ...entry, details: JSON.stringify({ phase: "succeeded", ...folder }) }, tx);
					if (!completed.ok) throw new Error(completed.error);
				}, { maxWait: 60_000, timeout: 5 * 60_000 });
			} catch (error) {
				await rollbackFileRestore(plan);
				throw error;
			}
			await finalizeFileRestore(plan);
		});

		return { ok: true as const };
	},
);
