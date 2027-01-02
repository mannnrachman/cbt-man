import assert from "node:assert/strict";
import test from "node:test";
import { addUser, adminRuntime } from "../helpers/admin-runtime.mjs";

const settings = (row, extra = {}) => ({
  appName: row.appName, appLogo: row.appLogo, appDeskripsi: row.appDeskripsi,
  pesanLogin: row.pesanLogin, mobileLock: row.mobileLock, multiDevice: row.multiDevice, ...extra,
});

test("saving settings never changes role access and the other way around", async () => {
  let caller = "admin";
  const rt = adminRuntime(() => caller);
  const { prisma } = rt;
  const row = () => prisma.appConfig.findUnique({ where: { id: "app" } });
  try {
    await addUser(prisma, "admin", "super_admin");
    await addUser(prisma, "pengelola", "admin_prodi");
    await prisma.appConfig.create({ data: { id: "app", roleAccess: '{"admin_prodi":["ujian","modul"],"evaluator":[]}' } });
    const server = rt.config();
    const stale = await server.getFullConfigServer();

    const revoked = await server.setRoleAccessServer({ data: { role: "admin_prodi", key: "modul", allowed: false } });
    assert.equal(revoked.ok, true);
    const access = (await row()).roleAccess;
    assert.deepEqual(JSON.parse(access), { admin_prodi: ["ujian"], evaluator: [] });

    // A settings page opened before the revocation still holds the old role access.
    const saved = await server.saveSettingsServer({ data: { ...stale, appName: "Nama Baru" } });
    assert.equal(saved.ok, true);
    assert.equal((await row()).roleAccess, access);
    assert.equal((await server.saveSettingsServer({ data: settings(await row(), { zonaWaktu: "Asia/Tokyo" }) })).ok, true);
    assert.equal((await row()).zonaWaktu, "Asia/Tokyo");
    await assert.rejects(server.saveSettingsServer({ data: settings(await row(), { zonaWaktu: "Asia/Atlantis" }) }));
    assert.equal((await server.saveSettingsServer({ data: settings(await row()) })).ok, true);
    assert.equal((await row()).zonaWaktu, "Asia/Tokyo", "an older page without the field keeps the zone");
    assert.equal((await row()).appName, "Nama Baru");

    const before = settings(await row());
    await server.setRoleAccessServer({ data: { role: "evaluator", key: "hasil", allowed: true } });
    assert.deepEqual(settings(await row()), before);
    assert.deepEqual(JSON.parse((await row()).roleAccess), { admin_prodi: ["ujian"], evaluator: ["hasil"] });

    caller = "pengelola";
    assert.equal((await server.setRoleAccessServer({ data: { role: "admin_prodi", key: "modul", allowed: true } })).ok, false);
    assert.equal((await server.saveSettingsServer({ data: settings(stale) })).ok, false);
    assert.equal((await row()).appName, "Nama Baru");
  } finally { await rt.close(); }
});

test("both config changes are audited with old and new values", async () => {
  const rt = adminRuntime();
  const { prisma } = rt;
  try {
    await addUser(prisma, "admin", "super_admin");
    const server = rt.config();
    const logo = `data:image/png;base64,${"A".repeat(5000)}`;
    const base = { appName: "Kampus", appLogo: logo, appDeskripsi: "d", pesanLogin: "p", mobileLock: false, multiDevice: false };
    assert.equal((await server.saveSettingsServer({ data: base })).ok, true);
    await server.saveSettingsServer({ data: base });
    await server.setRoleAccessServer({ data: { role: "evaluator", key: "modul", allowed: true } });
    await server.setRoleAccessServer({ data: { role: "evaluator", key: "modul", allowed: true } });

    const logs = await prisma.auditLog.findMany({ where: { entity: "config" } });
    assert.equal(logs.length, 2, "an unchanged value is not a change");
    const settingsLog = logs.find((log) => log.action === "config.settings");
    const changes = JSON.parse(settingsLog.details);
    assert.deepEqual(changes.appName, { from: "CBT-MAN", to: "Kampus" });
    assert.equal(changes.mobileLock, undefined);
    assert.ok(settingsLog.details.length < 1000, "an embedded logo does not belong in the audit log");
    const access = JSON.parse(logs.find((log) => log.action === "config.roleAccess").details);
    assert.equal(access.role, "evaluator");
    assert.deepEqual(access.to, [...access.from, "modul"]);
  } finally { await rt.close(); }
});
