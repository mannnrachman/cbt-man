import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function run(path, modules = {}) {
  const source = readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8")
    .replace("import.meta.env.DEV", "false");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, process, URL, Response, Headers, console: { error() {} }, require: (name) => modules[name],
  });
  return exports;
}

const headersModule = run("lib/server/security-headers.ts");

/** src/server.ts dengan handler TanStack Start yang diganti. */
function serverEntry(fetch) {
  return run("server.ts", {
    "node:crypto": { randomBytes },
    "./lib/error-capture": { consumeLastCapturedError: () => undefined },
    "./lib/error-page": run("lib/error-page.ts"),
    "./lib/server/security-headers": headersModule,
    "@tanstack/react-start/server-entry": { default: { fetch }, __esModule: true },
  });
}

function withEnv(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function assertProtected(response) {
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "same-origin");
  assert.match(response.headers.get("permissions-policy"), /fullscreen=\(self\), autoplay=\(self\)/);
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src 'self' 'nonce-[^']+';/);
  assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe/);
  return csp;
}

const request = new Request("http://localhost/");

test("pages, redirects and server functions keep their response and gain the headers", async () => {
  const nonces = [];
  const entry = serverEntry(async (_request, { context }) => {
    nonces.push(context.nonce);
    const headers = new Headers({ location: "/x" });
    headers.append("set-cookie", "a=1");
    headers.append("set-cookie", "b=2");
    return new Response(null, { status: 303, headers });
  });
  const first = await entry.default.fetch(request);
  assert.equal(first.status, 303);
  assert.deepEqual(first.headers.getSetCookie(), ["a=1", "b=2"]);
  assert.ok(assertProtected(first).includes(`'nonce-${nonces[0]}'`));
  await entry.default.fetch(request);
  assert.notEqual(nonces[0], nonces[1]);
});

test("error pages carry the headers and contain no inline script", async () => {
  const thrown = serverEntry(async () => { throw new Error("rahasia"); });
  const swallowed = serverEntry(async () =>
    Response.json({ unhandled: true, message: "HTTPError" }, { status: 500 }));
  for (const entry of [thrown, swallowed]) {
    const response = await entry.default.fetch(request);
    assert.equal(response.status, 500);
    assertProtected(response);
    assert.doesNotMatch(await response.text(), /<script|\son\w+=|rahasia/);
  }
});

test("forms can only be sent to this site", () => {
  assert.match(headersModule.contentSecurityPolicy("n"), /form-action 'self';/);
});

test("static assets get a policy without any inline script allowance", () => {
  const headers = serverEntry().staticHeaders();
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.match(headers["content-security-policy"], /script-src 'self';/);
});

test("HSTS is sent only when TLS is declared to terminate in front", (t) => {
  withEnv(t, { ENABLE_HSTS: "false" });
  assert.equal(headersModule.securityHeaders()["strict-transport-security"], undefined);
  process.env.ENABLE_HSTS = "true";
  assert.equal(headersModule.securityHeaders()["strict-transport-security"], "max-age=31536000");
});
