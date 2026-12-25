// Run with: node --test tools/build-actions-list.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { offered, pages, stale } from "./build-actions-list.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const manifests = readdirSync(new URL("../apps", import.meta.url)).flatMap((dir) => { try { return [JSON.parse(read(`../apps/${dir}/manifest.json`))]; } catch { return []; } });

// What a page in git says may be behind its manifest: `node tools/app-version.mjs fold` writes the pages again (docs/dev/MERGING.md).
test("there is a page for every app that offers something, and none for an app that is gone", () => {
  const there = readdirSync(new URL("../developer/app-actions", import.meta.url)).map((f) => `app-actions/${f}`).sort();
  assert.deepEqual(there, Object.keys(pages()).filter((f) => f.startsWith("app-actions/")).sort(), "run node tools/build-actions-list.mjs");
});

test("Builder offers a made app nothing that these pages leave out", () => {
  const source = read("../apps/builder/src/core/app/crossApp.ts");
  const list = new Function(`return ${/const NOT_FOR_APPS: readonly RegExp\[\] = (\[[\s\S]*?\n\]);/.exec(source)[1]}`)();
  const surface = new Function(`return ${/const SURFACE_ID = (\/.*\/);/.exec(source)[1]}`)();
  const hidden = (a) => surface.test(a.id) || list.some((re) => re.test(a.description ?? ""));
  assert.ok(list.length > 3);
  assert.deepEqual(manifests.flatMap((m) => m.actions ?? []).filter((a) => a.sideEffect === "none" && a.handler === "worker" && hidden(a) && offered(a)).map((a) => a.id), []);
});

test("an action another app has no use for is left out", () => {
  const says = (description, id = "x.thing.do.v1") => offered({ id, description });
  assert.equal(says("Adds a note. Only the person can change that mark."), true);
  for (const no of ["Labs (Stain): the values.", "Everything kept. Agents and other apps are refused.", "For People itself and the person: an agent or another app is refused.", "Scheduled once a day. Only Bills itself can run it.", "Closes tabs. Only a person can run this, from the command bar.", "Reads the page in the agent tab."]) assert.equal(says(no), false, no);
  for (const id of ["notes.launcher.search.v1", "notes.widget.pinned.v1", "reader.kept.list.v1", "bills.dates.list.v1", "recipes.routine.fire.v1"]) assert.equal(says("Lists.", id), false, id);
});

test("a page shows the fields, what is needed, what comes back, and a line to copy", (t) => {
  const apps = mkdtempSync(join(tmpdir(), "mini-actions-"));
  t.after(() => rmSync(apps, { recursive: true, force: true }));
  const put = (dir, m) => { mkdirSync(join(apps, dir)); writeFileSync(join(apps, dir, "manifest.json"), JSON.stringify(m)); };
  // The first page names these, so a set of apps without them is refused rather than published with holes.
  assert.throws(() => pages(apps), /is in FIRST, but no app offers it/);
  const first = [...read("./build-actions-list.mjs").matchAll(/"([a-z]+(?:\.[a-z]+)+\.v1)"/g)].map((m) => m[1]);
  put("all", { id: "dev.mini.all", name: "All", description: "Everything.", actions: [...new Set(first)].map((id) => ({ id, title: id, sideEffect: "none", handler: "worker" })) });
  put("shed", { id: "dev.mini.shed", name: "Shed", description: "Tools", provides: [{ id: "kept.items" }], actions: [
    { id: "shed.tool.lend.v1", title: "Lend a tool", description: "Notes who has it: user:<id> | [a](b)", sideEffect: "local", handler: "worker",
      input: { type: "object", properties: { id: { type: "string" }, until: { type: "string", description: "The day, YYYY-MM-DD" }, days: { type: "integer", minimum: 1, maximum: 30 } }, required: ["id", "until"] },
      output: { type: "object", properties: { tools: { type: "array", items: { type: "object", properties: { name: { type: ["string", "null"], description: "what it is called" } } } } } } },
    { id: "shed.tools.list.v1", title: "List tools", sideEffect: "none", handler: "ui" }] });
  const page = pages(apps)["app-actions/shed.md"];
  for (const part of ['ctx.invoke("shed.tool.lend.v1", { id: "<its id>", until: "2026-12-28" })', "| `id` (needed) | string |", "| `days` | integer | 1 to 30. |", "| `tools[].name` | string or null | what it is called. |", "`user:<id>` \\| `[a](b)`", "kept-items.md", "needs a Mini window", "is not written in its manifest"]) assert.ok(page.includes(part), part);
  assert.ok(page.indexOf("## List tools") < page.indexOf("## Lend a tool"), "what reads comes first");
});

test("a page that is stale, and one of an app that is gone, are named", (t) => {
  const dev = mkdtempSync(join(tmpdir(), "mini-dev-"));
  t.after(() => rmSync(dev, { recursive: true, force: true }));
  mkdirSync(join(dev, "app-actions"));
  writeFileSync(join(dev, "a.md"), "old"); writeFileSync(join(dev, "app-actions/gone.md"), "");
  assert.deepEqual(stale(dev, { "a.md": "new" }), ["a.md", "app-actions/gone.md"]);
});
