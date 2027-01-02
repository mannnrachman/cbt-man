import { useState, type FormEvent, type ReactNode } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { hydrateRepos, invalidateReposCache } from "@/lib/cbt/repos";
import { fromDateTimeLocal, toDateTimeLocal, ZONA } from "@/lib/cbt/time";
import type { Ujian } from "@/lib/cbt/types";
import { beriWaktuKhususServer, ubahJadwalUjianServer } from "@/lib/server/ujian/waktu";

type Hasil = { ok: boolean; error?: string; hasilTerbuka?: boolean };

/** Formulir waktu: alasan wajib, dan peringatan server harus disetujui sebelum disimpan. */
function FormWaktu({
  judul,
  keterangan,
  children,
  onSimpan,
  onSelesai,
  onBatal,
}: {
  judul: string;
  keterangan: string;
  children: ReactNode;
  onSimpan: (alasan: string, konfirmasiHasilTerbuka: boolean) => Promise<Hasil>;
  onSelesai: () => void;
  onBatal: () => void;
}) {
  const [alasan, setAlasan] = useState("");
  const [peringatan, setPeringatan] = useState<string | null>(null);
  const [menyimpan, setMenyimpan] = useState(false);

  async function simpan(event: FormEvent) {
    event.preventDefault();
    if (!alasan.trim()) {
      toast.error("Alasan wajib diisi");
      return;
    }
    setMenyimpan(true);
    try {
      const hasil = await onSimpan(alasan, peringatan !== null);
      if (hasil.hasilTerbuka) {
        setPeringatan(hasil.error ?? null);
        return;
      }
      if (!hasil.ok) {
        toast.error(hasil.error ?? "Waktu ujian belum tersimpan");
        return;
      }
      toast.success("Waktu ujian disimpan");
      invalidateReposCache();
      // Data sudah tersimpan; bila gagal dimuat, halaman berikutnya memuatnya lagi.
      await hydrateRepos().catch(() => undefined);
      onSelesai();
    } catch {
      toast.error("Waktu ujian belum tersimpan. Periksa koneksi lalu coba lagi.");
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="h-5 w-5 text-foreground" aria-hidden="true" />
          {judul}
        </DialogTitle>
        <DialogDescription className="text-label text-muted-foreground">{keterangan}</DialogDescription>
      </DialogHeader>
      <form onSubmit={simpan} className="space-y-4">
        {children}
        <div className="space-y-2">
          <Label htmlFor="waktu-alasan">Alasan</Label>
          <Textarea
            id="waktu-alasan"
            required
            maxLength={500}
            rows={2}
            value={alasan}
            onChange={(e) => setAlasan(e.target.value)}
          />
        </div>
        {peringatan && (
          <p role="alert" className="rounded-lg border border-warn bg-warn/10 p-3 text-label font-medium text-warn">
            {peringatan}
          </p>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" size="sm" disabled={menyimpan} onClick={onBatal}>
            Batal
          </Button>
          <Button type="submit" size="sm" variant={peringatan ? "destructive" : "default"} disabled={menyimpan}>
            {menyimpan ? "Menyimpan..." : peringatan ? "Tetap Simpan" : "Simpan"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function InputJam({ id, label, value, onChange }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label} ({ZONA})</Label>
      <Input id={id} type="datetime-local" required value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

const JAM_TIDAK_VALID: Hasil = { ok: false, error: "Format jam tidak valid" };

type DialogProps = { ujian: Ujian; onSelesai: () => void; onBatal: () => void };

function FormJadwal({ ujian, onSelesai, onBatal }: DialogProps) {
  const [mulai, setMulai] = useState(toDateTimeLocal(ujian.beginAt));
  const [selesai, setSelesai] = useState(toDateTimeLocal(ujian.endAt));
  const [durasi, setDurasi] = useState(String(ujian.durasiMenit));
  return (
    <FormWaktu
      judul="Ubah Jadwal Ujian"
      keterangan="Jam dan durasi dapat diatur ulang selama ujian belum mulai. Setelah mulai, waktu hanya dapat ditambah."
      onSelesai={onSelesai}
      onBatal={onBatal}
      onSimpan={async (alasan) => {
        const beginAt = fromDateTimeLocal(mulai);
        const endAt = fromDateTimeLocal(selesai);
        if (!beginAt || !endAt) return JAM_TIDAK_VALID;
        return ubahJadwalUjianServer({
          data: { ujianId: ujian.id, beginAt, endAt, durasiMenit: Number(durasi), alasan },
        });
      }}
    >
      <InputJam id="jadwal-mulai" label="Waktu mulai baru" value={mulai} onChange={setMulai} />
      <InputJam id="jadwal-selesai" label="Waktu selesai baru" value={selesai} onChange={setSelesai} />
      <div className="space-y-2">
        <Label htmlFor="jadwal-durasi">Durasi baru (menit)</Label>
        <Input
          id="jadwal-durasi"
          type="number"
          required
          min={1}
          value={durasi}
          onChange={(e) => setDurasi(e.target.value)}
        />
      </div>
    </FormWaktu>
  );
}

/** `sedang`: sedang mengerjakan, atau ditutup otomatis karena waktu habis dan dapat dibuka lagi. */
export type PesertaDipilih = { id: string; nama: string; sedang: boolean };

function FormWaktuKhusus({ ujian, peserta, onSelesai, onBatal }: DialogProps & { peserta: PesertaDipilih[] }) {
  const [jenis, setJenis] = useState<"tambahan" | "jamMasuk" | "batal">(
    peserta.every((item) => item.sedang) ? "tambahan" : "jamMasuk",
  );
  const [menit, setMenit] = useState("10");
  const [awal] = useState(() => Math.max(Date.now(), ujian.beginAt ?? 0));
  const [mulai, setMulai] = useState(toDateTimeLocal(awal));
  const [selesai, setSelesai] = useState(toDateTimeLocal(awal + ujian.durasiMenit * 60_000));
  const nama = peserta.map((item) => item.nama);
  return (
    <FormWaktu
      judul="Beri Waktu Khusus"
      keterangan={`Untuk ${nama.slice(0, 3).join(", ")}${nama.length > 3 ? ` dan ${nama.length - 3} peserta lain` : ""}. Waktu peserta lain tidak berubah.`}
      onSelesai={onSelesai}
      onBatal={onBatal}
      onSimpan={async (alasan, konfirmasiHasilTerbuka) => {
        const beginAt = fromDateTimeLocal(mulai);
        const endAt = fromDateTimeLocal(selesai);
        if (jenis === "jamMasuk" && (!beginAt || !endAt)) return JAM_TIDAK_VALID;
        return beriWaktuKhususServer({
          data: {
            ujianId: ujian.id,
            pesertaIds: peserta.map((item) => item.id),
            alasan,
            konfirmasiHasilTerbuka,
            waktu: jenis === "tambahan"
              ? { jenis, menit: Number(menit) }
              : jenis === "batal" ? { jenis } : { jenis, beginAt: beginAt!, endAt: endAt! },
          },
        });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="waktu-jenis">Jenis waktu khusus</Label>
        <Select value={jenis} onValueChange={(value) => setJenis(value as typeof jenis)}>
          <SelectTrigger id="waktu-jenis"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="tambahan">Tambahan menit (sedang mengerjakan atau ditutup otomatis)</SelectItem>
            <SelectItem value="jamMasuk">Jam masuk khusus (terlambat atau susulan)</SelectItem>
            <SelectItem value="batal">Batalkan jam khusus (belum mulai)</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {jenis === "tambahan" ? (
        <div className="space-y-2">
          <Label htmlFor="waktu-menit">Tambahan (menit)</Label>
          <Input
            id="waktu-menit"
            type="number"
            required
            min={1}
            max={600}
            value={menit}
            onChange={(e) => setMenit(e.target.value)}
          />
          <p className="text-label text-muted-foreground">
            Bila waktunya sudah habis, menit dihitung mulai sekarang. Sesi yang ditutup otomatis dibuka lagi dan jawabannya dilanjutkan.
          </p>
        </div>
      ) : jenis === "batal" ? (
        <p className="text-label text-muted-foreground">Peserta kembali mengikuti jadwal umum ujian.</p>
      ) : (
        <>
          <InputJam id="waktu-mulai" label="Boleh masuk mulai" value={mulai} onChange={setMulai} />
          <InputJam id="waktu-selesai" label="Berakhir pada" value={selesai} onChange={setSelesai} />
          <p className="text-label text-muted-foreground">
            Durasi ujian {ujian.durasiMenit} menit, tetapi pengerjaan berhenti pada jam berakhir.
            {ujian.tokenAktif && " Siapkan juga token yang masih berlaku."}
          </p>
        </>
      )}
    </FormWaktu>
  );
}

// Isi formulir dibuat ulang setiap kali dialog dibuka, supaya alasan dan jam lama tidak terbawa.
export function UbahJadwalDialog({ open, ...props }: DialogProps & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onBatal()}>
      {open && <FormJadwal {...props} />}
    </Dialog>
  );
}

export function WaktuKhususDialog({ open, ...props }: DialogProps & { open: boolean; peserta: PesertaDipilih[] }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onBatal()}>
      {open && <FormWaktuKhusus {...props} />}
    </Dialog>
  );
}
