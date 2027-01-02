import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function GagalMuat({ pesan, sibuk, onUlangi }: { pesan: string; sibuk?: boolean; onUlangi: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-4 rounded-lg border bg-card p-12 text-center">
      <AlertTriangle aria-hidden="true" className="h-8 w-8 text-destructive" />
      <div className="space-y-1">
        <p className="text-base font-semibold text-foreground">Data gagal dimuat</p>
        <p className="text-sm text-muted-foreground">{pesan}</p>
      </div>
      <Button variant="outline" disabled={sibuk} onClick={onUlangi}>
        <RotateCcw className="mr-2 h-4 w-4" /> Coba lagi
      </Button>
    </div>
  );
}

/** Isi hanya tampil setelah datanya lengkap; sebelum itu keterangan memuat atau galat. */
export function MuatData<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.isPending) {
    return <div role="status" className="py-20 text-center text-sm font-medium text-muted-foreground">Memuat data…</div>;
  }
  if (query.isError) {
    return <GagalMuat pesan={query.error.message} sibuk={query.isFetching} onUlangi={() => void query.refetch()} />;
  }
  return children(query.data);
}
