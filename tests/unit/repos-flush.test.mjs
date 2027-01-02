import assert from "node:assert/strict";
import test from "node:test";
import { load } from "../helpers/security-runtime.mjs";

test("flush reports the first failure of the changes queued together, and not one from before", async () => {
  const jawaban = [];
  const snapshot = { serverNow: 0, cakupan: "staf", soal: [], sesi: [], config: {} };
  const kosong = Object.fromEntries([
    "ujian/functions", "config/functions", "users/functions", "sesi/functions", "sesi/grading", "exams",
    "akademik/functions", "snapshot/detail",
  ].map((path) => [`@/lib/server/${path}`, {}]));
  const { hydrateRepos, soalRepo } = load("src/lib/cbt/repos.ts", {
    ...kosong,
    "@/lib/server/snapshot/functions": { getCbtSnapshot: async () => snapshot },
    "@/lib/server/modul/functions": { mutateSoalServer: async () => jawaban.shift() },
    sonner: { toast: { error() {} } }, react: {},
    "./detail": {}, "./server-clock": { syncServerClock() {} },
  }, { performance });
  await hydrateRepos();
  const simpan = (...hasil) => {
    jawaban.push(...hasil);
    hasil.forEach((_, i) => soalRepo.upsert({ id: `s${i}` }));
  };
  simpan({ ok: true }, { ok: false, error: "kedua ditolak" }, { ok: true });
  assert.equal((await soalRepo.flush()).error, "kedua ditolak");
  simpan({ ok: false, error: "lama" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  simpan({ ok: true });
  assert.equal((await soalRepo.flush()).ok, true);
});
