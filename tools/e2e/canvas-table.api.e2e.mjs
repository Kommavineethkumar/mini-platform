// A board and its table (Labs, `labsOutAndBack`) against the real Files, Editor and Tables in the real host, with no browser: Canvas's own
// modules (tableLink.ts, copyTable.ts, copyBoard.ts, inStep.ts) run here with Canvas's app token, and the file is a real one on disk,
// changed here as a spreadsheet would: without asking Mini.
//
//   node tools/pack-apps.mjs --apps canvas,files,editor,tables   (after building them)
//   node tools/e2e/canvas-table.api.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { box, canvasOnHost } from "./canvas-copies.lib.mjs";
import { check, done } from "./lib.mjs";

const { host, ws, call, pending, close, c } = await canvasOnHost("canvas-table.api.e2e.mjs", `export * from "./src/tableLink.ts"; export { readBoardWords, boardOps } from "./src/copyBoard.ts"; export { boardEdits, firstPicks, changeCount } from "./src/inStep.ts"; export { Layout } from "./src/spatial.ts"; export { transact } from "./src/model.ts";`);
try {
  let doc = new Map(Object.entries({
    "f:1": box("frame", 0, 0, "Launch plan"), "a:1": box("sticky", 24, 32, "Book the venue\nOwner: Ann", "f:1", 1), "a:2": box("sticky", 248, 32, "Call the caterer\nOwner: Ben", "f:1", 2), "a:3": box("sticky", 24, 200, "=1+1, \"quoted\"\nOwner: Ann", "f:1", 3), "r:1": box("sticky", 900, 0, "On its own", "root", 4),
  }));
  const way = c.tableWay, onDisk = (path) => join(host.workspace, path), disk = (path) => readFileSync(onDisk(path), "utf8");
  const board = (was) => { const l = new c.Layout(doc); return { l, read: c.readBoardWords({ doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: () => null, frameName: () => "Frame 1" }, null, was) }; };
  let copy, n = 0;

  await check("without Files nothing is made, and it says why", async () => {
    assert.deepEqual(await way.make("Launch plan", "Note\r\n", ws), { is: "failed", why: "Files is not installed here. Install it from the Library, then try again." });
  });
  await host.install("dev.mini.files");
  await check("without the Editor the table is made, and reading it says what is missing", async () => {
    const out = await way.make("No editor", "Note\r\n", ws);
    assert.equal(out.is, "made", JSON.stringify(out));
    const look = await way.look(out.now.ref, ws);
    assert.equal(look.is, "away", JSON.stringify(look));
    assert.match(look.why, /Canvas reads the table with the Editor\. Editor is not installed here\./);
  });
  await host.install("dev.mini.editor");
  await host.install("dev.mini.tables");

  await check("Canvas makes the file at the next free name, with no question asked, and reads it back to the byte", async () => {
    writeFileSync(onDisk("Launch plan.csv"), "theirs");
    const { read } = board(), made = way.write(read, "Launch plan", null), out = await way.make("Launch plan", made.text, ws);
    assert.equal(out.is, "made", JSON.stringify(out));
    assert.deepEqual([out.now.ref, out.now.title, pending], ["Launch plan 2.csv", "Launch plan 2", []]);
    assert.equal(disk(out.now.ref), "\ufeffGroup,Note,Owner\r\n,On its own,\r\nLaunch plan,Book the venue,Ann\r\nLaunch plan,Call the caterer,Ben\r\nLaunch plan,\"'=1+1, \"\"quoted\"\"\",Ann\r\n");
    assert.equal(disk("Launch plan.csv"), "theirs");
    copy = { id: "c", board: "b", workspace: ws, frame: null, kind: "table", ref: out.now.ref, title: "Launch plan 2", at: 1, stamp: "", lines: made.lines, table: made.table };
    const look = await way.look(copy.ref, ws);
    assert.equal(look.is, "read", JSON.stringify(look));
    assert.equal(look.now.text, made.text);
    assert.deepEqual(way.beside(copy, look.now, read, () => 0).step.changes, []);
  });

  // More rows than Files shows of a CSV, another separator, another order, a column of their own, and no line break at the end.
  const many = Array.from({ length: 300 }, (_, i) => `Ann;Extra ${i};${i};Later`).join("\n");
  const THEIRS = `Owner;Note;Price;Group\nBen;Call the caterer;1 200,50;Launch plan\n;On its own;;\nCy;Book the big venue;;Launch plan\nAnn;"'=1+1, ""quoted""";"a ""b""";Launch plan\n${many}`;
  await check("a spreadsheet saves it another way and the board changes: one step brings them together, and the rest of the file stays", async () => {
    writeFileSync(onDisk(copy.ref), THEIRS);
    doc.set("a:2", { ...doc.get("a:2"), text: "Call the caterer\nask about nuts\nOwner: Ben" });
    const { now } = await way.look(copy.ref, ws), { l, read } = board(copy.lines), beside = way.beside(copy, now, read, () => 0), picks = c.firstPicks(beside.step);
    assert.equal(c.changeCount(beside.step), 302);
    const edited = beside.edit(picks, read.items), wrote = await way.change(now, edited.text, ws);
    assert.equal(wrote.is, "written", JSON.stringify(wrote));
    assert.equal(disk(copy.ref), THEIRS.replace("Call the caterer", "\"Call the caterer\nask about nuts\""));
    const out = c.boardOps({ doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: () => null, scope: null, edits: c.boardEdits(beside.step, picks), nextId: () => `n:${++n}`, over: beside.over });
    const was = doc;
    doc = new Map(c.transact(doc, out.ops).doc);
    assert.equal(doc.get("a:1").text, "Book the big venue\nOwner: Cy");
    assert.equal([...doc.values()].filter((s) => /^Extra \d+\nOwner: Ann$/.test(s.text)).length, 300);
    const next = { ...copy, lines: beside.after(picks, out.made), table: edited.table }, again = await way.look(copy.ref, ws);
    assert.equal(again.now.stamp, wrote.now.stamp);
    assert.deepEqual(way.beside(next, again.now, board(next.lines).read, () => 0).step.changes, []);
    // And back, under the same guard.
    assert.equal(await wrote.undo(), true);
    assert.equal(disk(copy.ref), THEIRS);
    assert.equal(await wrote.undo(), false);
    doc = was;
  });

  await check("a file someone saved since is not written over, and not taken back either", async () => {
    const { now } = await way.look(copy.ref, ws), mine = await way.change(now, `${now.text}\nMine;x;;`, ws);
    assert.equal(mine.is, "written");
    writeFileSync(onDisk(copy.ref), THEIRS);
    assert.deepEqual(await way.change(mine.now, "gone", ws), { is: "changed" });
    assert.equal(await mine.undo(), false);
    assert.equal(disk(copy.ref), THEIRS);
  });

  await check("reading it leaves no trace in Files' Recent", async () => {
    const names = async () => (await call("files.widget.recent.v1", {}, host.shellToken)).items.map((i) => i.id), recent = await names();
    // Writing it does, as any write.
    await way.make("Quiet", "Note\r\nx\r\n", ws);
    await way.look("Quiet.csv", ws);
    assert.deepEqual([await names(), recent], [["Launch plan 2.csv"], ["Launch plan 2.csv"]]);
  });

  await check("too large, not text, renamed and deleted are told apart, and another workspace is refused", async () => {
    writeFileSync(onDisk("Big.csv"), `Note\n${"x".repeat(950_000)}`);
    writeFileSync(onDisk("Old.csv"), Buffer.from([0x4e, 0x6f, 0x74, 0x65, 0x0a, 0xe9, 0x0a]));
    const big = await way.look("Big.csv", ws), old = await way.look("Old.csv", ws);
    assert.deepEqual([big.is, old.is], ["closed", "closed"], JSON.stringify([big, old]));
    assert.match(old.why, /CSV UTF-8/);
    renameSync(onDisk(copy.ref), onDisk("Renamed.csv"));
    assert.deepEqual(await way.look(copy.ref, ws), { is: "gone", trash: false });
    assert.equal((await way.look("Renamed.csv", "local:elsewhere")).is, "unknown");
    assert.equal((await way.make("Elsewhere", "Note\r\n", "local:elsewhere")).is, "failed");
    assert.equal(existsSync(onDisk("Elsewhere.csv")), false);
  });

  await check("it opens in Tables", async () => {
    const opened = [];
    Object.assign(globalThis.__mini, { ui: { openView: (o) => opened.push(o) }, intents: { send: async (o) => opened.push(o) } });
    assert.equal(await way.open("Renamed.csv"), null);
    assert.deepEqual(opened, [{ app: "dev.mini.tables", view: "main", slot: "pane", params: { path: "Renamed.csv" } }]);
  });
  assert.deepEqual(pending, []);
} finally { await close(); }
done([]);
