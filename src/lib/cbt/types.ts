import { z } from "zod";
import { ZONA_BAWAAN, zonaSah } from "./time.ts";

// ---------------- Enums ----------------
export const RoleEnum = z.enum(["super_admin", "admin_prodi", "evaluator", "mahasiswa"]);
export type Role = z.infer<typeof RoleEnum>;

export const TipeSoalEnum = z.enum(["pg", "multi", "bs", "essay"]);
export type TipeSoal = z.infer<typeof TipeSoalEnum>;

export const KesulitanEnum = z.enum(["mudah", "sedang", "sulit"]);
export type Kesulitan = z.infer<typeof KesulitanEnum>;

export const StatusSesiEnum = z.enum([
	"belum",
	"sedang",
	"selesai",
	"kedaluwarsa",
]);
export type StatusSesi = z.infer<typeof StatusSesiEnum>;

export const StatusUjianEnum = z.enum(["draft", "published"]);
export type StatusUjian = z.infer<typeof StatusUjianEnum>;

// ---------------- Master Akademik ----------------
export const TipeUnitAkademikEnum = z.enum(["fakultas", "jurusan", "prodi", "semester", "kelas", "kategori_bebas"]);
export type TipeUnitAkademik = z.infer<typeof TipeUnitAkademikEnum>;

export const UnitAkademikSchema = z.object({
	id: z.string(),
	nama: z.string(),
	tipe: TipeUnitAkademikEnum,
	parentId: z.string().nullable(),
});
export type UnitAkademik = z.infer<typeof UnitAkademikSchema>;


export const TahunAkademikSchema = z.object({
	id: z.string(),
	nama: z.string(),
	aktif: z.boolean().default(false),
});
export type TahunAkademik = z.infer<typeof TahunAkademikSchema>;

export const SemesterSchema = z.object({
	id: z.string(),
	nama: z.string(),
	tahunAkademikId: z.string(),
});
export type Semester = z.infer<typeof SemesterSchema>;

export const MataKuliahSchema = z.object({
	id: z.string(),
	kode: z.string(),
	nama: z.string(),
	sks: z.number().int().default(2),
	unitId: z.string().optional(),
	semesterId: z.string().optional(),
});
export type MataKuliah = z.infer<typeof MataKuliahSchema>;

export const PenawaranMataKuliahSchema = z.object({
	id: z.string(),
	mataKuliahId: z.string().min(1),
	semesterId: z.string().optional(),
	kodeKelas: z.string().default(""),
	pengampuIds: z.array(z.string()).default([]),
	pesertaIds: z.array(z.string()).default([]),
	createdAt: z.number(),
});
export type PenawaranMataKuliah = z.infer<typeof PenawaranMataKuliahSchema>;

// ---------------- User & Role ----------------
export const UserSchema = z.object({
	id: z.string(),
	username: z.string().min(3),
	passwordHash: z.string(),
	namaLengkap: z.string(),
	role: RoleEnum,
	allowedTopikIds: z.array(z.string()).default([]),
	unitId: z.string().optional(),

	mataKuliahIds: z.array(z.string()).default([]),
	detail: z.string().optional(),
	aktif: z.boolean().default(true),
	createdAt: z.number(),
});
export type User = z.infer<typeof UserSchema>;
export type PublicUser = Omit<User, "passwordHash">;


// ---------------- Bank Soal ----------------
export const ModulSchema = z.object({
	id: z.string(),
	nama: z.string(),
	aktif: z.boolean().default(true),
	mataKuliahId: z.string().optional(),
});
export type Modul = z.infer<typeof ModulSchema>;

export const TopikSchema = z.object({
	id: z.string(),
	modulId: z.string(),
	mataKuliahId: z.string().optional(),
	nama: z.string(),
});
export type Topik = z.infer<typeof TopikSchema>;

export const JawabanSchema = z.object({
	id: z.string(),
	detail: z.string(),
	benar: z.boolean(),
});
export type Jawaban = z.infer<typeof JawabanSchema>;

export const SoalSchema = z.object({
	id: z.string(),
	topikId: z.string(),
	detail: z.string(),
	tipe: TipeSoalEnum,
	kesulitan: KesulitanEnum,
	audioFileId: z.string().optional(),
	audioPlayOnce: z.boolean().default(false),
	jawaban: z.array(JawabanSchema).default([]),
	pembahasan: z.string().default(""),
	createdAt: z.number(),
});
export type Soal = z.infer<typeof SoalSchema>;
/** Isi data umum staf; soal lengkap diambil per topik. */
export type SoalRingkas = Pick<Soal, "id" | "topikId" | "createdAt">;

// ---------------- Paket Ujian ----------------
export const TopicSetSchema = z.object({
	id: z.string(),
	topikId: z.string(),
	tipe: TipeSoalEnum.optional(),
	kesulitan: KesulitanEnum.optional(),
	jumlah: z.number().int().positive(),
	jumlahOpsi: z.number().int().positive().default(4),
	acakSoal: z.boolean().default(true),
	acakJawaban: z.boolean().default(true),
});
export type TopicSet = z.infer<typeof TopicSetSchema>;

export const UjianSchema = z.object({
	id: z.string(),
	nama: z.string(),
	status: StatusUjianEnum.default("draft"),
	deskripsi: z.string().default(""),
	durasiMenit: z.number().int().positive(),
	poinBenar: z.number().default(1),
	poinSalah: z.number().default(0),
	poinKosong: z.number().default(0),
	beginAt: z.number().optional(),
	endAt: z.number().optional(),
	tokenAktif: z.boolean().default(false),
	// ipRange: stored but NOT enforced (Issue #13, V1 hide-and-document). No UI
	// input exposes it today; real CIDR/IP enforcement is deferred to V2.
	ipRange: z.string().default(""),
	groupIds: z.array(z.string()).default([]),
	mataKuliahId: z.string().optional(),
	semesterId: z.string().optional(),
	penawaranId: z.string().optional(),
	topicSets: z.array(TopicSetSchema).default([]),
	showResult: z.boolean().default(true),
	showResultDetail: z.boolean().default(false),
	fullscreenWajib: z.boolean().default(true),
	maxPindahTab: z.number().int().nonnegative().default(3),
	blokirShortcut: z.boolean().default(true),
	mode: z.enum(["online", "offline"]).default("online"),
	allowCalculator: z.boolean().default(false),
	allowNilaiNormal: z.boolean().default(false),
	createdBy: z.string(),
	createdAt: z.number(),
});
export type Ujian = z.infer<typeof UjianSchema>;

/**
 * Narrow public projection of an exam for the anonymous landing-page schedule.
 * Never widen this with operational/scoring fields — the landing endpoint is
 * reachable without authentication.
 */
export interface PublicExamSchedule {
	id: string;
	nama: string;
	beginAt?: number;
	endAt?: number;
	durasiMenit: number;
	groupIds: string[];
}

export const TokenUjianSchema = z.object({
	id: z.string(),
	ujianId: z.string(),
	kode: z.string(),
	dipakaiOleh: z.string().optional(),
	dipakaiAt: z.number().optional(),
	expireAt: z.number().optional(),
});
export type TokenUjian = z.infer<typeof TokenUjianSchema>;

export const TokenClaimSchema = z.object({
	id: z.string(),
	ujianId: z.string(),
	pesertaId: z.string(),
	kode: z.string(),
	claimedAt: z.number(),
});
export type TokenClaim = z.infer<typeof TokenClaimSchema>;

/** Jam masuk sendiri untuk satu peserta, di luar jadwal umum ujian. */
export const WaktuKhususSchema = z.object({
	id: z.string(),
	ujianId: z.string(),
	pesertaId: z.string(),
	beginAt: z.number(),
	endAt: z.number(),
});
export type WaktuKhusus = z.infer<typeof WaktuKhususSchema>;

// ---------------- Sesi & Hasil ----------------
export const JawabanSesiSchema = z.object({
	soalId: z.string(),
	jawabanIds: z.array(z.string()).default([]),
	jawabanEssay: z.string().default(""),
	ragu: z.boolean().default(false),
	skor: z.number().optional(),
	catatanGrader: z.string().optional(),
});
export type JawabanSesi = z.infer<typeof JawabanSesiSchema>;

export const SesiUjianSchema = z.object({
	id: z.string(),
	ujianId: z.string(),
	pesertaId: z.string(),
	status: StatusSesiEnum,
	mulaiAt: z.number().optional(),
	selesaiAt: z.number().optional(),
	endsAt: z.number().optional(),
	tambahanMenit: z.number().int().default(0),
	soalIds: z.array(z.string()).default([]),
	soalSnapshot: z.array(SoalSchema).default([]),
	jawabanOrder: z.record(z.string(), z.array(z.string())).default({}),
	jawaban: z.array(JawabanSesiSchema).default([]),
	pelanggaran: z.number().default(0),
	skorTotal: z.number().optional(),
	maxSkor: z.number().optional(),
	gradedAt: z.number().optional(),
	gradedBy: z.string().optional(),
	createdAt: z.number(),
});
export type SesiUjian = z.infer<typeof SesiUjianSchema>;
/**
 * Ringkasan nilai dihitung server untuk peserta, yang tidak menerima kunci dan salinan soal.
 * Tidak disimpan di database.
 */
export type SesiSnapshot = SesiUjian & { jumlahBenar?: number; esaiBelumDinilai?: number };
/** Sesi pada data umum staf. Salinan soal dan jawaban terlalu besar untuk dikirim sekaligus. */
export type SesiRingkas = Omit<SesiUjian, "soalIds" | "soalSnapshot" | "jawabanOrder" | "jawaban"> & {
	jumlahEsai: number;
	esaiBelumDinilai: number;
};
/** Satu sesi lengkap untuk penilaian. */
export type SesiDetail = SesiRingkas & SesiUjian;
/** Bagian sesi yang dipakai analisis butir soal. */
export type SesiAnalisis = Pick<SesiUjian, "id" | "pesertaId" | "skorTotal" | "createdAt" | "soalSnapshot"> & {
	jawaban: Pick<JawabanSesi, "soalId" | "jawabanIds" | "skor">[];
	esaiBelumDinilai: number;
};

// ---------------- Config ----------------
// Nav keys for RBAC menu access
export const NAV_KEYS = [
	"dashboard",
	"users",
	"akademik",
	"peserta",
	"modul",
	"files",
	"ujian",
	"hasil",
	"evaluasi",
	"laporan",
	"leaderboard",
	"pengaturan",
	"tools",
	"panduan",
	"audit",
] as const;
export type NavKey = (typeof NAV_KEYS)[number];

export const ConfigSchema = z.object({
	appName: z.string().default("CBT-MAN"),
	appLogo: z.string().default(""),
	appDeskripsi: z.string().default("Aplikasi ujian berbasis komputer"),
	pesanLogin: z.string().default("Selamat datang di aplikasi ujian online"),
	// mobileLock / multiDevice: stored but NOT enforced (Issue #13, V1
	// hide-and-document). The settings UI shows these disabled with a "Belum
	// diberlakukan" badge so they cannot imply protection. Real device/session
	// enforcement is deferred to V2 (see deferred-work.md).
	mobileLock: z.boolean().default(false),
	multiDevice: z.boolean().default(false),
	// RBAC menu matrix per role -> array of nav keys allowed
	roleAccess: z.record(z.string(), z.array(z.string())).default({}),
	zonaWaktu: z.string().refine(zonaSah, "Zona waktu tidak dikenal. Pilih dari daftar.").default(ZONA_BAWAAN),
});
export type AppConfig = z.infer<typeof ConfigSchema>;
