import { prisma } from "./prisma";
import { parseJson } from "./json";
import { validateSession, readSessionToken } from "./session";
import type { NavKey, Ujian } from "@/lib/cbt/types";
import { isExamManagerRole, isOperatorRole } from "@/lib/cbt/roles";
import { parseRoleAccess, type UserRow } from "../repos/mappers";
import { resolveOperatorScopes, requestedUjianScopeAllowed } from "@/lib/cbt/ujian-scope";
// @ts-expect-error -- seed helper is an untyped .mjs module

import { createSeedDataset, seedDatabase } from "./seed-shared.mjs";
import { hashPassword } from "@/lib/cbt/hash";
import { stringifyJson } from "./json";
import { uid } from "./id.server";

export type MutationAction = "upsert" | "remove" | "bulkSet";
export type MutationAuthResult = { ok: true } | { ok: false; error: string };

export { HAPUS_SESI_KEYS, LEMBAR_JAWABAN_KEYS, PANTAU_KEYS } from "@/lib/cbt/roles";

export async function operatorAccessKeys(role: string): Promise<Set<NavKey>> {
	const config = await prisma.appConfig.findUnique({ where: { id: "app" } });
	// Sebelum pengaturan pernah disimpan, menu yang tampil memakai bawaan yang sama.
	const roleAccess = parseRoleAccess(config?.roleAccess);
	return new Set((roleAccess[role] ?? []) as NavKey[]);
}

export async function operatorHasNav(caller: UserRow, key: NavKey): Promise<boolean> {
	if (!isOperatorRole(caller.role)) return false;
	const keys = await operatorAccessKeys(caller.role);
	return keys.has(key);
}

export async function operatorHasAnyNav(
	caller: UserRow,
	keys: NavKey[],
): Promise<boolean> {
	if (!isOperatorRole(caller.role)) return false;
	const allowed = await operatorAccessKeys(caller.role);
	return keys.some((key) => allowed.has(key));
}

export async function operatorCanTouchTopikId(caller: UserRow, topikId: string): Promise<boolean> {
	if (caller.role === "super_admin") return true;
	if (!isOperatorRole(caller.role)) return false;
	const scope = resolveOperatorScopes(caller.allowedTopikIds, caller.mataKuliahIds);
	if (scope.status === "denied") return false;
	if (scope.status === "unrestricted") return true;
	if (scope.topikIds.includes(topikId)) return true;

	if (scope.mataKuliahIds.length > 0) {
		const topik = await prisma.topik.findUnique({
			where: { id: topikId },
			include: { modul: true },
		});
		const mataKuliahId = topik?.mataKuliahId ?? topik?.modul?.mataKuliahId;
		if (mataKuliahId && scope.mataKuliahIds.includes(mataKuliahId)) return true;
	}
	return false;
}

export async function operatorCanTouchTopicSets(
	caller: UserRow,
	topicSets: Ujian["topicSets"],
): Promise<boolean> {
	for (const item of topicSets) {
		if (!(await operatorCanTouchTopikId(caller, item.topikId))) return false;
	}
	return true;
}

export async function operatorCanTouchUjianInput(
	caller: UserRow,
	item: Pick<Ujian, "mataKuliahId" | "penawaranId" | "topicSets">,
): Promise<boolean> {
	if (caller.role === "super_admin") return true;
	if (!isOperatorRole(caller.role)) return false;
	const scope = resolveOperatorScopes(caller.allowedTopikIds, caller.mataKuliahIds);
	if (scope.status === "denied") return false;
	const unrestricted = scope.status === "unrestricted";
	const topicsAllowed = unrestricted || await operatorCanTouchTopicSets(caller, item.topicSets);
	const mataKuliahIds = scope.status === "scoped" ? scope.mataKuliahIds : [];
	let penawaranMataKuliahId: string | undefined;
	if (item.penawaranId) {
		const penawaran = await prisma.penawaranMataKuliah.findUnique({
			where: { id: item.penawaranId },
			select: { mataKuliahId: true },
		});
		penawaranMataKuliahId = penawaran?.mataKuliahId;
	}
	return requestedUjianScopeAllowed({
		unrestricted,
		topicsPresent: item.topicSets.length > 0,
		topicsAllowed,
		allowedMataKuliahIds: new Set(mataKuliahIds),
		mataKuliahId: item.mataKuliahId,
		penawaranRequested: !!item.penawaranId,
		penawaranMataKuliahId,
	});
}

/** Mengubah struktur bank soal butuh mata kuliahnya, bukan sekadar satu topik di dalamnya. */
export function operatorCanManageCourse(caller: UserRow, mataKuliahId: unknown): boolean {
	if (caller.role === "super_admin") return true;
	if (!isExamManagerRole(caller.role)) return false;
	const scope = resolveOperatorScopes(caller.allowedTopikIds, caller.mataKuliahIds);
	if (scope.status === "unrestricted") return true;
	return scope.status === "scoped" && typeof mataKuliahId === "string" && scope.mataKuliahIds.includes(mataKuliahId);
}

export async function operatorCanManageModul(caller: UserRow, modulId: string): Promise<boolean> {
	const modul = await prisma.modul.findUnique({
		where: { id: modulId },
		select: { mataKuliahId: true },
	});
	return !!modul && operatorCanManageCourse(caller, modul.mataKuliahId);
}

export async function operatorCanTouchSoal(
	caller: UserRow,
	soalId: string,
): Promise<boolean> {
	const soal = await prisma.soal.findUnique({
		where: { id: soalId },
		select: { topikId: true },
	});
	return !!soal && (await operatorCanTouchTopikId(caller, soal.topikId));
}

export async function operatorCanTouchUjian(
	caller: UserRow,
	ujianId: string,
): Promise<boolean> {
	const ujian = await prisma.ujian.findUnique({
		where: { id: ujianId },
		select: { topicSets: true, mataKuliahId: true, penawaranId: true },
	});
	if (!ujian) return false;
	return operatorCanTouchUjianInput(caller, {
		...ujian,
		mataKuliahId: ujian.mataKuliahId ?? undefined,
		penawaranId: ujian.penawaranId ?? undefined,
		topicSets: parseJson<Ujian["topicSets"]>(ujian.topicSets, []),
	});
}

/**
 * Keanggotaan kelas/unit menentukan siapa yang boleh memulai. Sesi yang sudah dimulai cukup
 * dibuktikan dengan kepemilikannya, agar perubahan kelas atau prodi tidak memutus ujian.
 */
export async function pesertaCanTouchUjian(
	caller: Pick<UserRow, "id" | "role" | "unitId">,
	ujianId: string,
): Promise<boolean> {
	if (caller.role !== "mahasiswa") return false;
	const ujian = await prisma.ujian.findUnique({
		where: { id: ujianId },
		select: { groupIds: true, status: true, penawaran: { select: { pesertaIds: true } } },
	});
	if (!ujian) return false;
	if (ujian.status !== "published") return false;
	const groupIds = parseJson<string[]>(ujian.groupIds, []);
	const pesertaIds = parseJson<string[]>(ujian.penawaran?.pesertaIds, []);
	if (pesertaIds.includes(caller.id) || (groupIds.length > 0 && !!caller.unitId && groupIds.includes(caller.unitId))) {
		return true;
	}
	return (await prisma.sesiUjian.count({ where: { ujianId, pesertaId: caller.id } })) > 0;
}

let seedPromise: Promise<void> | null = null;
export function seedIfNeeded(): Promise<void> {
	if (!seedPromise) {
		seedPromise = (async () => {
			const count = await prisma.user.count();
			if (count > 0) return;

			const dataset = await createSeedDataset({
				uid,
				now: Date.now(),
				hashPassword,
			});

			// Seed menghapus isi tabel, sedangkan akun dapat masuk selama data di atas disiapkan.
			if ((await prisma.user.count()) > 0) return;
			await seedDatabase({
				prisma,
				dataset,
				stringifyJson,
			});
		})().finally(() => {
			seedPromise = null;
		});
	}
	return seedPromise;
}

export async function requireCaller(): Promise<UserRow | null> {
	await seedIfNeeded();
	return validateSession(readSessionToken());
}

export async function requireAdminResult(): Promise<MutationAuthResult> {
	const caller = await requireCaller();
	if (!caller || caller.role !== "super_admin")
		return { ok: false, error: "Forbidden" };
	return { ok: true };
}
