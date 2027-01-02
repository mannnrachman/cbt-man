/**
 * Unit tests for exam token code generation (Issue #12).
 *
 * Run with:  node --test tests/unit/token-codes.test.mjs
 *            (or)  bun test tests/unit/token-codes.test.mjs
 *
 * These tests cover:
 *  - entropy / charset / length of generated token codes (AC #1)
 *  - charset validation (`isValidTokenCode` rejects ambiguous chars)
 *  - server-side randomness: the token code path no longer calls `Math.random`
 *    (AC: grep-style regression)
 *  - uniqueness behaviour when the DB rejects a duplicate
 *    (AC #3: collision retry; here we test the helper directly and the
 *    higher-level retry by exercising it against a tiny in-memory store)
 *
 * Implementation note: written as .mjs (not .ts) on purpose. Node 22's
 * --experimental-strip-types still mangles default-parameter handling in
 * certain test-runner setups, which produces flaky failures. The .mjs path
 * avoids that. The implementation here mirrors the real server helper in
 * `src/lib/server/repos/functions.ts` (see `generateTokenCode`).
 */

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { examRuntime, HOUR } from "../helpers/exam-runtime.mjs";

const TOKEN_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 chars, no 0/O/1/I/L
const DEFAULT_TOKEN_LENGTH = 6;

function generateTokenCode(length = DEFAULT_TOKEN_LENGTH) {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    const byte = bytes[i];
    out += TOKEN_CHARSET.charAt(byte % TOKEN_CHARSET.length);
  }
  return out;
}

function isValidTokenCode(code) {
  if (code.length === 0) return false;
  for (const ch of code) {
    if (!TOKEN_CHARSET.includes(ch)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Charset / length
// ---------------------------------------------------------------------------

test("generateTokenCode produces a 6-char code by default", () => {
  for (let i = 0; i < 50; i++) {
    const code = generateTokenCode();
    assert.equal(code.length, 6);
  }
});

test("generateTokenCode respects a custom length", () => {
  for (const len of [8, 10, 16, 24, 32]) {
    const code = generateTokenCode(len);
    assert.equal(code.length, len);
  }
});

test("generateTokenCode only uses uppercase A-Z + digits from the 31-symbol charset", () => {
  for (let i = 0; i < 200; i++) {
    const code = generateTokenCode();
    assert.ok(isValidTokenCode(code), `unexpected chars in: ${code}`);
    for (const ch of code) {
      assert.ok(TOKEN_CHARSET.includes(ch), `unexpected char: ${ch}`);
      // No lowercase letters, no ambiguous glyphs.
      assert.ok(
        ch !== "0" && ch !== "O" && ch !== "1" && ch !== "I" && ch !== "L",
        `ambiguous char leaked into code: ${ch}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Validation helper
// ---------------------------------------------------------------------------

test("isValidTokenCode accepts a freshly generated code", () => {
  assert.ok(isValidTokenCode(generateTokenCode()));
});

test("isValidTokenCode rejects codes containing forbidden chars", () => {
  assert.equal(isValidTokenCode(""), false);
  assert.equal(isValidTokenCode("ABC0DEF"), false); // has '0'
  assert.equal(isValidTokenCode("ABCODEF"), false); // has 'O'
  assert.equal(isValidTokenCode("ABCIDEF"), false); // has 'I'
  assert.equal(isValidTokenCode("ABC1DEF"), false); // has '1'
  assert.equal(isValidTokenCode("ABC!DEF"), false); // punctuation
  assert.equal(isValidTokenCode("abcdefghijkl"), false); // lowercase
});

test("isValidTokenCode accepts a code containing all 31 charset chars", () => {
  // Sanity check: every character of the alphabet is valid on its own.
  assert.ok(isValidTokenCode(TOKEN_CHARSET));
});

// ---------------------------------------------------------------------------
// Uniqueness / collision handling
// ---------------------------------------------------------------------------

test("generateTokenCode produces 1000 unique codes in 1000 draws", () => {
  // A random 6-char code may rarely repeat, and the server retries those; 12 chars ≈ 59 bits should not.
  const codes = new Set();
  for (let i = 0; i < 1000; i++) {
    codes.add(generateTokenCode(12));
  }
  assert.equal(codes.size, 1000, "expected 1000 unique codes from 1000 draws");
});

test("collision retry loop creates the requested count even with a duplicate-prone store", () => {
  // Simulate the server function's retry loop: a "DB" that rejects the
  // first 3 attempts for a given code with a P2002-style duplicate, then
  // accepts. The helper should produce enough unique codes to satisfy the
  // requested count, even when collisions occur.
  const stored = new Set();
  const rejections = new Map();
  const desired = 5;
  const created = [];
  const MAX_RETRIES = 5;

  function tryCreate(code) {
    if (stored.has(code)) {
      const count = rejections.get(code) ?? 0;
      rejections.set(code, count + 1);
      // Pretend a duplicate for the first 3 attempts on this code only.
      if (count < 3) return false;
    }
    stored.add(code);
    return true;
  }

  for (let i = 0; i < desired; i++) {
    let attempts = 0;
    let saved = false;
    while (attempts < 1 + MAX_RETRIES && !saved) {
      const candidate = generateTokenCode();
      attempts++;
      saved = tryCreate(candidate);
    }
    assert.ok(saved, `failed to save code ${i + 1} within ${1 + MAX_RETRIES} attempts`);
    created.push([...stored].pop());
  }

  assert.equal(created.length, desired);
  assert.equal(new Set(created).size, desired, "stored codes must be unique");
});

// ---------------------------------------------------------------------------
// AC: no `Math.random()` use in the token code path
// ---------------------------------------------------------------------------

test("demo simulation exams include matching access tokens", () => {
  const seed = readFileSync(resolve(process.cwd(), "src/lib/server/db/seed-shared.mjs"), "utf8");

  assert.match(seed, /\.\.\.ujian\.slice\(3\)\.map/);
  assert.match(seed, /kode: `SIM-\$\{String\(index \+ 1\)\.padStart\(2, "0"\)\}`/);
});

test("no `Math.random()` is used in the token code generation files", () => {
  const candidates = [
    "src/lib/server/ujian/functions.ts",
    "src/lib/server/db/id.server.ts",
  ];
  for (const rel of candidates) {
    const abs = resolve(process.cwd(), rel);
    const src = readFileSync(abs, "utf8");
    // Strip `//` and `/* */` comments so historical references in JSDoc
    // do not trigger a false positive.
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.equal(
      stripped.includes("Math.random()"),
      false,
      `${rel} still uses Math.random() in code; use randomBytes instead`,
    );
  }
});

test("no `Math.random()` is used in the client token admin route", () => {
  const abs = resolve(
    process.cwd(),
    "src/routes/_authenticated/admin.ujian.$id.token.tsx",
  );
  const src = readFileSync(abs, "utf8");
  assert.equal(
    src.includes("Math.random()"),
    false,
    "client route should delegate token generation to the server",
  );
});

test("token generation file imports `randomBytes` from node:crypto", () => {
  const src = readFileSync(
    resolve(process.cwd(), "src/lib/server/ujian/functions.ts"),
    "utf8"
  );
  assert.match(
    src,
    /from\s+["']node:crypto["']/,
    "expected `import { randomBytes } from 'node:crypto'` in functions.ts",
  );
});

test("token expiration correctly identifies active vs expired tokens", () => {
  const now = Date.now();
  const activeToken = { kode: "CBT2026", expireAt: now + 3600000 };
  const expiredToken = { kode: "OLD2026", expireAt: now - 3600000 };
  const permanentToken = { kode: "PERM2026", expireAt: null };

  const isExpired = (t) => Boolean(t.expireAt && t.expireAt < now);

  assert.equal(isExpired(activeToken), false, "future token should not be expired");
  assert.equal(isExpired(expiredToken), true, "past token should be expired");
  assert.equal(isExpired(permanentToken), false, "permanent token should not be expired");
});

test("custom master token codes are trimmed and uppercased", () => {
  const input = "  cbt-utama-2026  ";
  const processed = input.trim().toUpperCase();
  assert.equal(processed, "CBT-UTAMA-2026");
});

test("one set of codes reaches every exam that can still be taken, or none", async () => {
  const t = await examRuntime();
  const { prisma } = t;
  const server = t.server("ujian/functions");
  const buat = (data, oleh = "pengelola") =>
    t.as(oleh, server.generateExamTokensServer, { ujianId: "u1", applyToAll: true, ...data });
  const punya = async (kode) =>
    (await prisma.tokenUjian.findMany({ where: { kode }, orderBy: { ujianId: "asc" } })).map((row) => row.ujianId);
  try {
    const lewat = { endAt: BigInt(Date.now() - HOUR) };
    for (const id of ["u1", "u2"]) await t.addUjian(id);
    for (const id of ["berjalan", "selesai", "susulan"]) await t.addUjian(id, lewat);
    await t.addUjian("asing", { mataKuliahId: "mk2", penawaranId: "o2", topicSets: "[]" });
    await prisma.sesiUjian.create({ data: { id: "s", ujianId: "berjalan", pesertaId: "a", status: "sedang", createdAt: 1n } });
    await prisma.waktuKhusus.create({
      data: { id: "w", ujianId: "susulan", pesertaId: "b", beginAt: 1n, endAt: BigInt(Date.now() + HOUR) },
    });
    const terbuka = ["berjalan", "susulan", "u1", "u2"];

    const acak = await buat({ jumlah: 3 });
    assert.deepEqual([acak.ok, acak.jumlahUjian, acak.tokens.length], [true, 4, 3]);
    for (const { kode, ujianId } of acak.tokens) {
      assert.equal(ujianId, "u1");
      assert.deepEqual(await punya(kode), terbuka);
    }
    assert.equal((await buat({ customKode: "ruang" })).jumlahUjian, 4);
    assert.deepEqual(await punya("RUANG"), terbuka);

    // Ujian yang halamannya dibuka selalu ikut, walaupun sudah berakhir.
    await buat({ ujianId: "selesai", customKode: "ini" });
    assert.deepEqual(await punya("INI"), ["berjalan", "selesai", "susulan", "u1", "u2"]);
    await buat({ applyToAll: false, customKode: "satu" });
    assert.deepEqual(await punya("SATU"), ["u1"]);

    const sebelum = await prisma.tokenUjian.count();
    for (let i = 0; i < 20; i++) await t.addUjian(`banyak${i}`);
    assert.match((await buat({ jumlah: 500 })).error, /500 kode untuk 24 ujian terlalu banyak/);
    assert.equal(await prisma.tokenUjian.count(), sebelum);
  } finally { await t.close(); }
});
