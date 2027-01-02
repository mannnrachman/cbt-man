import type { NavKey, Role } from "./types";

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  admin_prodi: "Admin Jurusan",
  evaluator: "Evaluator",
  mahasiswa: "Mahasiswa",
};

/** Role yang mengelola soal, ujian, token, dan sesi di dalam scope-nya. */
export function isExamManagerRole(role: string): boolean {
  return role === "admin_prodi";
}

/** Semua role staf yang aksesnya dibatasi scope dan menu (bukan super admin). */
export function isOperatorRole(role: string): boolean {
  return isExamManagerRole(role) || role === "evaluator";
}

/** Menu yang menampilkan nilai atau mengelola sesi peserta. */
export const OPERATOR_SESSION_KEYS: NavKey[] = [
  "ujian",
  "hasil",
  "evaluasi",
  "laporan",
  "leaderboard",
];

/** Menu yang halamannya dapat menghapus hasil peserta. */
export const HAPUS_SESI_KEYS: NavKey[] = ["ujian", "hasil"];

/** Menu yang halamannya memantau dan menghentikan pengerjaan yang sedang berjalan. */
export const PANTAU_KEYS: NavKey[] = ["peserta", "ujian"];

/** Menu yang halamannya membuka dan menilai lembar jawaban satu peserta. */
export const LEMBAR_JAWABAN_KEYS: NavKey[] = ["hasil", "evaluasi"];
