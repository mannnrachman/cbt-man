/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { ujianRepo, sesiRepo, usersRepo, muatSesiDetail, sesiDetailById, mataKuliahRepo, semesterRepo, unitAkademikRepo, deleteAllExamSessions, gradeEssay, esaiBelumDinilai, soalUntukSesi, topikRepo, configRepo, useDataPanel } from "@/lib/cbt/repos";
import { formatWaktu, formatWaktuEkspor, ZONA } from "@/lib/cbt/time";
import { jawabanBenar, statusNilai } from "@/lib/cbt/scoring";
import { StatusBadge } from "@/components/cbt/StatusBadge";
import { exportSheet, stripHtml } from "@/lib/cbt/excel";
import { muatSesiAnalisis, useDetail } from "@/lib/cbt/detail";
import { MuatData } from "@/components/cbt/MuatData";
import { analisisButir, barisButir, kesukaranPerTopik, persenNilai, ringkasNilai, sebaranNilai, teksPersen } from "@/lib/cbt/analisis";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminPage, AdminPageHeader } from "@/components/cbt/AdminPage";
import { ConfirmDialog } from "@/components/cbt/ConfirmDialog";
import { Trash2, Pencil, X, BookOpen, Clock, FileText, CheckCircle2, Printer, Download, ArrowLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import { RichView } from "@/components/cbt/RichEditor";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { canAccessAdminPath } from "./admin";
import {
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell
} from "recharts";
import type { JawabanSesi, Ujian, SesiAnalisis, SesiDetail, SesiRingkas } from "@/lib/cbt/types";

export const Route = createFileRoute("/_authenticated/admin/analitik/$id")({
  component: HasilUjian,
});

function HasilUjian() {
  const { id } = useParams({ from: "/_authenticated/admin/analitik/$id" });
  const ujian = ujianRepo.byId(id);
  useDataPanel();
  const user = useAuthStore((s) => s.user);
  const bolehLaporan = !!user && canAccessAdminPath(user, "/admin/analitik/rekap", configRepo.get());
  const sesis = sesiRepo.all().filter((s) => s.ujianId === id);

  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialTab = (bolehLaporan && searchParams?.get("tab")) || "peserta";

  if (!ujian) return <div>Tidak ditemukan</div>;
  
  const mk = ujian.mataKuliahId ? mataKuliahRepo.byId(ujian.mataKuliahId) : null;
  const smt = ujian.semesterId ? semesterRepo.byId(ujian.semesterId) : null;

  const totalSoal = (ujian.topicSets || []).reduce((total, set) => total + set.jumlah, 0);
  const selesaiCount = sesis.filter((s) => s.status === "selesai").length;

  return (
    <AdminPage className="pb-12">
      <Link to="/admin/analitik" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary">
        <ArrowLeft className="h-4 w-4" /> Kembali ke Analitik
      </Link>

      <AdminPageHeader
        title={ujian.nama}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {mk ? <><BookOpen className="h-3.5 w-3.5" /> {mk.nama} {smt ? `· ${smt.nama}` : ""}</> : "Ringkasan hasil pelaksanaan ujian"}
          </span>
        }
        action={
          <div className="grid grid-cols-3 gap-2 text-right">
            <div className="min-w-[5.5rem] rounded-lg border bg-card px-3 py-2">
              <div className="text-label font-medium text-muted-foreground">Durasi</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums"><Clock className="h-3.5 w-3.5 text-foreground" />{ujian.durasiMenit}'</div>
            </div>
            <div className="min-w-[5.5rem] rounded-lg border bg-card px-3 py-2">
              <div className="text-label font-medium text-muted-foreground">Soal</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums"><FileText className="h-3.5 w-3.5 text-foreground" />{totalSoal}</div>
            </div>
            <div className="min-w-[5.5rem] rounded-lg border bg-card px-3 py-2">
              <div className="text-label font-medium text-muted-foreground">Selesai</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold tabular-nums text-foreground"><CheckCircle2 className="h-3.5 w-3.5" />{selesaiCount}</div>
            </div>
          </div>
        }
      />

      <Tabs defaultValue={initialTab} className="w-full">
        {bolehLaporan && <TabsList className="grid h-auto w-full grid-cols-3 gap-1 rounded-lg border bg-muted/60 p-1 sm:inline-grid sm:w-auto">
          <TabsTrigger value="peserta" className="px-2 text-label sm:px-4 sm:text-sm">Daftar Peserta</TabsTrigger>
          <TabsTrigger value="report" className="px-2 text-label sm:px-4 sm:text-sm">Laporan Ujian</TabsTrigger>
          <TabsTrigger value="topik" className="px-2 text-label sm:px-4 sm:text-sm">Penguasaan Topik</TabsTrigger>
        </TabsList>}

        <TabsContent value="peserta" className="mt-4 space-y-4 outline-none">
          <DaftarPesertaTab ujian={ujian} sesis={sesis} />
        </TabsContent>

        {bolehLaporan && (
          <>
            <TabsContent value="report" className="mt-4 outline-none">
              <ExamReportTab ujian={ujian} sesis={sesis} />
            </TabsContent>

            <TabsContent value="topik" className="mt-4 outline-none">
              <RingkasanTopikTab ujian={ujian} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </AdminPage>
  );
}

/** Jawaban dan salinan soal satu sesi, diambil saat lembarnya dibuka. */
function MuatSesi({ id, children }: { id: string; children: (sesi: SesiDetail) => ReactNode }) {
  const query = useDetail(["sesi", id], () => muatSesiDetail(id));
  return <MuatData query={query}>{(sesi) => children(sesiDetailById(id) ?? sesi)}</MuatData>;
}

function DaftarPesertaTab({ ujian, sesis }: { ujian: Ujian, sesis: SesiRingkas[] }) {
  const users = usersRepo.all();
  const [openId, setOpenId] = useState<string | null>(null);
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [editSkor, setEditSkor] = useState<string>("");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeletingSingle, setIsDeletingSingle] = useState(false);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);

  // `j` adalah jawaban yang tampil di layar, sehingga server tahu nilai yang dilihat penilai.
  async function saveEdit(sesiId: string, j: JawabanSesi) {
    const skor = editSkor.trim() === "" ? Number.NaN : Number(editSkor);
    if (!(skor >= 0 && skor <= ujian.poinBenar)) {
      toast.error(`Nilai harus berupa angka 0 sampai ${ujian.poinBenar}.`);
      return;
    }
    const catatan = j.catatanGrader ?? "";
    setSavingKey(`${sesiId}:${j.soalId}`);
    try {
      const result = await gradeEssay({
        sesiId,
        soalId: j.soalId,
        skor,
        catatan,
        sebelumnya: { skor: j.skor ?? null, catatan },
      });
      if (!result.ok) {
        toast.error(result.error);
        if (!result.conflict) return;
      }
      setEditIdx(null);
      setEditSkor("");
      if (result.ok) toast.success("Nilai diperbarui");
    } finally {
      setSavingKey(null);
    }
  }

  async function deleteSession() {
    if (!deleteId || isDeletingSingle) return;
    const sesiId = deleteId;
    setIsDeletingSingle(true);
    try {
      sesiRepo.remove(sesiId);
      const result = await sesiRepo.flush();
      if (!result.ok) {
        toast.error("Gagal menghapus sesi ujian");
        return;
      }
      if (openId === sesiId) setOpenId(null);
      setDeleteId(null);
      toast.success("Sesi ujian berhasil dihapus");
    } catch {
      toast.error("Gagal menghapus sesi ujian. Coba lagi.");
    } finally {
      setIsDeletingSingle(false);
    }
  }

  async function handleDeleteAll() {
    setIsDeletingAll(true);
    try {
      const result = await deleteAllExamSessions(ujian.id);
      if (!result.ok) {
        toast.error(result.error || "Gagal menghapus semua sesi");
        return;
      }
      setDeleteAllOpen(false);
      if (openId) setOpenId(null);
      toast.success("Semua sesi peserta berhasil dihapus");
    } catch {
      toast.error("Gagal menghapus semua sesi. Coba lagi.");
    } finally {
      setIsDeletingAll(false);
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <CardHeader className="border-b bg-muted/20 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <CardTitle className="text-base">Daftar Peserta</CardTitle>
              <CardDescription>{sesis.length} sesi peserta tercatat pada ujian ini.</CardDescription>
            </div>
            {sesis.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/30 text-destructive hover:bg-destructive/10 w-fit"
                onClick={() => setDeleteAllOpen(true)}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Hapus Semua Sesi ({sesis.length})
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b bg-muted/40 text-left text-label text-muted-foreground">
                <tr>
                  <th className="p-4 text-left font-medium">Peserta</th>
                  <th className="p-4 text-center font-medium">Status</th>
                  <th className="p-4 text-center font-medium">Mulai</th>
                  <th className="p-4 text-center font-medium">Skor</th>
                  <th className="p-4 text-center font-medium">Pelanggaran</th>
                  <th className="p-4 text-center font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {sesis.map((s) => {
                  const u = users.find((x) => x.id === s.pesertaId);
                  const isOpen = openId === s.id;
                  const menunggu = esaiBelumDinilai(s);
                  return (
                    <tr key={s.id} className={`border-b last:border-0 transition-colors ${isOpen ? 'bg-primary/5' : 'hover:bg-muted/30'}`}>
                      <td className="p-4">
                        <div className="font-medium text-foreground">{u?.namaLengkap ?? s.pesertaId}</div>
                        {u?.username && <div className="mt-0.5 text-label text-muted-foreground">{u.username}</div>}
                      </td>
                      <td className="p-4 text-center">
                        <Badge variant="outline" className={s.status === "selesai" ? "border-success/30 bg-success/10 text-success" : s.status === "sedang" ? "border-primary/30 bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}>
                          {s.status}
                        </Badge>
                      </td>
                      <td className="p-4 text-center text-muted-foreground">
                        {s.mulaiAt ? (
                          <span suppressHydrationWarning>
                            {formatWaktu(s.mulaiAt)}
                          </span>
                        ) : "-"}
                      </td>
                      <td className="p-4 text-center">
                        {s.status === "selesai" ? (
                          <span className="font-semibold text-base">{s.skorTotal ?? 0} <span className="text-label text-muted-foreground font-normal">/ {s.maxSkor ?? 0}</span></span>
                        ) : "-"}
                        {s.status === "selesai" && menunggu > 0 && (
                          <div className="mt-1"><StatusBadge tone="warn">{statusNilai(menunggu)}</StatusBadge></div>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        {s.pelanggaran > 0 ? (
                          <span className="inline-flex items-center rounded-md bg-destructive/10 px-2 py-0.5 text-label font-medium text-destructive">
                            {s.pelanggaran} peringatan
                          </span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="space-x-2 p-4 text-center">
                        <Button size="sm" variant={isOpen ? "default" : "outline"} disabled={savingKey !== null} onClick={() => { setOpenId(isOpen ? null : s.id); setEditIdx(null); }}>
                          {isOpen ? "Tutup Lembar" : "Koreksi Lembar"}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={savingKey !== null} className="text-destructive hover:bg-destructive/10" onClick={() => setDeleteId(s.id)} aria-label={`Hapus sesi ${s.id}`} title={`Hapus sesi ${s.id}`}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {sesis.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted-foreground">
                      Belum ada sesi.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      
      {openId && (
        <MuatSesi key={openId} id={openId}>{(s) => {
          const cariSoal = soalUntukSesi(s);
          return (
            <div className="mt-4 duration-200">
              <Card className="border-primary/20 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-1 h-full bg-primary" />
                <CardHeader className="bg-primary/5 pb-4 border-b">
                  <CardTitle className="text-lg flex items-center gap-2 text-foreground">
                    <Pencil className="h-5 w-5" /> Lembar Koreksi Penilaian
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 p-6 bg-muted/10">
                  {s.jawaban.map((j, i) => {
                    const soal = cariSoal(j.soalId);
                    if (!soal) return <div key={i} className="space-y-1 rounded border border-dashed p-4 text-sm text-muted-foreground bg-background">Soal tidak ditemukan</div>;
                    const isEssay = soal.tipe === "essay";
                    const isCorrect = jawabanBenar(soal, j.jawabanIds);
                    const needsGrading = isEssay && j.skor === undefined;

                    return (
                      <div key={i} className={`space-y-3 rounded-lg border p-4 text-sm bg-background transition-all ${needsGrading ? 'ring-2 ring-warning/50 border-warning/50' : ''}`}>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
                          <div className="flex flex-wrap items-center gap-2 text-label font-medium">
                            <span className="bg-primary/10 text-primary px-2.5 py-1 rounded-md text-label">Soal #{i + 1}</span>
                            <span className="bg-muted px-2.5 py-1 rounded text-muted-foreground capitalize">{soal.tipe}</span>
                            {s.status === "selesai" && (
                              isEssay ? (
                                <span className={needsGrading ? "text-warning bg-warning/10 px-2.5 py-1 rounded-md" : "text-primary bg-primary/10 px-2.5 py-1 rounded-md"}>
                                  {j.skor !== undefined ? `Skor: ${j.skor}` : "Menunggu Dinilai"}
                               </span>
                              ) : isCorrect ? (
                                <span className="text-success bg-success/15 px-2.5 py-1 rounded-md flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Benar</span>
                              ) : (
                                <span className="text-destructive bg-destructive/15 px-2.5 py-1 rounded-md flex items-center gap-1"><X className="h-3.5 w-3.5" />Salah</span>
                              )
                            )}
                          </div>
                          <div className="flex items-center gap-1 bg-muted/50 p-1 rounded-lg border">
                            {editIdx === i ? (
                              <div className="flex items-center gap-1">
                                <Input type="number" min={0} max={ujian.poinBenar} step="any" aria-label={`Nilai soal ${i + 1}`} className="h-8 w-24 text-center font-semibold" value={editSkor} onChange={(e) => setEditSkor(e.target.value)} autoFocus />
                                <Button size="sm" disabled={savingKey !== null} onClick={() => saveEdit(s.id, j)} className="h-8 px-3">Simpan</Button>
                                <Button size="sm" variant="ghost" disabled={savingKey !== null} onClick={() => setEditIdx(null)} className="h-8 px-2 text-destructive">Batal</Button>
                              </div>
                            ) : isEssay && s.status === "selesai" ? (
                              <Button size="sm" disabled={savingKey !== null} variant={needsGrading ? "default" : "secondary"} className={`h-8 text-label ${needsGrading ? '' : ''}`} onClick={() => { setEditIdx(i); setEditSkor(String(j.skor ?? "")); }}>
                                <Pencil className="h-3.5 w-3.5 mr-1.5" /> {needsGrading ? "Beri Nilai" : "Ubah Nilai"}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <div className="pt-2"><RichView html={soal.detail} className="prose prose-sm max-w-none" /></div>
                        {isEssay && (
                          <div className="mt-3 rounded-lg bg-muted/40 border p-3 text-sm space-y-1">
                            <div className="text-label font-semibold text-muted-foreground mb-2">Jawaban Peserta:</div>
                            {/* Teks biasa dari peserta, bukan HTML. */}
                            <div className="bg-background p-3 rounded border">
                              {j.jawabanEssay?.trim() ? <p className="whitespace-pre-wrap break-words">{j.jawabanEssay}</p> : <em>(kosong)</em>}
                            </div>
                          </div>
                        )}
                        {!isEssay && (
                          <div className="mt-3 space-y-2">
                            {soal.jawaban.map((opt) => {
                              const isSelected = j.jawabanIds.includes(opt.id);
                              const isBenar = opt.benar;
                              let bgStyle = "bg-background border";
                              let textStyle = "text-foreground";
                              if (isBenar && isSelected) { bgStyle = "bg-success/10 border-success/30"; textStyle = "text-success-foreground font-medium"; }
                              else if (isBenar && !isSelected) { bgStyle = "bg-success/5 border-success/30"; textStyle = "text-success-foreground font-medium"; }
                              else if (!isBenar && isSelected) { bgStyle = "bg-destructive/10 border-destructive/30"; textStyle = "text-destructive-foreground font-medium"; }
                              return (
                                <div key={opt.id} className={`flex items-start gap-2.5 p-2.5 rounded-lg ${bgStyle} ${textStyle}`}>
                                  <div className="mt-0.5 shrink-0">
                                    {isBenar ? <CheckCircle2 className="h-4 w-4 text-foreground" /> : isSelected ? <X className="h-4 w-4 text-destructive" /> : <div className="h-4 w-4 rounded-full border-2 border-muted" />}
                                  </div>
                                  <div className="flex-1 text-sm prose prose-sm leading-snug"><RichView html={opt.detail} /></div>
                                  {isSelected && <div className="text-label font-semibold bg-background px-1.5 py-0.5 rounded border opacity-70">Dipilih</div>}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>
          );
        }}</MuatSesi>
      )}

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title="Hapus Sesi Ujian"
        description="Sesi peserta dan seluruh jawaban yang tersimpan akan dihapus secara permanen sehingga peserta dapat mengikuti ujian ulang."
        confirmLabel="Hapus"
        destructive={true}
        busy={isDeletingSingle}
        onConfirm={deleteSession}
      />

      <ConfirmDialog
        open={deleteAllOpen}
        onOpenChange={setDeleteAllOpen}
        title="Hapus Semua Sesi Ujian?"
        description={`Apakah Anda yakin ingin menghapus seluruh ${sesis.length} sesi pengerjaan ujian ini? Seluruh data jawaban dan skor peserta akan direset sehingga semua peserta dapat mengikuti ujian kembali.`}
        confirmLabel="Ya, Hapus Semua Sesi"
        destructive={true}
        busy={isDeletingAll}
        onConfirm={handleDeleteAll}
      />
    </>
  );
}

function ExamReportTab({ ujian, sesis }: { ujian: Ujian, sesis: SesiRingkas[] }) {
  const [mengunduh, setMengunduh] = useState(false);
  const [batasLulus, setBatasLulus] = useState("70");
  const [lebarRentang, setLebarRentang] = useState("20");
  const completed = sesis.filter(s => s.status === "selesai");
  const total = completed.length;
  
  if (total === 0) {
    return (
      <Card className="">
        <CardContent className="p-12 text-center text-sm text-muted-foreground">
          Belum ada sesi selesai untuk dianalisis.
        </CardContent>
      </Card>
    );
  }

  // Nilai sementara tidak ikut rata-rata, kelulusan, dan distribusi.
  const final = completed.filter(s => esaiBelumDinilai(s) === 0);
  const skor = ringkasNilai(final.map(s => s.skorTotal ?? 0));
  const persen = final.map(persenNilai);
  const ringkasPersen = ringkasNilai(persen);
  const finalCount = final.length;
  const menungguCount = total - finalCount;
  const batas = batasLulus.trim() === "" ? Number.NaN : Number(batasLulus);
  const passedCount = persen.filter(p => p >= batas).length;
  const passRate = finalCount > 0 && Number.isFinite(batas) ? teksPersen(passedCount / finalCount) : "-";

  const distribution = sebaranNilai(persen, Number(lebarRentang));

  function exportRekapExcel() {
    const users = usersRepo.all();
    const units = unitAkademikRepo.all();
    
    // --- SHEET 1: REKAP NILAI ---
    const rowsRekap = completed.map(s => {
      const u = users.find(x => x.id === s.pesertaId);
      const g = units.find(x => x.id === u?.unitId);
      return [
        formatWaktuEkspor(s.mulaiAt),
        ujian.nama,
        u?.username ?? "-",
        u?.namaLengkap ?? "-",
        g?.nama ?? "-",
        s.skorTotal ?? 0,
        statusNilai(esaiBelumDinilai(s))
      ];
    });
    
    const aoaRekap = [
      ["No", `Waktu Mulai (${ZONA})`, "Nama Tes", "Username", "Nama", "Group", "Poin", "Status"],
      ...rowsRekap.map((r, i) => [i + 1, ...r])
    ];

    const safeName = ujian.nama.replace(/[^a-zA-Z0-9_-]/g, "_");
    exportSheet(`Hasil_Ujian_-_${safeName}.xlsx`, [
      { name: "Rekap Nilai", aoa: aoaRekap }
    ]);
  }

  async function exportAnalisisExcel() {
    setMengunduh(true);
    try {
      tulisAnalisisExcel(await muatSesiAnalisis(ujian.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Analisis gagal diunduh.");
    } finally {
      setMengunduh(false);
    }
  }

  function tulisAnalisisExcel(completed: SesiAnalisis[]) {
    const users = usersRepo.all();
    const stats = analisisButir(completed, soalUntukSesi, ujian.poinBenar);
    
    // --- SHEET 2: GRID JAWABAN ---
    const kolomSoal = Math.max(1, stats.length);
    const header1 = ["No", "Username", "Nama", "Nomor Soal", ...Array(kolomSoal - 1).fill(""), "Status Nilai"];
    const header2 = ["", "", "", ...stats.map((_, i) => i + 1)];
    const dataGrid = completed.map((s, i) => {
      const u = users.find(x => x.id === s.pesertaId);
      const grid = barisButir(s, stats, soalUntukSesi(s), ujian.poinBenar);
      return [i + 1, u?.username ?? "-", u?.namaLengkap ?? "-", ...(grid.length > 0 ? grid : [""]), statusNilai(esaiBelumDinilai(s))];
    });
    const aoaGrid = [
      ["ANALISIS BUTIR SOAL"],
      [],
      ["Grup Peserta", "", "Semua Grup"],
      ["Nama Tes", "", ujian.nama],
      [],
      header1,
      header2,
      ...dataGrid
    ];

    const merges = [
      { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } }, // Grup Peserta (A3:B3)
      { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } }, // Nama Tes (A4:B4)
      { s: { r: 5, c: 0 }, e: { r: 6, c: 0 } }, // No (A6:A7)
      { s: { r: 5, c: 1 }, e: { r: 6, c: 1 } }, // Username (B6:B7)
      { s: { r: 5, c: 2 }, e: { r: 6, c: 2 } }, // Nama (C6:C7)
      { s: { r: 5, c: 3 }, e: { r: 5, c: 2 + kolomSoal } }, // Nomor Soal (D6:end)
      { s: { r: 5, c: 3 + kolomSoal }, e: { r: 6, c: 3 + kolomSoal } } // Status Nilai
    ];

    const safeName = ujian.nama.replace(/[^a-zA-Z0-9_-]/g, "_");
    exportSheet(`Analisis_Butir_Soal_-_${safeName}.xlsx`, [
      { name: "Grid Jawaban", aoa: aoaGrid, merges: merges as any }
    ]);
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">Laporan Ujian</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ringkasan hasil ujian untuk {total} peserta yang selesai.</p>
          {menungguCount > 0 && (
            <p className="mt-1 text-sm font-medium text-warn">
              {menungguCount} peserta masih menunggu penilaian esai dan belum dihitung pada ringkasan ini.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportRekapExcel} variant="outline" className="gap-2">
            <Download className="h-4 w-4" /> Download Rekap
          </Button>
          <Button onClick={exportAnalisisExcel} disabled={mengunduh} variant="outline" className="gap-2">
            <Download className="h-4 w-4" /> {mengunduh ? "Menyiapkan..." : "Download Analisis"}
          </Button>
          <Button onClick={() => window.print()} variant="outline" className="gap-2">
            <Printer className="h-4 w-4" /> Cetak Laporan
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="">
          <CardContent className="p-4 sm:p-5">
            <div className="text-label font-medium text-muted-foreground">Rata-Rata Kelas</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{skor?.rata ?? "-"}</div>
            {ringkasPersen && <div className="mt-1 text-label text-muted-foreground">{ringkasPersen.rata}% dari skor maksimum</div>}
          </CardContent>
        </Card>
        <Card className="">
          <CardContent className="p-4 sm:p-5">
            <div className="text-label font-medium text-muted-foreground">Tingkat Kelulusan</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{passRate}</div>
            <div className="mt-1 text-label text-muted-foreground">{passedCount} dari {finalCount} lulus</div>
            <div className="mt-2 flex items-center gap-2">
              <Label htmlFor="batas-lulus" className="text-label font-medium text-muted-foreground">Batas lulus (%)</Label>
              <Input id="batas-lulus" type="number" min={0} max={100} step="any" className="h-8 w-20" value={batasLulus} onChange={(e) => setBatasLulus(e.target.value)} />
            </div>
          </CardContent>
        </Card>
        <Card className="">
          <CardContent className="p-4 sm:p-5">
            <div className="text-label font-medium text-muted-foreground">Skor Tertinggi</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-success">{skor?.tertinggi ?? "-"}</div>
            {ringkasPersen && <div className="mt-1 text-label text-muted-foreground">{ringkasPersen.tertinggi}%</div>}
          </CardContent>
        </Card>
        <Card className="">
          <CardContent className="p-4 sm:p-5">
            <div className="text-label font-medium text-muted-foreground">Skor Terendah</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-destructive">{skor?.terendah ?? "-"}</div>
            {ringkasPersen && <div className="mt-1 text-label text-muted-foreground">{ringkasPersen.terendah}%</div>}
          </CardContent>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b bg-muted/20 pb-4">
          <div className="space-y-1.5">
            <CardTitle className="text-base">Distribusi Nilai</CardTitle>
            <CardDescription>Jumlah peserta menurut persentase dari skor maksimum</CardDescription>
          </div>
          <Select value={lebarRentang} onValueChange={setLebarRentang}>
            <SelectTrigger aria-label="Lebar rentang nilai" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              {["5", "10", "20", "25"].map((lebar) => <SelectItem key={lebar} value={lebar}>Rentang {lebar}%</SelectItem>)}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="p-4 sm:p-6">
          <ul className="sr-only" aria-label="Distribusi nilai">
            {distribution.map((d) => <li key={d.name}>{d.name}: {d.count} peserta</li>)}
          </ul>
          <div aria-hidden="true" className="h-64 w-full sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <RechartsBarChart data={distribution} margin={{ top: 20, right: 30, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: 'rgba(0,0,0,0.05)' }} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                <Bar dataKey="count" name="Peserta" fill="var(--color-primary, #0ea5e9)" radius={[4, 4, 0, 0]}>
                  {distribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.count > 0 ? 'var(--color-primary, #0ea5e9)' : '#e2e8f0'} />
                  ))}
                </Bar>
              </RechartsBarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Topik yang paling sulit dan paling dikuasai, dihitung dari jawaban peserta ujian ini. */
function RingkasanTopikTab({ ujian }: { ujian: Ujian }) {
  const query = useDetail(["topik-ujian", ujian.id], async () => {
    const sesis = await muatSesiAnalisis(ujian.id);
    return { jumlah: sesis.length, topik: kesukaranPerTopik(analisisButir(sesis, soalUntukSesi, ujian.poinBenar)) };
  });
  return (
    <MuatData query={query}>{({ jumlah, topik }) => (
      <Card className="overflow-hidden">
        <CardHeader className="border-b bg-muted/20 pb-4">
          <CardTitle className="text-base">Penguasaan per Topik</CardTitle>
          <CardDescription>
            Rata-rata bagian nilai yang diperoleh {jumlah} peserta selesai, dari topik yang paling sulit. Esai yang belum dinilai tidak ikut dihitung.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {topik.length === 0 ? (
            <p className="p-12 text-center text-sm text-muted-foreground">Belum ada jawaban yang dapat dihitung.</p>
          ) : (
            <ul className="divide-y">
              {topik.map((t) => (
                <li key={t.topikId} className="flex items-center justify-between gap-4 p-4 text-sm">
                  <span className="font-medium text-foreground">{topikRepo.byId(t.topikId)?.nama ?? "Topik sudah dihapus"}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    <strong className="text-foreground">{teksPersen(t.rataRata)}</strong> · {t.jumlahSoal} soal
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    )}</MuatData>
  );
}
