import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { configRepo, unitAkademikRepo, useDataPanel } from "@/lib/cbt/repos";
import { getPesertaList } from "@/lib/server/users/functions";
import { Card } from "@/components/ui/card";
import { AdminPage, AdminPageHeader } from "@/components/cbt/AdminPage";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Printer } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/peserta/kartu")({
  component: KartuPage,
  loader: () => getPesertaList(),
});

function KartuPage() {
  // Daftar yang sama dengan halaman Akun Peserta, sudah dibatasi server menurut cakupan stafnya.
  const daftar = Route.useLoaderData();
  useDataPanel();
  const units = unitAkademikRepo.all();
  const [unitId, setUnitId] = useState<string>("all");
  // Memilih fakultas atau prodi mencakup prodi dan kelas di bawahnya.
  const dipilih = new Set([unitId]);
  for (const id of dipilih) for (const u of units) if (u.parentId === id) dipilih.add(u.id);
  const peserta = daftar.filter((u) => (unitId === "all" || (!!u.unitId && dipilih.has(u.unitId))));

  const appName = configRepo.get().appName || "CBT-MAN";

  return (
    <AdminPage className="">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <AdminPageHeader
          title="Cetak Kartu Peserta"
          description='Catatan: password hanya bisa dicetak jika diketahui (default: username + "123"). Untuk akun lama, reset dulu password-nya.'
          action={
            <div className="flex gap-2">
              <Select value={unitId} onValueChange={setUnitId}>
                <SelectTrigger className="w-full sm:w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua unit</SelectItem>
                  {units.filter((u) => u.tipe !== "kategori_bebas").map((u) => {
                    const parent = u.parentId ? units.find((x) => x.id === u.parentId) : undefined;
                    const tipeLabel = u.tipe === "prodi" ? "Prodi" : u.tipe === "fakultas" ? "Fakultas" : "Kelas";
                    return (
                      <SelectItem key={u.id} value={u.id}>
                        [{tipeLabel}] {u.nama} {parent ? `(${parent.nama})` : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              <Button onClick={() => window.print()} size="sm" className="h-9"><Printer className="mr-1 h-4 w-4" />Cetak</Button>
            </div>
          }
        />
      </div>

      <div className="grid grid-cols-2 gap-3 print:grid-cols-2 md:grid-cols-3">
        {peserta.map((p) => {
          const u = units.find((x) => x.id === p.unitId);
          const parentU = u?.parentId ? units.find((x) => x.id === u.parentId) : undefined;
          return (
            <Card key={p.id} className="p-4 break-inside-avoid break-words">
              <div className="mb-2 flex items-center gap-2 border-b pb-2 text-sm font-semibold">
                <span className="grid h-7 w-7 place-items-center rounded bg-primary text-primary-foreground">{appName.trim().charAt(0).toUpperCase()}</span>
                {appName} — Kartu Ujian
              </div>
              <div className="space-y-1 text-sm">
                <div><span className="text-muted-foreground">Nama:</span> <strong>{p.namaLengkap}</strong></div>
                <div><span className="text-muted-foreground">Username:</span> <code className="break-all">{p.username}</code></div>
                <div><span className="text-muted-foreground">Password awal:</span> <code>{p.username}123</code></div>
                <div>
                  <span className="text-muted-foreground">Unit:</span>{" "}
                  {u ? (
                    <span className="font-medium">
                      [{u.tipe === "prodi" ? "Prodi" : u.tipe === "fakultas" ? "Fakultas" : "Kelas"}] {u.nama}
                      {parentU ? ` (${parentU.nama})` : ""}
                    </span>
                  ) : (
                    "-"
                  )}
                </div>
              </div>
            </Card>
          );
        })}
        {peserta.length === 0 && <div className="col-span-full text-center text-muted-foreground">Tidak ada peserta.</div>}
      </div>
    </AdminPage>
  );
}
