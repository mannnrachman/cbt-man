// Ekspor dan pemulihan seluruh data. Keduanya mengalir, jadi tidak terikat batas 32 MiB
// pada serializer server function; pintu masuknya hanya route `/api/backup`.
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
	BACKUP_TAIL,
	BackupFormatError,
	readBackup,
	type BackupConfig,
	type BackupItem,
	type BackupSection,
} from "@/lib/cbt/backup-format";
import { sanitizeHtml, sanitizeSoal } from "@/lib/cbt/sanitize";
import { prisma } from "../db/prisma";
import { writeAuditLog } from "../db/audit";
import { parseJson, stringifyJson, toBigInt } from "../db/json";
import {
	finalizeFileRestore,
	listFilesForBackup,
	promoteFileRestore,
	readFileForBackup,
	rollbackFileRestore,
	stageFileRestore,
	withFileOperationLock,
} from "../files/functions";
import { buildConfig, mapPenawaran, mapSesi, mapSoal, mapToken, mapUjian, mapUser, mapWaktuKhusus, type UserRow } from "../repos/mappers";

type Caller = Pick<UserRow, "id" | "role">;

const PAGE_SIZE = 50;
const INSERT_SIZE = 200;
const CHUNK_CHARS = 256 * 1024;

// Current and historical hashPassword use 100,000 iterations; accept lower legacy counts without unbounded verification work.
const credentialSchema = z.string().regex(/^pbkdf2\$[1-9][0-9]*\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/)
	.refine((value) => Number.isSafeInteger(Number(value.split("$")[1])) && Number(value.split("$")[1]) <= 100_000);

// Satu transaksi, supaya tabel yang saling menunjuk berasal dari saat yang sama.
// Isi sesi, soal beku, dan audit log diambil bertahap karena ukurannya tidak terbatas.
async function loadRows() {
	const [tahunAkademik, semester, unitAkademik, users, mataKuliah, penawaran, modul, topik, soal, ujian, token, tokenClaims, waktuKhusus, sesi, config] =
		await prisma.$transaction([
			prisma.tahunAkademik.findMany(),
			prisma.semester.findMany(),
			prisma.unitAkademik.findMany(),
			prisma.user.findMany(),
			prisma.mataKuliah.findMany(),
			prisma.penawaranMataKuliah.findMany(),
			prisma.modul.findMany(),
			prisma.topik.findMany(),
			prisma.soal.findMany({ include: { jawaban: true } }),
			prisma.ujian.findMany(),
			prisma.tokenUjian.findMany(),
			prisma.tokenClaim.findMany(),
			prisma.waktuKhusus.findMany(),
			prisma.sesiUjian.findMany({ select: { id: true } }),
			prisma.appConfig.findUnique({ where: { id: "app" } }),
		]);
	return {
		tahunAkademik, semester, unitAkademik, mataKuliah, modul, topik,
		users: users.map(mapUser),
		penawaran: penawaran.map(mapPenawaran),
		soal: soal.map(mapSoal),
		ujian: ujian.map(mapUjian),
		token: token.map(mapToken),
		tokenClaims: tokenClaims.map((item) => ({ ...item, claimedAt: Number(item.claimedAt) })),
		waktuKhusus: waktuKhusus.map(mapWaktuKhusus),
		sesiIds: sesi.map((item) => item.id),
		config: buildConfig(config),
	};
}

async function* sesiRows(ids: string[]) {
	for (let i = 0; i < ids.length; i += PAGE_SIZE) {
		const rows = await prisma.sesiUjian.findMany({ where: { id: { in: ids.slice(i, i + PAGE_SIZE) } } });
		yield* rows.map(mapSesi);
	}
}

async function* ujianRows(ujian: ReturnType<typeof mapUjian>[]) {
	for (const item of ujian) {
		const row = await prisma.ujian.findUnique({ where: { id: item.id }, select: { soalBeku: true } });
		yield { ...item, soalBeku: parseJson(row?.soalBeku, undefined) };
	}
}

async function* auditRows() {
	let after: string | undefined;
	for (;;) {
		const rows = await prisma.auditLog.findMany({
			orderBy: { id: "asc" },
			take: INSERT_SIZE,
			...(after ? { cursor: { id: after }, skip: 1 } : {}),
		});
		if (rows.length === 0) return;
		yield* rows.map((row) => ({ ...row, createdAt: row.createdAt.getTime() }));
		after = rows[rows.length - 1].id;
	}
}

type ExportRows = Awaited<ReturnType<typeof loadRows>>;
type ExportFiles = Awaited<ReturnType<typeof listFilesForBackup>>["files"];

async function* backupJson(rows: ExportRows, files: ExportFiles): AsyncGenerator<string> {
	const { sesiIds, config, ...tables } = rows;
	yield `{"app":"cbtman","version":1,"exportedAt":${Date.now()},"config":${JSON.stringify(config)}`;
	const sections: Record<string, Iterable<unknown> | AsyncIterable<unknown>> = {
		...tables,
		ujian: ujianRows(rows.ujian),
		sesi: sesiRows(sesiIds),
		auditLog: auditRows(),
		files: (async function* () {
			for (const file of files) yield await readFileForBackup(file);
		})(),
	};
	for (const [key, items] of Object.entries(sections)) {
		yield `,"${key}":[`;
		let separator = "";
		for await (const item of items) {
			yield separator + JSON.stringify(item);
			separator = ",";
		}
		yield "]";
	}
	yield BACKUP_TAIL;
}

async function* encoded(source: AsyncIterable<string>): AsyncGenerator<Uint8Array> {
	const encoder = new TextEncoder();
	let pending = "";
	for await (const text of source) {
		pending += text;
		if (pending.length < CHUNK_CHARS) continue;
		yield encoder.encode(pending);
		pending = "";
	}
	yield encoder.encode(pending);
}

export async function exportBackup(caller: Caller) {
	const [rows, { files, missing }] = await Promise.all([loadRows(), listFilesForBackup()]);
	const audit = await writeAuditLog({
		userId: caller.id,
		userRole: caller.role,
		action: "backup.export",
		entity: "backup",
		details: JSON.stringify({
			users: rows.users.length, soal: rows.soal.length, ujian: rows.ujian.length,
			sesi: rows.sesiIds.length, files: files.length, missingFiles: missing,
		}),
	});
	if (!audit.ok) throw new Error(audit.error);
	const chunks = encoded(backupJson(rows, files));
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const { done, value } = await chunks.next();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		async cancel() {
			await chunks.return(undefined);
		},
	});
	return { stream, missingFiles: missing };
}

type RestoreRows = { [S in Exclude<BackupSection, "files">]: BackupItem<S>[] };

/** Prisma tidak menunda foreign key, jadi induk harus masuk sebelum anaknya. */
function parentsFirst(units: RestoreRows["unitAkademik"]): RestoreRows["unitAkademik"] {
	const byId = new Map(units.map((unit) => [unit.id, unit]));
	const sorted = new Set<RestoreRows["unitAkademik"][number]>();
	const visit = (unit: RestoreRows["unitAkademik"][number], path: Set<string>) => {
		if (sorted.has(unit) || path.has(unit.id)) return;
		const parent = unit.parentId ? byId.get(unit.parentId) : undefined;
		if (parent) visit(parent, new Set(path).add(unit.id));
		sorted.add(unit);
	};
	for (const unit of units) visit(unit, new Set());
	return [...sorted];
}

async function inBatches<T>(items: T[], insert: (batch: T[]) => Promise<unknown>): Promise<void> {
	for (let i = 0; i < items.length; i += INSERT_SIZE) await insert(items.slice(i, i + INSERT_SIZE));
}

/** Semua data ujian dan akademik. Pengguna dan audit log diurus oleh pemanggil. */
export async function deleteExamData(tx: Prisma.TransactionClient): Promise<void> {
	await tx.jawaban.deleteMany();
	await tx.sesiUjian.deleteMany();
	await tx.tokenClaim.deleteMany();
	await tx.waktuKhusus.deleteMany();
	await tx.tokenUjian.deleteMany();
	await tx.soal.deleteMany();
	await tx.ujian.deleteMany();
	await tx.topik.deleteMany();
	await tx.modul.deleteMany();
	await tx.penawaranMataKuliah.deleteMany();
	await tx.mataKuliah.deleteMany();
}

async function replaceData(
	tx: Prisma.TransactionClient,
	rows: RestoreRows,
	config: BackupConfig,
	hasCalendar: boolean,
	hasClaims: boolean,
): Promise<number> {
	await deleteExamData(tx);
	await tx.user.deleteMany();
	await tx.unitAkademik.deleteMany();
	await tx.appConfig.deleteMany();

	// Backup lama tidak memuat tahun akademik dan semester: pertahankan yang ada di server ini,
	// dan kosongkan rujukan ke semester yang tidak ada supaya sisanya tetap dapat dipulihkan.
	if (hasCalendar) {
		await tx.semester.deleteMany();
		await tx.tahunAkademik.deleteMany();
		await inBatches(rows.tahunAkademik, (data) => tx.tahunAkademik.createMany({ data }));
		await inBatches(rows.semester, (data) => tx.semester.createMany({ data }));
	}
	const semesterIds = new Set((await tx.semester.findMany({ select: { id: true } })).map((item) => item.id));
	let clearedSemester = 0;
	const semesterId = (id: string | undefined) => {
		if (!id || semesterIds.has(id) || hasCalendar) return id ?? null;
		clearedSemester++;
		return null;
	};

	await inBatches(parentsFirst(rows.unitAkademik), (data) => tx.unitAkademik.createMany({ data }));
	await inBatches(rows.users, (batch) => tx.user.createMany({
		data: batch.map((item) => ({
			...item,
			allowedTopikIds: stringifyJson(item.allowedTopikIds),
			mataKuliahIds: stringifyJson(item.mataKuliahIds),
			createdAt: BigInt(item.createdAt),
		})),
	}));
	await inBatches(rows.mataKuliah, (batch) => tx.mataKuliah.createMany({
		data: batch.map((item) => ({ ...item, semesterId: semesterId(item.semesterId) })),
	}));
	await inBatches(rows.modul, (data) => tx.modul.createMany({ data }));
	await inBatches(rows.topik, (data) => tx.topik.createMany({ data }));
	await inBatches(rows.soal, async (batch) => {
		await tx.soal.createMany({
			data: batch.map(({ jawaban: _jawaban, ...item }) => ({ ...item, createdAt: BigInt(item.createdAt) })),
		});
		await inBatches(
			batch.flatMap((item) => item.jawaban.map((jawaban) => ({ ...jawaban, soalId: item.id }))),
			(data) => tx.jawaban.createMany({ data }),
		);
	});
	await inBatches(rows.penawaran, (batch) => tx.penawaranMataKuliah.createMany({
		data: batch.map((item) => ({
			...item,
			semesterId: semesterId(item.semesterId),
			pengampuIds: stringifyJson(item.pengampuIds),
			pesertaIds: stringifyJson(item.pesertaIds),
			createdAt: BigInt(item.createdAt),
		})),
	}));
	await inBatches(rows.ujian, (batch) => tx.ujian.createMany({
		data: batch.map((item) => ({
			...item,
			semesterId: semesterId(item.semesterId),
			beginAt: toBigInt(item.beginAt),
			endAt: toBigInt(item.endAt),
			groupIds: stringifyJson(item.groupIds),
			topicSets: stringifyJson(item.topicSets),
			soalBeku: item.soalBeku ? stringifyJson(item.soalBeku) : null,
			createdAt: BigInt(item.createdAt),
		})),
	}));

	const token = [...new Map(rows.token.map((item) => [`${item.ujianId}::${item.kode}`, item])).values()];
	await inBatches(token, (batch) => tx.tokenUjian.createMany({
		data: batch.map((item) => ({
			...item, dipakaiAt: toBigInt(item.dipakaiAt), expireAt: toBigInt(item.expireAt),
		})),
	}));
	// Backup sebelum ada klaim token hanya mencatat pemakainya pada token itu sendiri.
	const userIds = new Set(rows.users.map((item) => item.id));
	const legacyClaims = token.filter((item) => item.dipakaiOleh && userIds.has(item.dipakaiOleh)).map((item) => ({
		id: `tc_legacy_${item.id}`,
		ujianId: item.ujianId,
		pesertaId: item.dipakaiOleh!,
		kode: item.kode,
		claimedAt: item.dipakaiAt ?? Date.now(),
	}));
	const claims = hasClaims
		? rows.tokenClaims
		: [...new Map(legacyClaims.map((claim) => [`${claim.ujianId}::${claim.pesertaId}`, claim])).values()];
	await inBatches(claims, (batch) => tx.tokenClaim.createMany({
		data: batch.map((item) => ({ ...item, claimedAt: BigInt(item.claimedAt) })),
	}));
	await inBatches(rows.waktuKhusus, (batch) => tx.waktuKhusus.createMany({
		data: batch.map((item) => ({ ...item, beginAt: BigInt(item.beginAt), endAt: BigInt(item.endAt) })),
	}));
	await inBatches(rows.sesi, (batch) => tx.sesiUjian.createMany({
		data: batch.map((item) => ({
			...item,
			mulaiAt: toBigInt(item.mulaiAt),
			selesaiAt: toBigInt(item.selesaiAt),
			endsAt: toBigInt(item.endsAt),
			soalIds: stringifyJson(item.soalIds),
			soalSnapshot: stringifyJson(item.soalSnapshot),
			jawabanOrder: stringifyJson(item.jawabanOrder),
			jawaban: stringifyJson(item.jawaban),
			gradedAt: toBigInt(item.gradedAt),
			createdAt: BigInt(item.createdAt),
		})),
	}));
	await tx.appConfig.create({ data: { id: "app", ...config, roleAccess: stringifyJson(config.roleAccess) } });
	// Audit log server ini tidak pernah dihapus atau ditimpa; hanya baris yang belum ada ditambahkan.
	await inBatches(rows.auditLog, async (batch) => {
		const existing = new Set(
			(await tx.auditLog.findMany({ where: { id: { in: batch.map((item) => item.id) } }, select: { id: true } }))
				.map((item) => item.id),
		);
		const data = batch.filter((item) => !existing.has(item.id))
			.map((item) => ({ ...item, createdAt: new Date(item.createdAt) }));
		if (data.length) await tx.auditLog.createMany({ data });
	});
	return clearedSemester;
}

/** `clearedSemester`: jumlah rujukan semester yang dikosongkan karena backup lama tidak memuatnya. */
export async function restoreBackup(
	source: ReadableStream<Uint8Array>,
	caller: Caller,
): Promise<{ clearedSemester: number }> {
	const rows: RestoreRows = {
		tahunAkademik: [], semester: [], unitAkademik: [], users: [], mataKuliah: [], penawaran: [], modul: [],
		topik: [], soal: [], ujian: [], token: [], tokenClaims: [], waktuKhusus: [], sesi: [], auditLog: [],
	};
	const sections = new Set<string>();
	let config: BackupConfig | undefined;

	// File ditulis ke folder sementara sambil dibaca; baris tabel dikumpulkan di memori.
	async function* files() {
		for await (const entry of readBackup(source)) {
			if (entry.section === "config") config = entry.config;
			else if (entry.section === "exportedAt") continue;
			else if (!entry.item) sections.add(entry.section);
			else if (entry.section === "files") yield entry.item;
			else (rows[entry.section] as unknown[]).push(entry.item);
		}
	}
	const plan = await stageFileRestore(files());
	const entry = { userId: caller.id, userRole: caller.role, action: "backup.restore", entity: "backup" };
	try {
		if (rows.users.some((user) => !credentialSchema.safeParse(user.passwordHash).success)) {
			throw new BackupFormatError([{
				path: "users",
				message: "Backup berisi kredensial pengguna kosong atau tidak valid. Ekspor ulang dari server sumber; data saat ini tidak diubah.",
			}]);
		}
		if (!rows.users.some((user) => user.role === "super_admin" && user.aktif)) {
			throw new BackupFormatError([{ path: "users", message: "Backup tidak memuat Super Admin aktif; data saat ini tidak diubah." }]);
		}
		const attempt = await writeAuditLog({
			...entry,
			details: JSON.stringify({
				phase: "attempt", users: rows.users.length, soal: rows.soal.length, ujian: rows.ujian.length,
			}),
		});
		if (!attempt.ok) throw new Error(attempt.error);
	} catch (error) {
		await rollbackFileRestore(plan);
		throw error;
	}

	// Sebelum transaksi, supaya pembersihan bank soal yang besar tidak menahan kunci database.
	rows.soal = rows.soal.map(sanitizeSoal);
	rows.ujian = rows.ujian.map((item) => ({
		...item, deskripsi: sanitizeHtml(item.deskripsi), soalBeku: item.soalBeku?.map(sanitizeSoal),
	}));

	return withFileOperationLock(async () => {
		let clearedSemester = 0;
		try {
			await prisma.$transaction(async (tx) => {
				clearedSemester = await replaceData(
					tx, rows, config!, sections.has("tahunAkademik") && sections.has("semester"),
					sections.has("tokenClaims"),
				);
				const folder = sections.has("files") ? await promoteFileRestore(plan) : {};
				const completed = await writeAuditLog({ ...entry, details: JSON.stringify({ phase: "succeeded", ...folder }) }, tx);
				if (!completed.ok) throw new Error(completed.error);
			}, { maxWait: 60_000, timeout: 30 * 60_000 });
		} catch (error) {
			await rollbackFileRestore(plan);
			throw error;
		}
		await finalizeFileRestore(plan);
		return { clearedSemester };
	});
}
