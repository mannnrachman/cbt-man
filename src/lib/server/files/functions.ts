import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { uid } from "@/lib/server/db/id.server";
import { z } from "zod";


import { requireAuditLog } from "@/lib/server/db/audit";
import { DataError } from "@/lib/server/db/galat";
import { prisma } from "@/lib/server/db/prisma";
import { parseJson } from "@/lib/server/db/json";
import { readSessionToken, validateSession } from "@/lib/server/db/session";
import {
  operatorCanTouchTopikId,
  operatorCanTouchUjian,
  pesertaCanTouchUjian,
} from "@/lib/server/db/auth";
import type { NavKey, Role, Soal } from "@/lib/cbt/types";
import { isOperatorRole } from "@/lib/cbt/roles";
import { BackupFormatError, FileBackupSchema, type FileBackup } from "@/lib/cbt/backup-format";
import { MAKS_BYTE_FILE, ukuranFile } from "@/lib/cbt/batas";
import { jenisFile } from "@/lib/cbt/jenis-file";
import { safeFileExtension } from "@/lib/cbt/file-extension";
import { parseRoleAccess, type UserRow } from "@/lib/server/repos/mappers";
import { releasedExamIds } from "@/lib/server/repos/snapshot";

const uploadsDir = ["data", "uploads"] as const;
const MB = 1024 * 1024;
/** Database berada di disk yang sama, jadi ruang ini tidak pernah diisi unggahan. */
const CADANGAN_DISK = 1024 * MB;
const PERINGATAN_SISA = 512 * MB;
/** Disk yang lambat tidak boleh membatalkan penyimpanan berkas besar. */
const FILE_TRANSACTION = { maxWait: 10_000, timeout: 30_000 };
type StoredFileRecord = {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  extension: string;
  jurusanId?: string;
  bucketId?: string;
  /** Kosong pada file lama. */
  uploadedBy?: string;
};

const fileSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  createdAt: z.number(),
  extension: z.string().default(""),
  jurusanId: z.string().optional(),
  bucketId: z.string().min(1).optional(),
  uploadedBy: z.string().optional(),
});

type FileLockWaiter = { exclusive: boolean; resolve: () => void };

let activeReaders = 0;
let writerActive = false;
const fileLockWaiters: FileLockWaiter[] = [];

function flushFileLockWaiters() {
  if (writerActive) return;
  const nextWrite = fileLockWaiters.find((waiter) => waiter.exclusive);
  if (nextWrite) {
    if (activeReaders > 0) return;
    fileLockWaiters.splice(fileLockWaiters.indexOf(nextWrite), 1);
    writerActive = true;
    nextWrite.resolve();
    return;
  }
  while (fileLockWaiters[0] && !fileLockWaiters[0].exclusive) {
    activeReaders += 1;
    fileLockWaiters.shift()!.resolve();
  }
}

export async function withFileReadLock<T>(operation: () => Promise<T>): Promise<T> {
  await new Promise<void>((resolve) => {
    if (!writerActive && !fileLockWaiters.some((waiter) => waiter.exclusive)) {
      activeReaders += 1;
      resolve();
      return;
    }
    fileLockWaiters.push({ exclusive: false, resolve });
  });
  try {
    return await operation();
  } finally {
    activeReaders -= 1;
    flushFileLockWaiters();
  }
}

// Writes stay exclusive so restore promotion cannot race uploads. Reads share the lock.
export async function withFileOperationLock<T>(operation: () => Promise<T>): Promise<T> {
  await new Promise<void>((resolve) => {
    if (!writerActive && activeReaders === 0 && fileLockWaiters.length === 0) {
      writerActive = true;
      resolve();
      return;
    }
    fileLockWaiters.push({ exclusive: true, resolve });
  });
  try {
    return await operation();
  } finally {
    writerActive = false;
    flushFileLockWaiters();
  }
}

async function pathApi() {
  return import("node:path");
}

async function fsApi() {
  return import("node:fs/promises");
}

async function resolveUploadsDir() {
  const { resolve } = await pathApi();
  return resolve(process.cwd(), ...uploadsDir);
}

async function ensureUploadsDir() {
  const [{ mkdir }, baseDir] = await Promise.all([fsApi(), resolveUploadsDir()]);
  await mkdir(baseDir, { recursive: true });
}

async function filePath(id: string, extension: string) {
  const [{ join }, baseDir] = await Promise.all([pathApi(), resolveUploadsDir()]);
  return join(baseDir, `${id}${extension}`);
}

async function metaPath(id: string) {
  const [{ join }, baseDir] = await Promise.all([pathApi(), resolveUploadsDir()]);
  return join(baseDir, `${id}.json`);
}

async function readMeta(id: string): Promise<StoredFileRecord | null> {
  // Ejaan lain untuk berkas yang sama, misalnya "./id", tidak dikenali pemeriksaan pemakaiannya.
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  try {
    const [{ readFile }, target] = await Promise.all([fsApi(), metaPath(id)]);
    const raw = await readFile(target, "utf8");
    return fileSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function listMetas(): Promise<StoredFileRecord[]> {
  await ensureUploadsDir();
  const [{ readdir, readFile }, { join }, baseDir] = await Promise.all([
    fsApi(),
    pathApi(),
    resolveUploadsDir(),
  ]);
  const entries = await readdir(baseDir);
  const metas = await Promise.all(
    entries
      .filter((entry) => entry.endsWith(".json"))
      .map(async (entry) => {
        try {
          const raw = await readFile(join(baseDir, entry), "utf8");
          return fileSchema.parse(JSON.parse(raw));
        } catch {
          return null;
        }
      }),
  );

  return metas
    .filter((item): item is StoredFileRecord => item !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
}

const batasTotal = () => (Number(process.env.UPLOAD_MAX_TOTAL_MB) || 5120) * MB;

/** `sisa` mengikuti yang habis lebih dulu: batas total unggahan atau ruang disk. */
async function hitungPenyimpanan() {
  const [metas, { statfs }, baseDir] = await Promise.all([listMetas(), fsApi(), resolveUploadsDir()]);
  const terpakai = metas.reduce((total, meta) => total + meta.size, 0);
  const batas = batasTotal();
  const disk = await statfs(baseDir).catch(() => null);
  const sisaDisk = disk?.blocks ? disk.bavail * disk.bsize - CADANGAN_DISK : Infinity;
  const sisa = Math.max(0, Math.min(batas - terpakai, sisaDisk));
  return { terpakai, batas, sisa, hampirPenuh: sisa < PERINGATAN_SISA };
}

async function requireCaller() {
  return validateSession(readSessionToken());
}

async function operatorHasFilesAccess(callerRole: string) {
  const config = await prisma.appConfig.findUnique({
    where: { id: "app" },
    select: { roleAccess: true },
  });
  const roleAccess = parseRoleAccess(config?.roleAccess);
  const access = roleAccess[callerRole] ?? [];
  return new Set((access ?? []) as NavKey[]).has("files");
}

async function requireFileManagerAccess() {
  const caller = await requireCaller();
  if (!caller) return { ok: false as const, error: "Forbidden" };
  if (caller.role === "super_admin") return { ok: true as const, caller };
  if (isOperatorRole(caller.role) && (await operatorHasFilesAccess(caller.role)))
    return { ok: true as const, caller };
  return { ok: false as const, error: "Forbidden" };
}

async function requireAdmin() {
  const caller = await requireCaller();
  if (!caller || caller.role !== "super_admin") return { ok: false as const, error: "Forbidden" };
  return { ok: true as const, caller };
}

// Extract file manager ids referenced as `file://<id>` inside rich-text HTML.
// Mirrors the client `extractFileIds` pattern in src/lib/cbt/files.ts.
function extractFileIds(html: string): string[] {
  const ids: string[] = [];
  const re = /file:\/\/([a-z0-9_-]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) ids.push(match[1]);
  return ids;
}

// Issue #2: a peserta may read a file blob ONLY if that file could legitimately
// appear in content the snapshot already exposes to them — i.e. the `deskripsi`
// of an exam assigned to their group, or the `detail`/`audioFileId` of a soal
// that is part of one of THEIR sesi for such an exam. Files embedded in a
// soal's `pembahasan` are only exposed once that sesi is finished AND the exam
// publishes result detail. This mirrors `pesertaSnapshot`
// (repos/snapshot.ts) so authorization and visibility stay consistent, and
// prevents a peserta from fetching arbitrary file ids.
async function pesertaCanAccessFile(
  caller: { id: string; role: Role; unitId: string | null },
  fileId: string,
): Promise<boolean> {
  // Group-assigned exams: groupIds empty (open to all) OR includes the group.
  const ujianRows = await prisma.ujian.findMany({
    select: { id: true, groupIds: true, deskripsi: true, showResult: true, showResultDetail: true, status: true, endAt: true },
  });
  const assigned = [];
  for (const u of ujianRows) {
    if (u.status === "published" && await pesertaCanTouchUjian(caller, u.id)) assigned.push(u);
  }
  const assignedById = new Map(assigned.map((u) => [u.id, u]));
  const allowed = new Set<string>();
  for (const u of assigned) {
    for (const id of extractFileIds(u.deskripsi)) allowed.add(id);
  }
  if (allowed.has(fileId)) return true;

  // Soal referenced by the peserta's own sesi for those assigned exams.
  const sesiRows = await prisma.sesiUjian.findMany({
    where: { pesertaId: caller.id },
    select: { ujianId: true, soalIds: true, soalSnapshot: true, status: true },
  });
  const released = await releasedExamIds(assigned);
  const soalIds = new Set<string>();
  // Peserta melihat soal dari salinan sesinya; bank hanya untuk sesi lama tanpa salinan.
  const salinan: Soal[] = [];
  // Pembahasan reveal policy, mirroring pesertaSnapshot: only finished sesi of
  // exams that publish result detail reveal pembahasan; redaction wins when a
  // soal is shared with a non-revealed sesi.
  const revealed = new Set<string>();
  const withheld = new Set<string>();
  for (const s of sesiRows) {
    const ujian = assignedById.get(s.ujianId);
    if (!ujian) continue;
    const canReveal = s.status === "selesai" && ujian.showResult && ujian.showResultDetail && released.has(ujian.id);
    const snapshot = parseJson<Soal[]>(s.soalSnapshot, []);
    const copied = new Set(snapshot.map((soal) => soal.id));
    salinan.push(...snapshot);
    for (const sid of parseJson<string[]>(s.soalIds, [])) {
      if (!copied.has(sid)) soalIds.add(sid);
      (canReveal ? revealed : withheld).add(sid);
    }
  }
  for (const id of withheld) revealed.delete(id);
  const soalRows = soalIds.size === 0 ? [] : await prisma.soal.findMany({
    where: { id: { in: [...soalIds] } },
    select: {
      id: true,
      detail: true,
      pembahasan: true,
      audioFileId: true,
      jawaban: { select: { detail: true } },
    },
  });
  for (const soal of [...salinan, ...soalRows]) {
    if (soal.audioFileId && soal.audioFileId === fileId) return true;
    for (const id of extractFileIds(soal.detail)) allowed.add(id);
    if (revealed.has(soal.id)) {
      for (const id of extractFileIds(soal.pembahasan)) allowed.add(id);
    }
    // Answer-option detail is rich text rendered to peserta via RichView
    // (kerjakan/hasil pages), so its embedded file:// images must be allowed.
    for (const j of soal.jawaban) {
      for (const id of extractFileIds(j.detail)) allowed.add(id);
    }
  }
  return allowed.has(fileId);
}

/** File tanpa jurusan, misalnya dari staf tanpa unit, tetap terlihat oleh pengunggahnya. */
function milikOperator(caller: UserRow, file: StoredFileRecord): boolean {
  return file.jurusanId ? file.jurusanId === caller.unitId : file.uploadedBy === caller.id;
}

function soalPemakai(fileId: string) {
  const marker = { contains: `file://${fileId}` };
  return {
    OR: [
      { audioFileId: fileId },
      { detail: marker },
      { pembahasan: marker },
      { jawaban: { some: { detail: marker } } },
    ],
  };
}

const salinanPemakai = (fileId: string) => [
  { contains: `file://${fileId}` },
  { contains: `"audioFileId":${JSON.stringify(fileId)}` },
];

async function fileMasihDipakai(fileId: string): Promise<boolean> {
  const salinan = salinanPemakai(fileId);
  const cari = [
    () => prisma.soal.findFirst({ where: soalPemakai(fileId), select: { id: true } }),
    () => prisma.ujian.findFirst({
      where: { OR: [{ deskripsi: { contains: `file://${fileId}` } }, ...salinan.map((soalBeku) => ({ soalBeku }))] },
      select: { id: true },
    }),
    () => prisma.sesiUjian.findFirst({ where: { OR: salinan.map((soalSnapshot) => ({ soalSnapshot })) }, select: { id: true } }),
  ];
  for (const query of cari) if (await query()) return true;
  return false;
}

/** LIKE mengabaikan huruf besar, menganggap `_` bebas, dan cocok dengan awalan; hak akses butuh ID yang persis. */
const rujukanTepat = (fileId: string) => new RegExp(`file://${fileId}(?![A-Za-z0-9_-])|"audioFileId":"${fileId}"`);

async function operatorCanAccessFile(
  caller: UserRow,
  fileId: string,
  meta: StoredFileRecord,
): Promise<boolean> {
  if (caller.role === "super_admin") return true;
  if (!isOperatorRole(caller.role)) return false;
  if (meta.uploadedBy === caller.id) return true;
  if (meta.jurusanId && meta.jurusanId !== caller.unitId) return false;

  const tepat = rujukanTepat(fileId);
  const salinan = salinanPemakai(fileId);
  const [soals, ujians] = await Promise.all([
    prisma.soal.findMany({
      where: soalPemakai(fileId),
      select: { topikId: true, detail: true, pembahasan: true, audioFileId: true, jawaban: { select: { detail: true } } },
    }),
    prisma.ujian.findMany({
      where: { OR: [{ deskripsi: { contains: `file://${fileId}` } }, ...salinan.map((soalBeku) => ({ soalBeku }))] },
      select: { id: true },
    }),
  ]);

  for (const soal of soals) {
    if (tepat.test(JSON.stringify(soal)) && (await operatorCanTouchTopikId(caller, soal.topikId))) return true;
  }
  for (const { id } of ujians) {
    if (!(await operatorCanTouchUjian(caller, id))) continue;
    const isi = await prisma.ujian.findUnique({ where: { id }, select: { deskripsi: true, soalBeku: true } });
    if (tepat.test(JSON.stringify(isi?.deskripsi ?? "")) || tepat.test(isi?.soalBeku ?? "")) return true;
  }

  // Soal di bank bisa sudah diganti atau dihapus, sedangkan penilai tetap membaca salinan pada sesi.
  const dalamSalinan = { OR: salinan.map((soalSnapshot) => ({ soalSnapshot })) };
  const sesi = await prisma.sesiUjian.findMany({ where: dalamSalinan, distinct: ["ujianId"], select: { ujianId: true } });
  for (const { ujianId } of sesi) {
    if (!(await operatorCanTouchUjian(caller, ujianId))) continue;
    const isi = await prisma.sesiUjian.findFirst({ where: { ujianId, ...dalamSalinan }, select: { soalSnapshot: true } });
    if (isi && tepat.test(isi.soalSnapshot)) return true;
  }

  // Unreferenced files follow the file-manager list boundary.
  return (
    soals.length === 0 &&
    ujians.length === 0 &&
    sesi.length === 0 &&
    milikOperator(caller, meta) &&
    (await operatorHasFilesAccess(caller.role))
  );
}

type IsiBerfile = { detail: string; pembahasan?: string; audioFileId?: string | null; jawaban?: { detail: string }[] };

const fileDalam = (isi: IsiBerfile[]) => new Set(isi.flatMap((item) => [
  ...extractFileIds([item.detail, item.pembahasan ?? "", ...(item.jawaban ?? []).map((j) => j.detail)].join(" ")),
  ...(item.audioFileId ? [item.audioFileId] : []),
]));

/** Hanya file yang baru dipakai diperiksa, supaya isi lama tetap dapat disunting. Khusus server: berkas ini juga dimuat browser. */
export const pastikanFileBolehDipakai = createServerOnlyFn(async (caller: UserRow, sesudah: IsiBerfile[], sebelum: IsiBerfile[] = []) => {
  if (caller.role === "super_admin") return;
  const lama = fileDalam(sebelum);
  for (const id of fileDalam(sesudah)) {
    if (lama.has(id)) continue;
    const meta = await readMeta(id);
    if (meta && !(await operatorCanAccessFile(caller, id, meta))) {
      throw new DataError(
        "Ada gambar atau audio milik mata kuliah lain yang tidak boleh Anda pakai. Unggah filenya sendiri, lalu simpan lagi.",
      );
    }
  }
});

export const listStoredFiles = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await requireFileManagerAccess();
  if (!auth.ok) throw new DataError(auth.error);
  const files = await withFileReadLock(() => listMetas());
  return auth.caller.role === "super_admin"
    ? files
    : files.filter((file) => milikOperator(auth.caller, file));
});

export const getPenyimpananServer = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await requireFileManagerAccess();
  if (!auth.ok) throw new DataError(auth.error);
  return hitungPenyimpanan();
});

export const uploadStoredFile = createServerFn({ method: "POST" })
  .validator(
    z.object({
      name: z.string().min(1),
      mime: z.string().min(1),
      dataBase64: z.string().min(1),
      jurusanId: z.string().optional(),
      bucketId: z.string().min(1).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const auth = await requireFileManagerAccess();
    if (!auth.ok) throw new DataError(auth.error);

    const mime = jenisFile(data.mime, data.name);
    if (!mime) {
      throw new DataError("Jenis file tidak didukung. Gunakan gambar PNG, JPG, GIF, WebP, atau SVG, atau audio MP3, WAV, OGG, atau M4A");
    }

    let jurusanId = auth.caller.role === "super_admin" ? data.jurusanId : auth.caller.unitId ?? undefined;
    if (data.bucketId) {
      const bucket = await prisma.unitAkademik.findUnique({
        where: { id: data.bucketId },
        select: { id: true, tipe: true, parentId: true },
      });
      if (!bucket || bucket.tipe !== "kategori_bebas") throw new DataError("Bucket penyimpanan tidak ditemukan");
      if (auth.caller.role !== "super_admin" && bucket.parentId !== auth.caller.unitId) {
        throw new DataError("Bucket penyimpanan bukan milik jurusan Anda");
      }
      jurusanId = bucket.parentId ?? undefined;
    }

    return withFileOperationLock(async () => {
      await ensureUploadsDir();
      const [{ extname }, { writeFile }] = await Promise.all([pathApi(), fsApi()]);
      const id = uid("f_");
      const extension = extname(data.name);
      if (extension.toLowerCase() === ".json") throw new DataError("Ekstensi .json dicadangkan untuk metadata file");
      const buffer = Buffer.from(data.dataBase64, "base64");
      if (buffer.byteLength > MAKS_BYTE_FILE) {
        throw new DataError("Ukuran file melebihi batas 10 MB");
      }
      const { sisa } = await hitungPenyimpanan();
      if (buffer.byteLength > sisa) {
        throw new DataError(`Ruang unggahan tersisa ${ukuranFile(sisa)}. Hapus file yang tidak terpakai atau hubungi Super Admin`);
      }
      const meta: StoredFileRecord = {
        id,
        name: data.name,
        mime,
        size: buffer.byteLength,
        createdAt: Date.now(),
        extension: safeFileExtension(extension),
        jurusanId,
        bucketId: data.bucketId,
        uploadedBy: auth.caller.id,
      };

      await writeFile(await filePath(id, meta.extension), buffer);
      await writeFile(await metaPath(id), JSON.stringify(meta, null, 2));
      return meta;
    });
  });

export const deleteStoredFile = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    const auth = await requireAdmin();
    if (!auth.ok) return { ok: false as const, error: auth.error };

    return withFileOperationLock(async () => {
      const meta = await readMeta(data.id);
      if (!meta) return { ok: true as const };
      if (await fileMasihDipakai(meta.id)) {
        return { ok: false as const, error: "File masih dipakai di bank soal, paket ujian, atau lembar jawaban peserta" };
      }

      const { rm } = await fsApi();
      await rm(await filePath(meta.id, meta.extension), { force: true });
      await rm(await metaPath(meta.id), { force: true });
      return { ok: true as const };
    });
  });

export const getStoredFileUrl = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    const caller = await requireCaller();
    if (!caller) throw new DataError("Forbidden");

    const meta = await readMeta(data.id);
    if (!meta) return null;

    if (isOperatorRole(caller.role)) {
      if (!(await operatorCanAccessFile(caller, data.id, meta))) throw new DataError("Forbidden");
    } else if (caller.role === "mahasiswa") {
      if (!(await pesertaCanAccessFile(caller, data.id))) throw new DataError("Forbidden");
    } else if (caller.role !== "super_admin") {
      throw new DataError("Forbidden");
    }

    return withFileReadLock(async () => {
      const meta = await readMeta(data.id);
      if (!meta) return null;

      const [{ stat, readFile }, absPath] = await Promise.all([
        fsApi(),
        filePath(meta.id, meta.extension),
      ]);
      // Catatannya bisa tertinggal tanpa isi; satu file hilang tidak boleh menggagalkan gambar lainnya.
      const info = await stat(absPath).catch(() => null);
      if (!info?.isFile()) return null;

      const body = await readFile(absPath);
      return {
        mime: meta.mime,
        dataBase64: body.toString("base64"),
      };
    });
  });

/** File yang isinya benar-benar ada di disk, dan jumlah yang tinggal metadatanya saja. */
export async function listFilesForBackup(): Promise<{ files: StoredFileRecord[]; missing: number }> {
  return withFileReadLock(async () => {
    const metas = await listMetas();
    const { stat } = await fsApi();
    const files: StoredFileRecord[] = [];
    for (const meta of metas) {
      const info = await stat(await filePath(meta.id, meta.extension)).catch(() => null);
      if (info?.isFile()) files.push(meta);
    }
    return { files, missing: metas.length - files.length };
  });
}

/** Dibaca satu per satu agar unduhan yang lambat tidak menahan kunci file selama ujian. */
export async function readFileForBackup(meta: StoredFileRecord): Promise<FileBackup> {
  return withFileReadLock(async () => {
    const { readFile } = await fsApi();
    const body = await readFile(await filePath(meta.id, meta.extension));
    return { ...meta, size: body.byteLength, dataBase64: body.toString("base64") };
  });
}

export type FileRestorePlan = {
  baseDir: string;
  stageDir: string;
  previousDir?: string;
};

const STAGE_PREFIX = ".uploads-restore-";
const PREVIOUS = "uploads.previous";
/** Pemulihan dibatasi 30 menit untuk unggahan dan 30 menit untuk transaksinya. */
const UMUR_SISA_PEMULIHAN = 24 * 60 * 60_000;

export async function stageFileRestore(
  data: Iterable<unknown> | AsyncIterable<unknown>,
): Promise<FileRestorePlan> {
  const [{ mkdir, mkdtemp, rm, writeFile }, { dirname, join }] = await Promise.all([fsApi(), pathApi()]);
  const baseDir = await resolveUploadsDir();
  await mkdir(baseDir, { recursive: true });
  const stageDir = await mkdtemp(join(dirname(baseDir), STAGE_PREFIX));
  const ids = new Set<string>();
  try {
    for await (const entry of data) {
      const item = FileBackupSchema.parse(entry);
      const invalid = (message: string) => new BackupFormatError([{ path: `files.${item.id}`, message }]);
      if (!/^[A-Za-z0-9_-]+$/.test(item.id)) throw invalid("ID file tidak valid");
      if (ids.has(item.id)) throw invalid("ID file duplikat");
      ids.add(item.id);
      const extension = safeFileExtension(item.extension);
      const buffer = Buffer.from(item.dataBase64, "base64");
      if (buffer.length !== item.size) throw invalid(`Ukuran file ${item.name} tidak sesuai`);
      const { dataBase64: _dataBase64, ...record } = item;
      const meta: StoredFileRecord = { ...record, extension };
      await writeFile(join(stageDir, `${item.id}${extension}`), buffer);
      await writeFile(join(stageDir, `${item.id}.json`), JSON.stringify(meta, null, 2));
    }
    return { baseDir, stageDir };
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Kembaliannya wajib ditulis ke audit log di transaksi yang sama: bila server mati di antara penukaran
 * folder dan commit, `recoverFileRestore` tahu dari sana folder mana yang benar.
 */
export async function promoteFileRestore(plan: FileRestorePlan): Promise<{ folderFile: string }> {
  const [{ rename }, { basename }] = await Promise.all([fsApi(), pathApi()]);
  const folderFile = basename(plan.stageDir);
  const previousDir = `${plan.baseDir}.previous-${Date.now()}-${folderFile.slice(STAGE_PREFIX.length)}`;
  await rename(plan.baseDir, previousDir);
  plan.previousDir = previousDir;
  await rename(plan.stageDir, plan.baseDir);
  return { folderFile };
}

/**
 * Membereskan pemulihan yang terputus. Hanya dipanggil saat server dimulai, sebelum ada permintaan.
 * Bila tidak pasti folder mana yang benar, keduanya dibiarkan dan dicatat di log server.
 * Khusus server: berkas ini juga dimuat browser.
 */
export const recoverFileRestore = createServerOnlyFn(async (): Promise<void> => {
  const [{ readdir, rename, rm, stat }, { dirname, join }, baseDir] = await Promise.all([
    fsApi(),
    pathApi(),
    resolveUploadsDir(),
  ]);
  const dataDir = dirname(baseDir);
  const entries = await readdir(dataDir).catch(() => [] as string[]);

  for (const name of entries.filter((entry) => entry.startsWith(PREVIOUS))) {
    const previousDir = join(dataDir, name);
    try {
      const current = await stat(baseDir).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!current) {
        await rename(previousDir, baseDir);
        console.warn(`Folder unggahan dikembalikan dari ${name} setelah pemulihan yang terputus.`);
        continue;
      }
      // Versi lama memakai nama tanpa waktu dan ID, jadi asalnya tidak dapat dipastikan.
      const [, waktu, id] = /^-(\d+)-([A-Za-z0-9]+)$/.exec(name.slice(PREVIOUS.length)) ?? [];
      const folderFile = `${STAGE_PREFIX}${id}`;
      const selesai = id && (await prisma.auditLog.findFirst({
        where: { entity: "backup", details: { contains: JSON.stringify({ folderFile }).slice(1, -1) } },
        select: { id: true },
      }));
      if (selesai) {
        await rm(previousDir, { recursive: true, force: true });
      } else if (id && Math.floor(current.mtimeMs) <= Number(waktu)) {
        // Databasenya batal berubah, dan folder baru belum bertambah isi sejak ditukar.
        await rename(baseDir, join(dataDir, folderFile));
        await rename(previousDir, baseDir);
        console.warn(`Folder unggahan dikembalikan dari ${name} karena pemulihan terputus sebelum selesai.`);
      } else {
        console.warn(`${previousDir} dibiarkan: isinya mungkin file lama yang masih diperlukan. Bandingkan dengan ${baseDir} sebelum menghapusnya.`);
      }
    } catch (error) {
      console.error(`${previousDir} gagal diperiksa dan dibiarkan`, error);
    }
  }

  for (const name of entries.filter((entry) => entry.startsWith(STAGE_PREFIX))) {
    const stageDir = join(dataDir, name);
    try {
      if (Date.now() - (await stat(stageDir)).mtimeMs > UMUR_SISA_PEMULIHAN) await rm(stageDir, { recursive: true, force: true });
    } catch (error) {
      console.error(`${stageDir} gagal dihapus`, error);
    }
  }
});

export async function rollbackFileRestore(plan: FileRestorePlan): Promise<void> {
  const { rm, rename } = await fsApi();
  if (plan.previousDir) {
    await rm(plan.baseDir, { recursive: true, force: true });
    await rename(plan.previousDir, plan.baseDir);
  }
  await rm(plan.stageDir, { recursive: true, force: true });
}

export async function finalizeFileRestore(plan: FileRestorePlan): Promise<void> {
  const { rm } = await fsApi();
  try {
    if (plan.previousDir) await rm(plan.previousDir, { recursive: true, force: true });
  } catch (error) {
    console.error("Failed to remove previous uploads after restore", error);
  }
  try {
    await rm(plan.stageDir, { recursive: true, force: true });
  } catch (error) {
    console.error("Failed to remove staged uploads after restore", error);
  }
}
