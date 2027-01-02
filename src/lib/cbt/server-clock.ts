// Jam server menurut browser. Hitungannya memakai performance.now(), bukan Date.now(), sehingga jam
// PC yang salah atau diubah di tengah ujian tidak berpengaruh.

let anchor: { server: number; local: number } | null = null;

/** Keterlambatan jaringan hanya bisa membuat perkiraan ini tertinggal, tidak pernah mendahului server. */
export function syncServerClock(serverTime: number): void {
  anchor = { server: serverTime, local: performance.now() };
}

export function serverNow(): number {
  return anchor ? Math.floor(anchor.server + performance.now() - anchor.local) : Date.now();
}
