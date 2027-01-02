import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);

/** Rute panel yang asli; komponen lain hanya meneruskan isinya. */
function panel(role, roleAccess) {
  const source = readFileSync(new URL("../../src/routes/_authenticated/admin.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { fileName: "admin.tsx", compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } });
  const user = { id: "u", role, namaLengkap: "Staf Uji" };
  const config = { appName: "Uji", roleAccess };
  const Isi = ({ children }) => React.createElement("div", null, children);
  const ganti = {
    "@tanstack/react-router": {
      createFileRoute: () => (options) => ({ ...options, useRouteContext: () => ({ user }) }),
      redirect: (target) => Object.assign(new Error("redirect"), target),
      useRouter: () => ({}), useRouterState: ({ select }) => select({ location: { pathname: "/admin" } }),
      Link: Isi, Outlet: () => "ISI HALAMAN",
    },
    "@/lib/cbt/repos": {
      configRepo: { get: () => config }, hydrateRepos: async () => {}, segarkanDataStaf: async () => {},
      useDataPanel() {}, useLoadFailed: () => false,
    },
    "@/lib/cbt/auth-store": { useAuthStore: () => () => {} },
    "@/lib/utils": { cn: () => "" },
  };
  const exports = {};
  runInNewContext(outputText, { exports, console, setTimeout, require: (name) =>
    ganti[name] ?? (/^react(\/|$)/.test(name) ? require(name) : new Proxy({}, { get: (_, key) => key === "__esModule" || (key === "ROLE_LABEL" ? {} : key === "SsoLogoutForm" ? () => "Keluar" : Isi) })) });
  return {
    buka: (pathname) => exports.Route.beforeLoad({ context: { user }, location: { pathname } })
      .then(() => "tampil", (error) => { if (error.to) return error.to; throw error; }),
    html: () => renderToStaticMarkup(React.createElement(exports.Route.component)),
    config,
  };
}

test("a role without any menu gets an explanation and a way out instead of a redirect loop", async () => {
  const staf = panel("evaluator", { evaluator: [] });
  for (const path of ["/admin", "/admin/ujian"]) assert.equal(await staf.buka(path), "tampil", path);
  assert.match(staf.html(), /Belum ada menu yang dibuka untuk peran Anda\. Hubungi Super Admin\./);
  assert.match(staf.html(), /Keluar/);
  assert.doesNotMatch(staf.html(), /ISI HALAMAN/);

  // Menu dibuka kembali: pemeriksaan berikutnya mengarahkan ke halaman yang boleh dibuka.
  staf.config.roleAccess = { evaluator: ["evaluasi"] };
  assert.equal(await staf.buka("/admin"), "/admin/evaluasi");
  assert.equal(await staf.buka("/admin/evaluasi"), "tampil");
  assert.match(staf.html(), /ISI HALAMAN/);
  assert.doesNotMatch(staf.html(), /Belum ada menu/);
});
