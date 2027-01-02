import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { deleteSessionsForUser, readSessionToken } from "../db/session";
import { operatorCanTouchUjian, operatorHasNav, requireCaller, requireAdminResult, seedIfNeeded } from "../db/auth";
import { resolveOperatorScopes } from "@/lib/cbt/ujian-scope";
import { hashPassword, verifyPassword } from "@/lib/cbt/hash";
import { pesanGalat } from "../db/galat";
import { stringifyJson, parseJson } from "../db/json";
import { publicUser, upsertUserSchema } from "../repos/mappers";
import type { Role, User, PublicUser } from "@/lib/cbt/types";
import type { Prisma } from "@prisma/client";
import { isOperatorRole } from "@/lib/cbt/roles";

import { requireAuditLog } from "../db/audit";

/** Penolakan yang pesannya aman dan berguna ditampilkan ke pengguna. */
class UserRuleError extends Error {}

function userError(error: unknown): { ok: false; error: string } {
	if (error instanceof UserRuleError) return { ok: false, error: error.message };
	if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002")
		return { ok: false, error: "Username sudah dipakai akun lain." };
	return { ok: false, error: pesanGalat("users", error, "Gagal menyimpan perubahan pengguna. Muat ulang lalu coba lagi.") };
}

/** Satu akun tidak boleh berpindah antara peserta dan staf, misalnya lewat impor Excel peserta. */
function assertRoleAllowed(from: Role | undefined, to: Role): void {
	if (from && (from === "mahasiswa") !== (to === "mahasiswa"))
		throw new UserRuleError("Akun tidak dapat dipindahkan antara peserta dan staf.");
}

/** Dipanggil setelah perubahan, di transaksi yang sama, agar perubahan bersamaan tidak lolos. */
async function assertActiveSuperAdmin(tx: Prisma.TransactionClient): Promise<void> {
	if ((await tx.user.count({ where: { role: "super_admin", aktif: true } })) === 0)
		throw new UserRuleError("Super Admin aktif terakhir tidak dapat dihapus, dinonaktifkan, atau diganti perannya.");
}

async function removeUsers(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
	const users = await tx.user.findMany({
		where: { id: { in: ids } },
		select: {
			id: true, namaLengkap: true,
			_count: { select: { createdUjians: true, sesi: true } },
		},
	});
	if (ids.length === 0 || users.length !== new Set(ids).size)
		throw new UserRuleError("Pengguna tidak ditemukan. Muat ulang halaman lalu coba lagi.");

	const used = users.filter((user) => user._count.createdUjians + user._count.sesi > 0);
	if (used.length) {
		const names = used.map(({ namaLengkap, _count }) => `${namaLengkap} (${[
			_count.createdUjians && `${_count.createdUjians} ujian`,
			_count.sesi && `${_count.sesi} hasil ujian`,
		].filter(Boolean).join(", ")})`);
		throw new UserRuleError(`Tidak ada akun yang dihapus karena masih memiliki data: ${names.join(", ")}. Nonaktifkan akun tersebut.`);
	}

	for (const id of ids) {
		const marker = { contains: JSON.stringify(id) };
		const classes = await tx.penawaranMataKuliah.findMany({
			where: { OR: [{ pesertaIds: marker }, { pengampuIds: marker }] },
			select: { id: true, pesertaIds: true, pengampuIds: true },
		});
		for (const item of classes) {
			const without = (value: string) => stringifyJson(parseJson<string[]>(value, []).filter((entry) => entry !== id));
			await tx.penawaranMataKuliah.update({
				where: { id: item.id },
				data: { pesertaIds: without(item.pesertaIds), pengampuIds: without(item.pengampuIds) },
			});
		}
	}
	await tx.user.deleteMany({ where: { id: { in: ids } } });
	await assertActiveSuperAdmin(tx);
}

/** Login yang memakai password lama berakhir, kecuali yang sedang dipakai pengubahnya. */
async function akhiriLoginLama(tx: Prisma.TransactionClient, userId: string): Promise<void> {
	await tx.session.deleteMany({ where: { userId, id: { not: readSessionToken() ?? "" } } });
}

export const revokeUserSessionsServer = createServerFn({ method: "POST" })
	.validator(z.object({ userId: z.string().min(1) }))
	.handler(async ({ data }) => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") {
			return { ok: false as const, error: "Forbidden", deleted: 0 };
		}
		await requireAuditLog({
			userId: caller.id,
			userRole: caller.role,
			action: "users.revokeSessions",
			entity: "users",
			entityId: data.userId,
		});
		const deleted = await deleteSessionsForUser(data.userId);
		return { ok: true as const, deleted };
	});

export const upsertUserServer = createServerFn({ method: "POST" })
	.validator(upsertUserSchema)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const caller = await requireCaller();
			if (!caller || caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}

			const existing = await prisma.user.findUnique({ where: { id: data.id } });
			assertRoleAllowed(existing?.role, data.role);
			if (!existing && !data.newPassword) {
				return {
					ok: false as const,
					error: "Password wajib diisi untuk akun baru",
				};
			}

			// Impor ulang daftar yang sama mengirim password yang tidak berubah; loginnya tidak perlu berakhir.
			const gantiPassword = !!data.newPassword && !(existing && (await verifyPassword(data.newPassword, existing.passwordHash)));
			const passwordHash = gantiPassword
				? await hashPassword(data.newPassword!)
				: (existing?.passwordHash ?? "");
			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: "users.upsert",
				entity: "users",
				entityId: data.id,
			});

			const saved = await prisma.$transaction(async (tx) => {
				const row = await tx.user.upsert({
					where: { id: data.id },
					update: {
						username: data.username,
						passwordHash,
						namaLengkap: data.namaLengkap,
						role: data.role,
						allowedTopikIds: stringifyJson(data.allowedTopikIds),
						unitId: data.unitId ?? null,

						mataKuliahIds: stringifyJson(data.mataKuliahIds),
						detail: data.detail ?? null,
						aktif: data.aktif,
					},
					create: {
						id: data.id,
						username: data.username,
						passwordHash,
						namaLengkap: data.namaLengkap,
						role: data.role,
						allowedTopikIds: stringifyJson(data.allowedTopikIds),
						unitId: data.unitId ?? null,

						mataKuliahIds: stringifyJson(data.mataKuliahIds),
						detail: data.detail ?? null,
						aktif: data.aktif,
						createdAt: BigInt(data.createdAt ?? Date.now()),
					},
				});
				await assertActiveSuperAdmin(tx);
				if (existing?.aktif === true && data.aktif === false) {
					await tx.session.deleteMany({ where: { userId: data.id } });
				}
				if (existing && gantiPassword) await akhiriLoginLama(tx, data.id);
				return row;
			});

			return { ok: true as const, user: publicUser(saved) };
		} catch (err) {
			return userError(err);
		}
	});

export const patchUserTopikAccessServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			userId: z.string().min(1),
			topikIds: z.array(z.string().min(1)).min(1),
			mode: z.enum(["add", "remove"]),
		}),
	)
	.handler(async ({ data }) => {
		try {
			const caller = await requireCaller();
			if (!caller || caller.role !== "super_admin") {
				return { ok: false as const, error: "Forbidden" };
			}
			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: `users.topikAccess.${data.mode}`,
				entity: "users",
				entityId: data.userId,
			});

			await prisma.$transaction(async (tx) => {
				const user = await tx.user.findUnique({
					where: { id: data.userId },
					select: { allowedTopikIds: true, mataKuliahIds: true },
				});
				if (!user) throw new UserRuleError("Pengguna tidak ditemukan");

				const allIds = (await tx.topik.findMany({ select: { id: true } })).map((topik) => topik.id);
				const allowed = new Set(parseJson<string[]>(user.allowedTopikIds, []));
				// Daftar kosong berarti semua topik hanya bila akun juga tidak dibatasi mata kuliah.
				const tanpaMataKuliah = user.mataKuliahIds === "[]";
				const next = user.allowedTopikIds === "[]" && tanpaMataKuliah ? new Set(allIds) : allowed;
				for (const id of data.topikIds) {
					if (data.mode === "add") next.add(id);
					else next.delete(id);
				}

				if (next.size === 0 && tanpaMataKuliah) {
					throw new UserRuleError("Akses tidak boleh kosong; hapus pengguna atau nonaktifkan akun bila perlu");
				}
				await tx.user.update({
					where: { id: data.userId },
					data: { allowedTopikIds: stringifyJson(next.size === allIds.length && tanpaMataKuliah ? [] : [...next]) },
				});
			});
			return { ok: true as const };
		} catch (err) {
			return userError(err);
		}
	});

export const mutateUserServer = createServerFn({ method: "POST" })
	.validator(
		z.object({
			action: z.enum(["upsert", "remove", "bulkSet", "bulkRemove"]),
			payload: z.any(),
		}),
	)
	.handler(async ({ data }) => {
		try {
			await seedIfNeeded();
			const auth = await requireAdminResult();
			if (!auth.ok) return { ok: false as const, error: auth.error };
			const caller = await requireCaller();
			if (!caller) return { ok: false as const, error: "Forbidden" };
			const { action, payload } = data;

			await requireAuditLog({
				userId: caller.id,
				userRole: caller.role,
				action: `users.${action}`,
				entity: "users",
				entityId: typeof payload === "object" && payload && "id" in payload
						? String((payload as { id?: unknown }).id ?? "")
						: undefined,
				details: JSON.stringify({ entity: "users", action, hasPayload: !!payload }),
			});

			await prisma.$transaction(async (tx) => {
				if (action === "remove") await removeUsers(tx, [String(payload.id)]);
				else if (action === "bulkRemove") await removeUsers(tx, Array.isArray(payload.ids) ? payload.ids.map(String) : []);
				else if (action === "bulkSet") {
					throw new UserRuleError("Penggantian seluruh pengguna hanya dapat dilakukan lewat pemulihan backup.");
				} else {
					const item = payload as User;
					const prev = await tx.user.findUnique({
						where: { id: item.id },
						select: { aktif: true, passwordHash: true, role: true },
					});
					assertRoleAllowed(prev?.role, item.role);
					if (!prev && !item.passwordHash) {
						throw new UserRuleError("Password wajib diisi untuk akun baru");
					}
					const nextPasswordHash = item.passwordHash || prev?.passwordHash || "";
					await tx.user.upsert({
						where: { id: item.id },
						update: {
							username: item.username,
							passwordHash: nextPasswordHash,
							namaLengkap: item.namaLengkap,
							role: item.role,
							allowedTopikIds: stringifyJson(item.allowedTopikIds),
							unitId: item.unitId ?? null,

							mataKuliahIds: stringifyJson(item.mataKuliahIds),
							detail: item.detail ?? null,
							aktif: item.aktif,
						},
						create: {
							id: item.id,
							username: item.username,
							passwordHash: nextPasswordHash,
							namaLengkap: item.namaLengkap,
							role: item.role,
							allowedTopikIds: stringifyJson(item.allowedTopikIds),
							unitId: item.unitId ?? null,

							mataKuliahIds: stringifyJson(item.mataKuliahIds),
							detail: item.detail ?? null,
							aktif: item.aktif,
							createdAt: BigInt(item.createdAt),
						},
					});
					if (prev?.aktif === true && item.aktif === false) {
						await tx.session.deleteMany({ where: { userId: item.id } });
					}
					if (prev && prev.passwordHash !== nextPasswordHash) await akhiriLoginLama(tx, item.id);
					await assertActiveSuperAdmin(tx);
				}
			});
			return { ok: true as const };
		} catch (err) {
			return userError(err);
		}
	});

export const getUsersList = createServerFn({ method: "GET" }).handler(
	async (): Promise<PublicUser[]> => {
		const caller = await requireCaller();
		if (!caller || caller.role !== "super_admin") return [];
		const users = await prisma.user.findMany();
		return users.map(u => ({
			id: u.id,
			username: u.username,
			namaLengkap: u.namaLengkap,
			role: u.role,
			aktif: u.aktif,
			unitId: u.unitId ?? undefined,
			allowedTopikIds: parseJson<string[]>(u.allowedTopikIds, []),
			mataKuliahIds: parseJson<string[]>(u.mataKuliahIds, []),
			detail: u.detail ?? undefined,
			createdAt: Number(u.createdAt)
		}));
	}
);

export type PesertaRingkas = Pick<PublicUser, "id" | "username" | "namaLengkap" | "aktif" | "unitId"> & { unit?: string };

/** Peserta kelas dan unit pada ujian mata kuliah yang dikelola staf itu. Cakupan kosong berarti semua peserta. */
export const getPesertaList = createServerFn({ method: "GET" }).handler(
	async (): Promise<PesertaRingkas[]> => {
		const caller = await requireCaller();
		if (!caller || (caller.role !== "super_admin" && !(await operatorHasNav(caller, "peserta")))) return [];
		const scope = resolveOperatorScopes(caller.allowedTopikIds, caller.mataKuliahIds);
		if (caller.role !== "super_admin" && scope.status === "denied") return [];
		const mataKuliahIds = caller.role !== "super_admin" && scope.status === "scoped" ? scope.mataKuliahIds : undefined;

		const [kelas, ujian, mahasiswa, units] = await Promise.all([
			prisma.penawaranMataKuliah.findMany({ where: { mataKuliahId: { in: mataKuliahIds ?? [] } }, select: { pesertaIds: true } }),
			prisma.ujian.findMany({
				where: { OR: [{ mataKuliahId: { in: mataKuliahIds ?? [] } }, { penawaran: { mataKuliahId: { in: mataKuliahIds ?? [] } } }] },
				select: { id: true, groupIds: true },
			}),
			// Disaring di bawah, bukan lewat `in`: daftar id dapat melebihi batas parameter SQLite.
			prisma.user.findMany({
				where: { role: "mahasiswa" },
				select: { id: true, username: true, namaLengkap: true, aktif: true, unitId: true },
				orderBy: { namaLengkap: "asc" },
			}),
			prisma.unitAkademik.findMany({ select: { id: true, nama: true } }),
		]);
		const pesertaIds = new Set(kelas.flatMap((item) => parseJson<string[]>(item.pesertaIds, [])));
		// Unit peserta hanya dari ujian yang memang boleh dibuka staf ini.
		const unitIds = new Set<string>();
		for (const item of mataKuliahIds ? ujian : []) {
			const groupIds = parseJson<string[]>(item.groupIds, []);
			if (groupIds.length > 0 && (await operatorCanTouchUjian(caller, item.id))) for (const id of groupIds) unitIds.add(id);
		}
		const namaUnit = new Map(units.map((unit) => [unit.id, unit.nama]));
		return mahasiswa
			.filter((item) => !mataKuliahIds || pesertaIds.has(item.id) || (!!item.unitId && unitIds.has(item.unitId)))
			.map((item) => ({ ...item, unitId: item.unitId ?? undefined, unit: item.unitId ? namaUnit.get(item.unitId) : undefined }));
	}
);
