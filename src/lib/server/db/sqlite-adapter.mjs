// Satu-satunya tempat yang tahu cara Prisma 7 membuka SQLite. Dipakai aplikasi,
// prisma.config.ts, seed, script pemeliharaan, dan test.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";

/** Prisma 7 tidak lagi membaca .env sendiri. Variabel yang sudah ada tidak ditimpa. */
export function loadLocalEnv() {
  const file = resolve(process.cwd(), ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

/**
 * Prisma 6 menghitung path relatif dari folder `prisma/`. Pertahankan itu agar
 * `file:./dev.db` tetap menunjuk database yang sama, bukan membuat file kosong baru.
 */
export function resolveSqliteUrl(url) {
  if (!url?.trim()) throw new Error("DATABASE_URL belum diisi.");
  const value = url.trim();
  if (!value.startsWith("file:")) throw new Error("DATABASE_URL harus berupa file SQLite (file:...).");
  const path = value.slice("file:".length).split("?", 1)[0];
  return `file:${resolve(process.cwd(), "prisma", path)}`;
}

export function createSqliteAdapter(url = process.env.DATABASE_URL) {
  return new PrismaBetterSqlite3(
    { url: resolveSqliteUrl(url), timeout: 5000 },
    // Prisma 6 menyimpan DateTime sebagai milidetik. Default adapter adalah teks ISO,
    // yang akan bercampur dengan data lama dan merusak perbandingan kedaluwarsa sesi.
    { timestampFormat: "unixepoch-ms" },
  );
}
