// Pesan database tidak pernah sampai ke pengguna; yang tampil pesan umum beserta kode untuk mencarinya di log.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { notFound, redirect } from "@tanstack/react-router";
import { examRuntime } from "../helpers/exam-runtime.mjs";
import { createServerFn, load } from "../helpers/security-runtime.mjs";

const INTERNAL = /prisma|constraint|invocation|sqlite|tx\./i;
const KODE = /\(kode ([0-9A-F]{8})\)$/;

/** Log server selama `run`, sebagai satu teks. */
async function denganLog(run) {
  const asli = console.error;
  const baris = [];
  console.error = (...isi) => baris.push(isi.map((item) => item?.stack ?? String(item)).join(" "));
  try { return [await run(), baris.join("\n")]; } finally { console.error = asli; }
}

test("database errors from exam, token, session and user actions reach the user only as a reference code", async () => {
  const t = await examRuntime();
  try {
    await t.addUjian("u1");
    await t.addUjian("draf", { status: "draft" });
    const ujian = t.server("ujian/functions");
    const sesi = t.server("sesi/functions");
    const users = load("src/lib/server/users/functions.ts", {
      "@tanstack/react-start": { createServerFn }, "../db/prisma": { prisma: t.prisma }, "../db/auth": t.auth,
      "../db/audit": t.audit, "../db/json": t.json, "../repos/mappers": t.mappers,
      "@/lib/cbt/hash": {}, "../db/session": {},
    });
    const token = { id: "k", ujianId: "tidak-ada", kode: "ABC" };
    await t.prisma.$executeRawUnsafe(
      `CREATE TRIGGER rusak BEFORE UPDATE ON "User" BEGIN SELECT RAISE(ABORT, 'constraint kolom rahasia'); END`,
    );
    await t.prisma.topik.create({ data: { id: "t9", modulId: "m1", nama: "Topik 9" } });
    for (const [nama, fn, data] of [
      ["token", ujian.mutateTokenServer, { action: "upsert", payload: token }],
      ["sesi", sesi.mutateSesiServer, { action: "remove", payload: { id: "tidak-ada" } }],
      ["pengguna", users.patchUserTopikAccessServer, { userId: "pengelola", topikIds: ["t1"], mode: "add" }],
    ]) {
      const [hasil, log] = await denganLog(() => t.as("admin", fn, data));
      assert.equal(hasil.ok, false, nama);
      assert.doesNotMatch(hasil.error, INTERNAL, nama);
      const [, kode] = KODE.exec(hasil.error) ?? assert.fail(`${nama}: ${hasil.error}`);
      assert.match(log, new RegExp(kode), `${nama}: the code leads to the real error`);
      assert.match(log, INTERNAL, nama);
    }

    // Penjelasan yang memang ditulis untuk pengguna tetap utuh, tanpa kode.
    const terbit = await t.as("admin", ujian.mutateUjianServer, { action: "publish", payload: { id: "u1" } });
    assert.equal(terbit.error, "Paket ujian sudah dipublikasikan.");
    const akses = await t.as("admin", users.patchUserTopikAccessServer, { userId: "hilang", topikIds: ["t1"], mode: "add" });
    assert.equal(akses.error, "Pengguna tidak ditemukan");
  } finally {
    await t.close();
  }
});

test("an error thrown out of any server function is replaced, but refusals, redirects and not-found pass through", async () => {
  const middleware = [];
  const pembuat = (opsi) => ({ server: (fn) => { middleware.push([opsi, fn]); return fn; } });
  const galat = load("src/lib/server/db/galat.ts");
  const { startInstance } = load("src/start.ts", {
    "@tanstack/react-start": { createMiddleware: pembuat, createStart: (opsi) => opsi() },
    "./lib/server/db/galat": galat,
  });
  const jalankan = middleware.find(([opsi]) => opsi?.type === "function")[1];
  assert.ok(startInstance.functionMiddleware.includes(jalankan), "registered for every server function");
  const lempar = (error) => jalankan({ next: async () => { throw error; }, serverFnMeta: { name: "uji" } });

  const [pesan, log] = await denganLog(() => lempar(new Error("no such column: main.User.rahasia")).catch((error) => error.message));
  assert.doesNotMatch(pesan, /column|rahasia/);
  assert.match(log, new RegExp(KODE.exec(pesan)[1]));
  assert.match(log, /\[uji\].*no such column/);

  for (const error of [new galat.DataError("Ukuran file melebihi batas 10 MB"), redirect({ to: "/" }), notFound(), new Response("x")]) {
    await assert.rejects(lempar(error), (diterima) => diterima === error);
  }
  assert.equal(await jalankan({ next: async () => "hasil" }), "hasil");
});

test("no server module returns a raw error message", () => {
  const files = readdirSync("src/lib/server", { recursive: true }).filter((file) => file.endsWith(".ts"));
  for (const file of files) {
    assert.doesNotMatch(readFileSync(`src/lib/server/${file}`, "utf8"), /instanceof Error \? \w+\.message|String\(err(or)?\)/, file);
  }
});
