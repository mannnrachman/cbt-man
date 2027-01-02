// Salinan jawaban yang belum diakui server, per peserta dan per sesi ujian. Salinan bertahan saat
// halaman dimuat ulang, lalu dihapus setelah tersimpan, dikumpulkan, keluar, atau ganti pengguna.
// Tiap salinan membawa versi yang mungkin sudah dimiliki server. Bila server ternyata memiliki versi
// lain, jawaban itu sudah diganti dari komputer lain dan salinan di sini tidak boleh menimpanya.

import type { JawabanSesi } from "./types";

const PREFIX = "cbtman:jawaban:";
const backupKey = (sesiId: string, userId: string) => `${PREFIX}${userId}:${sesiId}`;

// Setelah keluar, penyimpanan yang masih berjalan tidak boleh menulis salinannya lagi.
let loggedOut = false;

function sameAnswer(a: JawabanSesi, b: JawabanSesi | undefined): boolean {
  return (
    !!b &&
    a.jawabanEssay === b.jawabanEssay &&
    a.ragu === b.ragu &&
    a.jawabanIds.length === b.jawabanIds.length &&
    a.jawabanIds.every((id, i) => id === b.jawabanIds[i])
  );
}

export function unsavedAnswers(local: JawabanSesi[], saved: JawabanSesi[]): JawabanSesi[] {
  const savedById = new Map(saved.map((item) => [item.soalId, item]));
  return local.filter((item) => !sameAnswer(item, savedById.get(item.soalId)));
}

type AnswerBackup = JawabanSesi & { dasar: JawabanSesi[] };

/** 2, 4, 8, lalu tiap 15 detik. */
export function retryDelay(failures: number): number {
  return Math.min(15_000, 2_000 * 2 ** Math.max(0, failures - 1));
}

function isAnswer(value: unknown): value is JawabanSesi {
  const item = value as Partial<JawabanSesi> | null;
  return (
    typeof item?.soalId === "string" &&
    typeof item.jawabanEssay === "string" &&
    typeof item.ragu === "boolean" &&
    Array.isArray(item.jawabanIds) &&
    item.jawabanIds.every((id: unknown) => typeof id === "string")
  );
}

function parseBackup(raw: string | null): AnswerBackup[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((item) => isAnswer(item) && Array.isArray((item as AnswerBackup).dasar) && (item as AnswerBackup).dasar.every(isAnswer));
  } catch {
    return [];
  }
}

/** `known`: versi yang diterima server, disusul versi yang dikirim tetapi balasannya tidak sampai. */
export function writeAnswerBackup(
  sesiId: string,
  userId: string,
  unsaved: JawabanSesi[],
  known: JawabanSesi[][] = [],
): void {
  if (loggedOut) return;
  try {
    if (unsaved.length === 0) localStorage.removeItem(backupKey(sesiId, userId));
    else {
      const backup = unsaved.map((item): AnswerBackup => {
        const dasar: JawabanSesi[] = [];
        for (const version of known) {
          const answer = version.find((entry) => entry.soalId === item.soalId);
          if (answer && !dasar.some((entry) => sameAnswer(entry, answer))) dasar.push(answer);
        }
        return { ...item, dasar };
      });
      localStorage.setItem(backupKey(sesiId, userId), JSON.stringify(backup));
    }
  } catch {
    // Penyimpanan browser penuh atau diblokir: jawaban tetap ada di layar dan terus dicoba simpan.
  }
}

export function restoreAnswers(sesiId: string, userId: string, saved: JawabanSesi[]): JawabanSesi[] {
  const key = backupKey(sesiId, userId);
  const raw = backupKeys().includes(key) ? localStorage.getItem(key) : null;
  const backup = new Map(parseBackup(raw).map((item) => [item.soalId, item]));
  return saved.map((item) => {
    const entry = backup.get(item.soalId);
    if (!entry?.dasar.some((version) => sameAnswer(version, item))) return item;
    const { dasar: _dasar, ...answer } = entry;
    return { ...item, ...answer };
  });
}

function backupKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  } catch {
    return [];
  }
}

export function countBackedUpAnswers(): number {
  return backupKeys().reduce((total, key) => total + parseBackup(localStorage.getItem(key)).length, 0);
}

export function clearBackupsOnLogout(): void {
  loggedOut = true;
  for (const key of backupKeys()) localStorage.removeItem(key);
}

/** Dipanggil saat pengguna dikenali: salinan milik peserta sebelumnya di komputer ini dihapus. */
export function keepBackupsOnlyFor(userId: string): void {
  loggedOut = false;
  for (const key of backupKeys()) {
    if (!key.startsWith(`${PREFIX}${userId}:`)) localStorage.removeItem(key);
  }
}
