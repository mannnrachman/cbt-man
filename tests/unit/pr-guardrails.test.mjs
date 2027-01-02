import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  forbiddenReason,
  generatedRouteErrors,
  hasLegacyBranding,
  migrationPolicyErrors,
  onlyConnectionUrlChanged,
  shouldScanBranding,
  packageIdentityErrors,
} from "../../scripts/check-pr-hygiene.mjs";
import { contractErrors } from "../../scripts/check-pr-body.mjs";

test("PR hygiene rejects historical CBT-MAN artifacts and legacy branding", () => {
  for (const path of [
    "scratch/seed-clinical.ts",
    "ts_errors.txt",
    "data/uploads/answer.pdf",
    "raw_dashboard.tsx",
    "raw_answers.json",
    "temp_notes.txt",
    "temp_export.csv",
    "prisma/dev.db",
    "tests/output/trace.zip",
    "playwright-report/index.html",
    "test-results/results.json",
  ]) {
    assert.ok(forbiddenReason(path), `${path} must be rejected`);
  }
  assert.equal(forbiddenReason("src/routes/_authenticated/admin.tsx"), null);
  const oldCampusBrand = "CBT-" + ["Kamp", "us"].join("");
  const oldUniversityBrand = "cbt-" + ["univers", "itas"].join("");
  assert.ok(hasLegacyBranding(oldCampusBrand));
  assert.ok(hasLegacyBranding(oldUniversityBrand));
  assert.equal(hasLegacyBranding("CBT-MAN"), false);
  assert.equal(shouldScanBranding("README.md"), true);
  assert.equal(shouldScanBranding("scripts/check-pr-hygiene.mjs"), true);
  assert.equal(shouldScanBranding("CLAUDE.md"), false);
  assert.equal(shouldScanBranding(".github/PULL_REQUEST_TEMPLATE.md"), false);
});

test(".gitignore ignores local editor state and upload data", () => {
  const gitignore = readFileSync(".gitignore", "utf8");
  assert.match(gitignore, /^\.zed\/$/m);
  assert.match(gitignore, /^data\/uploads\/$/m);
});

test("admin layout reads the authenticated route context instead of nullable client state", () => {
  const adminLayout = readFileSync("src/routes/_authenticated/admin.tsx", "utf8");

  assert.match(adminLayout, /const \{ user \} = Route\.useRouteContext\(\)/);
  assert.doesNotMatch(adminLayout, /useAuthStore\(\(s\) => s\.user\)!/);
  assert.match(adminLayout, /await logout\(\);\s*window\.location\.assign\("\/login-admin"\)/);
  assert.doesNotMatch(adminLayout, /navigate\(\{ to: "\/login" \}\)/);
});

test("admin demo credentials are development-only", () => {
  const login = readFileSync("src/routes/login-admin.tsx", "utf8");
  const open = login.indexOf("{import.meta.env.DEV && (");
  assert.ok(open !== -1, "login-admin must gate demo credentials on import.meta.env.DEV");
  // Find the end of the guarded JSX expression by balancing parentheses.
  let depth = 0;
  let close = -1;
  for (let i = login.indexOf("(", open); i < login.length; i++) {
    if (login[i] === "(") depth++;
    else if (login[i] === ")" && --depth === 0) {
      close = i;
      break;
    }
  }
  assert.ok(close > open, "DEV guard expression must be closed");
  for (const secret of ["admin123", "evaluator123"]) {
    let at = login.indexOf(secret);
    assert.ok(at !== -1, `${secret} expected in the DEV block`);
    for (; at !== -1; at = login.indexOf(secret, at + 1)) {
      assert.ok(at > open && at < close, `${secret} at ${at} is outside the DEV block`);
    }
  }
});

test("file delete action matches the super-admin server boundary", () => {
  const filesPage = readFileSync("src/routes/_authenticated/admin.files.tsx", "utf8");
  assert.match(filesPage, /\{isSuper && <Button[\s\S]{0,2000}title="Hapus Permanen"/);
});

test("admin exam parent renders child token routes through Outlet", () => {
  const examRoute = readFileSync("src/routes/_authenticated/admin.ujian.$id.tsx", "utf8");

  assert.match(examRoute, /component:\s*UjianEditorRoute/);
  assert.match(examRoute, /return <Outlet\s*\/>/);
  assert.match(examRoute, /<Link to="\/admin\/ujian\/\$id\/token"/);
});

test("admin exam parent keeps editor on base route and outlet on child routes", () => {
  const examRoute = readFileSync("src/routes/_authenticated/admin.ujian.$id.tsx", "utf8");

  assert.match(
    examRoute,
    /if \(pathname !== `\/admin\/ujian\/\$\{id\}` && pathname !== `\/admin\/ujian\/\$\{id\}\/`\) return <Outlet\s*\/>;\s*return <UjianEditor\s*\/>;/,
  );
});

test("production session cookies default secure but allow explicit private-HTTP override", () => {
  const session = readFileSync("src/lib/server/db/session.ts", "utf8");
  const compose = readFileSync("compose.yaml", "utf8");

  assert.match(session, /SESSION_COOKIE_SECURE !== "false"/);
  assert.match(compose, /SESSION_COOKIE_SECURE: "\$\{SESSION_COOKIE_SECURE:-true\}"/);
});

test("audit and health controls are reachable without exposing internals", () => {
  const auditRoute = readFileSync("src/routes/_authenticated/admin.audit.tsx", "utf8");
  const healthRoute = readFileSync("src/routes/api.health.ts", "utf8");
  const backup = readFileSync("src/lib/cbt/backup.ts", "utf8");

  assert.match(auditRoute, /getAuditLogsServer/);
  assert.match(auditRoute, /Hanya-baca|hanya-baca/);
  assert.match(healthRoute, /\/api\/health/);
  assert.match(healthRoute, /status: 503/);
  // The restore is one request with the whole file, so data and media cannot succeed separately.
  assert.match(backup, /body: file,/);
  assert.match(backup, /if \(!result\.ok\) throw/);
});

test("restore and audit guardrails preserve file metadata and protect mutations", () => {
  const backup = readFileSync("src/lib/cbt/backup-format.ts", "utf8");
  const files = readFileSync("src/lib/server/files/functions.ts", "utf8");
  const audit = readFileSync("src/lib/server/db/audit.ts", "utf8");
  const roles = readFileSync("src/routes/_authenticated/admin.users.roles.tsx", "utf8");
  const auth = readFileSync("src/lib/server/auth/functions.ts", "utf8");

  assert.match(backup, /jurusanId: z\.string\(\)\.optional\(\)/);
  assert.match(files, /withFileOperationLock/);
  assert.match(files, /withFileReadLock/);
  assert.match(files, /extension\.toLowerCase\(\) === "\.json"/);
  assert.match(files, /stageFileRestore/);
  assert.match(files, /rollbackFileRestore/);
  assert.match(files, /Failed to remove previous uploads after restore/);
  assert.match(audit, /requireAuditLog/);
  assert.equal((roles.match(/&& k !== "audit"/g) ?? []).length, 1);
  assert.match(auth, /if \(!audit\.ok\)/);
  assert.match(auth, /if \(!removed\.ok\)/);
});

test("migration normalizes only dangling optional relation IDs", () => {
  const sql = readFileSync(
    "prisma/migrations/20260810100000_fix_ujian_relation_constraints/migration.sql",
    "utf8",
  );
  assert.match(sql, /CASE WHEN "mataKuliahId" IS NULL/);
  assert.match(sql, /FROM "MataKuliah"/);
  assert.match(sql, /CASE WHEN "semesterId" IS NULL/);
  assert.match(sql, /FROM "Semester"/);
});

test("PR hygiene requires a new migration for schema changes and freezes applied migrations", () => {
  assert.deepEqual(
    migrationPolicyErrors([{ code: "M", status: "M", path: "prisma/schema.prisma" }]),
    ["prisma/schema.prisma berubah tanpa migration baru di prisma/migrations/"],
  );
  assert.deepEqual(
    migrationPolicyErrors([
      {
        code: "M",
        status: "M",
        path: "prisma/migrations/20260721013647_add_app_logo/migration.sql",
      },
    ]),
    [
      "migration lama tidak boleh diubah/dihapus: prisma/migrations/20260721013647_add_app_logo/migration.sql (M)",
    ],
  );
  assert.deepEqual(
    migrationPolicyErrors([
      { code: "M", status: "M", path: "prisma/schema.prisma" },
      {
        code: "A",
        status: "A",
        path: "prisma/migrations/20260810100000_fix_ujian_relations/migration.sql",
      },
    ]),
    [],
  );
});

test("only a datasource URL change may skip the migration requirement", () => {
  const schema = (datasource, model = "id String @id") =>
    `generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = ${datasource}\n}\n\nmodel A {\n  ${model}\n}\n`;
  const before = schema('"sqlite"\n  url      = env("DATABASE_URL")');
  assert.equal(onlyConnectionUrlChanged(before, schema('"sqlite"')), true);
  assert.equal(onlyConnectionUrlChanged(before, schema('"postgresql"')), false);
  assert.equal(onlyConnectionUrlChanged(before, schema('"sqlite"', "id Int @id")), false);
  // A model field that happens to be called url is still a table change.
  assert.equal(
    onlyConnectionUrlChanged(schema('"sqlite"', "url String"), schema('"sqlite"', "id String @id")),
    false,
  );
  const change = [{ code: "M", status: "M", path: "prisma/schema.prisma" }];
  assert.deepEqual(migrationPolicyErrors(change, { connectionUrlOnly: true }), []);
  assert.equal(migrationPolicyErrors(change).length, 1);
});

test("PR hygiene only accepts generated route tree changes alongside route sources", () => {
  assert.deepEqual(
    generatedRouteErrors([{ code: "M", status: "M", path: "src/routeTree.gen.ts" }]),
    ["src/routeTree.gen.ts berubah tanpa perubahan source di src/routes/"],
  );
  assert.deepEqual(
    generatedRouteErrors([
      { code: "M", status: "M", path: "src/routeTree.gen.ts" },
      { code: "M", status: "M", path: "src/routes/_authenticated/admin.tsx" },
    ]),
    [],
  );
});

test("package identity stays CBT-MAN", () => {
  assert.deepEqual(
    packageIdentityErrors(
      { name: "cbt-man" },
      { name: "cbt-man", packages: { "": { name: "cbt-man" } } },
    ),
    [],
  );
  const oldPackageName = "cbt-" + ["kamp", "us"].join("");
  assert.equal(
    packageIdentityErrors(
      { name: oldPackageName },
      { name: "cbt-man", packages: { "": { name: "cbt-man" } } },
    ).length,
    1,
  );
});

test("PR body requires CBT-MAN review evidence sections", () => {
  const valid = [
    "## Ringkasan\nReal problem",
    "## Issue, PR terkait, dan riwayat",
    "- Issue/PR terkait: #1",
    "- Apakah ini replacement dari PR closed/stale? Jika ya, tulis nomor PR dan kontribusi yang diekstrak: Tidak",
    "- Mengapa perubahan ini tidak duplikat dari pekerjaan yang ada?: New guard",
    "## Cadence dan review",
    "- PR aktif lain oleh saya: Tidak",
    "- Jika ada PR aktif lain, alasan pekerjaan paralel dan maintainer yang memintanya: Tidak berlaku",
    "- [x] Saya sudah mengecek PR aktif saya dan tidak membuka PR paralel tanpa permintaan maintainer atau kebutuhan security/urgent yang jelas.",
    "- [x] CodeRabbit dijalankan pada head final; tindak lanjut review akan tetap di PR ini.",
    "## Scope dan non-goal\nNarrow scope",
    "## Keamanan, otorisasi, dan data\nNot relevant: docs only",
    "## Prisma dan migrasi\nNot relevant: docs only",
    "## Validasi yang benar-benar dijalankan\n`npm run test:unit`",
    "## Hygiene check\nClean",
    "## Risiko dan rollback\nRevert commit",
  ].join("\n\n");
  assert.deepEqual(contractErrors(valid), []);
  assert.ok(contractErrors("## Ringkasan\n- Masalah / kebutuhan:").length > 0);
  assert.ok(
    contractErrors(valid.replace("## Issue, PR terkait, dan riwayat\n", "")).some((error) =>
      error.includes("Issue, PR terkait, dan riwayat"),
    ),
  );
  assert.ok(
    contractErrors(
      valid.replace(
        "- Mengapa perubahan ini tidak duplikat dari pekerjaan yang ada?: New guard",
        "- Mengapa perubahan ini tidak duplikat dari pekerjaan yang ada?:",
      ),
    ).some((error) => error.includes("field wajib belum diisi")),
  );
  assert.ok(
    contractErrors(
      valid.replace("- [x] CodeRabbit dijalankan", "- [ ] CodeRabbit dijalankan"),
    ).some((error) => error.includes("checkbox cadence wajib dicentang")),
  );
  assert.ok(
    contractErrors(valid.replace("- [x] Saya sudah mengecek PR aktif saya", "")).some((error) =>
      error.includes("checkbox cadence wajib hilang"),
    ),
  );
});
test("Dependabot lockfile updates satisfy only the bot description contract", () => {
  const cases = [
    {
      title: "chore(deps): bump katex from 0.17.0 to 0.18.2",
      body: "Bumps [katex](https://github.com/KaTeX/KaTeX) from 0.17.0 to 0.18.2.",
    },
    {
      title: "chore(deps): bump seroval from 1.5.4 to 1.6.9",
      body: "Bumps [seroval](https://github.com/lxsmnsyc/seroval) from 1.5.4 to 1.6.9.",
    },
    {
      title: "chore(deps): bump brace-expansion",
      body:
        "Bumps  and [brace-expansion](https://github.com/juliangruber/brace-expansion). These dependencies needed to be updated together.\nUpdates `brace-expansion` from 1.1.18 to 1.1.21",
    },
    {
      title: "chore(deps): bump source-map-js from 1.2.1 to 1.2.2",
      body: "Bumps [source-map-js](https://github.com/7rulnik/source-map-js) from 1.2.1 to 1.2.2.",
    },
    {
      title: "chore(deps-dev): bump @eslint/js from 9.39.5 to 10.0.1",
      body: "Bumps [@eslint/js](https://github.com/eslint/eslint/tree/HEAD/packages/js) from 9.39.5 to 10.0.1.",
    },
    {
      title:
        "chore(deps-dev): bump eslint-plugin-react-refresh from 0.4.26 to 0.5.7 in the tooling-patch-minor group across 1 directory",
      body:
        "Bumps the tooling-patch-minor group with 1 update in the / directory: [eslint-plugin-react-refresh](https://github.com/ArnaudBarre/eslint-plugin-react-refresh).\n\nUpdates `eslint-plugin-react-refresh` from 0.4.26 to 0.5.7",
    },
  ];

  for (const { title, body } of cases) {
    assert.deepEqual(contractErrors(body, { user: { login: "dependabot[bot]" }, title }), []);
    assert.ok(contractErrors(body, { user: { login: "contributor" }, title }).length > 0);
  }
  assert.ok(
    contractErrors("Bumps dependency", {
      user: { login: "dependabot[bot]" },
      title: "chore(deps): bump package",
    }).length > 0,
  );
  assert.ok(
    contractErrors(cases[0].body, {
      user: { login: "dependabot[bot]" },
      title: "feat: skip checks",
    }).length > 0,
  );
});
test("Dependabot grouped updates must include package version details", () => {
  const pullRequest = {
    user: { login: "dependabot[bot]" },
    title: "chore(deps): bump brace-expansion",
  };
  const header =
    "Bumps  and [brace-expansion](https://github.com/juliangruber/brace-expansion). These dependencies needed to be updated together.";

  assert.ok(contractErrors(header, pullRequest).length > 0);
  const completeBody = `${header}\nUpdates ` + "`brace-expansion` from 1.1.18 to 1.1.21";
  assert.deepEqual(contractErrors(completeBody, pullRequest), []);
});
