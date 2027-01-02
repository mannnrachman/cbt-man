/** Role yang mengelola soal, ujian, token, dan sesi di dalam scope-nya. */
export function isExamManagerRole(role: string): boolean {
  return role === "admin_prodi";
}

/** Semua role staf yang aksesnya dibatasi scope dan menu (bukan super admin). */
export function isOperatorRole(role: string): boolean {
  return isExamManagerRole(role) || role === "evaluator";
}
