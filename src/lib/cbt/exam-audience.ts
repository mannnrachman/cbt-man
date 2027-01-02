import type { PenawaranMataKuliah, SesiUjian, Ujian, UnitAkademik, User } from "./types";

export type ExamAudienceMode = "kelas" | "jurusan";

export function getExamAudienceMode(units: Pick<UnitAkademik, "tipe">[]): ExamAudienceMode | null {
  if (units.length === 0) return null;
  if (units.every((unit) => unit.tipe === "kelas")) return "kelas";
  if (units.every((unit) => unit.tipe === "jurusan" || unit.tipe === "prodi")) return "jurusan";
  return null;
}

/** Mahasiswa yang berhak ikut: anggota kelas atau unit ujian, dan siapa pun yang sudah punya sesi. */
export function pesertaUjian<T extends Pick<User, "id" | "role" | "unitId">>(
  ujian: Pick<Ujian, "groupIds">,
  users: T[],
  kelas: Pick<PenawaranMataKuliah, "pesertaIds"> | undefined,
  sesiUjian: Pick<SesiUjian, "pesertaId">[],
): T[] {
  const terdaftar = new Set([...(kelas?.pesertaIds ?? []), ...sesiUjian.map((s) => s.pesertaId)]);
  const unit = new Set(ujian.groupIds);
  return users.filter((u) => u.role === "mahasiswa" && (terdaftar.has(u.id) || (!!u.unitId && unit.has(u.unitId))));
}
