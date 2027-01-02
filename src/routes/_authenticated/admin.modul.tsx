import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useRef, useState, useEffect } from "react";
import { hydrateRepos, imporSoal, modulRepo, topikRepo, soalRepo, mataKuliahRepo, useDataPanel } from "@/lib/cbt/repos";
import { muatSoalTopik } from "@/lib/cbt/detail";
import { fileImporTerlaluBesar } from "@/lib/cbt/batas";
import { bacaBank, type Bank } from "@/lib/cbt/impor-soal";
import { pesanGagal } from "@/lib/cbt/pesan-gagal";
import { uid } from "@/lib/cbt/storage";
import type { Modul, Soal } from "@/lib/cbt/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, Trash2, ChevronRight, Upload, FileText, Download, FileUp, Lock, Pencil, AlertTriangle, Search } from "lucide-react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { canManageCourse, visibleModuls, allowedTopikIdSet } from "@/lib/cbt/access";
import { filterModuls } from "@/lib/cbt/modul-filter.mjs";
import { AdminPage, AdminPageHeader, AdminPageContent } from "@/components/cbt/AdminPage";
import { useConfirmDialog } from "@/components/cbt/ConfirmDialog";

export const Route = createFileRoute("/_authenticated/admin/modul")({
  component: ModulRoute,
});

function ModulRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isIndexRoute = pathname === "/admin/modul" || pathname === "/admin/modul/";

  if (!isIndexRoute) {
    return <Outlet />;
  }

  return <ModulPage />;
}

/** Tunggu server; bila ditolak, pesannya sudah ditampilkan repo dan datanya dikembalikan. */
async function saved(repo: { flush: typeof modulRepo.flush }): Promise<boolean> {
  const { ok } = await repo.flush();
  if (!ok) await hydrateRepos().catch(() => undefined);
  return ok;
}

function ModulPage() {
  const { confirm, dialog } = useConfirmDialog();
  const user = useAuthStore((s) => s.user);
  useDataPanel();
  const moduls = visibleModuls(user);
  const allowedSet = allowedTopikIdSet(user);
  const mkList = mataKuliahRepo.all();
  const canEdit = canManageCourse(user, undefined) || mkList.some((mk) => canManageCourse(user, mk.id));
  const canImportBank = canManageCourse(user, undefined);
  const [nama, setNama] = useState("");
  const [mkId, setMkId] = useState<string>("none");
  const [query, setQuery] = useState("");
  const [editingModul, setEditingModul] = useState<Modul | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const [mengimpor, setMengimpor] = useState(false);
  const [masalahImpor, setMasalahImpor] = useState<string[]>([]);
  const belumPasti = useRef<{ teks: string; bank: Bank } | null>(null);

  const shown = filterModuls(moduls, query);

  async function add() {
    if (!canEdit) return;
    if (!nama.trim()) {
      toast.error("Nama modul wajib diisi");
      return;
    }
    if (mkId === "none" || !mkId) {
      toast.error("Wajib memilih Mata Kuliah untuk modul baru!");
      return;
    }
    modulRepo.upsert({ id: uid("m_"), nama: nama.trim(), aktif: true, mataKuliahId: mkId });
    const ok = await saved(modulRepo);
    if (!ok) return;
    setNama("");
    setMkId("none");
    toast.success("Modul ditambahkan");
  }

  async function remove(id: string) {
    if (!canEdit) return;
    const topiks = topikRepo.all().filter((t) => t.modulId === id);
    if (topiks.length) {
      toast.error("Hapus topik di dalam modul ini dulu");
      return;
    }
    if (!(await confirm({ title: "Hapus modul", description: "Hapus modul ini?", confirmLabel: "Hapus" }))) return;
    modulRepo.remove(id);
    const ok = await saved(modulRepo);
    if (ok) toast.success("Modul dihapus");
  }

  async function exportBank(modul: Modul) {
    let topik = topikRepo.all().filter((t) => t.modulId === modul.id);
    if (allowedSet) {
      topik = topik.filter((t) => allowedSet.has(t.id));
    }
    const soal: Soal[] = [];
    try {
      for (const t of topik) soal.push(...(await muatSoalTopik(t.id)));
    } catch (error) {
      toast.error(`Bank soal tidak diunduh: ${error instanceof Error ? error.message : "data gagal dimuat."}`);
      return;
    }
    const bank: Bank = { app: "cbtman-bank", version: 1, modul, topik, soal };
    const blob = new Blob([JSON.stringify(bank, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${modul.nama.replace(/\s+/g, "_")}.bank.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importBank(file: File) {
    if (!canImportBank) {
      toast.error("Import bank JSON hanya untuk admin / operator tanpa batasan topik");
      return;
    }
    setMasalahImpor([]);
    const terlaluBesar = fileImporTerlaluBesar(file);
    if (terlaluBesar) {
      toast.error(terlaluBesar);
      return;
    }
    setMengimpor(true);
    try {
      const teks = await file.text();
      // File yang sama dikirim ulang dengan ID yang sama, supaya percobaan kedua tidak membuat modul kembar.
      const hasil = belumPasti.current?.teks === teks ? belumPasti.current : bacaBank(teks);
      if ("masalah" in hasil) {
        setMasalahImpor(hasil.masalah);
        return;
      }
      const { modul, topik, soal } = hasil.bank;
      if (!modul.mataKuliahId || !mkList.some((mk) => mk.id === modul.mataKuliahId)) {
        toast.error("Mata Kuliah pada file import tidak valid atau sudah dihapus. Import dibatalkan.");
        return;
      }
      belumPasti.current = { teks, bank: hasil.bank };
      const disimpan = await imporSoal({ soal, bank: { modul, topik } });
      if (!disimpan.ok) {
        toast.error(disimpan.error ?? "Impor gagal. Tidak ada soal yang disimpan.");
        return;
      }
      belumPasti.current = null;
      toast.success(`Bank diimport: ${modul.nama} — ${topik.length} topik, ${soal.length} soal`);
    } catch (err) {
      console.error("Impor belum terkirim", err);
      toast.error(`Impor belum selesai. ${pesanGagal(err)} Pilih file yang sama untuk mengulang.`);
    } finally {
      setMengimpor(false);
    }
  }

  return (
    <AdminPage className="">
      <AdminPageHeader
        title="Bank Soal"
        description="Mata Kuliah → Modul → Topik → Soal. Kelola soal sebelum dimasukkan ke paket ujian."
        action={
          canEdit && (
            <div className="flex items-center gap-2">
              <input
                ref={importRef}
                type="file"
                accept="application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importBank(f);
                  e.target.value = "";
                }}
              />
              {canImportBank && (
                <Button size="sm" variant="outline" disabled={mengimpor} onClick={() => importRef.current?.click()} className="h-9">
                  <FileUp className="mr-2 h-4 w-4" /> {mengimpor ? "Mengimpor…" : "Import JSON"}
                </Button>
              )}
              <Button size="sm" variant="outline" className="h-9" asChild>
                <Link to="/admin/modul/import"><Upload className="mr-2 h-4 w-4" /> Import Excel</Link>
              </Button>
              <Button size="sm" variant="outline" className="h-9" asChild>
                <Link to="/admin/modul/import-word"><FileText className="mr-2 h-4 w-4" /> Import Word</Link>
              </Button>
            </div>
          )
        }
      />

      {masalahImpor.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Bank soal belum diimpor ({masalahImpor.length} masalah)</AlertTitle>
          <AlertDescription>
            <p>Perbaiki soal berikut di bank asalnya, ekspor ulang, lalu impor lagi.</p>
            <ul className="mt-2 max-h-64 list-disc space-y-1 overflow-y-auto pl-5">
              {masalahImpor.map((item, i) => <li key={i}>{item}</li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {/* Search */}
      <div className="relative w-full max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Cari modul..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-9 pl-9"
        />
      </div>

      {canEdit && (
        <AdminPageContent className="p-4">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-foreground">Buat Modul Baru</h2>
            <p className="mt-1 text-label text-muted-foreground">Tambahkan modul dan hubungkan dengan mata kuliah.</p>
          </div>
          <form
            onSubmit={(e) => { e.preventDefault(); add(); }}
            className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-module-name">Nama Modul</Label>
              <Input
                id="new-module-name"
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                placeholder="Modul Pemrograman Dasar"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-module-course">Mata Kuliah</Label>
              <Select value={mkId} onValueChange={setMkId}>
                <SelectTrigger id="new-module-course">
                  <SelectValue placeholder="Pilih Mata Kuliah" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" disabled>Pilih Mata Kuliah</SelectItem>
                  {mkList.map(m => (
                    <SelectItem key={m.id} value={m.id}>{m.nama}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={!nama.trim() || mkId === "none"}>
              <Plus className="mr-2 h-4 w-4" />
              Buat Modul
            </Button>
          </form>
        </AdminPageContent>
      )}

      <AdminPageContent className="bg-transparent border-0 p-0 shadow-none">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {shown.map((m) => {
            const tAll = topikRepo.all().filter((t) => t.modulId === m.id);
            const t = allowedSet ? tAll.filter((x) => allowedSet.has(x.id)) : tAll;
            const tIds = new Set(t.map((x) => x.id));
            const sCount = soalRepo.all().filter((s) => tIds.has(s.topikId)).length;
            const mkName = m.mataKuliahId ? mkList.find((x) => x.id === m.mataKuliahId)?.nama : null;

            return (
              <div key={m.id} className="group relative flex flex-col justify-between p-5 rounded-lg border border-border bg-card hover:border-primary/40 dark:hover:border-primary/40 transition-all duration-300 ease-spring gap-4 overflow-hidden">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 dark:bg-primary/10 text-primary group-hover:bg-primary/15 dark:group-hover:bg-primary/20 transition-colors duration-300 ease-spring">
                    <FileText className="h-6 w-6 translate-y-[-0.5px]" />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5 pt-1">
                    <Link to="/admin/modul/$id/topik" params={{ id: m.id }} className="text-base font-semibold text-foreground hover:text-primary dark:hover:text-primary transition-colors duration-300 ease-spring line-clamp-2 after:absolute after:inset-0">
                      {m.nama}
                    </Link>
                    {mkName ? (
                      <div className="relative z-10">
                        <span className="px-2.5 py-0.5 rounded-md bg-muted text-label font-semibold text-muted-foreground">
                          {mkName}
                        </span>
                      </div>
                    ) : (
                      <div className="relative z-10">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-warn/10 text-label font-semibold text-warn border border-warn/30">
                          <AlertTriangle className="h-3 w-3" /> Tanpa Mata Kuliah
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between mt-2 pt-4 border-t border-border">
                  <div className="flex items-center gap-4 text-label font-medium text-muted-foreground">
                    <span className="flex items-center gap-1.5"><FileText className="w-4 h-4 text-muted-foreground translate-y-[-0.5px]"/> {t.length} Topik</span>
                    <span className="flex items-center gap-1.5"><ChevronRight className="w-4 h-4 text-muted-foreground translate-y-[-0.5px]"/> {sCount} Soal</span>
                  </div>

                  <div className="flex items-center gap-1 relative z-10">
                    {canManageCourse(user, m.mataKuliahId) && (
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-primary/10 dark:hover:bg-primary/20 transition-colors duration-300" onClick={() => { setEditingModul(m); setEditDialogOpen(true); }} title="Edit Modul">
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-primary/10 dark:hover:bg-primary/20 transition-colors duration-300" onClick={() => exportBank(m)} title="Export JSON">
                      <Download className="h-4 w-4" />
                    </Button>
                    {canManageCourse(user, m.mataKuliahId) && (
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors duration-300" onClick={() => remove(m.id)} title="Hapus">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {shown.length === 0 && (
            <div className="col-span-full p-12 text-center border-2 border-dashed border-border rounded-lg">
              <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground">
                <FileText className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">Belum ada modul bank soal.</p>
              </div>
            </div>
          )}
        </div>
      </AdminPageContent>

      <EditModulDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        modul={editingModul}
        mkList={mkList}
      />
      {dialog}
    </AdminPage>
  );
}

function EditModulDialog({
  open,
  onOpenChange,
  modul,
  mkList,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modul: Modul | null;
  mkList: ReturnType<typeof mataKuliahRepo.all>;
}) {
  const [nama, setNama] = useState(modul?.nama ?? "");
  const [mkId, setMkId] = useState(modul?.mataKuliahId ?? "none");

  // Sync state on open
  useEffect(() => {
    if (open && modul) {
      setNama(modul.nama);
      setMkId(modul.mataKuliahId ?? "none");
    }
  }, [open, modul]);

  async function save() {
    if (!modul) return;
    if (!nama.trim()) {
      toast.error("Nama modul tidak boleh kosong");
      return;
    }
    if (mkId === "none" || !mkId) {
      toast.error("Pilih Mata Kuliah yang valid");
      return;
    }
    modulRepo.upsert({
      ...modul,
      nama: nama.trim(),
      mataKuliahId: mkId,
    });
    const ok = await saved(modulRepo);
    if (!ok) return;
    toast.success("Modul berhasil diperbarui");
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Modul Bank Soal</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Nama Modul</Label>
            <Input
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              placeholder="Modul Pemrograman Dasar"
            />
          </div>
          <div className="space-y-2">
            <Label>Mata Kuliah *</Label>
            <Select value={mkId} onValueChange={setMkId}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih Mata Kuliah" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none" disabled>Pilih Mata Kuliah</SelectItem>
                {mkList.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.nama}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={save}>Simpan Perubahan</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
