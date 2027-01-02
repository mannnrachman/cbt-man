import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { ujianRepo, usersRepo, unitAkademikRepo, penawaranRepo, sesiRepo, deleteAllExamSessions, esaiBelumDinilai, waktuKhususPeserta, useDataPanel } from "@/lib/cbt/repos";
import { statusNilai } from "@/lib/cbt/scoring";
import { pesertaUjian } from "@/lib/cbt/exam-audience";
import { labelWaktuKhusus } from "@/lib/cbt/time";
import { isClosedByDeadline } from "@/lib/cbt/state-machines";
import { isExamManagerRole } from "@/lib/cbt/roles";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Printer, Search, Trash2, RotateCcw, CalendarClock, Clock, CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { AdminPage, AdminPageContent, AdminPageHeader } from "@/components/cbt/AdminPage";
import { ConfirmDialog } from "@/components/cbt/ConfirmDialog";
import { WaktuKhususDialog } from "@/components/cbt/WaktuUjianDialog";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/ujian/$id/peserta")({
  component: PesertaUjian,
});

function PesertaUjian() {
  const { id } = useParams({ from: "/_authenticated/admin/ujian/$id/peserta" });
  const ujian = ujianRepo.byId(id);
  const [selectedUnit, setSelectedUnit] = useState("all");
  const [search, setSearch] = useState("");
  const [deleteSessionId, setDeleteSessionId] = useState<string | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [dipilih, setDipilih] = useState<ReadonlySet<string>>(new Set());
  const [waktuOpen, setWaktuOpen] = useState(false);
  const role = useAuthStore((s) => s.user?.role);
  useDataPanel();
  const sesis = sesiRepo.all().filter((s) => s.ujianId === id);

  if (!ujian) return <AdminPage><p className="text-sm text-muted-foreground">Ujian tidak ditemukan.</p></AdminPage>;
  const users = usersRepo.all();
  const units = unitAkademikRepo.all();
  const unitYangIkut = units.filter((u) => ujian.groupIds.includes(u.id));
  const offering = ujian.penawaranId ? penawaranRepo.byId(ujian.penawaranId) : undefined;

  const peserta = pesertaUjian(ujian, users, offering, sesis).filter((u) => {
    if (selectedUnit !== "all" && u.unitId !== selectedUnit) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return u.namaLengkap.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
    }
    return true;
  });

  const sesiPeserta = new Map(sesis.map((s) => [s.pesertaId, s]));
  const bolehWaktu = ujian.status === "published" && !!role && (role === "super_admin" || isExamManagerRole(role));
  const ditutupOtomatis = (pesertaId: string) => {
    const sesi = sesiPeserta.get(pesertaId);
    return !!sesi && isClosedByDeadline(sesi);
  };
  const bolehDipilih = (pesertaId: string) => sesiPeserta.get(pesertaId)?.status !== "selesai" || ditutupOtomatis(pesertaId);
  const dapatDipilih = peserta.filter((p) => bolehDipilih(p.id));
  const tertutup = peserta.filter((p) => ditutupOtomatis(p.id));
  // Pilihan yang tersembunyi oleh filter tidak ikut diproses.
  const terpilih = dapatDipilih.filter((p) => dipilih.has(p.id));

  function pilih(ids: string[], checked: boolean) {
    const next = new Set(dipilih);
    for (const item of ids) {
      if (checked) next.add(item);
      else next.delete(item);
    }
    setDipilih(next);
  }

  async function handleDeleteSingleSession() {
    if (!deleteSessionId) return;
    setIsDeleting(true);
    try {
      sesiRepo.remove(deleteSessionId);
      const res = await sesiRepo.flush();
      if (!res.ok) {
        toast.error(res.error || "Gagal menghapus sesi");
        return;
      }
      toast.success("Sesi peserta berhasil dihapus. Peserta dapat ujian ulang.");
    } catch {
      toast.error("Gagal menghapus sesi. Coba lagi.");
    } finally {
      setIsDeleting(false);
      setDeleteSessionId(null);
    }
  }

  async function handleDeleteAllSessions() {
    setIsDeleting(true);
    try {
      const res = await deleteAllExamSessions(id);
      if (!res.ok) {
        toast.error(res.error || "Gagal menghapus semua sesi");
        return;
      }
      toast.success("Semua sesi peserta berhasil dihapus");
    } catch {
      toast.error("Gagal menghapus semua sesi. Coba lagi.");
    } finally {
      setIsDeleting(false);
      setDeleteAllOpen(false);
    }
  }

  return (
    <AdminPage className="mx-auto max-w-6xl pb-12">
      <AdminPageHeader
        title={`Peserta: ${ujian.nama}`}
        description={`${peserta.length} peserta${sesis.length > 0 ? ` · ${sesis.length} sesi tercatat` : ""} dari ${unitYangIkut.length} unit${ujian.groupIds.length === 0 ? " (belum ditentukan)" : ""}.`}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link to="/admin/ujian/$id" params={{ id }}><ArrowLeft className="mr-1 h-4 w-4" /> Kembali ke Editor</Link>
            </Button>
            {sesis.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/30 text-destructive hover:bg-destructive/10"
                onClick={() => setDeleteAllOpen(true)}
              >
                <Trash2 className="mr-1.5 h-4 w-4" /> Hapus Semua Sesi ({sesis.length})
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin/peserta/kartu"><Printer className="mr-1 h-4 w-4" /> Cetak Kartu</Link>
            </Button>
          </div>
        )}
      />

      <AdminPageContent>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Peserta yang berhak ikut</h2>
            <p className="mt-1 text-label text-muted-foreground">Filter daftar berdasarkan unit atau cari nama peserta.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,280px)_minmax(0,1fr)] sm:items-end">
            <div className="space-y-1.5">
              <label className="text-label font-medium text-muted-foreground">Unit</label>
              <Select value={selectedUnit} onValueChange={setSelectedUnit}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Filter Unit" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Unit</SelectItem>
                  {unitYangIkut.map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.nama}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-label font-medium text-muted-foreground">Cari peserta</label>
              <div className="relative w-full">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="Cari peserta"
                  placeholder="Cari nama atau username..."
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <span className="text-label font-medium text-muted-foreground">Unit aktif:</span>
            {unitYangIkut.length > 0 ? unitYangIkut.map((u) => (
              <span key={u.id} className="rounded-md bg-accent px-2 py-1 text-label font-medium">{u.nama}</span>
            )) : (
              <span className="text-label text-muted-foreground">Belum ada unit peserta</span>
            )}
          </div>
        </CardContent>
      </AdminPageContent>

      <AdminPageContent className="p-0">
        <CardContent className="p-0">
          {bolehWaktu && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
              <p className="text-label text-muted-foreground" role="status">
                {terpilih.length > 0 ? `${terpilih.length} peserta dipilih` : "Pilih peserta untuk menambah waktu atau memberi jam susulan."}
              </p>
              <div className="flex flex-wrap gap-2">
                {tertutup.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => setDipilih(new Set(tertutup.map((p) => p.id)))}>
                    Pilih yang ditutup otomatis ({tertutup.length})
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={terpilih.length === 0} onClick={() => setWaktuOpen(true)}>
                  <CalendarClock className="mr-1.5 h-4 w-4" /> Beri Waktu Khusus
                </Button>
              </div>
            </div>
          )}
          <div className="overflow-x-auto">
          <table className="min-w-[760px] w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-label text-muted-foreground">
              <tr>
                {bolehWaktu && (
                  <th className="w-12 p-4">
                    <Checkbox
                      aria-label="Pilih semua peserta"
                      disabled={dapatDipilih.length === 0}
                      checked={terpilih.length > 0 && terpilih.length === dapatDipilih.length}
                      onCheckedChange={(checked) => pilih(dapatDipilih.map((p) => p.id), checked === true)}
                    />
                  </th>
                )}
                <th className="w-14 p-4">#</th>
                <th className="p-4">Username</th>
                <th className="p-4">Nama</th>
                <th className="p-4">Unit</th>
                <th className="p-4">Status Sesi</th>
                <th className="p-4">Waktu Khusus</th>
                <th className="p-4 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {peserta.map((p, i) => {
                const session = sesiPeserta.get(p.id);
                return (
                  <tr key={p.id} className="border-b last:border-0 hover:bg-muted/30">
                    {bolehWaktu && (
                      <td className="p-4">
                        <Checkbox
                          aria-label={`Pilih ${p.namaLengkap}`}
                          disabled={!bolehDipilih(p.id)}
                          checked={dipilih.has(p.id) && bolehDipilih(p.id)}
                          onCheckedChange={(checked) => pilih([p.id], checked === true)}
                        />
                      </td>
                    )}
                    <td className="p-4 text-muted-foreground">{i + 1}</td>
                    <td className="p-4 font-mono text-label">{p.username}</td>
                    <td className="p-4 font-medium">{p.namaLengkap}</td>
                    <td className="p-4">{units.find((u) => u.id === p.unitId)?.nama ?? "-"}</td>
                    <td className="p-4">
                      {!session && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded text-label font-medium bg-muted text-muted-foreground">
                          Belum Mulai
                        </span>
                      )}
                      {session?.status === "sedang" && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-label font-medium bg-warn/10 text-warn border border-warn/30">
                          <Clock className="h-3 w-3 animate-spin" /> Sedang Ujian
                        </span>
                      )}
                      {session?.status === "selesai" && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-label font-medium bg-primary/10 text-primary border border-primary/30">
                          <CheckCircle2 className="h-3 w-3" /> Selesai {esaiBelumDinilai(session) > 0 ? `· ${statusNilai(esaiBelumDinilai(session))}` : typeof session.skorTotal === "number" ? `· Skor: ${session.skorTotal}` : ""}
                        </span>
                      )}
                      {ditutupOtomatis(p.id) && <p className="mt-1 text-label text-muted-foreground">Ditutup otomatis karena waktu habis</p>}
                    </td>
                    <td className="p-4 text-label tabular-nums">
                      {labelWaktuKhusus(session, waktuKhususPeserta(id, p.id)) ?? "-"}
                    </td>
                    <td className="p-4 text-center">
                      {session ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 text-destructive hover:text-destructive hover:bg-destructive/10 text-label gap-1 font-medium"
                          onClick={() => setDeleteSessionId(session.id)}
                          title="Hapus sesi ini agar peserta dapat ujian ulang"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Hapus Sesi
                        </Button>
                      ) : (
                        <span className="text-label text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {peserta.length === 0 && (
                <tr>
                  <td colSpan={bolehWaktu ? 8 : 7} className="p-6 text-center text-muted-foreground">
                    Tidak ada peserta untuk ujian ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </CardContent>
      </AdminPageContent>

      <WaktuKhususDialog
        open={waktuOpen}
        ujian={ujian}
        peserta={terpilih.map((p) => ({
          id: p.id, nama: p.namaLengkap, sedang: sesiPeserta.get(p.id)?.status === "sedang" || ditutupOtomatis(p.id),
        }))}
        onBatal={() => setWaktuOpen(false)}
        onSelesai={() => {
          setWaktuOpen(false);
          setDipilih(new Set());
        }}
      />

      <ConfirmDialog
        open={!!deleteSessionId}
        onOpenChange={(open) => !open && setDeleteSessionId(null)}
        title="Hapus Sesi Peserta?"
        description="Sesi ujian peserta ini akan dihapus dari sistem. Rekaman jawaban dan nilai sebelumnya akan direset sehingga peserta dapat mengerjakan ujian kembali."
        confirmLabel="Hapus Sesi"
        destructive={true}
        busy={isDeleting}
        onConfirm={handleDeleteSingleSession}
      />

      <ConfirmDialog
        open={deleteAllOpen}
        onOpenChange={setDeleteAllOpen}
        title="Hapus Semua Sesi Ujian?"
        description={`Apakah Anda yakin ingin menghapus seluruh ${sesis.length} sesi peserta pada ujian ini? Semua data pengerjaan dan nilai akan direset sehingga semua peserta dapat mengikuti ujian ulang.`}
        confirmLabel="Ya, Hapus Semua Sesi"
        destructive={true}
        busy={isDeleting}
        onConfirm={handleDeleteAllSessions}
      />
    </AdminPage>
  );
}
