import { strict as assert } from "node:assert";
import { beforeEach, test } from "node:test";
import {
  clearAnswerBackup,
  clearBackupsOnLogout,
  countBackedUpAnswers,
  keepBackupsOnlyFor,
  mergeServerAnswers,
  restoreAnswers,
  retryDelay,
  unsavedAnswers,
  withBases,
  writeAnswerBackup,
} from "../../src/lib/cbt/answer-backup.ts";
import { serverNow, syncServerClock } from "../../src/lib/cbt/server-clock.ts";

const answer = (soalId, jawabanEssay = "") => ({ soalId, jawabanIds: [], jawabanEssay, ragu: false });
const saved = [answer("q1", "lama"), answer("q2")];

beforeEach(() => {
  const proto = {
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; },
  };
  Object.defineProperty(globalThis, "localStorage", { value: Object.create(proto), configurable: true });
  keepBackupsOnlyFor("a");
});

test("only answers the server has not accepted are counted, and option changes count", () => {
  const local = [answer("q1", "baru"), answer("q2")];
  assert.deepEqual(unsavedAnswers(local, saved).map((item) => item.soalId), ["q1"]);
  assert.deepEqual(unsavedAnswers(saved, saved), []);
  assert.equal(unsavedAnswers([{ ...saved[1], jawabanIds: ["x"] }], saved).length, 1);
  assert.equal(unsavedAnswers([{ ...saved[1], ragu: true }], saved).length, 1);
});

test("unsaved answers survive a reload for the same session and user only", () => {
  writeAnswerBackup("s1", "a", [answer("q2", "offline")], [saved]);
  assert.equal(countBackedUpAnswers(), 1);
  assert.deepEqual(restoreAnswers("s1", "a", saved).map((item) => item.jawabanEssay), ["lama", "offline"]);
  assert.deepEqual(restoreAnswers("s2", "a", saved), saved);
  assert.deepEqual(restoreAnswers("s1", "b", saved), saved);
  writeAnswerBackup("s1", "a", []);
  assert.equal(countBackedUpAnswers(), 0);
});

test("a tab only removes its own answers from the backup, until the session is over for good", () => {
  const key = "cbtman:jawaban:a:s3";
  localStorage.setItem(key, JSON.stringify(withBases([answer("q2", "tab lain")], [saved])));
  writeAnswerBackup("s3", "a", [answer("q1", "baru")], [saved]);
  assert.equal(countBackedUpAnswers(), 2);
  writeAnswerBackup("s3", "a", []);
  assert.equal(JSON.parse(localStorage.getItem(key))[0].jawabanEssay, "tab lain");
  assert.equal(restoreAnswers("s3", "a", saved)[1].jawabanEssay, "tab lain");
  writeAnswerBackup("s3", "a", []);
  assert.equal(countBackedUpAnswers(), 0, "a restored answer belongs to this tab once it is saved");

  localStorage.setItem(key, JSON.stringify(withBases([answer("q4", "tab lain")], [[answer("q4")]])));
  clearAnswerBackup("s3", "a");
  assert.equal(countBackedUpAnswers(), 0);
});

test("a backup never overwrites an answer changed meanwhile from another computer", () => {
  const sent = [answer("q1", "lama"), answer("q2", "terkirim")];
  writeAnswerBackup("s1", "a", [answer("q2", "terbaru")], [saved, sent]);
  const q2 = (server) => restoreAnswers("s1", "a", [saved[0], answer("q2", server)])[1];
  assert.deepEqual(q2(""), answer("q2", "terbaru"));
  assert.deepEqual(q2("terkirim"), answer("q2", "terbaru"), "the save arrived but its reply was lost");
  assert.deepEqual(q2("dari komputer B"), answer("q2", "dari komputer B"));
});

test("a damaged backup is ignored instead of breaking the exam page", () => {
  for (const raw of ["{", "5", '[null,{"soalId":"q2"}]']) {
    localStorage.setItem("cbtman:jawaban:a:s1", raw);
    assert.deepEqual(restoreAnswers("s1", "a", saved), saved);
  }
});

test("another user and logout clear the backup, and a late save cannot write it again", () => {
  localStorage.setItem("theme", "dark");
  writeAnswerBackup("s1", "a", [answer("q2", "rahasia")]);
  keepBackupsOnlyFor("a");
  assert.equal(countBackedUpAnswers(), 1, "the same user keeps the backup");
  keepBackupsOnlyFor("b");
  assert.equal(countBackedUpAnswers(), 0);

  writeAnswerBackup("s1", "b", [answer("q2", "rahasia")]);
  clearBackupsOnLogout();
  writeAnswerBackup("s1", "b", [answer("q2", "rahasia")]);
  assert.equal(countBackedUpAnswers(), 0);
  assert.equal(localStorage.getItem("theme"), "dark");
});

test("retries back off and stay bounded", () => {
  assert.deepEqual([1, 2, 3, 4, 50].map(retryDelay), [2_000, 4_000, 8_000, 15_000, 15_000]);
});

test("the exam clock follows the server and ignores changes to the PC clock", (t) => {
  const server = Date.now() + 3_600_000;
  syncServerClock(server);
  t.mock.method(Date, "now", () => 0);
  assert.ok(Math.abs(serverNow() - server) < 1_000);
});

test("an answer put back while an earlier send is unconfirmed is still sent", () => {
  const sent = [answer("q2", "terkirim")];
  assert.deepEqual(unsavedAnswers(saved, saved, [sent]), [saved[1]]);
  assert.deepEqual(withBases([saved[1]], [saved, sent])[0].dasar, [saved[1], sent[0]]);
  writeAnswerBackup("s1", "a", [saved[1]], [saved, sent]);
  assert.deepEqual(restoreAnswers("s1", "a", [saved[0], sent[0]]), saved);
});

test("a reply brings in answers from another screen without touching what was typed here", () => {
  const atSend = [answer("q1", "lama"), answer("q2", "dikirim"), answer("q3")];
  const local = [atSend[0], atSend[1], answer("q3", "diketik sesudahnya")];
  const stored = [answer("q1", "layar lain"), answer("q2", "layar lain"), answer("q3", "layar lain")];
  const merge = (screenWins) => mergeServerAnswers(local, atSend, [atSend[1]], stored, screenWins);
  assert.deepEqual(merge(true), { jawaban: [stored[0], local[1], local[2]], diganti: 0 });
  assert.deepEqual(merge(false), { jawaban: [stored[0], stored[1], local[2]], diganti: 1 });
});
