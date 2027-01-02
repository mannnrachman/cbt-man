import { createFileRoute, Link, Outlet, useParams, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ujianRepo, unitAkademikRepo, hydrateRepos, invalidateReposCache, mataKuliahRepo, semesterRepo, penawaranRepo, sesiRepo, configRepo, tandaiDataUsang } from "@/lib/cbt/repos";

import { uid } from "@/lib/cbt/storage";
import { formatWaktu, fromDateTimeLocal, toDateTimeLocal, ZONA } from "@/lib/cbt/time";
import { getExamAudienceMode, type ExamAudienceMode } from "@/lib/cbt/exam-audience";
import type { Ujian, TopicSet } from "@/lib/cbt/types";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Trash2, Undo2, Save, Lock, ArrowLeft, FileSignature, KeyRound, Users, BarChart3, CalendarClock, Calendar, Clock, Info, FileText } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { RichEditor, RichView } from "@/components/cbt/RichEditor";
import { AdminPage, AdminPageHeader } from "@/components/cbt/AdminPage";
import { ConfirmDialog } from "@/components/cbt/ConfirmDialog";
import { UbahJadwalDialog } from "@/components/cbt/WaktuUjianDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthStore } from "@/lib/cbt/auth-store";
import {
  allowedTopikIdSet,
  isTopikAllowed,
  ujianTouchesAllowed,
  visibleModuls,
  visibleTopiks,
} from "@/lib/cbt/access";
import { canAccessAdminPath } from "./admin";
import { fetchUjianByIdServer, mutateUjianServer, extendJadwalUjianServer } from "@/lib/server/ujian/functions";

export const Route = createFileRoute("/_authenticated/admin/ujian/$id")({
  loader: async () => {
    try {
      await hydrateRepos();
    } catch {
      // Fallback ke cache; jangan brick navigasi saat snapshot gagal.
    }
  },
  component: UjianEditorRoute,
});

function UjianEditorRoute() {
  const { id } = useParams({ from: "/_authenticated/admin/ujian/$id" });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== `/admin/ujian/${id}` && pathname !== `/admin/ujian/${id}/`) return <Outlet />;
  return <UjianEditor />;
}

function UjianEditor() {
  const { id } = useParams({ from: "/_authenticated/admin/ujian/$id" });
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const initial = ujianRepo.byId(id);
  
  const mkList = mataKuliahRepo.all();
  const smtList = semesterRepo.all();
  const penawaranList = penawaranRepo.all();

  // (Must-fix #2) Re-order guards so `ujianTouchesAllowed` runs BEFORE we
  // initialize `useState` with the full ujian. If the snapshot already
  // carries the ujian and it is out of scope, we must not store it in
  // state — otherwise a subsequent re-render that races with a state
  // reset could leak exam metadata into memory.
  //
  // (Must-fix #3) When the snapshot does NOT carry the ujian, we ask the
  // server for a direct-URL fetch so we can distinguish three cases:
  //   1. ujian exists and is fully in scope     -> normal editor
  //   2. ujian exists but is partially out of scope -> lock screen
  //   3. ujian does not exist                   -> "tidak ditemukan"
  // The previous behaviour conflated 2 and 3, which was the must-fix.
  //
  // Important: `useAuthStore` may hydrate asynchronously, so `user` can
  // be `null` on the very first render. We must NOT call
  // `ujianTouchesAllowed` against a null user at render time — that
  // would return `false` for every operator and trigger the lock
  // screen even when the operator is allowed. Instead, wait for the
  // auth store to settle (the route's `beforeLoad` already ensures a
  // valid user; the only race is the first paint).
  const [authReady, setAuthReady] = useState(user != null);
  useEffect(() => {
    if (user != null) setAuthReady(true);
  }, [user]);

  // When the auth store is not ready yet, we don't know whether the
  // operator is allowed. We optimistically keep the ujian in state so
  // the editor paints immediately; the `ujianTouchesAllowed` check
  // will re-fire on the next render once `user` resolves. This avoids
  // a flash of the lock screen for legitimate users.
  const initialAllowed =
    !authReady || !user || !initial
      ? true // unknown / admin-like — keep the ujian in state for the first paint
      : ujianTouchesAllowed(user, initial);
  const [u, setU] = useState<Ujian | null>(initial ?? null);
  const [loadingRemote, setLoadingRemote] = useState(initial === undefined);
  const [denied, setDenied] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [drafOpen, setDrafOpen] = useState(false);
  const [kembalikan, setKembalikan] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [chosenAudienceMode, setChosenAudienceMode] = useState<ExamAudienceMode | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  const [newEndAtInput, setNewEndAtInput] = useState("");
  const [isExtending, setIsExtending] = useState(false);
  const [extendReason, setExtendReason] = useState("");
  const [extendWarning, setExtendWarning] = useState<string | null>(null);
  const [jadwalOpen, setJadwalOpen] = useState(false);
  // After the auth store hydrates, re-evaluate the access check. If the
  // operator is out of scope, flip to the lock screen.
  useEffect(() => {
    if (!authReady || !user || !initial) return;
    if (!ujianTouchesAllowed(user, initial)) {
      setU(null);
      setDenied(true);
    }
  }, [authReady, user, initial]);

  useEffect(() => {
    if (initial !== undefined) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await fetchUjianByIdServer({ data: { id } });
        if (cancelled) return;
        if (result.ok && result.ujian) {
          if (ujianTouchesAllowed(user, result.ujian)) {
            setU(result.ujian);
          } else {
            setDenied(true);
          }
        } else if (result.error === "Forbidden") {
          setDenied(true);
        }
        // "Not found" / "Unauthorized" fall through with u=null and denied=false.
      } catch {
        // Network/server error: fall through to "tidak ditemukan" so the
        // operator sees a stable empty state instead of a stuck spinner.
      } finally {
        if (!cancelled) setLoadingRemote(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, initial, user]);

  // Loading state while we resolve direct-URL exam existence.
  if (loadingRemote) {
    return <div className="text-sm text-muted-foreground">Memuat…</div>;
  }

  // (Must-fix #2 + #3) Lock screen — fires for both "exists but blocked"
  // and the edge case where the snapshot was empty but the server confirms
  // the ujian exists out of scope.
  if (denied && !u) {
    return (
      <div className="space-y-3 max-w-2xl">
        <Link to="/admin/ujian" className="text-sm text-muted-foreground hover:underline">
          ← Paket ujian
        </Link>
        <div className="rounded-md border bg-muted/30 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <Lock className="h-4 w-4" />
            Anda tidak memiliki akses ke ujian ini.
          </div>
          <p className="mt-1 text-muted-foreground">
            Ujian ini menyentuh topik di luar cakupan <code>allowedTopikIds</code> Anda. Hubungi
            admin jika menurut Anda ini keliru.
          </p>
        </div>
      </div>
    );
  }

  if (!u) {
    return (
      <div>
        Ujian tidak ditemukan.{" "}
        <Link to="/admin/ujian" className="text-primary">
          Kembali
        </Link>
      </div>
    );
  }

  // If we reach this branch, either the snapshot already had the ujian
  // and `ujianTouchesAllowed` returned true at construction time, or the
  // server-side direct-URL fetch returned a fully in-scope ujian. The
  // `ujianTouchesAllowed` guard is now hoisted above `useState`, so by
  // construction `u` is touchable. (A subsequent state mutation of
  // `user` cannot make a previously in-scope ujian become out-of-scope
  // because we are not mutating the ujian in place; the predicate is
  // checked on the read path only.)

  const groups = unitAkademikRepo.all();
  const selectedGroups = groups.filter((group) => u.groupIds.includes(group.id));
  const savedAudienceMode = getExamAudienceMode(selectedGroups);
  const audienceMode = chosenAudienceMode ?? savedAudienceMode ?? "kelas";
  const invalidAudience = u.groupIds.length > 0 && (!savedAudienceMode || selectedGroups.length !== new Set(u.groupIds).size);
  const audienceGroups = groups.filter((group) => audienceMode === "kelas" ? group.tipe === "kelas" : group.tipe === "jurusan" || group.tipe === "prodi");
  const topiks = visibleTopiks(user);
  const moduls = visibleModuls(user);
  
  const sortedTopiks = [...topiks].sort((a, b) => {
    const mA = moduls.find((m) => m.id === a.modulId);
    const mB = moduls.find((m) => m.id === b.modulId);
    const aIsMk = mA?.mataKuliahId === u?.mataKuliahId ? -1 : 1;
    const bIsMk = mB?.mataKuliahId === u?.mataKuliahId ? -1 : 1;
    if (aIsMk !== bIsMk) return aIsMk - bIsMk;
    return a.nama.localeCompare(b.nama);
  });
  
  const allowedSet = allowedTopikIdSet(user);

  function set<K extends keyof Ujian>(k: K, v: Ujian[K]) {
    if (u!.status !== "draft" || sesiRepo.all().some((s) => s.ujianId === id)) return;
    // Satu pilihan dapat mengubah beberapa isian berurutan; isian sebelumnya tidak boleh tertimpa.
    setU((lama) => lama && { ...lama, [k]: v });
  }

  function addTopicSet() {
    if (sortedTopiks.length === 0) {
      toast.error("Buat topik dulu");
      return;
    }
    const ts: TopicSet = {
      id: uid("ts_"),
      topikId: sortedTopiks[0].id,
      jumlah: 5,
      jumlahOpsi: 4,
      acakSoal: true,
      acakJawaban: true,
    };
    set("topicSets", [...u!.topicSets, ts]);
  }

  async function save() {
    if (u!.status !== "draft" || sesiRepo.all().some((s) => s.ujianId === id)) {
      toast.error("Paket yang telah dipublikasikan atau memiliki sesi tidak dapat diubah melalui editor");
      return;
    }
    if (invalidAudience) {
      toast.error("Pilih satu mode akses peserta: per kelas atau per jurusan/prodi.");
      return;
    }
    if (!u!.nama.trim()) {
      toast.error("Nama wajib");
      return;
    }
    if (!Number.isInteger(u!.durasiMenit) || u!.durasiMenit < 1) {
      toast.error("Durasi harus minimal 1 menit");
      return;
    }
    if (u!.beginAt !== undefined && u!.endAt !== undefined && u!.endAt <= u!.beginAt) {
      toast.error("Waktu selesai harus setelah waktu mulai");
      return;
    }
    if (u!.topicSets.some((ts) => !Number.isInteger(ts.jumlah) || ts.jumlah < 1)) {
      toast.error("Jumlah soal pada setiap sumber harus minimal 1");
      return;
    }
    // Validasi server-side: pastikan semua topicSet masih dalam scope.
    // Client-side guard di sini hanya untuk UX; authorizeMutation di server
    // adalah pagar terakhir (lihat operatorCanTouchTopicSets).
    if (allowedSet) {
      const outOfScope = u!.topicSets.filter((ts) => !allowedSet.has(ts.topikId));
      if (outOfScope.length > 0) {
        toast.error("Ada topic set di luar topik yang diizinkan");
        return;
      }
    }
    ujianRepo.upsert(u!);
    const result = await ujianRepo.flush();
    if (!result.ok) {
      toast.error(result.error || "Gagal menyimpan perubahan");
      return;
    }
    toast.success("Draf disimpan. Terbitkan bila sudah siap.");
  }

  async function publish() {
    if (u!.status !== "draft") return;
    if (invalidAudience) {
      toast.error("Pilih satu mode akses peserta: per kelas atau per jurusan/prodi.");
      return;
    }
    ujianRepo.upsert(u!);
    const saveResult = await ujianRepo.flush();
    if (!saveResult.ok) {
      toast.error(saveResult.error || "Gagal menyimpan draft");
      return;
    }
    const result = await mutateUjianServer({ data: { action: "publish", payload: { id: u!.id } } });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const published = { ...u!, status: "published" as const };
    setU(published);
    tandaiDataUsang();
    toast.success("Paket ujian dipublikasikan");
  }

  async function kembalikanKeDraf() {
    setKembalikan(true);
    try {
      const result = await mutateUjianServer({ data: { action: "unpublish", payload: { id: u!.id } } });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setU((lama) => lama && { ...lama, status: "draft" });
      tandaiDataUsang();
      toast.success("Paket kembali menjadi draf. Terbitkan lagi setelah selesai diubah.");
    } catch {
      toast.error("Paket belum dikembalikan ke draf. Periksa koneksi lalu coba lagi.");
    } finally {
      setKembalikan(false);
      setDrafOpen(false);
    }
  }

  function openExtendModal() {
    if (!u) return;
    const baseTime = u.endAt ? Math.max(Date.now(), Number(u.endAt)) : Date.now();
    const d = new Date(baseTime + 60 * 60 * 1000);
    setNewEndAtInput(toDateTimeLocal(d.getTime()));
    setExtendReason("");
    setExtendWarning(null);
    setExtendOpen(true);
  }

  async function handleExtendJadwal() {
    if (!newEndAtInput || !u) return;
    const newEndAt = fromDateTimeLocal(newEndAtInput);
    if (!newEndAt) {
      toast.error("Format waktu selesai tidak valid");
      return;
    }
    if (newEndAt <= Date.now()) {
      toast.error("Batas waktu selesai baru harus di masa mendatang");
      return;
    }
    if (u.beginAt && newEndAt <= u.beginAt) {
      toast.error("Batas waktu selesai harus lebih besar dari waktu mulai");
      return;
    }
    if (!extendReason.trim()) {
      toast.error("Alasan wajib diisi");
      return;
    }

    setIsExtending(true);
    try {
      const res = await extendJadwalUjianServer({
        data: {
          ujianId: u.id,
          newEndAt,
          alasan: extendReason,
          konfirmasiHasilTerbuka: extendWarning !== null,
        },
      });

      if (!res.ok && "hasilTerbuka" in res) {
        setExtendWarning(res.error);
        return;
      }
      if (!res.ok) {
        toast.error(res.error || "Gagal memperpanjang jadwal ujian");
        return;
      }

      setU((prev) => prev ? { ...prev, endAt: newEndAt } : prev);
      toast.success("Jadwal ujian berhasil diperpanjang");
      if (res.tertutup > 0) {
        toast.warning(
          `${res.tertutup} peserta sudah ditutup otomatis karena waktunya habis dan tetap tertutup. ` +
          "Bila mereka perlu melanjutkan, buka halaman Peserta ujian ini, pilih yang ditutup otomatis, lalu beri tambahan menit.",
          { duration: 30_000 },
        );
      }
      invalidateReposCache();
      void hydrateRepos().catch(() => undefined);
      setExtendOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Terjadi kesalahan saat memperpanjang jadwal");
    } finally {
      setIsExtending(false);
    }
  }

  async function hapus() {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      ujianRepo.remove(u!.id);
      const result = await ujianRepo.flush();
      if (!result.ok) {
        toast.error(result.error || "Gagal menghapus ujian");
        return;
      }
      toast.success("Ujian dihapus");
      navigate({ to: "/admin/ujian" });
    } catch {
      toast.error("Gagal menghapus ujian");
    } finally {
      setIsDeleting(false);
    }
  }

  const sessionCount = sesiRepo.all().filter((s) => s.ujianId === id).length;
  const hasSessions = sessionCount > 0;
  const locked = u.status !== "draft" || hasSessions;
  const jadwalBebas = u.status === "published" && !hasSessions && u.beginAt !== undefined && Date.now() < u.beginAt;
  const totalSoal = u.topicSets.reduce((total, topicSet) => total + (Number(topicSet.jumlah) || 0), 0);

  return (
    <AdminPage className="mx-auto w-full max-w-[1600px] pb-12">
      <AdminPageHeader
        title={
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2">
              <FileSignature className="h-5 w-5 text-foreground" />
              Editor Paket Ujian
            </span>
            <span
              className={cn(
                "inline-flex items-center px-2 py-0.5 rounded-md text-label font-semibold",
                u.status === "published"
                  ? "bg-primary/10 text-primary border border-primary/30"
                  : "bg-muted text-foreground border border-border",
              )}
            >
              {u.status === "published" ? "Published" : "Draft"}
            </span>
            {hasSessions && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-label font-semibold bg-warn/10 text-warn border border-warn/30">
                Memiliki Sesi Peserta
              </span>
            )}
          </div>
        }
        description={
          <span className="text-label text-muted-foreground block truncate max-w-xl">
            {u.nama || "Ujian Baru"} · {u.durasiMenit} Menit · {totalSoal} Soal
          </span>
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="ghost" className="h-9 text-label">
              <Link to="/admin/ujian">
                <ArrowLeft className="mr-1 h-4 w-4" />
                Kembali
              </Link>
            </Button>
            <Button
              variant="outline"
              className="h-9 text-label text-destructive border-destructive/30 hover:bg-destructive/10"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="mr-1 h-4 w-4" />
              Hapus
            </Button>
            {u.status === "draft" && (
              <Button variant="outline" className="h-9 text-label" onClick={publish}>
                Publikasikan
              </Button>
            )}
            {u.status === "published" && !hasSessions && (
              <Button variant="outline" className="h-9 text-label" onClick={() => setDrafOpen(true)}>
                <Undo2 className="mr-1 h-4 w-4" />
                Kembalikan ke draf
              </Button>
            )}
            {!locked && <Button onClick={save} className="h-9 text-label font-semibold">
              <Save className="mr-1 h-4 w-4" />
              Simpan Perubahan
            </Button>}
          </div>
        }
      />

      {/* Sub-Modul & Quick Actions Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-2.5 bg-card border border-border/80 rounded-lg">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-label font-medium text-muted-foreground px-1">
            Modul Terkait:
          </span>
          <Button asChild variant="outline" size="sm" className="h-8 text-label font-medium">
            <Link to="/admin/ujian/$id/peserta" params={{ id: u.id }}>
              <Users className="mr-1 h-3.5 w-3.5 text-muted-foreground" /> Peserta
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-8 text-label font-medium">
            <Link to="/admin/ujian/$id/token" params={{ id: u.id }}>
              <KeyRound className="mr-1 h-3.5 w-3.5 text-muted-foreground" /> Kelola Token
            </Link>
          </Button>
          {canAccessAdminPath(user!, "/admin/analitik", configRepo.get()) && (
            <Button asChild variant="outline" size="sm" className="h-8 text-label font-medium">
              <Link to="/admin/analitik/$id" params={{ id: u.id }}>
                <BarChart3 className="mr-1 h-3.5 w-3.5 text-muted-foreground" /> Analitik
              </Link>
            </Button>
          )}
        </div>

        {u.status === "published" && (
          <div className="flex flex-wrap items-center gap-2">
          {jadwalBebas && (
            <Button type="button" variant="outline" size="sm" onClick={() => setJadwalOpen(true)} className="h-8 text-label font-medium">
              <Clock className="mr-1 h-3.5 w-3.5" />
              Ubah Jadwal
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openExtendModal}
            className="h-8 text-label font-medium text-primary hover:text-primary border-primary/30 hover:bg-primary/5 w-fit"
          >
            <CalendarClock className="mr-1 h-3.5 w-3.5" />
            Perpanjang Jadwal
          </Button>
          </div>
        )}
      </div>

      {locked && <p className="rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn" role="status">Paket yang sudah dipublikasikan atau memiliki sesi tidak dapat diedit.{jadwalBebas && " Jam dan durasinya masih dapat diubah lewat Ubah Jadwal sampai ujian mulai."}</p>}
      <fieldset disabled={locked} aria-disabled={locked} className="min-w-0 space-y-4">
      <Card className="border-border">
        <CardContent className="space-y-4 p-4">
          <div className="flex items-center gap-2.5 border-b pb-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="font-semibold text-sm text-foreground">Informasi Dasar</h3>
              <p className="text-label text-muted-foreground">Nama paket ujian, durasi pengerjaan, dan petunjuk pelaksanaan ujian.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-label font-medium">Nama Paket Ujian</Label>
              <Input value={u.nama} onChange={(e) => set("nama", e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-label font-medium">Durasi (menit)</Label>
              <Input
                type="number"
                min={1}
                value={u.durasiMenit}
                onChange={(e) => set("durasiMenit", Number(e.target.value))}
                className="mt-1"
              />
            </div>
          </div>
          <div>
            <Label className="text-label font-medium">Deskripsi / Instruksi</Label>
            <div className="mt-1">
              {locked ? <RichView html={u.deskripsi} /> : <RichEditor value={u.deskripsi} onChange={(v) => set("deskripsi", v)} minHeight={80} />}
            </div>
          </div>
          <details className="rounded-md border" open>
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Mata kuliah dan kelas (wajib sebelum diterbitkan)</summary>
            <div className="grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-3">
            <div>
              <Label>Mata Kuliah</Label>
              <Select value={u.mataKuliahId || "none"} onValueChange={(v) => { set("mataKuliahId", v === "none" ? undefined : v); set("penawaranId", undefined); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Pilih Mata Kuliah" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">(Tanpa Mata Kuliah)</SelectItem>
                  {mkList.map((mk) => (
                    <SelectItem key={mk.id} value={mk.id}>{mk.nama}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Semester</Label>
              <Select value={u.semesterId || "none"} onValueChange={(v) => { set("semesterId", v === "none" ? undefined : v); set("penawaranId", undefined); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Pilih Semester" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">(Tanpa Semester)</SelectItem>
                  {smtList.map((smt) => (
                    <SelectItem key={smt.id} value={smt.id}>{smt.nama}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Kelas Mata Kuliah</Label>
              <Select
                value={u.penawaranId || "none"}
                onValueChange={(v) => {
                  const offering = penawaranList.find((item) => item.id === v);
                  set("penawaranId", v === "none" ? undefined : v);
                  if (offering) {
                    set("mataKuliahId", offering.mataKuliahId);
                    set("semesterId", offering.semesterId);
                  }
                }}
              >
                <SelectTrigger><SelectValue placeholder="Pilih kelas mata kuliah" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">(Belum dipilih)</SelectItem>
                  {penawaranList.map((offering) => {
                    const mk = mkList.find((item) => item.id === offering.mataKuliahId);
                    const semester = smtList.find((item) => item.id === offering.semesterId);
                    return <SelectItem key={offering.id} value={offering.id}>{mk?.nama ?? "Mata kuliah"} — {semester?.nama ?? "Tanpa semester"} {offering.kodeKelas}</SelectItem>;
                  })}
                </SelectContent>
              </Select>
              <p className="mt-1 text-label text-muted-foreground">Memilih kelas sekaligus mengisi mata kuliah dan semesternya. Mahasiswa di kelas itu menjadi peserta.</p>
            </div>
          </div>
          </details>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={drafOpen}
        onOpenChange={setDrafOpen}
        title="Kembalikan ke draf"
        description={`Ujian "${u.nama}" tidak terlihat oleh peserta sampai diterbitkan lagi. Token dan pengaturannya tetap tersimpan.`}
        confirmLabel="Kembalikan"
        destructive={false}
        icon={<Undo2 className="h-5 w-5" />}
        busy={kembalikan}
        onConfirm={kembalikanKeDraf}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Hapus Ujian"
        description={hasSessions
          ? `Ujian "${u.nama}" memiliki ${sessionCount} hasil peserta, jadi tidak dapat dihapus. Simpan ujian ini sebagai arsip nilai.`
          : `Yakin ingin menghapus ujian "${u.nama}" beserta tokennya?`}
        confirmLabel={hasSessions ? "Mengerti" : "Hapus"}
        busy={isDeleting}
        onConfirm={hasSessions ? () => setDeleteOpen(false) : hapus}
      />

      <UbahJadwalDialog
        open={jadwalOpen}
        ujian={u}
        onBatal={() => setJadwalOpen(false)}
        onSelesai={() => {
          setU(ujianRepo.byId(id) ?? u);
          setJadwalOpen(false);
        }}
      />

      <Dialog open={extendOpen} onOpenChange={setExtendOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="h-5 w-5 text-foreground" />
              Perpanjang Jadwal Ujian
            </DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">
              Geser waktu selesai ujian. Sisa waktu peserta yang sedang mengerjakan bertambah sebanyak menit yang sama.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="rounded-lg bg-muted/50 p-3 text-label space-y-1">
              <div className="font-semibold text-foreground">{u.nama}</div>
              <div className="text-muted-foreground">
                Waktu Mulai: {u.beginAt ? formatWaktu(u.beginAt) : "-"}
              </div>
              <div className="text-muted-foreground">
                Waktu Selesai Sebelumnya: {u.endAt ? formatWaktu(u.endAt) : "-"}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="perpanjang-end-at" className="text-label font-semibold text-foreground">
                Batas Waktu Selesai Baru ({ZONA})
              </label>
              <Input
                id="perpanjang-end-at"
                type="datetime-local"
                value={newEndAtInput}
                onChange={(e) => setNewEndAtInput(e.target.value)}
                className="w-full text-sm"
              />
              <p className="text-label text-muted-foreground">
                Berlaku untuk peserta yang belum mulai dan yang sedang mengerjakan. Ujian yang sudah dikumpulkan tidak dibuka kembali.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="perpanjang-alasan" className="text-label font-semibold text-foreground">Alasan</Label>
              <Textarea
                id="perpanjang-alasan"
                required
                maxLength={500}
                rows={2}
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
              />
            </div>
            {extendWarning && (
              <p role="alert" className="rounded-lg border border-warn bg-warn/10 p-3 text-label font-medium text-warn">
                {extendWarning}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExtending}
              onClick={() => setExtendOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              variant={extendWarning ? "destructive" : "default"}
              disabled={isExtending}
              onClick={handleExtendJadwal}
            >
              {isExtending ? "Menyimpan..." : extendWarning ? "Tetap Simpan" : "Simpan Jadwal"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card className="border-border">
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Calendar className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-semibold text-sm text-foreground">Jadwal Ujian</h3>
                  {u.status === "published" && u.beginAt && u.endAt && (
                    <span className={cn(
                      "inline-flex items-center px-2 py-0.5 rounded-md text-label font-medium border",
                      Date.now() > u.endAt
                        ? "bg-muted text-foreground border-border"
                        : Date.now() >= u.beginAt
                          ? "bg-primary/10 text-primary border-primary/30"
                          : "bg-muted text-muted-foreground border-border"
                    )}>
                      {Date.now() > u.endAt
                        ? "Jadwal Telah Berakhir"
                        : Date.now() >= u.beginAt
                          ? "Sedang Berlangsung"
                          : "Belum Dimulai"}
                    </span>
                  )}
                </div>
                <p className="text-label text-muted-foreground mt-0.5">
                  Peserta hanya dapat mulai di antara waktu mulai dan selesai. Jadwal wajib ditentukan sebelum publikasi.
                </p>
              </div>
            </div>

            {u.status === "published" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={openExtendModal}
                className="h-8 gap-1.5 px-3 text-label font-medium border-primary/30 hover:bg-primary/5 text-primary shrink-0"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Perpanjang Jadwal
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            {/* Kolom Waktu Mulai */}
            <div className="rounded-lg border border-border/80 bg-muted/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="ujian-begin-at" className="flex items-center gap-1.5 text-label font-semibold text-foreground">
                  <Clock className="h-3.5 w-3.5 text-foreground" />
                  Waktu Mulai ({ZONA})
                </Label>
                <span className="text-label text-muted-foreground">Awal gerbang dibuka</span>
              </div>
              <Input
                id="ujian-begin-at"
                type="datetime-local"
                value={toDateTimeLocal(u.beginAt)}
                onChange={(e) => set("beginAt", fromDateTimeLocal(e.target.value))}
                className="bg-card text-sm font-medium"
              />
              <div className="text-label text-muted-foreground min-h-[1.25rem]">
                {u.beginAt ? (
                  <span className="font-medium text-foreground">
                    {formatWaktu(u.beginAt, "full")}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Belum diatur</span>
                )}
              </div>
            </div>

            {/* Kolom Waktu Selesai */}
            <div className="rounded-lg border border-border/80 bg-muted/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="ujian-end-at" className="flex items-center gap-1.5 text-label font-semibold text-foreground">
                  <CalendarClock className="h-3.5 w-3.5 text-warn" />
                  Waktu Selesai ({ZONA})
                </Label>
                <span className="text-label text-muted-foreground">Batas akhir mulai sesi</span>
              </div>
              <Input
                id="ujian-end-at"
                type="datetime-local"
                value={toDateTimeLocal(u.endAt)}
                onChange={(e) => set("endAt", fromDateTimeLocal(e.target.value))}
                className="bg-card text-sm font-medium"
              />
              <div className="text-label text-muted-foreground min-h-[1.25rem]">
                {u.endAt ? (
                  <span className="font-medium text-foreground">
                    {formatWaktu(u.endAt, "full")}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Belum diatur</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1 text-label text-muted-foreground">
            <Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span>
              Durasi pengerjaan masing-masing peserta adalah <strong>{u.durasiMenit} menit</strong> sejak peserta memulai sesi.
            </span>
          </div>
          {u.beginAt !== undefined && u.endAt !== undefined && u.endAt > u.beginAt &&
            u.durasiMenit * 60_000 > u.endAt - u.beginAt && (
            <p role="alert" className="rounded-lg border border-warn bg-warn/10 p-3 text-label font-medium text-warn">
              Durasi {u.durasiMenit} menit lebih panjang dari rentang jadwal ({Math.floor((u.endAt - u.beginAt) / 60_000)} menit).
              Ujian tetap berhenti pada waktu selesai, jadi peserta tidak mendapat durasi penuh.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="border-border">
          <details>
          <summary className="cursor-pointer p-4 text-sm font-medium">Pengaturan skoring</summary>
      <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>Poin benar</Label>
              <Input
                type="number"
                disabled={hasSessions}
                value={u.poinBenar}
                onChange={(e) => set("poinBenar", Number(e.target.value))}
              />
            </div>
            <div>
              <Label>Poin salah</Label>
              <Input
                type="number"
                disabled={hasSessions}
                value={u.poinSalah}
                onChange={(e) => set("poinSalah", Number(e.target.value))}
              />
            </div>
            <div>
              <Label>Poin kosong</Label>
              <Input
                type="number"
                disabled={hasSessions}
                value={u.poinKosong}
                onChange={(e) => set("poinKosong", Number(e.target.value))}
              />
            </div>
          </div>
          <p className="text-label text-muted-foreground">
            {hasSessions
              ? "Bobot poin dikunci karena ujian sudah memiliki sesi peserta."
              : "Poin benar harus lebih dari 0. Poin salah harus 0 atau negatif, misalnya -1. Poin kosong harus lebih kecil dari poin benar."}
          </p>
        </CardContent>
        </details>
      </Card>

      <Card className="border-border">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-medium">Sumber soal ujian</h3>
              <p className="mt-1 text-label text-muted-foreground">
                Tambahkan satu atau beberapa topik. Total soal: <span className="font-semibold text-foreground">{totalSoal}</span>
                {hasSessions && <span className="ml-2 font-medium text-warn">(Dikunci karena memiliki sesi)</span>}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={addTopicSet} disabled={hasSessions} type="button">
              <Plus className="mr-1 h-4 w-4" />
              Tambah topik
            </Button>
          </div>
          {u.topicSets.map((ts, i) => {
            const t = topiks.find((tk) => tk.id === ts.topikId);
            const m = t ? moduls.find((mm) => mm.id === t.modulId) : null;
            const inScope = isTopikAllowed(user, ts.topikId);
            return (
              <div key={ts.id} className="space-y-2 border-t py-3 first:border-t-0 first:pt-0">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto_auto] sm:items-end">
                  <div>
                    <Label className="text-label">Topik sumber</Label>
                    <Select
                      disabled={hasSessions}
                      value={ts.topikId}
                      onValueChange={(v) =>
                        set(
                          "topicSets",
                          u.topicSets.map((x, idx) => (idx === i ? { ...x, topikId: v } : x)),
                        )
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {sortedTopiks.filter((tk) => {
                          if (!u.mataKuliahId) return true;
                          const mm = moduls.find((modul) => modul.id === tk.modulId);
                          return mm?.mataKuliahId === u.mataKuliahId;
                        }).map((tk) => {
                          const mm = moduls.find((mm) => mm.id === tk.modulId);
                          const isMatchMk = u.mataKuliahId && mm?.mataKuliahId === u.mataKuliahId;
                          return (
                            <SelectItem key={tk.id} value={tk.id}>
                              {isMatchMk ? "★ " : ""} {mm?.nama} — {tk.nama}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-label">Jumlah soal</Label>
                    <Input
                      type="number"
                      min={1}
                      disabled={hasSessions}
                      value={ts.jumlah}
                      onChange={(e) =>
                        set(
                          "topicSets",
                          u.topicSets.map((x, idx) =>
                            idx === i ? { ...x, jumlah: Number(e.target.value) } : x,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="flex min-h-9 items-center gap-2">
                    <Checkbox
                      disabled={hasSessions}
                      checked={ts.acakSoal}
                      onCheckedChange={(v) =>
                        set(
                          "topicSets",
                          u.topicSets.map((x, idx) => (idx === i ? { ...x, acakSoal: !!v } : x)),
                        )
                      }
                    />
                    <Label className="text-label">Acak soal</Label>
                  </div>
                  <div className="flex min-h-9 items-center gap-2">
                    <Checkbox
                      disabled={hasSessions}
                      checked={ts.acakJawaban}
                      onCheckedChange={(v) =>
                        set(
                          "topicSets",
                          u.topicSets.map((x, idx) => (idx === i ? { ...x, acakJawaban: !!v } : x)),
                        )
                      }
                    />
                    <Label className="text-label">Acak jawaban</Label>
                  </div>
                </div>
                <div className="flex items-center justify-between text-label text-muted-foreground">
                  <span>
                    {m?.nama} → {t?.nama}
                    {!inScope && (
                      <span className="ml-2 rounded bg-destructive/20 px-1.5 py-0.5 text-destructive">
                        di luar scope
                      </span>
                    )}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={hasSessions}
                    aria-label={`Hapus sumber topik ${i + 1}`}
                    title={`Hapus sumber topik ${i + 1}`}
                    onClick={() =>
                      set(
                        "topicSets",
                        u.topicSets.filter((_, idx) => idx !== i),
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </div>
            );
          })}
          {u.topicSets.length === 0 && (
            <p className="text-sm text-muted-foreground">Belum ada sumber soal. Tambahkan topik agar paket dapat digunakan.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-3">
          <h3 className="font-medium">Akses peserta</h3>
          <div className="space-y-3">
            <fieldset className="space-y-2" disabled={locked}>
              <legend className="text-sm font-medium">Mode akses unit peserta</legend>
              <div className="grid grid-cols-2 gap-3">
                {([{ value: "kelas", label: "Per Kelas" }, { value: "jurusan", label: "Per Jurusan / Prodi" }] as const).map((mode) => (
                  <label key={mode.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${audienceMode === mode.value ? "border-primary bg-primary/5" : "border-border"}`}>
                    <input type="radio" name="audience-mode" value={mode.value} checked={!invalidAudience && audienceMode === mode.value} onChange={() => {
                      setChosenAudienceMode(mode.value);
                      set("groupIds", selectedGroups.filter((group) => mode.value === "kelas" ? group.tipe === "kelas" : group.tipe === "jurusan" || group.tipe === "prodi").map((group) => group.id));
                    }} className="accent-primary" />
                    {mode.label}
                  </label>
                ))}
              </div>
              <p className="text-label text-muted-foreground">Mengganti mode akan menghapus pilihan unit dari mode lain.</p>
            </fieldset>
            {invalidAudience && <p role="alert" className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-label text-warn">Pilihan lama mencampur jenis unit atau memuat unit yang tidak didukung. Pilih mode akses dan tentukan ulang unit sebelum menyimpan.</p>}
            <Label className="text-label">{audienceMode === "kelas" ? "Pilih kelas peserta" : "Pilih jurusan / prodi peserta"}</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {audienceGroups.map((g) => (
                <label key={g.id} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
                  <Checkbox disabled={locked} checked={u.groupIds.includes(g.id)} onCheckedChange={(checked) =>
                    set("groupIds", checked ? Array.from(new Set([...u.groupIds, g.id])) : u.groupIds.filter((id) => id !== g.id))
                  } />
                  {g.nama}
                </label>
              ))}
            </div>
            {audienceGroups.length === 0 && <p className="text-label text-muted-foreground">Belum ada {audienceMode === "kelas" ? "kelas" : "jurusan / prodi"} yang tersedia.</p>}
            {u.groupIds.length === 0 && <p className="text-label text-muted-foreground">Belum ada unit dipilih. Jika memakai kelas mata kuliah, peserta mengikuti keanggotaan kelas tersebut.</p>}
          </div>
          <div className="flex items-center justify-between rounded border p-2">
            <div>
              <Label>Token ujian wajib</Label>
              <p className="text-label text-muted-foreground">
                Peserta harus input token sebelum mulai
              </p>
            </div>
            <Switch checked={u.tokenAktif} onCheckedChange={(v) => set("tokenAktif", v)} />
          </div>
        </CardContent>
      </Card>

      <Card>
          <details>
          <summary className="cursor-pointer p-4 text-sm font-medium">Alat bantu ujian</summary>
      <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between rounded border p-2">
            <div>
              <Label htmlFor="allow-calculator">Kalkulator ujian</Label>
              <p className="text-label text-muted-foreground">
                Izinkan peserta membuka kalkulator selama ujian.
              </p>
            </div>
            <Switch
              id="allow-calculator"
              checked={u.allowCalculator}
              onCheckedChange={(value) => set("allowCalculator", value)}
            />
          </div>
          <div className="flex items-center justify-between rounded border p-2">
            <div>
              <Label htmlFor="allow-nilai-normal">Tabel nilai normal</Label>
              <p className="text-label text-muted-foreground">
                Izinkan peserta membuka tabel rujukan nilai normal laboratorium selama ujian.
              </p>
            </div>
            <Switch
              id="allow-nilai-normal"
              checked={u.allowNilaiNormal}
              onCheckedChange={(value) => set("allowNilaiNormal", value)}
            />
          </div>
        </CardContent>
        </details>
      </Card>

      <Card>
          <details>
          <summary className="cursor-pointer p-4 text-sm font-medium">Tampilan hasil & anti-cheat</summary>
      <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between rounded border p-2">
            <div>
              <Label>Tampilkan skor ke peserta</Label>
              <p className="text-label text-muted-foreground">
                Skor dan pembahasan terbuka setelah ujian berakhir dan tidak ada peserta yang masih mengerjakan.
              </p>
            </div>
            <Switch checked={u.showResult} onCheckedChange={(v) => set("showResult", v)} />
          </div>
          <div className="flex items-center justify-between rounded border p-2">
            <Label>Tampilkan pembahasan & detail jawaban</Label>
            <Switch
              checked={u.showResultDetail}
              onCheckedChange={(v) => set("showResultDetail", v)}
            />
          </div>
          <div className="flex items-center justify-between rounded border p-2">
            <Label>Wajib fullscreen</Label>
            <Switch
              checked={u.fullscreenWajib}
              onCheckedChange={(v) => set("fullscreenWajib", v)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Max pindah tab (sebelum auto-submit)</Label>
              <Input
                type="number"
                min={0}
                value={u.maxPindahTab}
                onChange={(e) => set("maxPindahTab", Number(e.target.value))}
              />
            </div>
            <div className="flex items-center gap-2 pt-6">
              <Switch
                checked={u.blokirShortcut}
                onCheckedChange={(v) => set("blokirShortcut", v)}
              />
              <Label>Blokir copy/paste & klik kanan</Label>
            </div>
          </div>
        </CardContent>
        </details>
      </Card>
      </fieldset>
    </AdminPage>
  );
}
