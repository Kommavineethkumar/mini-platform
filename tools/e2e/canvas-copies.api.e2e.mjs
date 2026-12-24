// Canvas's side of "Boards as notes, tables and files" (Labs, `labsOutAndBack`) against the real Notes in the real host, with no browser:
// Canvas's own modules (notesLink.ts, copyNote.ts, copyBoard.ts, inStep.ts) run here with Canvas's app token, so what Notes answers, refuses
// and offers to take back is what a person meets. The screen itself is canvas-copies.e2e.mjs.
//
//   node tools/pack-apps.mjs --apps canvas,notes,tables   (after building both)
//   node tools/e2e/canvas-copies.api.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { box, canvasOnHost } from "./canvas-copies.lib.mjs";
import { check, done } from "./lib.mjs";

const NOTES = "dev.mini.notes";
const { host, ws, call, pending, close, http, token, c } = await canvasOnHost("canvas-copies.api.e2e.mjs", `export * from "./src/notesLink.ts"; export * from "./src/copyNote.ts"; export { readBoardWords, boardOps, holdsBesides } from "./src/copyBoard.ts"; export * from "./src/inStep.ts"; export { Layout } from "./src/spatial.ts"; export { transact } from "./src/model.ts"; export { COPIES_KEY, keepCopy } from "./src/copies.ts";`);
try {
  let doc = new Map(Object.entries({ "f:1": box("frame", 0, 0, "Launch plan"), "a:1": box("sticky", 24, 32, "Book the venue", "f:1", 1), "a:2": box("sticky", 248, 32, "Call the caterer", "f:1", 2), "a:3": box("sticky", 24, 200, "Print the badges", "f:1", 3) }));
  const board = (was) => { const l = new c.Layout(doc); return { l, read: c.readBoardWords({ doc, tree: l.tree, bounds: (id) => l.bounds(id), sourceOf: () => null, frameName: () => "Frame 1" }, "f:1", was) }; };
  let n = 0, base, noteId;

  await check("without Notes nothing is made, and it says why", async () => {
    const out = await c.makeNote("# A\n", ws);
    assert.deepEqual(out, { is: "failed", why: "Notes is not installed here. Install it from the Library, then try again." });
  });

  await host.install(NOTES);
  await check("Canvas makes a note at once, with no question asked, and reads it back as it was written", async () => {
    const { read } = board(), made = c.writeNote(read.title, read.groups, "f:1"), out = await c.makeNote(made.text, ws);
    assert.equal(out.is, "written", JSON.stringify(out));
    assert.deepEqual(pending, []);
    assert.equal(out.note.title, "Launch plan");
    base = made.lines; noteId = out.note.id;
    const look = await c.lookAtNote(noteId, ws);
    assert.equal(look.is, "read");
    assert.equal(look.note.text, made.text);
  });

  const compare = (note) => { const { l, read } = board(base), parsed = c.readNote(note.text, { title: "Launch plan" }); return { l, read, parsed, step: c.compare({ base, board: read.lines, other: c.noteSide(parsed), top: "f:1", same: c.sameInNote }) }; };
  await check("both sides change, one step brings them together, and a second look finds nothing", async () => {
    await call("notes.update.v1", { id: noteId, text: "# Launch plan\n\nKept by hand.\n\n- [x] Book the big venue\n- Call the caterer\n- Print the badges\n- Hire a band\n\n```\nleave me alone\n```\n" }, host.shellToken);
    doc.set("a:3", { ...doc.get("a:3"), text: "Print the name badges" });
    const { note } = await c.lookAtNote(noteId, ws), now = compare(note), picks = c.firstPicks(now.step);
    assert.equal(now.step.changes.filter((x) => !x.quiet).length, 4);
    const text = c.editNote(now.parsed, c.otherEdits(now.step, picks), (id) => now.read.items.get(id) ?? null), wrote = await c.changeNote(note, text, ws);
    assert.equal(wrote.is, "written", JSON.stringify(wrote));
    assert.equal(wrote.note.text, note.text.replace("Print the badges", "Print the name badges"));
    const out = c.boardOps({ doc, tree: now.l.tree, bounds: (id) => now.l.bounds(id), sourceOf: () => null, scope: "f:1", edits: c.boardEdits(now.step, picks), nextId: () => `n:${++n}` });
    doc = new Map(c.transact(doc, out.ops).doc);
    base = c.nextBase(now.step, picks, out.made);
    assert.deepEqual([...doc.values()].map((s) => s.text).sort(), ["Book the big venue", "Call the caterer", "Hire a band", "Kept by hand.", "Launch plan", "Print the name badges"]);
    assert.equal(compare(wrote.note).step.changes.filter((x) => !x.quiet).length, 0);
    // And back, the way Notes itself offers, which is refused once somebody wrote in the note.
    assert.equal(await c.undoNote(wrote.note, note, wrote.undo, ws), true);
    assert.equal((await c.lookAtNote(noteId, ws)).note.text, note.text);
  });

  await check("a note someone wrote in since is not written over, and not taken back either", async () => {
    const { note } = await c.lookAtNote(noteId, ws);
    const mine = await c.changeNote(note, `${note.text}- Mine\n`, ws);
    assert.equal(mine.is, "written");
    await call("notes.update.v1", { id: noteId, text: `${note.text}- Theirs\n` }, host.shellToken);
    assert.deepEqual(await c.changeNote(mine.note, "# Gone\n", ws), { is: "changed" });
    assert.equal(await c.undoNote(mine.note, note, mine.undo, ws), false);
    assert.equal((await c.lookAtNote(noteId, ws)).note.text, `${note.text}- Theirs\n`);
  });

  await check("another workspace is refused; Trash and a deleted note are told apart", async () => {
    assert.equal((await c.lookAtNote(noteId, "local:elsewhere")).is, "unknown");
    await call("notes.delete.v1", { id: noteId }, host.shellToken);
    assert.deepEqual(await c.lookAtNote(noteId, ws), { is: "gone", trash: true });
    await call("notes.delete.v1", { id: noteId, permanent: true }, host.shellToken);
    assert.deepEqual(await c.lookAtNote(noteId, ws), { is: "gone", trash: false });
  });

  await check("Notes learns which board its note is on, Tables that of its table, and every other caller is refused by Canvas's worker", async () => {
    await host.install("dev.mini.tables");
    const kv = async (key, value) => { const r = await http("POST", "/api/v1/cap/storage.kv/set", { key, value }, token); assert.equal(r.status, 200, JSON.stringify(r)); };
    const as = async (app) => (await http("POST", `/api/v1/apps/${app}/token`, {})).data.token, notes = await as(NOTES), tables = await as("dev.mini.tables");
    const where = (kind, ref, who) => call("canvas.copies.where.v1", { kind, ref }, who), refused = { code: "forbidden" };
    const copy = (kind, ref) => ({ id: `c_${kind}`, board: `p:${ws}|`, boardTitle: "Hack week", workspace: ws, frame: "f:1", kind, ref, title: "Launch plan", at: 5, stamp: "1", lines: [] });
    await kv("collab/v1/p/canvas/e/f:1", { value: { kind: "frame", text: "Launch plan" }, seq: 1, by: "me", at: 1 });
    await kv(c.COPIES_KEY, c.keepCopy(c.keepCopy([], copy("note", "n_1")).copies, copy("table", "Plan.csv")));
    // The switch is off until the person turns it on, and says nothing of the board until then.
    assert.deepEqual(await where("note", "n_1", notes), { on: false, boards: [] });
    const set = await http("PUT", "/api/v1/apps/dev.mini.canvas/settings", { labsOutAndBack: true });
    assert.equal(set.status, 200, JSON.stringify(set));
    const plan = { on: true, boards: [{ title: "Hack week", frame: "Launch plan", back: { go: "f:1", ws } }] };
    assert.deepEqual(await where("note", "n_1", notes), plan);
    assert.deepEqual(await where("table", "Plan.csv", tables), plan);
    assert.deepEqual(await where("note", "n_1", host.shellToken), plan);
    assert.deepEqual(await where("note", "n_2", notes), { on: true, boards: [] });
    await assert.rejects(where("note", "n_1", tables), refused);
    await assert.rejects(where("table", "Plan.csv", notes), refused);
  });
  await check("Tables may open Canvas with the intent, and with nothing but that", async () => {
    const list = await http("GET", "/api/v1/intents?intent=canvas.open&from=dev.mini.tables&context=current");
    assert.deepEqual((list.data.handlers ?? list.data).map((h) => [h.appId, h.kind]), [["dev.mini.canvas", "view"]], JSON.stringify(list));
    await assert.rejects(call("notes.list.v1", {}, (await http("POST", "/api/v1/apps/dev.mini.tables/token", {})).data.token), { code: "forbidden" });
  });
  assert.deepEqual(pending, []);
} finally { await close(); }
done([]);
