import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import * as waktu from "../../src/lib/cbt/time.ts";
import { createServerFn, database, load } from "../helpers/security-runtime.mjs";

// Ujian pukul 07.00 WITA masih tanggal sebelumnya di UTC.
const PAGI = Date.UTC(2026, 11, 31, 23, 0);

test("the same campus time is shown and read whatever the computer's zone is", () => {
  const asli = process.env.TZ;
  waktu.aturZona("Asia/Makassar");
  try {
    for (const zona of ["Asia/Jakarta", "Asia/Makassar", "UTC", "America/New_York"]) {
      process.env.TZ = zona;
      assert.equal(waktu.toDateTimeLocal(PAGI), "2027-01-01T07:00", zona);
      assert.equal(waktu.fromDateTimeLocal("2027-01-01T07:00"), PAGI, zona);
      assert.equal(waktu.formatWaktu(PAGI), "1 Jan 2027, 07.00 WITA", zona);
      assert.equal(waktu.formatJam(PAGI), "07.00", zona);
      assert.equal(waktu.formatTanggal(PAGI), "1 Jan 2027", zona);
      assert.equal(waktu.formatWaktuEkspor(PAGI), "2027-01-01 07:00:00", zona);
      assert.equal(waktu.awalHari("2027-01-01"), PAGI - 7 * 3_600_000, zona);
      assert.equal(waktu.tanggalDari(PAGI), "2027-01-01", zona);
      assert.equal(waktu.tanggalDari(waktu.awalHari("2027-01-01") - 1), "2026-12-31", zona);
    }
  } finally {
    if (asli === undefined) delete process.env.TZ;
    else process.env.TZ = asli;
    waktu.aturZona(waktu.ZONA_BAWAAN);
  }
  assert.equal(waktu.fromDateTimeLocal(""), undefined);
  assert.equal(waktu.toDateTimeLocal(undefined), "");
  assert.equal(waktu.formatWaktuEkspor(undefined), "-");
});

test("the chosen zone changes how a moment is written and read, not the moment itself", () => {
  try {
    for (const [nama, tanggal, jam, tulisan] of [
      ["Asia/Jakarta", "1", "06.00", "WIB"], ["Asia/Jayapura", "1", "08.00", "WIT"], ["UTC", "31", "23.00", "UTC"],
      ["Asia/Tokyo", "1", "08.00", "waktu Tokyo"], ["Asia/Kathmandu", "1", "04.45", "waktu Kathmandu"],
      ["America/New_York", "31", "18.00", "waktu New York"],
    ]) {
      assert.equal(waktu.aturZona(nama), nama);
      assert.equal(waktu.formatWaktu(PAGI), `${tanggal} ${tanggal === "1" ? "Jan 2027" : "Des 2026"}, ${jam} ${tulisan}`);
      assert.equal(waktu.fromDateTimeLocal(waktu.toDateTimeLocal(PAGI)), PAGI, nama);
    }
    for (const salah of ["Asia/Atlantis", "+09:00", "", undefined, null]) assert.equal(waktu.aturZona(salah), "Asia/Jakarta");
  } finally {
    waktu.aturZona(waktu.ZONA_BAWAAN);
  }
});

test("every zone in the world survives a round trip, also around its clock changes", () => {
  try {
    const zona = waktu.daftarZona(PAGI).map((item) => item.nama);
    assert.ok(zona.length > 400 && new Set(zona).size === zona.length);
    for (const nama of zona) {
      waktu.aturZona(nama);
      for (let saat = Date.UTC(2027, 0, 1); saat < Date.UTC(2028, 0, 1); saat += 97 * 3_600_000) {
        assert.equal(waktu.fromDateTimeLocal(waktu.toDateTimeLocal(saat)), saat, `${nama} ${saat}`);
        const hari = waktu.tanggalDari(saat);
        assert.ok(waktu.awalHari(hari) <= saat && saat < waktu.akhirHari(hari), `${nama} ${hari}`);
      }
    }
  } finally {
    waktu.aturZona(waktu.ZONA_BAWAAN);
  }
});

test("days with a clock change keep their real length, and skipped or repeated hours are still accepted", () => {
  const jam = (hari) => (waktu.akhirHari(hari) - waktu.awalHari(hari)) / 3_600_000;
  try {
    waktu.aturZona("America/New_York");
    assert.deepEqual(["2027-03-13", "2027-03-14", "2027-11-07"].map(jam), [24, 23, 25]);
    assert.equal(waktu.fromDateTimeLocal("2027-03-14T02:30"), Date.UTC(2027, 2, 14, 7, 30)); // dilompati: jadi 03.30
    assert.equal(waktu.fromDateTimeLocal("2027-11-07T01:30"), Date.UTC(2027, 10, 7, 5, 30)); // dua kali: yang pertama
    waktu.aturZona("America/Santiago"); // jam dimajukan tepat tengah malam, jadi hari mulai pukul 01.00
    assert.equal(waktu.toDateTimeLocal(waktu.awalHari("2027-09-05")), "2027-09-05T01:00");
    assert.equal(jam("2027-09-05"), 23);
  } finally {
    waktu.aturZona(waktu.ZONA_BAWAAN);
  }
});

test("today's public schedule follows the campus day, not the server's", async (t) => {
  const db = database();
  try {
    await db.prisma.user.create({ data: { id: "a", username: "a", passwordHash: "x", namaLengkap: "a", role: "super_admin", createdAt: 1n } });
    const add = (id, beginAt) => db.prisma.ujian.create({
      data: { id, nama: id, status: "published", durasiMenit: 30, beginAt: BigInt(beginAt), endAt: BigInt(beginAt + 3_600_000), createdBy: "a", createdAt: 1n },
    });
    await add("pagi", PAGI);
    await add("kemarin", PAGI - 12 * 3_600_000);
    await add("besok", PAGI + 24 * 3_600_000);
    t.mock.timers.enable({ apis: ["Date"], now: PAGI + 3_600_000 });
    const { getTodaysExamsServer } = load("src/lib/server/exams.ts", {
      "@tanstack/react-start": { createServerFn }, "@/lib/server/db/prisma": { prisma: db.prisma },
      "@/lib/server/db/auth": { seedIfNeeded: async () => {} },
    }, { Date });
    assert.deepEqual(Array.from((await getTodaysExamsServer()).online, (item) => item.id), ["pagi"]);
    // Pada saat yang sama, hari sudah berganti di WIT tetapi belum di WIB.
    const daftar = async (zonaWaktu, now) => {
      await db.prisma.appConfig.upsert({ where: { id: "app" }, update: { zonaWaktu }, create: { id: "app", zonaWaktu } });
      t.mock.timers.setTime(now);
      return Array.from((await getTodaysExamsServer()).online, (item) => item.id);
    };
    const malam = Date.UTC(2027, 0, 1, 15, 30); // 22.30 WIB, 23.30 WITA, 00.30 WIT
    assert.deepEqual(await daftar("Asia/Jakarta", malam), ["pagi"]);
    assert.deepEqual(await daftar("Asia/Jayapura", malam), ["besok"]);
  } finally {
    t.mock.timers.reset();
    await db.close();
  }
});

test("no page formats or parses a time on its own", () => {
  const files = readdirSync("src", { recursive: true })
    .filter((file) => /\.tsx?$/.test(file) && file !== "lib/cbt/time.ts" && !file.endsWith(".gen.ts"));
  const sendiri = /Asia\/|\bWI(B|TA|T)\b|toLocale(Date|Time)String|new Date\([^)]*\)\.toLocale|DateTimeFormat|\.(get|set)(Hours|Date|Month|FullYear)\(/;
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((file) => sendiri.test(readFileSync(`src/${file}`, "utf8"))), [], "pakai src/lib/cbt/time.ts");
});

test("a failed request keeps the zone the tab is already using", async () => {
  const root = readFileSync(new URL("../../src/routes/__root.tsx", import.meta.url), "utf8");
  const [, loader] = /^  loader: (.+),$/m.exec(root);
  const muat = (getZonaWaktuServer) =>
    new Function(...Object.keys(waktu), "getZonaWaktuServer", `return (${loader})()`)(...Object.values(waktu), getZonaWaktuServer);
  try {
    assert.equal(await muat(async () => "Asia/Tokyo"), "Asia/Tokyo");
    assert.equal(await muat(async () => { throw new Error("putus"); }), "Asia/Tokyo");
    assert.equal(waktu.ZONA, "waktu Tokyo");
  } finally {
    waktu.aturZona(waktu.ZONA_BAWAAN);
  }
});

test("an exam that ends on another day shows both dates, in the campus zone", () => {
  const mulai = waktu.fromDateTimeLocal("2027-01-01T09:00");
  assert.equal(waktu.formatRentang(mulai, waktu.fromDateTimeLocal("2027-01-01T23:59")), `09.00 – 23.59 ${waktu.ZONA}`);
  assert.equal(
    waktu.formatRentang(mulai, waktu.fromDateTimeLocal("2027-01-08T09:30")),
    `1 Jan 2027, 09.00 – 8 Jan 2027, 09.30 ${waktu.ZONA}`,
  );
});
