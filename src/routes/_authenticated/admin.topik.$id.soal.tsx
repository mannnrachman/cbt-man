import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { topikRepo, modulRepo, soalRepo } from "@/lib/cbt/repos";
import { muatSoalTopik, useDetail } from "@/lib/cbt/detail";
import { MuatData } from "@/components/cbt/MuatData";
import { uid } from "@/lib/cbt/storage";
import type { Soal, TipeSoal, Kesulitan, Jawaban, Modul, Topik } from "@/lib/cbt/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Pencil, Trash2, Search, BookOpen, Layers, CheckCircle2, ListChecks, FolderOutput } from "lucide-react";
import { toast } from "sonner";
import { RichEditor, RichView } from "@/components/cbt/RichEditor";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { isTopikAllowed, visibleTopiks } from "@/lib/cbt/access";
import { useConfirmDialog } from "@/components/cbt/ConfirmDialog";

export const Route = createFileRoute("/_authenticated/admin/topik/$id/soal")({
  component: SoalPage,
});

const TIPE_LABEL: Record<TipeSoal, string> = {
  pg: "Pilihan Ganda", multi: "Multi Jawaban", bs: "Benar-Salah", essay: "Essay",
};
const KES_LABEL: Record<Kesulitan, string> = { mudah: "Mudah", sedang: "Sedang", sulit: "Sulit" };

function SoalPage() {
  const { id: topikId } = useParams({ from: "/_authenticated/admin/topik/$id/soal" });
  const topik = topikRepo.byId(topikId);
  const modul = topik ? modulRepo.byId(topik.modulId) : null;
  const user = useAuthStore((s) => s.user);
  const allowed = isTopikAllowed(user, topikId);
  const query = useDetail(["soal", topikId], () => muatSoalTopik(topikId));

  if (!topik || !modul) return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <p className="text-muted-foreground mb-4">Topik tidak ditemukan.</p>
      <Button asChild variant="outline"><Link to="/admin/modul">Kembali ke Bank Soal</Link></Button>
    </div>
  );

  if (!allowed) return (
    <div className="flex items-center gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive mt-6 max-w-4xl mx-auto">
      Anda tidak memiliki akses ke topik <strong>{topik.nama}</strong>. Hubungi admin.
      <Link to="/admin/modul" className="font-semibold underline ml-2">← Kembali ke Modul</Link>
    </div>
  );

  return <MuatData query={query}>{(soals) => <DaftarSoal key={topikId} topik={topik} modul={modul} soals={soals} muatUlang={async () => { await query.refetch(); }} />}</MuatData>;
}

function DaftarSoal({ topik, modul, soals, muatUlang }: { topik: Topik; modul: Modul; soals: Soal[]; muatUlang: () => Promise<void> }) {
  const topikId = topik.id;
  const user = useAuthStore((s) => s.user);
  const { confirm, dialog } = useConfirmDialog();
  const [query, setQuery] = useState("");
  const [tipe, setTipe] = useState<string>("all");
  const [kes, setKes] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Soal | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [targetTopikId, setTargetTopikId] = useState<string>("");

  /** Selalu dari server, jadi perubahan yang ditolak ikut dikembalikan; pesannya sudah ditampilkan repo. */
  async function refresh() {
    await muatUlang();
    setSelectedIds([]);
  }
  async function remove(id: string) {
    if (!(await confirm({ title: "Hapus soal", description: "Hapus soal?", confirmLabel: "Hapus" }))) return;
    soalRepo.remove(id);
    const { ok } = await soalRepo.flush();
    await refresh();
    if (ok) toast.success("Soal dihapus");
  }
  async function handleBulkDelete() {
    if (!(await confirm({ title: "Hapus soal terpilih", description: `Hapus ${selectedIds.length} soal terpilih secara permanen?`, confirmLabel: "Hapus" }))) return;
    for (const id of selectedIds) {
      soalRepo.remove(id);
      if (!(await soalRepo.flush()).ok) return refresh();
    }
    toast.success(`${selectedIds.length} soal berhasil dihapus`);
    await refresh();
  }

  async function handleBulkMove() {
    if (!targetTopikId) {
      toast.error("Pilih topik tujuan terlebih dahulu");
      return;
    }
    const targetTopik = topikRepo.byId(targetTopikId);
    if (!targetTopik) return;

    for (const id of selectedIds) {
      const s = soals.find((item) => item.id === id);
      if (!s) continue;
      soalRepo.upsert({ ...s, topikId: targetTopikId });
      if (!(await soalRepo.flush()).ok) return refresh();
    }
    toast.success(`${selectedIds.length} soal berhasil dipindahkan ke ${targetTopik.nama}`);
    setMoveDialogOpen(false);
    setTargetTopikId("");
    await refresh();
  }

  const shown = soals.filter((s) =>
    (tipe === "all" || s.tipe === tipe) &&
    (kes === "all" || s.kesulitan === kes) &&
    (query === "" || s.detail.toLowerCase().includes(query.toLowerCase())),
  );

  return (
    <div className="relative min-h-screen">
      {/* Subtle radial glow background */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_var(--tw-gradient-stops))] -z-10" />

      <div className="mx-auto max-w-6xl space-y-12 duration-700 pb-32 pt-16 px-4 sm:px-6 lg:px-8">
        {/* Studio-Tier Header Section */}
        <div className="flex flex-col gap-8 md:flex-row md:items-end justify-between">
          <div className="space-y-5">
            <div className="flex items-center text-sm font-medium text-muted-foreground gap-3">
              <Link to="/admin/modul" className="hover:text-muted-foreground transition-colors flex items-center gap-1.5">
                ← Bank Soal
              </Link>
              <span className="text-muted-foreground">/</span>
              <Link to="/admin/modul/$id/topik" params={{ id: modul.id }} className="hover:text-muted-foreground transition-colors">
                {modul.nama}
              </Link>
            </div>

            <div className="flex flex-col gap-3">
              <h1 className="text-5xl md:text-6xl font-semibold tracking-tighter text-foreground leading-none">
                {topik.nama}
              </h1>
              <div className="flex items-center gap-3 mt-1">
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-muted text-muted-foreground text-sm font-semibold border border-border">
                  <ListChecks className="h-4 w-4" />
                  {soals.length} Soal Tersedia
                </span>
              </div>
            </div>
          </div>
        </div>

      {/* Premium Toolbar / Filters */}
      <div className="p-2.5 bg-card rounded-lg border border-border flex flex-col md:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-11 h-12 bg-card border-transparent hover:border-border focus:border-border rounded-lg transition-all shadow-none text-base"
            placeholder="Cari kata kunci dalam soal…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <Select value={tipe} onValueChange={setTipe}>
            <SelectTrigger className="w-full sm:w-44 h-12 rounded-lg bg-card border-transparent hover:border-border shadow-none font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua tipe</SelectItem>
              {Object.entries(TIPE_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={kes} onValueChange={setKes}>
            <SelectTrigger className="w-full sm:w-40 h-12 rounded-lg bg-card border-transparent hover:border-border shadow-none font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua kesulitan</SelectItem>
              {Object.entries(KES_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button onClick={() => { setEditing(null); setOpen(true); }} className="w-full sm:w-auto h-12 rounded-lg px-6 font-semibold bg-foreground hover:bg-foreground/90 text-background transition-all">
            <Plus className="mr-2 h-4 w-4" />Soal Baru
          </Button>
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex items-center justify-between p-3.5 px-6 bg-foreground text-background rounded-lg border border-background/20 duration-300">
          <div className="flex items-center gap-3 text-sm font-semibold">
            <Checkbox
              checked={shown.length > 0 && shown.every((s) => selectedIds.includes(s.id))}
              onCheckedChange={(c) => {
                if (c) {
                  const newSelected = new Set([...selectedIds, ...shown.map(s => s.id)]);
                  setSelectedIds(Array.from(newSelected));
                } else {
                  const shownIds = new Set(shown.map(s => s.id));
                  setSelectedIds(selectedIds.filter(id => !shownIds.has(id)));
                }
              }}
              aria-label="Pilih semua soal yang ditampilkan"
              className="border-border data-[state=checked]:bg-primary data-[state=checked]:border-border"
            />
            <span>{selectedIds.length} Soal Terpilih</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedIds([])}
              className="h-8 text-label font-semibold border-background/20 bg-foreground/80 hover:bg-muted-foreground text-background"
            >
              Batal
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMoveDialogOpen(true)}
              className="h-8 text-label font-semibold border-background/20 bg-foreground/80 hover:bg-muted-foreground text-background"
            >
              <FolderOutput className="mr-1.5 h-3.5 w-3.5" /> Pindah Terpilih ({selectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={handleBulkDelete}
              className="h-8 text-label font-semibold bg-destructive hover:bg-destructive/90"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Hapus ({selectedIds.length})
            </Button>
          </div>
        </div>
      )}

      {/* Studio-Tier Cards Section */}
      <div className="space-y-8">
        {shown.map((s, i) => (
          <div key={s.id} className="bg-card rounded-lg border border-border hover:border-border transition-all overflow-hidden flex flex-col">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between px-6 py-4 border-b border-border bg-muted/40 gap-3">
              <div className="flex items-center gap-4 flex-wrap">
                <Checkbox
                  checked={selectedIds.includes(s.id)}
                  onCheckedChange={(c) => {
                    if (c) setSelectedIds([...selectedIds, s.id]);
                    else setSelectedIds(selectedIds.filter((id) => id !== s.id));
                  }}
                  aria-label={`Pilih soal ${i + 1}`}
                  className="mr-1"
                />
                <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-foreground font-mono text-label font-semibold text-background">
                  {i + 1}
                </span>
                <span className="rounded-md bg-muted/60 px-3 py-1 text-label font-semibold text-muted-foreground">
                  {TIPE_LABEL[s.tipe]}
                </span>
                <span className={`rounded-md px-3 py-1 text-label font-semibold ${
                  s.kesulitan === 'mudah' ? 'bg-primary/10 text-primary' :
                  s.kesulitan === 'sedang' ? 'bg-warn/10 text-warn' :
                  'bg-destructive/10 text-destructive'
                }`}>
                  {KES_LABEL[s.kesulitan]}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" className="h-8 px-3 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent font-medium" onClick={() => { setEditing(s); setOpen(true); }}>
                  <Pencil className="h-3.5 w-3.5 sm:mr-2" /> <span className="hidden sm:inline">Edit</span>
                </Button>
                <div className="w-px h-5 bg-muted mx-1"></div>
                <Button size="sm" variant="ghost" className="h-8 px-3 rounded-lg text-destructive hover:text-destructive hover:bg-destructive/10 font-medium" onClick={() => remove(s.id)}>

                  <Trash2 className="h-3.5 w-3.5 sm:mr-2" /> <span className="hidden sm:inline">Hapus</span>
                </Button>
              </div>
            </div>

            {/* Content */}
            <div className="p-6 sm:p-8 space-y-6">
              <div className="text-base prose prose-slate dark:prose-invert max-w-none prose-p:leading-relaxed prose-headings:tracking-tight">
                <RichView html={s.detail} />
              </div>

              {s.tipe !== "essay" && (
                <div className="grid gap-3 mt-4">
                  {s.jawaban.map((j, idx) => (
                    <div key={j.id} className={`flex items-start gap-4 p-4 rounded-lg border transition-all ${
                      j.benar
                        ? 'bg-primary/10 border-primary dark:shadow-none'
                        : 'bg-card border-border hover:border-border'
                    }`}>
                      <span className={`flex shrink-0 items-center justify-center w-7 h-7 rounded-md font-mono text-sm font-semibold ${
                        j.benar
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground'
                      }`}>
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <div className={`flex-1 text-sm pt-1 font-medium ${j.benar ? 'text-primary' : 'text-foreground'}`}>
                        <RichView html={j.detail} className="inline" />
                      </div>
                      {j.benar && (
                        <div className="flex shrink-0 items-center justify-center h-7">
                          <CheckCircle2 className="h-5 w-5 text-foreground" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {shown.length === 0 && (
          <div className="py-24 text-center bg-card rounded-lg border border-dashed border-border">
            <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-muted mb-4">
              <BookOpen className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold tracking-tight text-foreground">Belum ada soal</h3>
            <p className="text-muted-foreground mt-1">Gunakan tombol "Soal Baru" untuk mulai menambahkan soal.</p>
          </div>
        )}
      </div>

      <SoalDialog open={open} onOpenChange={setOpen} editing={editing} topikId={topikId} onSaved={refresh} />

      {/* Move Selected Questions Dialog */}
      <Dialog open={moveDialogOpen} onOpenChange={setMoveDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Pindahkan Soal Terpilih</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Pindahkan <strong>{selectedIds.length} soal</strong> ke topik lain dalam bank soal Anda.
            </p>
            <div className="space-y-2">
              <Label>Topik Tujuan *</Label>
              <Select value={targetTopikId} onValueChange={setTargetTopikId}>
                <SelectTrigger>
                  <SelectValue placeholder="Pilih topik tujuan" />
                </SelectTrigger>
                <SelectContent>
                  {visibleTopiks(user)
                    .filter((t) => t.id !== topikId)
                    .map((t) => {
                      const m = modulRepo.byId(t.modulId);
                      return (
                        <SelectItem key={t.id} value={t.id}>
                          {m ? `${m.nama} → ` : ""}{t.nama}
                        </SelectItem>
                      );
                    })}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveDialogOpen(false)}>
              Batal
            </Button>
            <Button onClick={handleBulkMove} disabled={!targetTopikId}>
              Pindahkan Sekarang
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialog}
      </div>
    </div>
  );
}

function SoalDialog({
  open, onOpenChange, editing, topikId, onSaved,
}: { open: boolean; onOpenChange: (v: boolean) => void; editing: Soal | null; topikId: string; onSaved: () => void }) {
  const [detail, setDetail] = useState(editing?.detail ?? "");
  const [tipe, setTipe] = useState<TipeSoal>(editing?.tipe ?? "pg");
  const [kesulitan, setKesulitan] = useState<Kesulitan>(editing?.kesulitan ?? "sedang");
  const [pembahasan, setPembahasan] = useState(editing?.pembahasan ?? "");
  const [audioFileId, setAudioFileId] = useState<string | undefined>(editing?.audioFileId);
  const [audioPlayOnce, setAudioPlayOnce] = useState(editing?.audioPlayOnce ?? false);
  const [jawaban, setJawaban] = useState<Jawaban[]>(
    editing?.jawaban ?? [
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
    ],
  );

  const [saving, setSaving] = useState(false);

  const editingId = editing?.id ?? "new";
  const [lastInit, setLastInit] = useState<string>("");
  if (open && lastInit !== editingId) {
    setLastInit(editingId);
    setDetail(editing?.detail ?? "");
    setTipe(editing?.tipe ?? "pg");
    setKesulitan(editing?.kesulitan ?? "sedang");
    setPembahasan(editing?.pembahasan ?? "");
    setAudioFileId(editing?.audioFileId);
    setAudioPlayOnce(editing?.audioPlayOnce ?? false);
    setJawaban(editing?.jawaban ?? [
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
      { id: uid("j_"), detail: "", benar: false },
    ]);
  }

  function setTipeWithDefaults(t: TipeSoal) {
    setTipe(t);
    if (t === "bs") {
      setJawaban([
        { id: uid("j_"), detail: "Benar", benar: false },
        { id: uid("j_"), detail: "Salah", benar: false },
      ]);
    } else if (t === "essay") {
      setJawaban([]);
    } else if (jawaban.length < 2) {
      setJawaban([
        { id: uid("j_"), detail: "", benar: false },
        { id: uid("j_"), detail: "", benar: false },
      ]);
    }
  }

  async function save() {
    if (!detail.trim()) { toast.error("Pertanyaan kosong"); return; }
    if (tipe !== "essay") {
      if (jawaban.length < 2) { toast.error("Minimal 2 opsi jawaban"); return; }
      if (!jawaban.some((j) => j.benar)) { toast.error("Tandai minimal 1 jawaban benar"); return; }
      if (tipe === "pg" && jawaban.filter((j) => j.benar).length !== 1) {
        toast.error("Pilihan ganda hanya boleh 1 jawaban benar"); return;
      }
    }
    const soal: Soal = {
      id: editing?.id ?? uid("s_"),
      topikId, detail, tipe, kesulitan, pembahasan,
      audioFileId, audioPlayOnce,
      jawaban,
      createdAt: editing?.createdAt ?? Date.now(),
    };
    setSaving(true);
    soalRepo.upsert(soal);
    const result = await soalRepo.flush();
    setSaving(false);
    if (!result.ok) return;
    toast.success("Soal disimpan");
    onSaved(); onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{editing ? "Edit Soal" : "Soal Baru"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Tipe</Label>
              <Select value={tipe} onValueChange={(v) => setTipeWithDefaults(v as TipeSoal)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(TIPE_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select></div>
            <div><Label>Kesulitan</Label>
              <Select value={kesulitan} onValueChange={(v) => setKesulitan(v as Kesulitan)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(KES_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select></div>
          </div>
          <div><Label>Pertanyaan</Label><RichEditor value={detail} onChange={setDetail} placeholder="Tulis pertanyaan… gunakan $x^2$ untuk rumus." minHeight={120} /></div>

          <div className="rounded border p-3 space-y-2">
            <Label className="text-label">Audio (opsional) — pakai ID dari File Manager</Label>
            <div className="flex gap-2">
              <input
                className="flex-1 rounded border px-2 py-1 font-mono text-label"
                placeholder="f_xxxxxx (kosongkan untuk hapus)"
                value={audioFileId ?? ""}
                onChange={(e) => setAudioFileId(e.target.value.trim() || undefined)}
              />
              <label className="flex items-center gap-1 text-label">
                <Checkbox checked={audioPlayOnce} onCheckedChange={(v) => setAudioPlayOnce(!!v)} />
                Play once
              </label>
            </div>
          </div>

          {tipe !== "essay" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between"><Label>Opsi jawaban</Label>
                {tipe !== "bs" && <Button size="sm" variant="outline" onClick={() => setJawaban([...jawaban, { id: uid("j_"), detail: "", benar: false }])}>+ opsi</Button>}
              </div>
              {jawaban.map((j, idx) => (
                <div key={j.id} className="flex gap-2 rounded border p-2">
                  <div className="flex flex-col items-center gap-1 pt-2 text-label">
                    <span className="font-mono">{String.fromCharCode(65 + idx)}</span>
                    <Checkbox checked={j.benar} onCheckedChange={(v) => {
                      const next = jawaban.map((x, i) => {
                        if (tipe === "pg" || tipe === "bs") return { ...x, benar: i === idx ? !!v : false };
                        return i === idx ? { ...x, benar: !!v } : x;
                      });
                      setJawaban(next);
                    }} />
                  </div>
                  <div className="flex-1"><RichEditor value={j.detail} onChange={(html) => {
                    setJawaban(jawaban.map((x, i) => i === idx ? { ...x, detail: html } : x));
                  }} minHeight={50} /></div>
                  {tipe !== "bs" && (
                    <Button size="sm" variant="ghost" onClick={() => setJawaban(jawaban.filter((_, i) => i !== idx))}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div><Label>Pembahasan (opsional)</Label><RichEditor value={pembahasan} onChange={setPembahasan} minHeight={70} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
