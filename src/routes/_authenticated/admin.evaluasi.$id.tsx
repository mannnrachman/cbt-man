import { createFileRoute, Link, useBlocker, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { muatSesiDetail, sesiDetailById, ujianRepo, usersRepo, gradeEssay, esaiBelumDinilai, soalUntukSesi } from "@/lib/cbt/repos";
import { useDetail } from "@/lib/cbt/detail";
import { MuatData } from "@/components/cbt/MuatData";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { statusNilai } from "@/lib/cbt/scoring";
import type { JawabanSesi, SesiDetail } from "@/lib/cbt/types";
import { ConfirmDialog } from "@/components/cbt/ConfirmDialog";
import { RichView } from "@/components/cbt/RichEditor";
import { toast } from "sonner";
import { CheckCircle2, AlertTriangle, Save } from "lucide-react";


export const Route = createFileRoute("/_authenticated/admin/evaluasi/$id")({
  component: EvaluasiSesiPage,
});

function EvaluasiSesiPage() {
  const { id } = useParams({ from: "/_authenticated/admin/evaluasi/$id" });
  const query = useDetail(["sesi", id], () => muatSesiDetail(id));
  return <MuatData query={query}>{(sesi) => <EvaluasiSesi key={id} id={id} awal={sesi} />}</MuatData>;
}

type Draft = {
  skor: string;
  catatan: string;
  /** Penilaian yang tampil saat pengisian dimulai; server menolak bila sudah berbeda. */
  sebelumnya: { skor: number | null; catatan: string };
};

function draftAwal(j: JawabanSesi): Draft {
  const catatan = j.catatanGrader ?? "";
  return { skor: String(j.skor ?? ""), catatan, sebelumnya: { skor: j.skor ?? null, catatan } };
}

function EvaluasiSesi({ id, awal }: { id: string; awal: SesiDetail }) {
  const me = useAuthStore((s) => s.user);
  const [sesi, setSesi] = useState(awal);
  const [isSaving, setIsSaving] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [konflik, setKonflik] = useState<Record<string, string>>({});
  const adaDraft = Object.keys(drafts).length > 0;
  const blocker = useBlocker({ shouldBlockFn: () => adaDraft, enableBeforeUnload: () => adaDraft, withResolver: true });
  
  if (!me) return <div className="py-20 text-center text-sm font-semibold text-muted-foreground">Akses Ditolak</div>;
  
  const ujian = ujianRepo.byId(sesi.ujianId);
  if (!ujian) return <div className="py-20 text-center text-sm font-semibold text-muted-foreground">Ujian tidak ditemukan</div>;
  
  const peserta = usersRepo.byId(sesi.pesertaId);

  const cariSoal = soalUntukSesi(sesi);
  const items = sesi.jawaban.flatMap((j, idx) => {
    const soal = cariSoal(j.soalId);
    return soal?.tipe === "essay" ? [{ j, idx, soal }] : [];
  });

  const totalUngraded = esaiBelumDinilai(sesi);

  function ubahDraft(j: JawabanSesi, isian: Partial<Pick<Draft, "skor" | "catatan">>) {
    setDrafts(({ [j.soalId]: lama = draftAwal(j), ...sisa }) => {
      const baru = { ...lama, ...isian };
      const { skor, catatan } = lama.sebelumnya;
      // Isian yang dikembalikan seperti semula bukan perubahan.
      if (baru.skor === String(skor ?? "") && baru.catatan === catatan) return sisa;
      return { ...sisa, [j.soalId]: baru };
    });
    setKonflik(({ [j.soalId]: _, ...sisa }) => sisa);
  }

  function hapusDraft(soalId: string) {
    setDrafts(({ [soalId]: _, ...sisa }) => sisa);
  }

  async function simpan(entries: [string, Draft][]) {
    setIsSaving(true);
    let tersimpan = 0;
    try {
      for (const [soalId, draft] of entries) {
        const nomor = sesi.jawaban.findIndex((j) => j.soalId === soalId) + 1;
        const skor = draft.skor.trim() === "" ? Number.NaN : Number(draft.skor);
        if (!(skor >= 0 && skor <= ujian!.poinBenar)) {
          toast.error(`Pertanyaan ${nomor}: nilai harus berupa angka 0 sampai ${ujian!.poinBenar}.`);
          continue;
        }
        const result = await gradeEssay({
          sesiId: id,
          soalId,
          skor,
          catatan: draft.catatan,
          sebelumnya: draft.sebelumnya,
        });
        if (result.ok) {
          tersimpan += 1;
          hapusDraft(soalId);
          continue;
        }
        toast.error(`Pertanyaan ${nomor}: ${result.error}`);
        // Selain konflik, kegagalan (login berakhir, koneksi) juga akan menimpa esai berikutnya.
        if (!result.conflict) break;
        hapusDraft(soalId);
        setKonflik((prev) => ({
          ...prev,
          [soalId]: `${result.error} Isian Anda tidak disimpan: nilai ${skor}${draft.catatan ? `, catatan "${draft.catatan}"` : ""}.`,
        }));
      }
    } finally {
      setSesi((lama) => sesiDetailById(id) ?? lama);
      setIsSaving(false);
    }
    return tersimpan;
  }

  async function fillZeroForEmpty() {
    // Isian yang belum disimpan tetap milik penilai.
    const kosong = items.filter(({ j }) => !drafts[j.soalId] && typeof j.skor !== "number" && !j.jawabanEssay?.trim());
    if (kosong.length === 0) {
      toast.info(adaDraft
        ? "Tidak ada jawaban kosong lain. Isian yang belum disimpan tidak diubah."
        : "Tidak ada jawaban kosong yang belum dinilai.");
      return;
    }
    const tersimpan = await simpan(
      kosong.map(({ j }) => [j.soalId, { ...draftAwal(j), skor: "0", catatan: "Tidak menjawab" }]),
    );
    if (tersimpan === kosong.length) toast.success("Berhasil memberi nilai 0 pada jawaban kosong.");
  }

  async function selesaikan() {
    const entries = Object.entries(drafts);
    if (entries.length === 0) {
      toast.info("Tidak ada perubahan nilai untuk disimpan.");
      return;
    }
    const tersimpan = await simpan(entries);
    const terbaru = sesiDetailById(id);
    if (!terbaru || tersimpan === 0) return;
    if (tersimpan < entries.length) {
      toast.warning(`${tersimpan} dari ${entries.length} nilai tersimpan.`);
      return;
    }
    const menunggu = esaiBelumDinilai(terbaru);
    toast.success(
      menunggu > 0
        ? `Berhasil disimpan. ${statusNilai(menunggu)}`
        : `Berhasil disimpan. Nilai Akhir: ${terbaru.skorTotal} / ${terbaru.maxSkor}`,
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-32">
      <div className="mb-6 bg-card p-6 sm:p-8 rounded-lg border border-border">
        <Link 
          to="/admin/evaluasi" 
          className="text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors mb-6 inline-flex items-center gap-1"
        >
          ← Kembali
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mt-2">
          <div>
            <h1 className="text-3xl font-semibold text-foreground tracking-tight">
              {peserta?.namaLengkap || "Peserta Anonim"}
            </h1>
            <p className="text-sm font-medium text-muted-foreground mt-2">
              {ujian.nama} • <span className="font-semibold text-foreground">{items.length}</span> essay untuk dinilai
            </p>
          </div>
          
          <button 
            onClick={fillZeroForEmpty} 
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 text-label font-semibold bg-muted hover:bg-accent text-foreground px-4 py-2 rounded-lg transition-colors border border-border self-start sm:self-auto"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" />
            Beri 0 untuk yang Kosong
          </button>
        </div>
      </div>

      <div className="space-y-6">
        {items.map(({ j, idx, soal }) => {
          const isGraded = typeof j.skor === 'number';
          const draft = drafts[j.soalId];

          return (
            <div key={idx} className="bg-card border border-border rounded-lg overflow-hidden">
              
              {/* Question Header */}
              <div className="flex items-center justify-between px-6 py-4 bg-muted/50 border-b border-border">
                <span className="text-label font-semibold text-muted-foreground">
                  Pertanyaan {idx + 1}
                </span>
                {draft ? (
                  <span className="text-label font-semibold text-warn flex items-center gap-1.5 bg-warn/10 px-2.5 py-1 rounded-md border border-warn/30">
                    Belum disimpan
                  </span>
                ) : isGraded ? (
                  <span className="text-label font-semibold text-primary flex items-center gap-1.5 bg-primary/10 px-2 py-1 rounded-md border border-primary/20">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Dinilai
                  </span>
                ) : (
                  <span className="text-label font-semibold text-warn flex items-center gap-1.5 bg-warn/10 px-2.5 py-1 rounded-md border border-warn/30">
                    Belum
                  </span>
                )}
              </div>
              
              <div className="p-6">
                {/* Question Content */}
                <div className="mb-6 p-6 bg-primary/5 dark:bg-primary/10 rounded-lg border border-primary/10 dark:border-primary/20">
                  <div className="flex items-center gap-2 mb-4">
                    <div className="h-1.5 w-1.5 rounded-full bg-primary" />
                    <span className="text-label font-semibold text-primary">
                      Pertanyaan Soal
                    </span>
                  </div>
                  <div className="prose prose-lg prose-slate dark:prose-invert max-w-none text-foreground font-medium leading-relaxed">
                    <RichView html={soal.detail} />
                  </div>
                </div>
                
                {/* Student Answer */}
                <div className="p-5 bg-muted rounded-lg border border-border mb-6">
                  <span className="text-label font-semibold text-muted-foreground mb-3 block">
                    Jawaban Peserta
                  </span>
                  <div className="text-[15px] text-foreground whitespace-pre-wrap font-serif leading-relaxed">
                    {j.jawabanEssay ? j.jawabanEssay : <span className="text-muted-foreground">Tidak ada jawaban yang dikirimkan.</span>}
                  </div>
                </div>

                {konflik[j.soalId] && (
                  <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm font-medium text-destructive">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {konflik[j.soalId]}
                  </p>
                )}

                {/* Grading Controls */}
                <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center bg-muted border border-border p-4 rounded-lg">
                  
                  {/* Score Input */}
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-label font-semibold text-muted-foreground">Nilai</span>
                    <div className="relative">
                      <input
                        type="number"
                        min={0}
                        max={ujian.poinBenar}
                        step="any"
                        aria-label={`Nilai pertanyaan ${idx + 1}`}
                        disabled={isSaving}
                        value={draft?.skor ?? j.skor ?? ""}
                        onChange={(e) => ubahDraft(j, { skor: e.target.value })}
                        placeholder="0"
                        className="w-20 h-10 bg-card border border-border rounded-lg text-sm font-semibold text-foreground text-center pr-2 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                      />
                    </div>
                    <span className="text-sm font-semibold text-muted-foreground">/ {ujian.poinBenar}</span>
                  </div>
                  
                  <div className="hidden sm:block w-px h-8 bg-muted mx-2"></div>

                  {/* Note Input */}
                  <div className="flex-1 w-full flex flex-col sm:flex-row sm:items-center gap-3">
                    <span className="text-label font-semibold text-muted-foreground">Catatan</span>
                    <input
                      type="text"
                      aria-label={`Catatan pertanyaan ${idx + 1}`}
                      disabled={isSaving}
                      value={draft?.catatan ?? j.catatanGrader ?? ""}
                      onChange={(e) => ubahDraft(j, { catatan: e.target.value })}
                      placeholder="Tambahkan evaluasi (opsional)..."
                      className="flex-1 w-full h-10 bg-card border border-border rounded-lg text-sm text-foreground px-4 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                    />
                  </div>

                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Bottom Bar (Tactile & Springy) */}
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
        <div className="flex items-center gap-5 sm:gap-8 bg-foreground text-background px-6 sm:px-8 py-3.5 rounded-md border border-white/10">
          
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
            <div className="text-label font-semibold text-background/70">
              {totalUngraded === 0 ? "Selesai Dinilai" : statusNilai(totalUngraded)}
            </div>
            <div className="hidden sm:block w-1.5 h-1.5 rounded-full bg-background/50"></div>
            <div className="text-sm">
              <span className="text-background/70">{totalUngraded === 0 ? "Total:" : "Sementara:"}</span> <span className="font-semibold text-lg leading-none">{sesi.skorTotal ?? 0}</span> <span className="text-background/70 font-medium">/ {sesi.maxSkor ?? 0}</span>
            </div>
          </div>
          
          <button 
            onClick={selesaikan}
            disabled={isSaving}
            className="flex items-center gap-2 text-sm font-semibold bg-foreground text-background px-5 sm:px-6 py-2.5 rounded-md hover:opacity-90 transition-all disabled:opacity-50"
          >
            {isSaving ? (
              <span className="flex items-center gap-2"><div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Menyimpan...</span>
            ) : (
              <span className="flex items-center gap-2"><Save className="h-4 w-4" /> Simpan Nilai</span>
            )}
          </button>
        </div>

      </div>

      <ConfirmDialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => !open && blocker.reset?.()}
        title="Tinggalkan halaman?"
        description="Ada nilai yang belum disimpan. Bila Anda keluar, isian tersebut hilang."
        confirmLabel="Keluar tanpa menyimpan"
        destructive={true}
        onConfirm={() => blocker.proceed?.()}
      />
    </div>
  );
}
