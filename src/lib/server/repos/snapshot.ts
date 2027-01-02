/* eslint-disable @typescript-eslint/no-explicit-any */
import { prisma } from "@/lib/server/db/prisma";
import { DataError } from "@/lib/server/db/galat";
import { parseJson } from "@/lib/server/db/json";
import { participantSessionQuestions } from "@/lib/cbt/session-answers";
import { canRevealResult, canRevealScore } from "@/lib/cbt/state-machines";
import { requestedUjianScopeAllowed, resolveOperatorScopes } from "@/lib/cbt/ujian-scope";
import { isExamManagerRole, isOperatorRole, OPERATOR_SESSION_KEYS } from "@/lib/cbt/roles";
import { findReleasedExamIds } from "./result-release";
import { hitungEsaiBelumDinilai, hitungJawabanBenar } from "@/lib/cbt/scoring";
import type { SesiRingkas, TokenUjian } from "@/lib/cbt/types";
import { muatRingkasanSesi } from "./ringkasan-sesi";
import { 
	Snapshot, 
	SnapshotRows, 
	StaffRows,
	StaffSnapshot,
	UserRow, 
	publicUser, 
	mapSoal, 
	mapUjian, 
	mapToken, 
	mapSesi, mapPenawaran,
	mapWaktuKhusus,
	buildConfig 
} from "./mappers";

export async function loadSnapshotRows(): Promise<StaffRows> {
		const [
			users, unitAkademik, tahunAkademik, semester, mataKuliah,
			modul, topik, penawaran, soal,
			ujian, waktuKhusus, config
		] = await Promise.all([
			prisma.user.findMany({ include: { createdUjians: false } }),
			prisma.unitAkademik.findMany({ orderBy: { nama: "asc" } }),

			prisma.tahunAkademik.findMany({ orderBy: { nama: "asc" } }),
			prisma.semester.findMany({ orderBy: { nama: "asc" } }),
			prisma.mataKuliah.findMany({ orderBy: { nama: "asc" } }),
			prisma.modul.findMany({ orderBy: { nama: "asc" } }),
			prisma.topik.findMany({ orderBy: { nama: "asc" } }),
			prisma.penawaranMataKuliah.findMany({ orderBy: { createdAt: "asc" } }),
			prisma.soal.findMany({
				select: { id: true, topikId: true, createdAt: true },
				orderBy: { createdAt: "asc" },
			}),
			prisma.ujian.findMany({ orderBy: { createdAt: "asc" } }),
			prisma.waktuKhusus.findMany(),
			prisma.appConfig.findUnique({ where: { id: "app" } }),
		]);

	return { 
		users, 
		unitAkademik: unitAkademik as any,
		tahunAkademik, semester, 
		mataKuliah: mataKuliah.map(m => ({ ...m, unitId: m.unitId ?? undefined, semesterId: m.semesterId ?? undefined })),
		penawaran: penawaran.map(mapPenawaran),

		modul: modul.map(m => ({ ...m, mataKuliahId: m.mataKuliahId ?? undefined })), 
		topik: topik.map((item) => ({ ...item, mataKuliahId: item.mataKuliahId ?? undefined })), soal, ujian, waktuKhusus, config
	};
}

type IsiUjian = { token: TokenUjian[]; sesi: SesiRingkas[] };

/** Token dan sesi ujian tertentu, atau semuanya bila `ujianIds` tidak diisi. */
async function loadIsiUjian(ujianIds?: string[]): Promise<IsiUjian> {
	const [token, sesi] = await Promise.all([
		prisma.tokenUjian.findMany({ where: ujianIds && { ujianId: { in: ujianIds } }, orderBy: { kode: "asc" } }),
		muatRingkasanSesi(ujianIds),
	]);
	return { token: token.map(mapToken), sesi };
}

const mapSoalRingkas = (row: StaffRows["soal"][number]) => ({ ...row, createdAt: Number(row.createdAt) });

export function adminSnapshot(rows: StaffRows, isi: IsiUjian): StaffSnapshot {
	return {
		cakupan: "staf",
		...isi,
		users: rows.users.map(publicUser),
		unitAkademik: rows.unitAkademik as any,

		tahunAkademik: rows.tahunAkademik,
		semester: rows.semester,
		mataKuliah: rows.mataKuliah,
		penawaran: rows.penawaran,
		modul: rows.modul,
		topik: rows.topik.map((item) => ({ ...item, mataKuliahId: item.mataKuliahId ?? undefined })),
		soal: rows.soal.map(mapSoalRingkas),
		ujian: rows.ujian.map(mapUjian),
		waktuKhusus: rows.waktuKhusus.map(mapWaktuKhusus),
		config: buildConfig(rows.config),
	};
}

export async function operatorSnapshot(rows: StaffRows, caller: UserRow): Promise<StaffSnapshot> {
	const scope = resolveOperatorScopes(caller.allowedTopikIds, caller.mataKuliahIds);
	const unrestricted = scope.status === "unrestricted";
	// Invalid scope clears both sets — never apply one scope while the other is malformed.
	const allowedTopikIds = new Set(scope.status === "scoped" ? scope.topikIds : []);
	const allowedMataKuliahIds = new Set(scope.status === "scoped" ? scope.mataKuliahIds : []);
	const modulById = new Map(rows.modul.map((item) => [item.id, item]));
	const topik = unrestricted
		? rows.topik
		: rows.topik.filter((item) => {
			const modul = modulById.get(item.modulId);
			const mataKuliahId = item.mataKuliahId ?? modul?.mataKuliahId;
			return allowedTopikIds.has(item.id) || !!mataKuliahId && allowedMataKuliahIds.has(mataKuliahId);
		});
	const topikIds = new Set(topik.map((item) => item.id));
	const modulIds = new Set(topik.map((item) => item.modulId));
	const modul = unrestricted
		? rows.modul
		: rows.modul.filter((item) => modulIds.has(item.id)
			// Modul baru belum punya topik, tetapi pengelola mata kuliahnya harus tetap melihatnya.
			|| (!!item.mataKuliahId && allowedMataKuliahIds.has(item.mataKuliahId)));
	const soal = unrestricted
		? rows.soal
		: rows.soal.filter((item) => topikIds.has(item.topikId));
	const penawaranById = new Map(rows.penawaran.map((item) => [item.id, item]));
	const ujian = unrestricted
		? rows.ujian
		: rows.ujian.filter((item) => {
			const topicMatch = parseJson<{ topikId: string }[]>(item.topicSets, []).some((set) => topikIds.has(set.topikId));
			const penawaran = item.penawaranId ? penawaranById.get(item.penawaranId) : undefined;
			return topicMatch
				|| (!!item.mataKuliahId && allowedMataKuliahIds.has(item.mataKuliahId))
				|| (!!penawaran && allowedMataKuliahIds.has(penawaran.mataKuliahId));
		});
	// Token, sesi (yang memuat kunci jawaban), dan peserta memakai aturan yang sama dengan operatorCanTouchUjian:
	// satu topik yang cocok cukup untuk melihat ujiannya, tidak cukup untuk isinya.
	const ujianPenuh = ujian.filter((item) => {
		const topicSets = parseJson<{ topikId: string }[]>(item.topicSets, []);
		return requestedUjianScopeAllowed({
			unrestricted,
			topicsPresent: topicSets.length > 0,
			topicsAllowed: topicSets.every((set) => topikIds.has(set.topikId)),
			allowedMataKuliahIds,
			mataKuliahId: item.mataKuliahId ?? undefined,
			penawaranRequested: !!item.penawaranId,
			penawaranMataKuliahId: item.penawaranId ? penawaranById.get(item.penawaranId)?.mataKuliahId : undefined,
		});
	});
	const ujianIds = ujianPenuh.map((item) => item.id);
	const isi = await loadIsiUjian(ujianIds);
	const config = buildConfig(rows.config);
	// Tanpa satu pun menu yang menampilkan nilai, nilainya tidak ikut dikirim.
	const lihatNilai = OPERATOR_SESSION_KEYS.some((key) => config.roleAccess[caller.role]?.includes(key));
	const sesi = lihatNilai ? isi.sesi : isi.sesi.map((item) => ({ ...item, skorTotal: undefined, maxSkor: undefined }));
	const visibleUnitIds = new Set(

		ujianPenuh.flatMap((item) => parseJson<string[]>(item.groupIds, [])),
	);
	// Ujian kelas tidak memakai groupIds; pesertanya adalah anggota kelas mata kuliah itu.
	const visiblePesertaIds = new Set([
		...sesi.map((item) => item.pesertaId),
		...ujianPenuh.flatMap((item) => (item.penawaranId && penawaranById.get(item.penawaranId)?.pesertaIds) || []),
	]);
	const users = rows.users.filter((item) => {
		if (item.id === caller.id) return true;
		if (item.role !== "mahasiswa") return false;
		if (visiblePesertaIds.has(item.id)) return true;
		return item.unitId ? visibleUnitIds.has(item.unitId) : false;

	});

	return {
		cakupan: "staf",
		users: users.map(publicUser),
		unitAkademik: rows.unitAkademik as any,

		tahunAkademik: rows.tahunAkademik,
		semester: rows.semester,
		mataKuliah: unrestricted
			? rows.mataKuliah
			: rows.mataKuliah.filter((item) => allowedMataKuliahIds.has(item.id)),
		penawaran: unrestricted ? rows.penawaran : rows.penawaran.filter((item) => allowedMataKuliahIds.has(item.mataKuliahId)),
		modul,
		topik,
		soal: soal.map(mapSoalRingkas),
		ujian: ujian.map(mapUjian),
		// Kode token hanya untuk yang mengelolanya; penilai dan role tanpa menu Ujian tidak memerlukannya.
		token: isExamManagerRole(caller.role) && config.roleAccess[caller.role]?.includes("ujian") ? isi.token : [],
		sesi,
		waktuKhusus: rows.waktuKhusus.filter((item) => ujianIds.includes(item.ujianId)).map(mapWaktuKhusus),
		config,
	};
}

/** Exams among `ujian` whose scores and keys may open: nobody can work on them any more. */
export function releasedExamIds(
	ujian: readonly { id: string; endAt: bigint | null }[],
): Promise<Set<string>> {
	return findReleasedExamIds(prisma, ujian);
}

	export function pesertaSnapshot(rows: SnapshotRows, caller: UserRow, releasedIds: ReadonlySet<string>): Snapshot {
	const ownSesiUjianIds = new Set(
		rows.sesi.filter((item) => item.pesertaId === caller.id).map((item) => item.ujianId),
	);
	const ujian = rows.ujian.filter((item) => {
		const groupIds = parseJson<string[]>(item.groupIds, []);
		const offering = item.penawaranId ? rows.penawaran.find((value) => value.id === item.penawaranId) : undefined;
		return item.status === "published" && (ownSesiUjianIds.has(item.id) || !!offering?.pesertaIds.includes(caller.id) || (!!caller.unitId && groupIds.includes(caller.unitId)));
	});
	const ujianIds = new Set(ujian.map((item) => item.id));
	const sesi = rows.sesi.filter(
		(item) => item.pesertaId === caller.id && ujianIds.has(item.ujianId),
	);
	const mappedUjian = ujian.map(mapUjian).map((item) =>
		releasedIds.has(item.id) ? item : { ...item, showResult: false, showResultDetail: false });
	const mappedSesi = sesi.map(mapSesi);
	const ujianById = new Map(mappedUjian.map((item) => [item.id, item]));
	const bank = rows.soal.map(mapSoal);
	const bankById = new Map(bank.map((item) => [item.id, item]));
	const soal = participantSessionQuestions(mappedSesi, mappedUjian, bank);
	const sesiForParticipant = mappedSesi.map((mapped) => {
		const exam = ujianById.get(mapped.ujianId);
		const canShowScore = canRevealScore(mapped, exam);
		const canShowDetail = canRevealResult(mapped, exam);
		return {
			...mapped,
			soalSnapshot: [],
			jawaban: canShowDetail
				? mapped.jawaban
				: mapped.jawaban.map(({ skor: _skor, catatanGrader: _catatanGrader, ...answer }) => answer),
			skorTotal: canShowScore ? mapped.skorTotal : undefined,
			maxSkor: canShowScore ? mapped.maxSkor : undefined,
			jumlahBenar: canShowScore ? hitungJawabanBenar(mapped, (id) => bankById.get(id)) : undefined,
			esaiBelumDinilai: canShowScore ? hitungEsaiBelumDinilai(mapped, (id) => bankById.get(id)) : undefined,
			gradedAt: canShowScore ? mapped.gradedAt : undefined,
			gradedBy: undefined,
		};
	});
	return {
		users: [publicUser(caller)],
		unitAkademik: rows.unitAkademik as any,
		tahunAkademik: [],
		semester: [],
		mataKuliah: [],
		penawaran: [],
		modul: [],
		topik: [],
		soal,
		ujian: mappedUjian,
		// Token codes are secrets shared out-of-band by the proctor. A participant
		// may claim a code through the narrow claim action, but never receives the
		// exam's token inventory in the general snapshot.
		token: [],
		sesi: sesiForParticipant,
		waktuKhusus: rows.waktuKhusus
			.filter((item) => item.pesertaId === caller.id && ujianIds.has(item.ujianId))
			.map(mapWaktuKhusus),
		config: buildConfig(rows.config),
	};
}

export async function loadPesertaSnapshotRows(caller: UserRow): Promise<SnapshotRows> {
	const [publishedUjian, unitAkademik, sesiRows, waktuKhusus, config] = await Promise.all([
		prisma.ujian.findMany({
			where: { status: "published" },
			orderBy: { createdAt: "asc" },
		}),
		prisma.unitAkademik.findMany({ orderBy: { nama: "asc" } }),
		prisma.sesiUjian.findMany({
			where: { pesertaId: caller.id },
			orderBy: { createdAt: "asc" },
		}),
		prisma.waktuKhusus.findMany({ where: { pesertaId: caller.id } }),
		prisma.appConfig.findUnique({ where: { id: "app" } }),
	]);

	const penawaranIds = [
		...new Set(
			publishedUjian
				.map((item) => item.penawaranId)
				.filter((id): id is string => !!id),
		),
	];
	const penawaran = (
		penawaranIds.length
			? await prisma.penawaranMataKuliah.findMany({
					where: { id: { in: penawaranIds } },
					orderBy: { createdAt: "asc" },
				})
			: []
	).map(mapPenawaran);

	const ownSesiUjianIds = new Set(sesiRows.map((item) => item.ujianId));
	const ujian = publishedUjian.filter((item) => {
		const groupIds = parseJson<string[]>(item.groupIds, []);
		const offering = item.penawaranId
			? penawaran.find((value) => value.id === item.penawaranId)
			: undefined;
		return item.status === "published" && (ownSesiUjianIds.has(item.id) || !!offering?.pesertaIds.includes(caller.id) || (!!caller.unitId && groupIds.includes(caller.unitId)));
	});
	const ujianIds = new Set(ujian.map((item) => item.id));
	const sesi = sesiRows.filter((item) => ujianIds.has(item.ujianId));
	const soalIds = [...new Set(sesi.flatMap((item) => parseJson<string[]>(item.soalIds, [])))];
	const soal =
		soalIds.length === 0
			? []
			: await prisma.soal.findMany({
					where: { id: { in: soalIds } },
					include: { jawaban: true },
					orderBy: { createdAt: "asc" },
				});

	return {
		users: [caller],
		unitAkademik: unitAkademik as any,
		tahunAkademik: [],
		semester: [],
		mataKuliah: [],
		penawaran,
		modul: [],
		topik: [],
		soal,
		ujian,
		token: [],
		sesi,
		waktuKhusus,
		config,
	};
}

export async function buildSnapshotForUser(caller: UserRow): Promise<Snapshot | StaffSnapshot> {
	if (caller.role === "mahasiswa") {
		const own = await loadPesertaSnapshotRows(caller);
		return pesertaSnapshot(own, caller, await releasedExamIds(own.ujian));
	}
	const rows = await loadSnapshotRows();
	if (caller.role === "super_admin") return adminSnapshot(rows, await loadIsiUjian());
	if (isOperatorRole(caller.role)) return operatorSnapshot(rows, caller);
	throw new DataError("Forbidden");
}
