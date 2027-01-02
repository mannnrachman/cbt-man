import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ujianRepo, soalUntukSesi, mataKuliahRepo, semesterRepo, usersRepo, configRepo, useDataPanel } from "@/lib/cbt/repos";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Download, Target, PercentSquare, AlertCircle } from "lucide-react";
import { analisisButir, barisButir, catatanPembeda, labelKesukaran, labelDiskriminasi, teksPersen } from "@/lib/cbt/analisis";
import { muatSesiAnalisis, useDetail } from "@/lib/cbt/detail";
import { MuatData } from "@/components/cbt/MuatData";
import { exportSheet, stripHtml } from "@/lib/cbt/excel";
import { RichView } from "@/components/cbt/RichEditor";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { canAccessAdminPath } from "./admin";

export const Route = createFileRoute("/_authenticated/admin/analitik/analisis")({
  component: AnalisisPage,
});

function AnalisisPage() {
  useDataPanel();
  const ujians = ujianRepo.all();
  const user = useAuthStore((s) => s.user);
  const bolehHasil = !!user && canAccessAdminPath(user, "/admin/analitik", configRepo.get());
  const [ujianId, setUjianId] = useState(ujians[0]?.id ?? "");
  const poinMaks = ujians.find((u) => u.id === ujianId)?.poinBenar ?? 0;

  const query = useDetail(["analisis", ujianId], async () => {
    const sesis = ujianId ? await muatSesiAnalisis(ujianId) : [];
    return { sesis, stats: analisisButir(sesis, soalUntukSesi, poinMaks) };
  });

  function exportExcel() {
    if (!query.isSuccess) return;
    const { sesis, stats } = query.data;
    const selectedUjian = ujians.find((u) => u.id === ujianId);
    const mk = selectedUjian?.mataKuliahId ? mataKuliahRepo.byId(selectedUjian.mataKuliahId) : null;
    const smt = selectedUjian?.semesterId ? semesterRepo.byId(selectedUjian.semesterId) : null;

    const catatan = catatanPembeda(sesis);

    const aoaStatistik: (string | number)[][] = [
      ["Laporan Analisis Butir Soal"],
      ["Ujian", selectedUjian?.nama ?? "-"],
      ["Mata Kuliah", mk?.nama ?? "-"],
      ["Semester", smt?.nama ?? "-"],
      ...(catatan ? [["Catatan", catatan]] : []),
      [],
      [
        "No",
        "Soal",
        "Tipe",
        "Mengerjakan",
        "Benar",
        "Tingkat Kesukaran",
        "Label TK",
        "Indeks Diskriminasi",
        "Label DK",
      ],
      ...stats.map((s, i) => {
        const soal = s.soal;
        return [
          i + 1,
          stripHtml(soal.detail ?? "-").slice(0, 200),
          soal.tipe ?? "-",
          s.jumlahMengerjakan,
          soal.tipe === "essay" ? `${s.jumlahDinilai} dinilai` : s.jumlahBenar,
          teksPersen(s.tingkatKesukaran),
          labelKesukaran(s.tingkatKesukaran),
          s.indeksDiskriminasi === null ? "-" : Math.round(s.indeksDiskriminasi * 100) / 100,
          labelDiskriminasi(s.indeksDiskriminasi),
        ];
      }),
    ];

    const header1 = ["", "", "", "Nomor Soal"];
    const header2 = ["No", "Username", "Nama", ...stats.map((_, i) => i + 1)];
    const dataRows = sesis.map((s, i) => {
      const u = usersRepo.byId(s.pesertaId);
      const grid = barisButir(s, stats, soalUntukSesi(s), poinMaks);
      return [i + 1, u?.username ?? "-", u?.namaLengkap ?? "-", ...grid];
    });

    const aoaGrid: (string | number)[][] = [
      ["ANALISIS BUTIR SOAL"],
      ["Grup Peserta", "Semua Grup"],
      ["Nama Tes", selectedUjian?.nama ?? "-"],
      [],
      header1,
      header2,
      ...dataRows
    ];

    exportSheet(`analisis-butir-${Date.now()}.xlsx`, [
      { name: "Grid Jawaban", aoa: aoaGrid },
      { name: "Statistik Item", aoa: aoaStatistik }
    ]);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <div className="p-6 rounded-lg border">
        {bolehHasil && <Link to="/admin/analitik" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors flex items-center gap-1 w-fit mb-3">
          ← Kembali ke daftar analitik
        </Link>}
        <h1 className="text-2xl font-semibold tracking-tight">Analisis Butir Soal</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Analisis komprehensif tingkat kesukaran, indeks diskriminasi (metode upper-lower 27%), dan efektivitas daya pengecoh opsi.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-[260px]">
            <label className="text-label font-medium text-muted-foreground">Paket ujian</label>
            <Select value={ujianId} onValueChange={setUjianId}>
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ujians.map((u) => {
                  const mk = u.mataKuliahId ? mataKuliahRepo.byId(u.mataKuliahId) : null;
                  return (
                    <SelectItem key={u.id} value={u.id}>
                      {u.nama} {mk ? `(${mk.nama})` : ""}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={exportExcel} disabled={!query.isSuccess || query.data.stats.length === 0}>
            <Download className="mr-1.5 h-4 w-4" />
            Export Excel
          </Button>
          {query.isSuccess && (
            <span className="text-label text-muted-foreground self-center">
              {query.data.sesis.length} sesi selesai · {query.data.stats.length} soal dianalisis
            </span>
          )}
        </CardContent>
      </Card>

      <MuatData query={query}>{({ sesis, stats }) => <div className="space-y-4">
        {catatanPembeda(sesis) && <p role="status" className="text-sm font-medium text-warn">{catatanPembeda(sesis)}</p>}
        {stats.map((s, i) => {
          const soal = s.soal;
          return (
            <Card key={s.soalId} className="border ring-1 ring-border/30 overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b bg-muted/20 p-4">
                <div className="flex items-center gap-2">
                  <Badge variant="default" className="font-semibold">#{i + 1}</Badge>
                  <Badge variant="outline" className="font-semibold text-label">
                    {soal.tipe}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-label">
                  <div className="flex items-center gap-1.5 bg-background border px-2.5 py-1 rounded-lg">
                    <Target className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-medium text-muted-foreground">TK:</span>
                    <strong className="text-foreground">{teksPersen(s.tingkatKesukaran)}</strong>
                    <Badge
                      variant={s.tingkatKesukaran === null ? "outline" : s.tingkatKesukaran > 0.7 ? "default" : s.tingkatKesukaran < 0.3 ? "destructive" : "secondary"}
                      className="text-label font-semibold px-1.5 py-0"
                    >
                      {labelKesukaran(s.tingkatKesukaran)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 bg-background border px-2.5 py-1 rounded-lg">
                    <PercentSquare className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-medium text-muted-foreground">DK:</span>
                    <strong className="text-foreground">{s.indeksDiskriminasi === null ? "-" : Math.round(s.indeksDiskriminasi * 100) / 100}</strong>
                    <Badge
                      variant={s.indeksDiskriminasi === null ? "outline" : s.indeksDiskriminasi >= 0.4 ? "default" : s.indeksDiskriminasi < 0.2 ? "destructive" : "secondary"}
                      className="text-label font-semibold px-1.5 py-0"
                    >
                      {labelDiskriminasi(s.indeksDiskriminasi)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 bg-background border px-2.5 py-1 rounded-lg">
                    <AlertCircle className="h-3.5 w-3.5 text-muted-foreground" />
                    <strong>{soal.tipe === "essay" ? s.jumlahDinilai : s.jumlahBenar}</strong> <span className="text-muted-foreground">/ {s.jumlahMengerjakan} {soal.tipe === "essay" ? "dinilai" : "benar"}</span>
                  </div>
                </div>
              </div>
              <CardContent className="p-4 space-y-4">
                {soal && (
                  <div className="p-4 rounded-lg bg-muted border border-border">
                    <span className="text-label font-semibold text-muted-foreground mb-2 block">
                      Pertanyaan Soal
                    </span>
                    <div className="prose prose-slate dark:prose-invert max-w-none text-foreground text-base md:text-[15px] font-medium leading-relaxed">
                      <RichView html={soal.detail} />
                    </div>
                  </div>
                )}

                {soal && soal.tipe !== "essay" && (
                  <div className="grid grid-cols-2 gap-2 text-label sm:grid-cols-4 mt-2">
                    {soal.jawaban.map((o, idx) => (
                      <div
                        key={o.id}
                        className={`rounded-lg border p-2 flex items-center justify-between ${
                          o.benar ? "bg-primary/10 border-primary text-primary font-medium" : "bg-muted/20 border-border"
                        }`}
                      >
                        <div>
                          <span className="font-mono bg-background border px-1.5 py-0.5 rounded mr-1.5 text-foreground">
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="text-muted-foreground">dipilih:</span> <strong className="text-foreground">{s.dayaPengecoh[o.id] ?? 0}</strong>
                        </div>
                        {o.benar && <Badge variant="default" className="text-label bg-primary">Kunci</Badge>}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
        {stats.length === 0 && (
          <div className="rounded border-2 border-dashed p-8 text-center text-muted-foreground">
            Belum ada sesi selesai untuk dianalisis.
          </div>
        )}
      </div>}</MuatData>
    </div>
  );
}

