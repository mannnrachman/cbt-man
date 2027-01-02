// Format berkas backup, dipakai bersama oleh pratinjau di browser dan pemulihan di server.
// Berkas dibaca per entri: backup ratusan MB tidak muat menjadi satu string JavaScript.
import { z } from "zod";
import {
  ConfigSchema,
  JawabanSesiSchema,
  MataKuliahSchema,
  ModulSchema,
  PenawaranMataKuliahSchema,
  SemesterSchema,
  SesiUjianSchema,
  SoalSchema,
  TahunAkademikSchema,
  TokenClaimSchema,
  TokenUjianSchema,
  TopikSchema,
  UjianSchema,
  UnitAkademikSchema,
  UserSchema,
  WaktuKhususSchema,
} from "./types";

export const FileBackupSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  createdAt: z.number(),
  extension: z.string(),
  dataBase64: z.string(),
  jurusanId: z.string().optional(),
  bucketId: z.string().min(1).optional(),
  uploadedBy: z.string().optional(),
});
export type FileBackup = z.infer<typeof FileBackupSchema>;

const AuditLogSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userRole: z.string(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string().optional(),
  details: z.string().optional(),
  createdAt: z.number(),
});

const SECTIONS = {
  tahunAkademik: TahunAkademikSchema,
  semester: SemesterSchema,
  unitAkademik: UnitAkademikSchema,
  // Username tidak dibatasi panjangnya; jangan sampai backup sendiri ditolak.
  users: UserSchema.extend({ username: z.string().min(1) }),
  mataKuliah: MataKuliahSchema,
  penawaran: PenawaranMataKuliahSchema,
  modul: ModulSchema,
  topik: TopikSchema,
  soal: SoalSchema,
  ujian: UjianSchema.extend({ soalBeku: z.array(SoalSchema.loose()).optional() }),
  token: TokenUjianSchema,
  tokenClaims: TokenClaimSchema,
  waktuKhusus: WaktuKhususSchema,
  // Isi jawaban dan salinan soal disimpan apa adanya, termasuk kolom yang belum dikenal skema ini.
  sesi: SesiUjianSchema.extend({
    soalSnapshot: z.array(SoalSchema.loose()).default([]),
    jawaban: z.array(JawabanSesiSchema.loose()).default([]),
  }),
  auditLog: AuditLogSchema,
  files: FileBackupSchema,
};
export type BackupSection = keyof typeof SECTIONS;
export type BackupItem<S extends BackupSection> = z.infer<(typeof SECTIONS)[S]>;
export type BackupConfig = z.infer<typeof ConfigSchema>;

const REQUIRED: readonly BackupSection[] = ["users", "unitAkademik", "modul", "topik", "soal", "ujian", "token", "sesi"];
/** Penutup berkas; bila tidak ada, unduhan terpotong di tengah jalan. */
export const BACKUP_TAIL = ',"complete":true}';
const MAX_ISSUES = 100;

export type BackupIssue = { path: string; message: string; code?: string };

export class BackupFormatError extends Error {
  constructor(readonly issues: BackupIssue[]) {
    super("Struktur backup tidak valid");
    this.name = "BackupFormatError";
  }
}

type RawEntry =
  | { type: "section"; key: string }
  | { type: "item"; key: string; value: unknown }
  | { type: "value"; key: string; value: unknown };

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const isSpace = (byte: number) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;

function indexOrEnd(bytes: Uint8Array, byte: number, from: number): number {
  const index = bytes.indexOf(byte, from);
  return index < 0 ? bytes.length : index;
}

/** Memecah objek JSON teratas menjadi nilai dan elemen array, tanpa menampung seluruh berkas. */
async function* readTopLevel(source: ReadableStream<Uint8Array>): AsyncGenerator<RawEntry> {
  const invalid = () => new BackupFormatError([{ path: "(root)", message: "File bukan JSON yang valid" }]);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let state = "start" as "start" | "key" | "colon" | "value" | "array" | "done";
  let key = "";
  let parts: Uint8Array[] = [];
  let reading = false;
  let depth = 0;
  let inString = false;
  let escaped = false;

  const parse = (): unknown => {
    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    parts = [];
    try {
      // null selalu berarti "kosong" di format ini; skema memakai kolom yang tidak diisi.
      return JSON.parse(decoder.decode(bytes), (_, value) => (value === null ? undefined : value));
    } catch {
      throw invalid();
    }
  };

  function* finish(): Generator<RawEntry> {
    reading = false;
    const value = parse();
    if (state === "key") {
      if (typeof value !== "string") throw invalid();
      key = value;
      state = "colon";
    } else if (state === "value") {
      state = "key";
      yield { type: "value", key, value };
    } else {
      yield { type: "item", key, value };
    }
  }

  const reader = source.getReader();
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      let start = 0;
      let nextBackslash = -1;
      for (let i = 0; i < chunk.length; i++) {
        const byte = chunk[i];
        if (reading) {
          if (inString) {
            if (escaped) escaped = false;
            else if (byte !== BACKSLASH && byte !== QUOTE) {
              // Isi file berupa string base64 berukuran MB; lompat langsung ke byte yang berarti.
              if (nextBackslash < i) nextBackslash = indexOrEnd(chunk, BACKSLASH, i);
              i = Math.min(indexOrEnd(chunk, QUOTE, i), nextBackslash) - 1;
              continue;
            } else if (byte === BACKSLASH) escaped = true;
            else inString = false;
            if (inString || depth > 0) continue;
          } else if (byte === QUOTE) {
            inString = true;
            continue;
          } else if (byte === OPEN_ARRAY || byte === OPEN_OBJECT) {
            depth++;
            continue;
          } else if (depth > 0) {
            if (byte === CLOSE_ARRAY || byte === CLOSE_OBJECT) depth--;
            if (depth > 0) continue;
          } else if (byte !== COMMA && byte !== CLOSE_ARRAY && byte !== CLOSE_OBJECT && !isSpace(byte)) {
            continue;
          } else {
            // Angka dan literal berakhir tepat sebelum byte ini; byte ini diproses ulang.
            parts.push(chunk.subarray(start, i));
            yield* finish();
            i--;
            continue;
          }
          parts.push(chunk.subarray(start, i + 1));
          yield* finish();
          continue;
        }
        if (isSpace(byte)) continue;
        if (state === "start" && byte === OPEN_OBJECT) state = "key";
        else if (state === "start" && (byte === 0xef || byte === 0xbb || byte === 0xbf)) continue;
        else if (state === "colon" && byte === COLON) state = "value";
        else if ((state === "key" || state === "array") && byte === COMMA) continue;
        else if (state === "key" && byte === CLOSE_OBJECT) state = "done";
        else if (state === "array" && byte === CLOSE_ARRAY) state = "key";
        else if (state === "value" && byte === OPEN_ARRAY) {
          state = "array";
          yield { type: "section", key };
        } else if ((state === "key" && byte === QUOTE) || state === "value" || state === "array") {
          reading = true;
          start = i;
          depth = byte === OPEN_ARRAY || byte === OPEN_OBJECT ? 1 : 0;
          inString = byte === QUOTE;
          escaped = false;
        } else throw invalid();
      }
      if (reading) parts.push(chunk.subarray(start));
    }
    if (state !== "done") throw invalid();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Menyamakan bentuk backup dari versi lama dengan skema sekarang. */
function upgradeItem(section: BackupSection, item: unknown, fromGroups: boolean): unknown {
  if (!item || typeof item !== "object") return item;
  const value = item as Record<string, unknown>;
  if (section === "unitAkademik") {
    return fromGroups
      ? { id: value.id, nama: value.nama, tipe: "prodi", parentId: null }
      : { ...value, parentId: value.parentId ?? null };
  }
  if (section === "users") return { ...value, unitId: value.unitId ?? value.groupId ?? value.prodiId };
  // Backup sebelum ada status ujian hanya memuat ujian yang sudah dapat dikerjakan.
  if (section === "ujian") return { ...value, status: value.status ?? "published" };
  return value;
}

export type BackupEntry =
  | { [S in BackupSection]: { section: S; item: BackupItem<S> } }[BackupSection]
  | { section: BackupSection; item?: undefined }
  | { section: "config"; config: BackupConfig }
  | { section: "exportedAt"; exportedAt: number };

/**
 * Membaca dan memvalidasi backup. Entri tanpa `item` menandai bagian yang ada walaupun kosong.
 * Semua masalah dikumpulkan dan dilempar setelah berkas selesai dibaca, jadi pemanggil
 * tidak boleh mengubah data sebelum pembacaan ini selesai.
 */
export async function* readBackup(source: ReadableStream<Uint8Array>): AsyncGenerator<BackupEntry> {
  const issues: BackupIssue[] = [];
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const report = (path: string, error: z.ZodError) => {
    for (const issue of error.issues) {
      if (issues.length < MAX_ISSUES)
        issues.push({ path: [path, ...issue.path].join("."), message: issue.message, code: issue.code });
    }
  };

  for await (const entry of readTopLevel(source)) {
    const section = entry.key === "groups" ? "unitAkademik" : entry.key;
    if (entry.type !== "item") {
      if (seen.has(section)) issues.push({ path: entry.key, message: "Bagian ini muncul lebih dari sekali" });
      seen.add(section);
    }
    if (Object.hasOwn(SECTIONS, section)) {
      const name = section as BackupSection;
      if (entry.type === "section") yield { section: name };
      else if (entry.type === "value") issues.push({ path: entry.key, message: "Harus berupa daftar" });
      else {
        const index = counts.get(name) ?? 0;
        counts.set(name, index + 1);
        const parsed = SECTIONS[name].safeParse(upgradeItem(name, entry.value, entry.key === "groups"));
        if (parsed.success) yield { section: name, item: parsed.data } as BackupEntry;
        else report(`${entry.key}.${index}`, parsed.error);
      }
    } else if (entry.type === "value") {
      if (entry.key === "app" && entry.value !== "cbtman") issues.push({ path: "app", message: "Bukan backup CBT-MAN" });
      if (entry.key === "version" && entry.value !== 1)
        issues.push({ path: "version", message: "Versi backup tidak didukung" });
      if (entry.key === "exportedAt") {
        if (typeof entry.value === "number") yield { section: "exportedAt", exportedAt: entry.value };
        else issues.push({ path: "exportedAt", message: "Harus berupa angka" });
      }
      if (entry.key === "config") {
        const parsed = ConfigSchema.safeParse(entry.value);
        if (parsed.success) yield { section: "config", config: parsed.data };
        else report("config", parsed.error);
      }
    }
  }
  for (const key of ["app", "version", "exportedAt", "config", ...REQUIRED]) {
    if (!seen.has(key)) issues.push({ path: key, message: "Bagian ini wajib ada" });
  }
  if (issues.length) throw new BackupFormatError(issues);
}
