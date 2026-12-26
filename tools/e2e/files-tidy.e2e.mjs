// The tidy actions (files.tidy.*, files.large.v1) against the real Mini host and a real folder on disk. No browser.
// `--binary <mini>` or MINI_E2E_BINARY.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startRealHost } from "./lib.mjs";

const at = process.argv.indexOf("--binary"), binary = at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY;
assert.ok(binary, "files-tidy.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
const host = await startRealHost(binary);
const call = async (action, input) => {
  const r = await fetch(`${host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, context: { workspace: host.workspaceId } }) });
  return { status: r.status, body: await r.json() };
};
const run = async (action, input) => { const r = await call(action, input); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.output; };
try {
  await host.install("dev.mini.files");
  const desk = join(host.workspace, "Downloads");
  mkdirSync(join(desk, "Pictures"), { recursive: true });
  const put = (name, text = name) => { writeFileSync(join(desk, name), text); const when = new Date(2026, 2, 14, 9); utimesSync(join(desk, name), when, when); };
  for (let i = 0; i < 40; i++) put(`Photo ${i}.png`);
  for (const name of ["Plan.md", "Costs.csv", "Talk.pptx", "Trip.mp4", "Song.mp3", "Old site.zip", "Untold", ".hidden.md", "film.mkv.crdownload"]) put(name);
  put("Pictures/Photo 1.png", "older");
  const before = readdirSync(desk).sort();

  const plan = await run("files.tidy.plan.v1", { path: "Downloads", by: "kind" });
  assert.equal(plan.count, 46);
  assert.deepEqual(readdirSync(desk).sort(), before);

  const began = Date.now();
  const done = await run("files.tidy.apply.v1", { path: "Downloads", by: "kind", expectedDigest: plan.digest });
  console.log(`${done.text}\n(${Date.now() - began} ms)`);
  assert.equal(done.moved, 46);
  assert.equal(readFileSync(join(desk, "Pictures/Photo 1.png"), "utf8"), "older");
  assert.equal(readFileSync(join(desk, "Pictures/Photo 2.png"), "utf8").startsWith("Photo"), true);
  assert.deepEqual(readdirSync(desk).sort(), [".hidden.md", "Archives", "Documents", "Music", "Pictures", "Presentations", "Spreadsheets", "Untold", "Videos", "film.mkv.crdownload"].sort());

  const back = await run(done.undo.action, done.undo.input);
  console.log(back.text);
  assert.deepEqual(readdirSync(desk).sort(), before);
  assert.deepEqual(readdirSync(join(desk, "Pictures")), ["Photo 1.png"]);
  assert.equal(readFileSync(join(desk, "Photo 1.png"), "utf8"), "Photo 1.png");
  assert.equal((await call(done.undo.action, done.undo.input)).status, 404);

  // Something in a folder the tidy made: the host refuses to remove it, and nothing in it is lost.
  const again = await run("files.tidy.apply.v1", { path: "Downloads", by: "kindAndMonth" });
  writeFileSync(join(desk, "Documents/2026-03 March/mine.md"), "mine");
  const kept = await run("files.tidy.undo.v1", again.undo.input);
  assert.deepEqual(kept.foldersLeft, ["Documents", "Documents/2026-03 March"]);
  assert.ok(existsSync(join(desk, "Documents/2026-03 March/mine.md")));

  const large = await run("files.large.v1", { olderThanDays: 30, limit: 3 });
  assert.equal(large.files.length, 3);
  console.log(large.text);

  // What the "Tidy this folder" sheet does: the files it showed, a part at a time, on one list, and back again.
  const pile = join(host.workspace, "Pile");
  mkdirSync(join(pile, "Pictures"), { recursive: true });
  for (let i = 0; i < 1000; i++) writeFileSync(join(pile, `${i}.${i % 2 ? "png" : "md"}`), `${i}`);
  writeFileSync(join(pile, "Pictures/1.png"), "older");
  const loose = readdirSync(pile).sort(), start = Date.now();
  let id;
  const names = loose.filter((name) => name.includes(".")), took = [];
  for (let at = 0; at < names.length; at += 100) {
    const out = await run("files.tidy.move.v1", { path: "Pile", ...(id ? { id } : {}), moves: names.slice(at, at + 100).map((name) => ({ name, folder: name.endsWith("png") ? "Pictures" : "Documents" })) });
    id = out.id; took.push(...out.moved);
    for (const file of out.skipped) assert.deepEqual(file, { name: "1.png", reason: "Already in “Pictures”" });
  }
  assert.equal(took.length, 999);
  assert.equal(readFileSync(join(pile, "Pictures/1.png"), "utf8"), "older");
  let more = 1, putBack = 0;
  while (more) { const out = await run("files.tidy.undo.v1", { id, most: 100 }); more = out.more; putBack += out.putBack; }
  assert.equal(putBack, 999);
  assert.deepEqual(readdirSync(pile).sort(), loose);
  assert.ok(names.every((name) => readFileSync(join(pile, name), "utf8") === name.split(".")[0]));
  console.log(`999 files there and back (${Date.now() - start} ms)`);

  // The inside of an app's own folder is left alone.
  mkdirSync(join(host.workspace, "Trip.photoslibrary/originals"), { recursive: true });
  writeFileSync(join(host.workspace, "Trip.photoslibrary/originals/1.png"), "1");
  assert.equal((await call("files.tidy.apply.v1", { path: "Trip.photoslibrary/originals", by: "kind" })).status, 400);

  mkdirSync(join(host.workspace, "site/.git"), { recursive: true });
  writeFileSync(join(host.workspace, "site/a.md"), "a");
  const refused = await call("files.tidy.apply.v1", { path: "site", by: "kind" });
  assert.equal(refused.status, 400);
  console.log(JSON.stringify(refused.body.error ?? refused.body));
  assert.equal((await call("files.tidy.plan.v1", { path: "Downloads", by: "Kind" })).status, 400);
  console.log("ok");
} finally { await host.close(); }
