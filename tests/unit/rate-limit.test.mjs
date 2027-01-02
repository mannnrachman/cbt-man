import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function read(rel) {
  return readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
}

test("login throttle matches the five-failure policy", () => {
  const limiter = read("src/lib/cbt/rate-limit.ts");
  assert.match(limiter, /const MAX_ATTEMPTS = 5;/);
  assert.doesNotMatch(limiter, /const MAX_ATTEMPTS = 15;/);
  assert.match(limiter, /export function recordRateLimit/);
  assert.match(limiter, /options\?: \{ record\?: boolean \}/);
});

/** Login yang asli; hanya pemeriksaan password, cookie, dan IP yang diganti. */
async function loginRuntime(periksa) {
  const { adminRuntime } = await import("../helpers/admin-runtime.mjs");
  const { createServerFn, load } = await import("../helpers/security-runtime.mjs");
  const rt = adminRuntime();
  const context = { getRequestHeaders: () => new Headers({ "user-agent": "UA" }) };
  const { loginServer } = load("src/lib/server/auth/functions.ts", {
    "@tanstack/react-start": { createServerFn }, "@tanstack/start-server-core": context,
    "@/lib/cbt/cidr": { getClientIp: () => "10.0.0.1" }, "@/lib/cbt/hash": { verifyPassword: periksa },
    "@/lib/cbt/rate-limit": load("src/lib/cbt/rate-limit.ts", { "@tanstack/start-server-core": context }, { setInterval: () => 0 }),
    "../repos/mappers": rt.mappers, "../db/prisma": { prisma: rt.prisma }, "../db/audit": rt.audit,
    "../db/auth": { seedIfNeeded: async () => {} },
    "../db/session": { createSession: async () => "token", setSessionCookie() {}, getDeviceFingerprint: async () => "fp" },
  });
  const users = Array.from({ length: 150 }, (_, i) => ({
    id: `m${i}`, username: `m${i}`, namaLengkap: `M${i}`, role: "mahasiswa", passwordHash: "x", createdAt: 1n,
  }));
  await rt.prisma.user.createMany({ data: users });
  return { ...rt, login: (username, password) => loginServer({ data: { username, password } }) };
}

const serentak = (jumlah, kirim) => Promise.all(Array.from({ length: jumlah }, (_, i) => kirim(i)));

test("wrong passwords sent at once stay within the same limits as one by one", async () => {
  let diperiksa = 0;
  const rt = await loginRuntime(async () => { diperiksa++; await new Promise((resolve) => setTimeout(resolve, 2)); return false; });
  try {
    const hasil = await serentak(100, () => rt.login("m0", "salah"));
    assert.equal(diperiksa, 5);
    assert.equal(hasil.filter((item) => /Terlalu banyak percobaan/.test(item.error)).length, 95);
    await serentak(149, (i) => rt.login(`m${i + 1}`, "salah"));
    assert.equal(diperiksa, 60, "the limit per IP counts every account together");
  } finally { await rt.close(); }
});

test("a whole room signing in at once, or one impatient double click, is never refused", async () => {
  const rt = await loginRuntime(async (password) => { await new Promise((resolve) => setTimeout(resolve, 2)); return password === "benar"; });
  try {
    for (const hasil of [
      await serentak(150, (i) => rt.login(`m${i}`, "benar")),
      await serentak(20, () => rt.login("m0", "benar")),
      [await rt.login("m0", "benar")],
    ]) assert.deepEqual(hasil.filter((item) => !item.ok), []);
  } finally { await rt.close(); }
});

test("an unexpected failure while checking a password does not use up attempts", async () => {
  let rusak = true;
  const rt = await loginRuntime(async () => { if (rusak) throw new Error("gangguan"); return true; });
  try {
    const hasil = await Promise.allSettled(Array.from({ length: 80 }, () => rt.login("m0", "benar")));
    assert.ok(hasil.every((item) => item.status === "rejected" && item.reason.message === "gangguan"));
    rusak = false;
    assert.equal((await rt.login("m0", "benar")).ok, true);
  } finally { await rt.close(); }
});

test("one room behind one IP is not locked out by a few typos, one account still is", async () => {
  const { load } = await import("../helpers/security-runtime.mjs");
  const limit = load("src/lib/cbt/rate-limit.ts", { "@tanstack/start-server-core": {} }, { setInterval: () => ({ unref() {} }) });
  const ip = () => limit.checkRateLimit("10.0.0.1", "login:ip", { record: false }).ok;
  for (let i = 0; i < limit.MAX_LOGIN_PER_IP; i++) {
    assert.equal(ip(), true, `percobaan ${i}`);
    limit.recordRateLimit("10.0.0.1", "login:ip");
  }
  assert.equal(ip(), false);
  for (let i = 0; i < 5; i++) limit.recordRateLimit("mhs", "login:user");
  assert.equal(limit.checkRateLimit("mhs", "login:user", { record: false }).ok, false);
});
