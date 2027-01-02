import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { getUsersList, patchUserTopikAccessServer } from "@/lib/server/users/functions";
import { getModulsList, getTopiksList } from "@/lib/server/modul/functions";
import { getFullConfigServer, setRoleAccessServer } from "@/lib/server/config/functions";
import { NAV_KEYS, type NavKey, type User } from "@/lib/cbt/types";
import { ROLE_LABEL } from "@/lib/cbt/roles";
import { tandaiDataUsang } from "@/lib/cbt/repos";
import { Card, CardContent } from "@/components/ui/card";
import { AdminPage, AdminPageHeader } from "@/components/cbt/AdminPage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";

const LABEL: Record<NavKey, string> = {
  dashboard: "Dashboard Utama",
  users: "Kelola Pengguna",
  akademik: "Data Akademik",
  peserta: "Kelola Peserta",
  modul: "Bank Soal & Modul",
  files: "File Manager (Media)",
  ujian: "Kelola Paket Ujian",
  hasil: "Hasil Ujian & Riwayat",
  evaluasi: "Evaluasi Essay",
  laporan: "Laporan & Statistik",
  leaderboard: "Leaderboard Ujian",
  pengaturan: "Pengaturan Sistem",
  tools: "Backup & Restore",
  panduan: "Panduan Pengguna",
  audit: "Audit Trail",

};

export const Route = createFileRoute("/_authenticated/admin/users/roles")({
  component: RolesPage,
  loader: async () => {
    const [allUsers, moduls, topiks, config] = await Promise.all([
      getUsersList(),
      getModulsList(),
      getTopiksList(),
      getFullConfigServer(),
    ]);
    if (!config) throw new Error("Config not found");
    return { allUsers, moduls, topiks, config };
  }
});

const OPERATOR_ROLES = ["admin_prodi", "evaluator"] as const;

function RolesPage() {
  const { allUsers, moduls, topiks, config } = Route.useLoaderData();
  const router = useRouter();

  const [cfg, setCfg] = useState(config);
  const managers = (allUsers as User[]).filter((u: User) => u.role === "admin_prodi" || u.role === "evaluator");

  async function toggleNav(role: (typeof OPERATOR_ROLES)[number], key: NavKey, allowed: boolean) {
    const setAccess = (on: boolean) =>
      setCfg((current) => {
        const rest = (current.roleAccess[role] ?? []).filter((item) => item !== key);
        return { ...current, roleAccess: { ...current.roleAccess, [role]: on ? [...rest, key] : rest } };
      });
    setAccess(allowed);
    const res = await setRoleAccessServer({ data: { role, key, allowed } }).catch(() => null);
    if (!res?.ok) {
      toast.error(res?.error || "Gagal menyimpan hak akses role");
      setAccess(!allowed);
      return;
    }
    tandaiDataUsang();
    await router.invalidate();
  }

  async function patchTopik(u: User, topikIds: string[], mode: "add" | "remove") {
    const res = await patchUserTopikAccessServer({
      data: { userId: u.id, topikIds, mode },
    });
    if (!res.ok) {
      toast.error(res.error ?? "Gagal menyimpan hak akses topik");
      return;
    }
    toast.success("Hak akses topik diperbarui");
    tandaiDataUsang();
    await router.invalidate();
  }

  /** Topik dari mata kuliah akun selalu terbuka dan tidak diatur di sini. */
  const dariMataKuliah = (u: User, t: (typeof topiks)[number]) => {
    const mataKuliahId = t.mataKuliahId ?? moduls.find((m) => m.id === t.modulId)?.mataKuliahId;
    return !!mataKuliahId && u.mataKuliahIds.includes(mataKuliahId);
  };
  const tanpaBatas = (u: User) => u.allowedTopikIds.length === 0 && u.mataKuliahIds.length === 0;
  const topikTerbuka = (u: User, id: string) => tanpaBatas(u) || u.allowedTopikIds.includes(id);

  return (
    <AdminPage>
      <div>
        <Link to="/admin/users" className="text-sm text-muted-foreground hover:underline">
          ← Pengguna
        </Link>
      </div>
      <AdminPageHeader
        title="Hak Akses Role"
        description="Atur menu yang bisa diakses Admin Jurusan dan Evaluator, serta topik mana boleh mereka kelola."
      />

      {OPERATOR_ROLES.map((role) => (
        <Card key={role}>
          <CardContent className="space-y-3 p-6">
            <h3 className="font-medium">Menu yang bisa diakses {ROLE_LABEL[role]}</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {NAV_KEYS.filter((k) => k !== "users" && k !== "pengaturan" && k !== "tools" && k !== "audit").map(
                (k) => (
                  <label key={k} className="flex items-center gap-2 rounded border p-2 text-sm">
                    <Checkbox
                      checked={(cfg.roleAccess[role] ?? []).includes(k)}
                      onCheckedChange={(checked) => toggleNav(role, k, checked === true)}
                    />
                    {LABEL[k]}
                  </label>
                ),
              )}
            </div>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardContent className="space-y-4 p-6">
          <h3 className="font-medium">Topik yang boleh dikelola Admin Jurusan & Evaluator</h3>
          {managers.length === 0 && (
            <p className="text-sm text-muted-foreground">Belum ada Admin Jurusan atau Evaluator.</p>
          )}
          {managers.map((u) => (
            <div key={u.id} className="rounded border p-3">
              <div className="mb-2 font-medium flex items-center justify-between">
                <div>
                  {u.namaLengkap}{" "}
                  <span className="text-label text-muted-foreground">
                    ({u.role === "admin_prodi" ? "Admin Jurusan" : "Evaluator"})
                  </span>
                </div>
              </div>
              <div className="space-y-3">
                {moduls.map((m) => {
                  const ts = topiks.filter((t) => t.modulId === m.id);
                  if (ts.length === 0) return null;
                  const diatur = ts.filter((t) => !dariMataKuliah(u, t));
                  const allSelected = diatur.every((t) => topikTerbuka(u, t.id));
                  return (
                    <div key={m.id} className="border-t border-border pt-2 first:border-t-0 first:pt-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-label font-semibold text-foreground">{m.nama}</span>
                        <div className="flex items-center gap-2 text-label">
                          {diatur.length > 0 && (
                            <button
                              type="button"
                              onClick={() => patchTopik(u, diatur.map((t) => t.id), allSelected ? "remove" : "add")}
                              className="text-primary hover:underline font-medium"
                            >
                              {allSelected ? "Kosongkan Modul Ini" : "Pilih Semua Topik Modul Ini"}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {ts.map((t) => (
                          <label
                            key={t.id}
                            className="flex items-center gap-1.5 rounded border px-2 py-1 text-label hover:bg-accent cursor-pointer"
                          >
                            <Checkbox
                              checked={dariMataKuliah(u, t) || topikTerbuka(u, t.id)}
                              disabled={dariMataKuliah(u, t)}
                              onCheckedChange={() => patchTopik(u, [t.id], topikTerbuka(u, t.id) ? "remove" : "add")}
                            />
                            {t.nama}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {tanpaBatas(u) && (
                <p className="mt-2 text-label text-muted-foreground">
                  (Kosong = boleh akses semua topik)
                </p>
              )}
              {u.mataKuliahIds.length > 0 && (
                <p className="mt-2 text-label text-muted-foreground">
                  Topik dari mata kuliah akun ini selalu terbuka.
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Button asChild variant="outline" size="sm" className="h-9">
        <Link to="/admin/users">← Selesai</Link>
      </Button>
    </AdminPage>
  );
}
