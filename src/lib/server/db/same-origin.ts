/** Permintaan yang mengubah data harus datang dari halaman aplikasi ini sendiri. */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  // Di belakang proxy TLS `request.url` memakai http://, jadi yang dibandingkan hanya host-nya.
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return URL.canParse(origin) && new URL(origin).host === host;
}
