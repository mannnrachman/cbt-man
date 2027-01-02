import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { PrismaClient } from "@prisma/client";
import ts from "typescript";
import { createSqliteAdapter } from "../../src/lib/server/db/sqlite-adapter.mjs";

const require = createRequire(import.meta.url);
const root = new URL("../../", import.meta.url);

// Keep real validators and handlers; replace only the HTTP registration layer.
export function createServerFn() {
  let validator;
  return {
    validator(value) { validator = value; return this; },
    handler(handler) {
      return async ({ data } = {}) => handler({ data: validator
        ? typeof validator === "function" ? validator(data) : validator.parse(data)
        : data });
    },
  };
}

// Project modules a test does not stub are loaded for real, with the same stubs.
function projectModule(from, name) {
  const base = name.startsWith("@/")
    ? new URL(`src/${name.slice(2)}`, root)
    : /^\.\.?\//.test(name) ? new URL(name, new URL(from, root)) : undefined;
  return base && [base, new URL(`${base}.ts`)].find((url) => url.pathname.endsWith(".ts") && existsSync(url));
}

export function load(relativePath, dependencies = {}, globals = {}) {
  const source = readFileSync(new URL(relativePath, root), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, console, process, Buffer, Response, Headers, TextEncoder, TextDecoder, ReadableStream, URL, crypto, atob, btoa, setTimeout, clearTimeout,
    require: (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      const file = projectModule(relativePath, name);
      return file ? load(file.pathname.slice(root.pathname.length), dependencies, globals) : require(name);
    },
    ...globals,
  });
  return exports;
}

let template;

/** The real migrations run once per test file; every test gets its own copy of the result. */
function migratedDatabase() {
  if (template) return template;
  const directory = mkdtempSync(join(tmpdir(), "cbt-security-template-"));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "test.db");
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    cwd: root, env: { ...process.env, DATABASE_URL: `file:${file}` }, timeout: 60_000, stdio: "pipe",
  });
  template = file;
  return file;
}

export function database() {
  const source = migratedDatabase();
  const directory = mkdtempSync(join(tmpdir(), "cbt-security-test-"));
  copyFileSync(source, join(directory, "test.db"));
  const url = `file:${join(directory, "test.db")}`;
  const prisma = new PrismaClient({ adapter: createSqliteAdapter(url), omit: { ujian: { soalBeku: true } } });
  return { prisma, async close() {
    await prisma.$disconnect();
    rmSync(directory, { recursive: true, force: true });
  } };
}

export function runtime(prisma, callerId) {
  const json = load("src/lib/server/db/json.ts");
  const scope = load("src/lib/cbt/ujian-scope.ts");
  const roles = load("src/lib/cbt/roles.ts");
  const types = load("src/lib/cbt/types.ts");
  const mappers = load("src/lib/server/repos/mappers.ts", {
    "@/lib/server/db/prisma": { prisma }, "@/lib/server/db/json": json,
  });
  const auth = load("src/lib/server/db/auth.ts", {
    "@/lib/cbt/roles": roles, "../repos/mappers": mappers,
    "./prisma": { prisma }, "./json": json,
    "./session": { readSessionToken: callerId, validateSession: (id) => prisma.user.findUnique({ where: { id } }) },
    "@/lib/cbt/ujian-scope": scope, "./seed-shared.mjs": {},
    "@/lib/cbt/hash": {}, "./id.server": {},
  });
  const audit = load("src/lib/server/db/audit.ts", { "./prisma": { prisma } });
  return { auth, audit, types, mappers, json, scope, roles };
}
