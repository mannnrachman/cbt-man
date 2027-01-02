import { ZONA_BAWAAN } from "@/lib/cbt/time";
import { z } from "zod";
import type { AppConfig, Modul, NavKey, Soal, SoalRingkas, SesiRingkas, SesiSnapshot, SesiUjian, TokenUjian, Topik, Ujian, User, WaktuKhusus, UnitAkademik, TahunAkademik, Semester, MataKuliah, PenawaranMataKuliah } from "@/lib/cbt/types";
import { prisma } from "@/lib/server/db/prisma";
import { parseJson, toNumber } from "@/lib/server/db/json";

export type Snapshot = {
	users: User[];
	unitAkademik: UnitAkademik[];
	tahunAkademik: TahunAkademik[];
	semester: Semester[];
	mataKuliah: MataKuliah[];
	penawaran: PenawaranMataKuliah[];
	modul: Modul[];
	topik: Topik[];
	soal: Soal[];
	ujian: Ujian[];
	token: TokenUjian[];
	sesi: SesiSnapshot[];
	waktuKhusus: WaktuKhusus[];
	config: AppConfig;
};

/** `cakupan` membedakannya dari snapshot peserta, yang memuat soal dan jawabannya sendiri. */
export type StaffSnapshot = Omit<Snapshot, "soal" | "sesi"> & {
	cakupan: "staf";
	soal: SoalRingkas[];
	sesi: SesiRingkas[];
};

export type PublicBootConfig = Pick<
	AppConfig,
	"appName" | "appLogo" | "appDeskripsi" | "pesanLogin"
>;

export type UserRow = Awaited<ReturnType<typeof prisma.user.findMany>>[number];
export type SoalRow = Awaited<ReturnType<typeof prisma.soal.findMany>>[number] & {
	jawaban: { id: string; detail: string; benar: boolean }[];
};
export type SnapshotRows = {
	users: UserRow[];
	unitAkademik: Awaited<ReturnType<typeof prisma.unitAkademik.findMany>>;
	tahunAkademik: TahunAkademik[];
	semester: Semester[];
	mataKuliah: MataKuliah[];
	penawaran: PenawaranMataKuliah[];
	modul: Modul[];
	topik: Topik[];
	soal: SoalRow[];
	ujian: Awaited<ReturnType<typeof prisma.ujian.findMany>>;
	token: Awaited<ReturnType<typeof prisma.tokenUjian.findMany>>;
	sesi: Awaited<ReturnType<typeof prisma.sesiUjian.findMany>>;
	waktuKhusus: Awaited<ReturnType<typeof prisma.waktuKhusus.findMany>>;
	config: Awaited<ReturnType<typeof prisma.appConfig.findUnique>>;
};
/** Token dan sesi dimuat terpisah, setelah ujian yang boleh dilihat diketahui. */
export type StaffRows = Omit<SnapshotRows, "soal" | "token" | "sesi"> & {
	soal: { id: string; topikId: string; createdAt: bigint }[];
};

export const roleSchema = z.enum(["super_admin", "admin_prodi", "evaluator", "mahasiswa"]);
export const entitySchema = z.enum([
	"users",
	"unitAkademik",
	"tahunAkademik",
	"semester",
	"mataKuliah",
	"modul",
	"topik",
	"soal",
	"ujian",
	"token",
	"sesi",
]);
export const upsertUserSchema = z.object({
	id: z.string().min(1),
	username: z.string().min(3),
	namaLengkap: z.string().min(1),
	role: roleSchema,
	allowedTopikIds: z.array(z.string()).default([]),
	unitId: z.string().min(1).optional(),
	mataKuliahIds: z.array(z.string()).default([]),
	detail: z.string().optional(),
	aktif: z.boolean(),
	createdAt: z.number().optional(),
	newPassword: z.string().min(1).optional(),
});

export const DEFAULT_OPERATOR_ROLE_ACCESS = [
	"dashboard",
	"peserta",
	"modul",
	"files",
	"ujian",
	"hasil",
	"evaluasi",
	"laporan",
	"leaderboard",
] as const;

export function parseRoleAccess(value: string | null | undefined): Record<string, string[]> {
	return parseJson<Record<string, string[]>>(value, {
		admin_prodi: [...DEFAULT_OPERATOR_ROLE_ACCESS],
		evaluator: [...DEFAULT_EVALUATOR_ROLE_ACCESS],
	});
}

export const DEFAULT_EVALUATOR_ROLE_ACCESS = [
	"dashboard",
	"hasil",
	"evaluasi",
	"laporan",
	"leaderboard",
] as const;

export function mapUser(row: UserRow): User {
	return {
		id: row.id,
		username: row.username,
		passwordHash: row.passwordHash,
		namaLengkap: row.namaLengkap,
		role: row.role,
		allowedTopikIds: parseJson(row.allowedTopikIds, []),
		unitId: row.unitId ?? undefined,
		mataKuliahIds: parseJson(row.mataKuliahIds, []),
		detail: row.detail ?? undefined,
		aktif: row.aktif,
		createdAt: Number(row.createdAt),
	};
}

export function publicUser(row: UserRow): User {
	return { ...mapUser(row), passwordHash: "" };
}

export function mapSoal(row: SoalRow): Soal {
	return {
		id: row.id,
		topikId: row.topikId,
		detail: row.detail,
		tipe: row.tipe,
		kesulitan: row.kesulitan,
		audioFileId: row.audioFileId ?? undefined,
		audioPlayOnce: row.audioPlayOnce,
		jawaban: row.jawaban.map((item) => ({
			id: item.id,
			detail: item.detail,
			benar: item.benar,
		})),
		pembahasan: row.pembahasan,
		createdAt: Number(row.createdAt),
	};
}

export function mapUjian(
	row: Awaited<ReturnType<typeof prisma.ujian.findMany>>[number],
): Ujian {
	return {
		id: row.id,
		nama: row.nama,
		status: row.status as "draft" | "published",
		deskripsi: row.deskripsi,
		durasiMenit: row.durasiMenit,
		poinBenar: row.poinBenar,
		poinSalah: row.poinSalah,
		poinKosong: row.poinKosong,
		beginAt: toNumber(row.beginAt),
		endAt: toNumber(row.endAt),
		tokenAktif: row.tokenAktif,
		ipRange: row.ipRange,
		groupIds: parseJson(row.groupIds, []),
		mataKuliahId: row.mataKuliahId ?? undefined,
		semesterId: row.semesterId ?? undefined,
		penawaranId: row.penawaranId ?? undefined,
		topicSets: parseJson(row.topicSets, []),
		showResult: row.showResult,
		showResultDetail: row.showResultDetail,
		fullscreenWajib: row.fullscreenWajib,
		maxPindahTab: row.maxPindahTab,
		blokirShortcut: row.blokirShortcut,
		mode: (row.mode ?? "online") as "online" | "offline",
		allowCalculator: row.allowCalculator,
		allowNilaiNormal: Boolean(row.allowNilaiNormal),
		createdBy: row.createdBy,
		createdAt: Number(row.createdAt),
	};
}

export function mapPenawaran(row: Awaited<ReturnType<typeof prisma.penawaranMataKuliah.findMany>>[number]): PenawaranMataKuliah {
	return {
		id: row.id,
		mataKuliahId: row.mataKuliahId,
		semesterId: row.semesterId ?? undefined,
		kodeKelas: row.kodeKelas,
		pengampuIds: parseJson(row.pengampuIds, []),
		pesertaIds: parseJson(row.pesertaIds, []),
		createdAt: Number(row.createdAt),
	};
}

export function mapToken(
	row: Awaited<ReturnType<typeof prisma.tokenUjian.findMany>>[number],
): TokenUjian {
	return {
		id: row.id,
		ujianId: row.ujianId,
		kode: row.kode,
		dipakaiOleh: row.dipakaiOleh ?? undefined,
		dipakaiAt: toNumber(row.dipakaiAt),
		expireAt: toNumber(row.expireAt),
	};
}

export function mapSesi(
	row: Awaited<ReturnType<typeof prisma.sesiUjian.findMany>>[number],
): SesiUjian {
	return {
		id: row.id,
		ujianId: row.ujianId,
		pesertaId: row.pesertaId,
		status: row.status,
		mulaiAt: toNumber(row.mulaiAt),
		selesaiAt: toNumber(row.selesaiAt),
		endsAt: toNumber(row.endsAt),
		tambahanMenit: row.tambahanMenit,
		soalIds: parseJson(row.soalIds, []),
		soalSnapshot: parseJson(row.soalSnapshot, []),
		jawabanOrder: parseJson(row.jawabanOrder, {}),
		jawaban: parseJson(row.jawaban, []),
		pelanggaran: row.pelanggaran,
		skorTotal: row.skorTotal ?? undefined,
		maxSkor: row.maxSkor ?? undefined,
		gradedAt: toNumber(row.gradedAt),
		gradedBy: row.gradedBy ?? undefined,
		createdAt: Number(row.createdAt),
	};
}

export function mapWaktuKhusus(
	row: Awaited<ReturnType<typeof prisma.waktuKhusus.findMany>>[number],
): WaktuKhusus {
	return { ...row, beginAt: Number(row.beginAt), endAt: Number(row.endAt) };
}

export function buildConfig(config: SnapshotRows["config"]): AppConfig {
	return {
		appName: config?.appName ?? "CBT-MAN",
		appLogo: config?.appLogo ?? "",
		appDeskripsi: config?.appDeskripsi ?? "Aplikasi ujian berbasis komputer",
		pesanLogin: config?.pesanLogin ?? "Selamat datang di aplikasi ujian online",
		mobileLock: config?.mobileLock ?? false,
		multiDevice: config?.multiDevice ?? false,
		roleAccess: parseRoleAccess(config?.roleAccess),
		zonaWaktu: config?.zonaWaktu ?? ZONA_BAWAAN,
	};
}

export function buildPublicBootConfig(
	config: SnapshotRows["config"],
): PublicBootConfig {
	const full = buildConfig(config);
	return {
		appName: full.appName,
		appLogo: full.appLogo,
		appDeskripsi: full.appDeskripsi,
		pesanLogin: full.pesanLogin,
	};
}
