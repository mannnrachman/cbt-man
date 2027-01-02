// Backup / restore snapshot CBT berbasis database server.
import { hydrateRepos, invalidateReposCache } from "./repos";
import { BACKUP_TAIL, readBackup, type BackupSection } from "./backup-format";
import { resetAllDataServer } from "@/lib/server/backup/functions";

const BACKUP_URL = "/api/backup";

type RestoreResult = { ok: true; clearedSemester: number } | { ok: false; error: string };

async function readResult(response: Response): Promise<RestoreResult> {
  const result = (await response.json().catch(() => null)) as RestoreResult | null;
  if (result && typeof result.ok === "boolean") return result;
  // Bukan jawaban aplikasi, biasanya dari reverse proxy di depannya.
  return {
    ok: false,
    error:
      response.status === 413
        ? "Berkas ditolak proxy server karena terlalu besar. Naikkan batas ukuran unggahan di proxy."
        : `Server tidak memberi jawaban yang dikenal (HTTP ${response.status}).`,
  };
}

/** Selesai hanya bila berkas utuh sudah diterima dan diserahkan ke browser untuk disimpan. */
export async function downloadBackup(): Promise<{ missingFiles: number }> {
  const response = await fetch(BACKUP_URL, { cache: "no-store" });
  if (!response.ok) {
    const result = await readResult(response);
    throw new Error(result.ok ? "Backup gagal diunduh." : result.error);
  }
  const blob = await response.blob();
  if ((await blob.slice(-BACKUP_TAIL.length).text()) !== BACKUP_TAIL) {
    throw new Error("Unduhan backup terputus sebelum selesai. Coba lagi.");
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download =
    /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "cbtman-backup.json";
  a.click();
  // Browser menyalin berkas besar setelah klik; mencabut URL terlalu cepat membatalkannya.
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
  return { missingFiles: Number(response.headers.get("x-backup-missing-files") ?? 0) };
}

export type BackupPreview = { file: Blob; exportedAt: number; summary: Partial<Record<BackupSection, number>> };

/** Memvalidasi berkas di browser. Melempar `BackupFormatError` bila strukturnya salah. */
export async function inspectBackup(file: Blob): Promise<BackupPreview> {
  const summary: BackupPreview["summary"] = {};
  let exportedAt = 0;
  for await (const entry of readBackup(file.stream())) {
    if (entry.section === "exportedAt") exportedAt = entry.exportedAt;
    else if (entry.section !== "config") summary[entry.section] = (summary[entry.section] ?? 0) + (entry.item ? 1 : 0);
  }
  return { file, exportedAt, summary };
}

export async function importBackup(file: Blob): Promise<{ clearedSemester: number }> {
  const response = await fetch(BACKUP_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: file,
  });
  const result = await readResult(response);
  if (!result.ok) throw new Error(result.error);
  invalidateReposCache();
  // Semua sesi ikut terhapus, jadi Unauthorized di sini wajar; pemanggil memuat ulang halaman.
  await hydrateRepos().catch(() => undefined);
  return { clearedSemester: result.clearedSemester };
}

export async function resetAllData(): Promise<void> {
  const result = await resetAllDataServer().catch(() => ({
    ok: false as const,
    error: "Reset gagal. Data saat ini tidak diubah; periksa log server.",
  }));
  if (!result.ok) throw new Error(result.error);
  invalidateReposCache();
  await hydrateRepos().catch(() => undefined);
}
