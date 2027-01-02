/* eslint-disable @typescript-eslint/no-explicit-any */
import { aturZona, ZONA_BAWAAN } from "./time";
import { useSyncExternalStore } from "react";
import { getCbtSnapshot, getPublicBootConfigServer } from "@/lib/server/snapshot/functions";
import { claimExamToken as claimExamTokenServer, mutateUjianServer, mutateTokenServer } from "@/lib/server/ujian/functions";
import { saveSettingsServer } from "@/lib/server/config/functions";
import { mutateUserServer } from "@/lib/server/users/functions";
import { mutateModulServer, mutateTopikServer, mutateSoalServer, importSoalServer } from "@/lib/server/modul/functions";
import { mutateSesiServer, createSesiServer, getParticipantSesiStateServer, saveParticipantSesiServer, deleteAllExamSessionsServer } from "@/lib/server/sesi/functions";
import { gradeEssayServer } from "@/lib/server/sesi/grading";
import { getTodaysExamsServer } from "@/lib/server/exams";
import { 
	mutateUnitAkademikServer, 
	mutateTahunAkademikServer, mutateSemesterServer, mutateMataKuliahServer 
} from "@/lib/server/akademik/functions";
import { mutatePenawaranMembershipServer } from "@/lib/server/akademik/functions";
import { getSesiDetailServer } from "@/lib/server/snapshot/detail";
import { toast } from "sonner";
import { ambilDetail } from "./detail";
import type { AnswerBackup } from "./answer-backup";
import { pesanGagal } from "./pesan-gagal";
import { uid } from "./storage";
import { participantQuestionId } from "./session-answers";
import { syncServerClock } from "./server-clock";
import { hitungEsaiBelumDinilai, soalSesi } from "./scoring";
import type {
	AppConfig,
	JawabanSesi,

	Modul,
	NavKey,
	SesiDetail,
	SesiRingkas,
	SesiSnapshot,
	SesiUjian,
	Soal,
	SoalRingkas,
	TokenUjian,
	Topik,
	Ujian,
	User,
	UnitAkademik,
	TahunAkademik,
	Semester,
	MataKuliah,
	PenawaranMataKuliah,
	PublicExamSchedule,
	WaktuKhusus,
} from "./types";

type Snapshot = Awaited<ReturnType<typeof getCbtSnapshot>>;
export type PublicBootConfig = Awaited<
	ReturnType<typeof getPublicBootConfigServer>
>;

type MutationResult = { ok: boolean; error?: string };
type EntityName =
	| "users"
	| "unitAkademik"
	| "tahunAkademik"
	| "semester"
	| "mataKuliah"
	| "penawaran"
	| "modul"
	| "topik"
	| "soal"
	| "ujian"
	| "token"
	| "sesi";

const DEFAULT_OPERATOR_NAV: NavKey[] = [
	"dashboard",
	"peserta",
	"modul",
	"files",
	"ujian",
	"hasil",
	"evaluasi",
	"laporan",
	"leaderboard",
];

const cache = {
	users: [] as User[],
	unitAkademik: [] as UnitAkademik[],
	tahunAkademik: [] as TahunAkademik[],
	semester: [] as Semester[],
	mataKuliah: [] as MataKuliah[],
	penawaran: [] as PenawaranMataKuliah[],
	modul: [] as Modul[],
	topik: [] as Topik[],
	soal: [] as SoalRingkas[],
	ujian: [] as Ujian[],
	token: [] as TokenUjian[],
	sesi: [] as SesiRingkas[],
	/** Milik peserta yang masuk, lengkap dengan soal dan jawabannya sendiri. */
	soalPeserta: [] as Soal[],
	sesiPeserta: [] as SesiSnapshot[],
	waktuKhusus: [] as WaktuKhusus[],
	config: {
		appName: "CBT-MAN",
		appLogo: "",
		appDeskripsi: "Aplikasi ujian berbasis komputer",
		pesanLogin: "Selamat datang di aplikasi ujian online",
		mobileLock: false,
		multiDevice: false,
		zonaWaktu: ZONA_BAWAAN,
		roleAccess: {
			admin_prodi: DEFAULT_OPERATOR_NAV,
			evaluator: [
				"dashboard",
				"hasil",
				"evaluasi",
				"laporan",
				"leaderboard",
			],
		},
	} as AppConfig,
};

let loadedAt = 0;
let loadPromise: Promise<void> | null = null;
let loadFailed = false;
const loadListeners = new Set<() => void>();

function setLoadFailed(value: boolean) {
	loadFailed = value;
	loadListeners.forEach((listener) => listener());
}

/** Pemuatan terakhir gagal, jadi data yang tampil bisa berbeda dari server. */
export function useLoadFailed(): boolean {
	return useSyncExternalStore(
		(listener) => {
			loadListeners.add(listener);
			return () => loadListeners.delete(listener);
		},
		() => loadFailed,
	);
}

/** Naik setiap isi cache berubah, baik oleh pemuatan maupun oleh tindakan di tab ini. */
let versiData = 0;
const dataListeners = new Set<() => void>();

function dataBerubah(): void {
	versiData += 1;
	dataListeners.forEach((listener) => listener());
}

/** Halaman yang membaca repo ikut tampil ulang saat datanya berubah; isian formulirnya tetap. */
export function useDataPanel(): void {
	useSyncExternalStore(
		(listener) => {
			dataListeners.add(listener);
			return () => dataListeners.delete(listener);
		},
		() => versiData,
	);
}

export function invalidateReposCache(): void {
	loadPromise = null;
	// Penyegaran yang sedang berjalan memuat keadaan sebelum ini, jadi hasilnya tidak dipakai.
	versiData += 1;
}

function applySnapshot(snapshot: Snapshot) {
	syncServerClock(snapshot.serverNow);
	cache.users = snapshot.users;
	cache.unitAkademik = snapshot.unitAkademik;
	cache.tahunAkademik = snapshot.tahunAkademik;
	cache.semester = snapshot.semester;
	cache.mataKuliah = snapshot.mataKuliah;
	cache.penawaran = snapshot.penawaran;
	cache.modul = snapshot.modul;
	cache.topik = snapshot.topik;
	if ("cakupan" in snapshot) {
		cache.soal = snapshot.soal;
		cache.sesi = snapshot.sesi;
	} else {
		cache.soalPeserta = snapshot.soal;
		cache.sesiPeserta = snapshot.sesi;
	}
	cache.ujian = snapshot.ujian;
	cache.token = snapshot.token;
	cache.waktuKhusus = snapshot.waktuKhusus;
	cache.config = snapshot.config;
	aturZona(snapshot.config.zonaWaktu);
	loadedAt = performance.now();
	dataUsang = false;
	dataBerubah();
}

export async function hydrateRepos(): Promise<void> {
	if (!loadPromise) {
		loadPromise = getCbtSnapshot()
			.then((snapshot) => {
				applySnapshot(snapshot);
				setLoadFailed(false);
			})
			.catch((error) => {
				loadPromise = null;
				setLoadFailed(true);
				throw error;
			});
	}

	await loadPromise;
}

/** Data staf memuat semua ujian dan sesi, jadi paling sering diambil ulang sekali dalam rentang ini. */
const UMUR_DATA_STAF_MS = 30_000;
let dataUsang = false;
let menyimpan = 0;
let penyegaran: Promise<void> | null = null;

/** Panggil setelah perubahan lewat fungsi server yang tidak ikut mengubah cache. */
export function tandaiDataUsang(): void {
	dataUsang = true;
	versiData += 1;
}

/** Selama perubahan masih dikirim, data dari server bisa belum memuatnya. */
function selamaMenyimpan<T>(request: Promise<T>): Promise<T> {
	menyimpan += 1;
	return request.finally(() => {
		menyimpan -= 1;
	});
}

/**
 * Perbarui data staf bila sudah lama atau ditandai usang. Data yang tampil tidak dikosongkan dan tetap
 * dipakai bila gagal; hasilnya dibuang bila sementara itu ada perubahan di tab ini.
 */
export function segarkanDataStaf(paksa = false): Promise<void> {
	if (penyegaran) return penyegaran;
	const perlu = paksa || dataUsang || performance.now() - loadedAt > UMUR_DATA_STAF_MS;
	if (loadedAt === 0 || menyimpan > 0 || !perlu) return Promise.resolve();
	const awal = versiData;
	penyegaran = getCbtSnapshot({ signal: requestTimeout() })
		.then((snapshot) => {
			if (versiData !== awal) return;
			applySnapshot(snapshot);
			setLoadFailed(false);
		})
		.catch((error) => {
			console.error("Data panel gagal diperbarui", error);
			if (versiData === awal) setLoadFailed(true);
		})
		.finally(() => {
			penyegaran = null;
		});
	return penyegaran;
}

/** Nilai terbuka karena waktu berlalu, bukan karena tindakan peserta, jadi data lama harus diambil ulang. */
export async function refreshRepos(): Promise<void> {
	if (performance.now() - loadedAt > 5_000) invalidateReposCache();
	// Saat koneksi putus, data yang sudah ada tetap ditampilkan.
	await hydrateRepos().catch(() => undefined);
}

export async function loadPublicBootConfig(): Promise<PublicBootConfig> {
	return getPublicBootConfigServer();
}

export interface TodaysExams {
	online: PublicExamSchedule[];
	offline: PublicExamSchedule[];
}

export async function getTodaysExams(): Promise<TodaysExams> {
	const result = await getTodaysExamsServer();
	if (!result.ok) return { online: [], offline: [] };
	return { online: result.online, offline: result.offline };
}

export async function claimExamToken(
	ujianId: string,
	kode: string,
): Promise<{ ok: true; token: TokenUjian } | { ok: false; error: string }> {
	const result = await claimExamTokenServer({ data: { ujianId, kode } });
	if (!result.ok) {
		return { ok: false, error: result.error ?? "Unknown error" };
	}
	const next = cache.token.slice();
	upsertArrayItem(next, result.token);
	cache.token = next;
	return { ok: true, token: result.token };
}

export async function createExamSession(
	ujianId: string,
): Promise<{ ok: true; sesiId: string } | { ok: false; error: string }> {
	const result = await createSesiServer({ data: { ujianId } });
	if (!result.ok) {
		return { ok: false, error: result.error ?? "Gagal membuat sesi ujian" };
	}
	return { ok: true, sesiId: result.sesiId };
}

export async function deleteAllExamSessions(
	ujianId: string,
): Promise<MutationResult> {
	const result = await deleteAllExamSessionsServer({ data: { ujianId } });
	if (result.ok) {
		cache.sesi = cache.sesi.filter((s) => s.ujianId !== ujianId);
		cache.token = cache.token.map((t) =>
			t.ujianId === ujianId ? { ...t, dipakaiOleh: undefined, dipakaiAt: undefined } : t,
		);
		dataBerubah();
	}
	return result;
}

export async function getParticipantSessionState(sesiId: string) {
	const result = await getParticipantSesiStateServer({ data: { sesiId }, signal: requestTimeout() });
	if (result.ok) syncServerClock(result.serverNow);
	return result;
}

/** Jaringan yang putus dapat membuat request menggantung bermenit-menit dan menahan percobaan berikutnya. */
function requestTimeout(): AbortSignal {
	return AbortSignal.timeout(15_000);
}

export type ParticipantSaveResult = {
	ok: boolean;
	/** Server menyatakan sesi sudah ditutup; hanya saat itu jawaban di layar boleh diganti. */
	closed?: boolean;
	/** Pengawas menghapus pengerjaan ini. */
	dihapus?: boolean;
	/** Belum dikumpulkan: ada soal yang di server sudah diubah layar lain. */
	bentrok?: boolean;
	/** Semua jawaban yang kini ada di server. */
	tersimpan?: JawabanSesi[];
	/** Alasan dari server. Kosong bila server tidak terjangkau. */
	error?: string;
	/** Batas waktu menurut server, dikirim saat pengumpulan otomatis datang terlalu awal. */
	endsAt?: number;
};

/** Nomor urut kiriman dari halaman ini; server mengabaikan yang lebih lama. */
const layarId = uid("ly_");
let urutanKiriman = 0;

let participantSessionPending: Promise<unknown> = Promise.resolve();

const isiJawaban = ({ soalId, jawabanIds, jawabanEssay, ragu }: JawabanSesi) => ({ soalId, jawabanIds, jawabanEssay, ragu });

export function saveParticipantSession(
	sesi: SesiUjian,
	/** Hanya soal yang diubah di layar ini. */
	perubahan: AnswerBackup[],
	submit = false,
	timeUp = false,
): Promise<ParticipantSaveResult> {
	const request = async (): Promise<ParticipantSaveResult> => {
		try {
			const result = await saveParticipantSesiServer({
				data: {
					sesiId: sesi.id,
					action: submit ? "submit" : "save",
					timeUp,
					layar: { id: layarId, urutan: ++urutanKiriman },
					jawaban: perubahan.map(({ dasar, ...item }) => ({ ...isiJawaban(item), dasar: dasar.map(isiJawaban) })),
				},
				signal: requestTimeout(),
			});
			if (result.ok) {
				// Cache hanya memuat jawaban yang sudah diterima server.
				const next = cache.sesiPeserta.slice();
				upsertArrayItem(next, { ...sesi, jawaban: result.tersimpan, ...(submit && { status: "selesai" as const }) });
				cache.sesiPeserta = next;
			} else if ("serverNow" in result && result.serverNow !== undefined) {
				syncServerClock(result.serverNow);
			}
			return result;
		} catch (error) {
			console.error("Jawaban belum terkirim", error);
			return { ok: false };
		}
	};

	const pending = participantSessionPending.then(request);
	participantSessionPending = pending;
	return pending;
}

function upsertArrayItem<T extends { id: string }>(list: T[], item: T) {
	const idx = list.findIndex((entry) => entry.id === item.id);
	if (idx >= 0) list[idx] = item;
	else list.push(item);
}

function notifyMutationFailure(entity: string, error: string): void {
	toast.error(`Gagal menyimpan ${entity}: ${error}`);
	invalidateReposCache();
	void hydrateRepos().catch(() => undefined);
}

/** Tanpa data dari server, isi halaman hanyalah nilai bawaan dan tidak boleh menimpa yang tersimpan. */
function rejectUnloaded(entity: string): MutationResult | null {
	if (loadedAt > 0) return null;
	const error = "Data belum dimuat dari server. Muat ulang halaman lalu coba lagi.";
	toast.error(`Gagal menyimpan ${entity}: ${error}`);
	return { ok: false, error };
}

function runEntityMutation(
	entity: EntityName,
	action: "upsert" | "remove" | "bulkSet",
	payload: unknown,
): Promise<MutationResult> {
	const unloaded = rejectUnloaded(entity);
	if (unloaded) return Promise.resolve(unloaded);
	let mutationPromise: Promise<{ ok: boolean; error?: string }>;
	
	switch (entity) {
		case "users": mutationPromise = mutateUserServer({ data: { action, payload: payload as never } }); break;

		case "modul": mutationPromise = mutateModulServer({ data: { action, payload: payload as never } }); break;
		case "topik": mutationPromise = mutateTopikServer({ data: { action, payload: payload as never } }); break;
		case "soal": mutationPromise = mutateSoalServer({ data: { action, payload: payload as never } }); break;
		case "ujian": mutationPromise = mutateUjianServer({ data: { action, payload: payload as never } }); break;
		case "token": mutationPromise = mutateTokenServer({ data: { action, payload: payload as never } }); break;
		case "sesi": mutationPromise = mutateSesiServer({ data: { action: action as "remove", payload: payload as never } }); break;
		case "unitAkademik": mutationPromise = mutateUnitAkademikServer({ data: { action: action as any, payload } }); break;
		case "tahunAkademik": mutationPromise = mutateTahunAkademikServer({ data: { action: action as any, payload } }); break;
		case "semester": mutationPromise = mutateSemesterServer({ data: { action: action as any, payload } }); break;
		case "mataKuliah": mutationPromise = mutateMataKuliahServer({ data: { action: action as any, payload } }); break;
		case "penawaran": mutationPromise = Promise.resolve({ ok: false, error: "Gunakan updateMembership untuk penawaran." }); break;
		default: mutationPromise = Promise.resolve({ ok: false, error: "Unknown entity" });
	}

	return mutationPromise
		.then((result) => {
			if (!result.ok) notifyMutationFailure(entity, result.error ?? "Unknown error");
			return result;
		})
		.catch((error) => {
			const message = pesanGagal(error);
			notifyMutationFailure(entity, message);
			return { ok: false, error: message };
		});
}

/** `W` adalah bentuk lengkap yang wajib dikirim saat menyimpan, bila daftarnya hanya ringkasan. */
function createRepo<T extends { id: string }, W extends T = T>(
	entity: EntityName,
	getList: () => T[],
	simpanList: (items: T[]) => void,
) {
	const setList = (items: T[]) => {
		simpanList(items);
		dataBerubah();
	};
	let pending: Promise<MutationResult> | null = null;
	let antre = 0;

	function enqueue(
		action: "upsert" | "remove" | "bulkSet",
		payload: unknown,
	): void {
		// Dari perubahan yang antre bersama, `flush` melaporkan kegagalan pertama, bukan hasil terakhir.
		const antrean = antre > 0 ? pending : null;
		antre++;
		pending = selamaMenyimpan(Promise.resolve(antrean).then(async (sebelumnya) => {
			const hasil = await runEntityMutation(entity, action, payload);
			antre--;
			return sebelumnya && !sebelumnya.ok ? sebelumnya : hasil;
		}));
	}

	return {
		all(): T[] {
			return getList().slice();
		},
		byId(id: string): T | undefined {
			return getList().find((item) => item.id === id);
		},
		upsert(item: W): W {
			const next = getList().slice();
			upsertArrayItem(next, item);
			setList(next);
			enqueue("upsert", item);
			return item;
		},
		remove(id: string): void {
			setList(getList().filter((item) => item.id !== id));
			enqueue("remove", { id });
		},
		/** Hanya dari cache, untuk baris yang sudah dihapus server; `remove` akan menghapusnya dua kali. */
		forget(id: string): void {
			setList(getList().filter((item) => item.id !== id));
		},
		bulkSet(items: W[]): void {
			setList(items.slice());
			enqueue("bulkSet", items);
		},
		async flush(): Promise<MutationResult> {
			const current = pending;
			if (!current) return { ok: true };
			const result = await current;
			if (pending === current) pending = null;
			return result;
		},
	};
}

export const usersRepo = createRepo(
	"users",
	() => cache.users,
	(items) => {
		cache.users = items;
	},
);

export const unitAkademikRepo = createRepo(
	"unitAkademik",
	() => cache.unitAkademik,
	(items) => {
		cache.unitAkademik = items;
	},
);

export const tahunAkademikRepo = createRepo(
	"tahunAkademik",
	() => cache.tahunAkademik,
	(items) => {
		cache.tahunAkademik = items;
	},
);

export const semesterRepo = createRepo(
	"semester",
	() => cache.semester,
	(items) => {
		cache.semester = items;
	},
);

export const mataKuliahRepo = createRepo(
	"mataKuliah",
	() => cache.mataKuliah,
	(items) => {
		cache.mataKuliah = items;
	},
);

export const modulRepo = createRepo(
	"modul",
	() => cache.modul,
	(items) => {
		cache.modul = items;
	},
);

export const topikRepo = createRepo(
	"topik",
	() => cache.topik,
	(items) => {
		cache.topik = items;
	},
);

/** Untuk staf: daftar soal tanpa isinya. Isi lengkap diambil dengan `muatSoalTopik`. */
export const soalRepo = createRepo<SoalRingkas, Soal>(
	"soal",
	() => cache.soal,
	(items) => {
		cache.soal = items;
	},
);

/** Simpan hasil impor sekaligus; lihat `importSoalServer`. Daftar di halaman ini diambil ulang bila berhasil. */
export async function imporSoal(data: Parameters<typeof importSoalServer>[0]["data"]): Promise<MutationResult> {
	const hasil = await importSoalServer({ data });
	if (hasil.ok) {
		invalidateReposCache();
		await hydrateRepos().catch(() => undefined);
	}
	return hasil;
}

export function soalBySessionId(sessionId: string, soalId: string): Soal | undefined {
	const id = participantQuestionId(sessionId, soalId);
	return cache.soalPeserta.find((item) => item.id === id);
}

export const ujianRepo = createRepo(
	"ujian",
	() => cache.ujian,
	(items) => {
		cache.ujian = items;
	},
);

let penawaranMembershipPending: Promise<MutationResult> = Promise.resolve({ ok: true });

export const penawaranRepo = {
	all: () => cache.penawaran.map((item) => ({ ...item, pengampuIds: [...item.pengampuIds], pesertaIds: [...item.pesertaIds] })),
	byId: (id: string) => {
		const item = cache.penawaran.find((value) => value.id === id);
		return item ? { ...item, pengampuIds: [...item.pengampuIds], pesertaIds: [...item.pesertaIds] } : undefined;
	},
	/** `dilihat` adalah kelas saat formulir dibuka; cache bisa sudah diperbarui sejak itu. */
	updateMembership(item: PenawaranMataKuliah, dilihat?: PenawaranMataKuliah): Promise<MutationResult> {
		const previous = dilihat ?? cache.penawaran.find((value) => value.id === item.id);
		if (!previous) {
			const error = "Kelas mata kuliah tidak ditemukan.";
			notifyMutationFailure("penawaran", error);
			return Promise.resolve({ ok: false, error });
		}
		const expectedPengampuIds = [...previous.pengampuIds];
		const expectedPesertaIds = [...previous.pesertaIds];
		upsertArrayItem(cache.penawaran, item);
		dataBerubah();
		const request = () => mutatePenawaranMembershipServer({
			data: {
				id: item.id,
				expectedPengampuIds,
				expectedPesertaIds,
				pengampuIds: item.pengampuIds,
				pesertaIds: item.pesertaIds,
			},
		}).then((result) => {
			if (!result.ok) {
				notifyMutationFailure("penawaran", result.error ?? "Unknown error");
				return result;
			}
			const current = cache.penawaran.find((value) => value.id === item.id);
			if (current && JSON.stringify(current.pengampuIds) === JSON.stringify(item.pengampuIds)
				&& JSON.stringify(current.pesertaIds) === JSON.stringify(item.pesertaIds)) {
				upsertArrayItem(cache.penawaran, result.penawaran);
				dataBerubah();
			}
			return result;
		}).catch((error) => {
			const message = pesanGagal(error);
			notifyMutationFailure("penawaran", message);
			return { ok: false as const, error: message };
		});
		penawaranMembershipPending = selamaMenyimpan(penawaranMembershipPending.then(request, request));
		return penawaranMembershipPending;
	},
};

export const tokenRepo = createRepo(
	"token",
	() => cache.token,
	(items) => {
		cache.token = items;
	},
);

// Untuk staf: ringkasan sesi. Hanya dapat dibaca atau dihapus lewat repo; nilai diubah per esai dengan gradeEssay.
const { all, byId, remove, flush } = createRepo(
	"sesi",
	() => cache.sesi,
	(items) => {
		cache.sesi = items;
	},
);
export const sesiRepo = { all, byId, remove, flush };

/** Sesi milik peserta yang sedang masuk. */
export const sesiPesertaRepo = {
	all: (): SesiSnapshot[] => cache.sesiPeserta.slice(),
};

/** Hanya dibaca; diubah server lewat beriWaktuKhususServer. */
export function waktuKhususPeserta(ujianId: string, pesertaId: string): WaktuKhusus | undefined {
	return cache.waktuKhusus.find((item) => item.ujianId === ujianId && item.pesertaId === pesertaId);
}


const sesiDetail = new Map<string, SesiDetail>();

/** Soal, jawaban, dan nilai satu sesi, selalu diambil baru dari server. */
export async function muatSesiDetail(sesiId: string): Promise<SesiDetail> {
	const { sesi } = await ambilDetail(getSesiDetailServer({ data: { sesiId } }));
	sesiDetail.set(sesiId, sesi);
	return sesi;
}

/** Sesi yang sudah dimuat `muatSesiDetail`, termasuk nilai yang baru disimpan. */
export const sesiDetailById = (sesiId: string) => sesiDetail.get(sesiId);

// Server mengisi salinan soal sesi lama dari bank, jadi di sini bank tidak diperlukan.
export const soalUntukSesi = (sesi: Pick<SesiUjian, "soalSnapshot">) => soalSesi(sesi, () => undefined);

export const esaiBelumDinilai = (sesi: Pick<SesiRingkas, "esaiBelumDinilai">) => sesi.esaiBelumDinilai;

type GradeEssayInput = Parameters<typeof gradeEssayServer>[0]["data"];

type GradeEssayResult = { ok: true } | { ok: false; conflict: boolean; error: string };

let antreanNilai: Promise<unknown> = Promise.resolve();

/** Dikirim satu per satu: jawaban server yang datang terlambat tidak boleh menimpa nilai yang lebih baru. */
export function gradeEssay(data: GradeEssayInput): Promise<GradeEssayResult> {
	const hasil = antreanNilai.then(() => kirimNilai(data));
	antreanNilai = hasil;
	return hasil;
}

/** Simpan satu nilai esai. Cache hanya mengikuti keadaan yang dinyatakan server. */
async function kirimNilai(data: GradeEssayInput): Promise<GradeEssayResult> {
	try {
		const result = await gradeEssayServer({ data });
		if (result.sesi) {
			const { nilai, ...total } = result.sesi;
			const nilaiBySoal = new Map(nilai.map((item) => [item.soalId, item]));
			const detail = sesiDetail.get(data.sesiId);
			if (detail) {
				const jawaban = detail.jawaban.map((j) => ({
					...j,
					skor: nilaiBySoal.get(j.soalId)?.skor,
					catatanGrader: nilaiBySoal.get(j.soalId)?.catatanGrader,
				}));
				const belum = hitungEsaiBelumDinilai({ ...detail, jawaban }, () => undefined);
				sesiDetail.set(data.sesiId, { ...detail, ...total, jawaban, esaiBelumDinilai: belum });
				cache.sesi = cache.sesi.map((item) =>
					item.id === data.sesiId ? { ...item, ...total, esaiBelumDinilai: belum } : item,
				);
				dataBerubah();
			}
		}
		return result.ok
			? { ok: true }
			: { ok: false, conflict: !!result.sesi, error: result.error };
	} catch {
		return { ok: false, conflict: false, error: "Nilai belum tersimpan. Periksa koneksi lalu coba lagi." };
	}
}

let configPending: Promise<MutationResult> | null = null;

/** Hak akses role disimpan terpisah; salinan di halaman ini bisa sudah usang. */
type AppSettings = Omit<AppConfig, "roleAccess">;

function runConfigMutation(cfg: AppSettings): Promise<MutationResult> {
	const unloaded = rejectUnloaded("config");
	if (unloaded) return Promise.resolve(unloaded);
	return saveSettingsServer({ data: cfg })
		.then((result) => {
			if (!result.ok) notifyMutationFailure("config", result.error);
			return result;
		})
		.catch((error) => {
			const message = pesanGagal(error);
			notifyMutationFailure("config", message);
			return { ok: false, error: message };
		});
}

export const configRepo = {
	get(): AppConfig {
		return cache.config;
	},
	set(cfg: AppSettings): void {
		cache.config = { ...cache.config, ...cfg };
		aturZona(cache.config.zonaWaktu);
		dataBerubah();
		configPending = selamaMenyimpan(
			Promise.resolve(configPending).then(() => runConfigMutation(cfg)),
		);
	},
	async flush(): Promise<MutationResult> {
		const current = configPending;
		if (!current) return { ok: true };
		const result = await current;
		if (configPending === current) configPending = null;
		return result;
	},
};
