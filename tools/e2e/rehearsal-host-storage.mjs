// Verify Reader draft persistence against the dedicated, disposable headless Host example.
import assert from "node:assert/strict";
import { guardedHostFixture } from "./guarded-host-fixture.ts";
import { savedReplyStore } from "../../apps/reader/src/replyReceipts.ts";
const [digest, ...extra] = process.argv.slice(2);
assert(/^[a-f0-9]{64}$/.test(digest ?? "") && !extra.length,
  "Usage: node tools/e2e/rehearsal-host-storage.mjs <staged Reader archive SHA-256>");
const app = "dev.mini.reader";
const owned = await guardedHostFixture("target/debug/examples/rehearsal_host", app, (code, message) => Object.assign(new Error(message), { code }));
try {
  const first = await owned.open();
  assert.deepEqual(await first.shell("GET", "/models/providers"), []);
  const install = await first.shell("POST", "/apps/install", {
    source: { kind: "catalog", from: "local", packageId: app },
  });
  if (install.status === "review") {
    await first.shell("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: ["storage.kv"] });
  }
  assert.equal((await first.shell("GET", `/apps/${app}`)).sha256, digest);
  const wk = (await first.shell("GET", "/contexts")).active.workspace;
  const input = { reviewId:"fixture-review", commentId:"original-comment", revision:1, page:2, contentHash:"a".repeat(64), body:"Synthetic private reply" };
  const before = savedReplyStore(await first.appKv(), "fixture-author", wk);
  await before.keep(input);
  const original = (await before.list())[0];
  assert.equal(original.body, input.body);
  assert.deepEqual(await savedReplyStore(await first.appKv(), "fixture-teammate", wk).list(), []);

  const second = await owned.restart();
  assert.notEqual(second.pid, first.pid);
  assert.equal((await second.shell("GET", `/apps/${app}`)).sha256, digest);
  assert.deepEqual(await second.shell("GET", "/models/providers"), []);
  const recovered = savedReplyStore(await second.appKv(), "fixture-author", wk);
  assert.deepEqual(await recovered.list(), [original]);
  assert.deepEqual(await savedReplyStore(await second.appKv(), "fixture-teammate", wk).list(), []);
  await recovered.remove(original);
  assert.deepEqual(await recovered.list(), []);
  console.log("PASS: exact installed Reader, no providers, guarded draft persisted across process restart");
} finally {
  await owned.close();
}
