// Salinan jawaban yang belum diakui server, per peserta dan per sesi ujian. Salinan bertahan saat
// halaman dimuat ulang dan saat sesi ditutup otomatis karena waktu habis, sebab pengawas dapat membukanya
// lagi. Salinan dihapus setelah tersimpan, dikumpulkan, keluar, atau ganti pengguna.
// Tiap salinan membawa versi yang mungkin sudah dimiliki server. Bila server ternyata memiliki versi
// lain, jawaban itu sudah diganti dari komputer lain dan salinan di sini tidak boleh menimpanya.

import type { JawabanSesi } from "./types";

const PREFIX = "cbtman:jawaban:";
const backupKey = (sesiId: string, userId: string) => `${PREFIX}${userId}:${sesiId}`;

/** Soal yang salinannya ditulis atau dipulihkan tab ini. Salinan dari tab lain tidak boleh ikut terhapus. */
const milikTab = new Set<string>();

// Setelah keluar, penyimpanan yang masih berjalan tidak boleh menulis salinannya lagi.
let loggedOut = false;

export function sameAnswer(a: JawabanSesi, b: JawabanSesi | undefined): boolean {
  return (
    !!b &&
    a.jawabanEssay === b.jawabanEssay &&
    a.ragu === b.ragu &&
    a.jawabanIds.length === b.jawabanIds.length &&
    a.jawabanIds.every((id, i) => id === b.jawabanIds[i])
  );
}

/** `sent`: dikirim tanpa balasan. Mungkin sudah diterima, jadi jawaban yang kembali seperti semula tetap harus dikirim. */
export function unsavedAnswers(local: JawabanSesi[], saved: JawabanSesi[], sent: JawabanSesi[][] = []): JawabanSesi[] {
  const savedById = new Map(saved.map((item) => [item.soalId, item]));
  return local.filter(
    (item) =>
      !sameAnswer(item, savedById.get(item.soalId)) ||
      sent.some((version) => version.some((entry) => entry.soalId === item.soalId && !sameAnswer(entry, item))),
  );
}

export type AnswerBackup = JawabanSesi & { dasar: JawabanSesi[] };

/** `known`: versi yang diterima server, disusul versi yang dikirim tetapi balasannya tidak sampai. */
export function withBases(unsaved: JawabanSesi[], known: JawabanSesi[][]): AnswerBackup[] {
  return unsaved.map((item) => {
    const dasar: JawabanSesi[] = [];
    for (const version of known) {
      const answer = version.find((entry) => entry.soalId === item.soalId);
      if (answer && !dasar.some((entry) => sameAnswer(entry, answer))) dasar.push(answer);
    }
    return { ...item, dasar };
  });
}

/**
 * Menyatukan layar dengan jawaban di server setelah kiriman dibalas. Soal yang tidak diubah di layar ini
 * mengikuti server, yang diubah sesudah kiriman tetap. Bila server memegang versi lain untuk soal yang
 * dikirim, `screenWins` menentukan mana yang berlaku.
 */
export function mergeServerAnswers(
  local: JawabanSesi[],
  atSend: JawabanSesi[],
  sent: JawabanSesi[],
  stored: JawabanSesi[],
  screenWins: boolean,
): { jawaban: JawabanSesi[]; diganti: number } {
  let diganti = 0;
  const find = (items: JawabanSesi[], soalId: string) => items.find((item) => item.soalId === soalId);
  const jawaban = local.map((item) => {
    const server = find(stored, item.soalId);
    if (!server || sameAnswer(item, server) || !sameAnswer(item, find(atSend, item.soalId))) return item;
    if (find(sent, item.soalId)) {
      if (screenWins) return item;
      diganti += 1;
    }
    return { ...item, ...server };
  });
  return { jawaban, diganti };
}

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

export function writeAnswerBackup(
  sesiId: string,
  userId: string,
  unsaved: JawabanSesi[],
  known: JawabanSesi[][] = [],
): void {
  if (loggedOut) return;
  const key = backupKey(sesiId, userId);
  for (const item of unsaved) milikTab.add(`${key}:${item.soalId}`);
  try {
    const tabLain = parseBackup(localStorage.getItem(key)).filter((item) => !milikTab.has(`${key}:${item.soalId}`));
    const isi = [...tabLain, ...withBases(unsaved, known)];
    if (isi.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(isi));
  } catch {
    // Penyimpanan browser penuh atau diblokir: jawaban tetap ada di layar dan terus dicoba simpan.
  }
}

/** Sesi tidak dapat dilanjutkan lagi: salinan dari semua tab dihapus. */
export function clearAnswerBackup(sesiId: string, userId: string): void {
  try {
    localStorage.removeItem(backupKey(sesiId, userId));
  } catch {
    // Penyimpanan browser diblokir, jadi tidak ada salinannya.
  }
}

export function restoreAnswers(sesiId: string, userId: string, saved: JawabanSesi[]): JawabanSesi[] {
  const key = backupKey(sesiId, userId);
  const raw = backupKeys().includes(key) ? localStorage.getItem(key) : null;
  const backup = new Map(parseBackup(raw).map((item) => [item.soalId, item]));
  for (const soalId of backup.keys()) milikTab.add(`${key}:${soalId}`);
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
