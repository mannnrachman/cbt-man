import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { load } from "../helpers/security-runtime.mjs";

const { ipInRanges, resolveClientIp } = load("src/lib/cbt/cidr.ts", {
  "@tanstack/start-server-core": {},
});

const LAB = "10.10.0.0/16";

test("without a trusted proxy the forwarded header is ignored", () => {
  assert.equal(resolveClientIp("10.10.1.5", "203.0.113.9", "0"), "203.0.113.9");
  assert.equal(resolveClientIp("10.10.1.5", "::ffff:203.0.113.9", "0"), "203.0.113.9");
  assert.equal(resolveClientIp("10.10.1.5", undefined, "0"), "unknown");
});

test("trusted hops are counted from the right, so a forged entry does not pass ipRange", () => {
  const forged = "10.10.1.5, 203.0.113.9";
  assert.equal(resolveClientIp(forged, "172.18.0.1", "1"), "203.0.113.9");
  assert.equal(ipInRanges(resolveClientIp(forged, "172.18.0.1", "1"), LAB), false);
  assert.equal(resolveClientIp("10.10.9.9, 10.10.1.5, 192.0.2.1", "172.18.0.1", "2"), "10.10.1.5");
  assert.equal(ipInRanges(resolveClientIp("10.10.1.5", "172.18.0.1", "1"), LAB), true);
});

test("a missing, short or invalid forwarded chain is unknown and denied by ipRange", () => {
  for (const [header, hops] of [
    [null, "1"],
    ["", "1"],
    ["10.10.1.5", "2"],
    ["10.10.1.5, bukan-ip", "1"],
    ["10.10.1.5", "-1"],
    ["10.10.1.5", "satu"],
  ]) {
    const ip = resolveClientIp(header, "10.10.0.1", hops);
    assert.equal(ip, "unknown", `${header} / ${hops}`);
    assert.equal(ipInRanges(ip, LAB), false);
  }
});

test("TRUSTED_PROXY_HOPS defaults to zero", (t) => {
  const previous = process.env.TRUSTED_PROXY_HOPS;
  t.after(() => {
    if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = previous;
  });
  for (const value of [undefined, "", " "]) {
    if (value === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = value;
    assert.equal(resolveClientIp("10.10.1.5", "203.0.113.9"), "203.0.113.9");
  }
  process.env.TRUSTED_PROXY_HOPS = "1";
  assert.equal(resolveClientIp("10.10.1.5", "203.0.113.9"), "10.10.1.5");
});

test("no other module reads the client IP on its own", () => {
  const root = new URL("../../src/", import.meta.url);
  const readers = readdirSync(root, { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => /x-forwarded-for|x-real-ip|getRequestIP/i.test(readFileSync(new URL(file, root), "utf8")));
  assert.deepEqual(readers, ["lib/cbt/cidr.ts"]);
});
