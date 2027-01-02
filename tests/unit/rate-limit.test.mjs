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
  assert.match(limiter, /options\?: \{ record\?: boolean; max\?: number \}/);
});

test("login records only after authentication fails and clears on success", () => {
  const auth = read("src/lib/server/auth/functions.ts");
  assert.match(auth, /checkRateLimit\(ip, "login:ip", \{ record: false, max: MAX_LOGIN_PER_IP \}\)/);
  assert.match(auth, /checkRateLimit\(username, "login:user", \{ record: false \}\)/);
  assert.match(auth, /recordRateLimit\(ip, "login:ip", MAX_LOGIN_PER_IP\)/);
  assert.match(auth, /recordRateLimit\(username, "login:user"\)/);
  assert.match(auth, /clearRateLimit\(ip, "login:ip"\)/);
  assert.match(auth, /clearRateLimit\(username, "login:user"\)/);
  assert.doesNotMatch(auth, /checkRateLimit\(ip, "login:ip"\)\s*;/);
});

test("one room behind one IP is not locked out by a few typos, one account still is", async () => {
  const { load } = await import("../helpers/security-runtime.mjs");
  const limit = load("src/lib/cbt/rate-limit.ts", { "@tanstack/start-server-core": {} }, { setInterval: () => ({ unref() {} }) });
  const ip = () => limit.checkRateLimit("10.0.0.1", "login:ip", { record: false, max: limit.MAX_LOGIN_PER_IP }).ok;
  for (let i = 0; i < limit.MAX_LOGIN_PER_IP; i++) {
    assert.equal(ip(), true, `percobaan ${i}`);
    limit.recordRateLimit("10.0.0.1", "login:ip", limit.MAX_LOGIN_PER_IP);
  }
  assert.equal(ip(), false);
  for (let i = 0; i < 5; i++) limit.recordRateLimit("mhs", "login:user");
  assert.equal(limit.checkRateLimit("mhs", "login:user", { record: false }).ok, false);
});
