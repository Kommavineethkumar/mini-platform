// Canvas's side of "Boards as notes, tables and files" (Labs, `labsOutAndBack`) against the real Notes in the real host, with no browser:
// Canvas's own modules (notesLink.ts, copyNote.ts, copyBoard.ts, inStep.ts) run here with Canvas's app token, so what Notes answers, refuses
// and offers to take back is what a person meets. The screen itself is canvas-copies.e2e.mjs.
//
//   node tools/pack-apps.mjs --apps canvas,notes   (after building both)
//   node tools/e2e/canvas-copies.api.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { box, canvasOnHost } from "./canvas-copies.lib.mjs";
import { check, done } from "./lib.mjs";

const NOTES = "dev.mini.notes";
const { host, ws, call, pending, close, c } = await canvasOnHost("canvas-copies.api.e2e.mjs", `export * from "./src/notesLink.ts"; export * from "./src/copyNote.ts"; export { readBoardWords, boardOps, holdsBesides } from "./src/copyBoard.ts"; export * from "./src/inStep.ts"; export { Layout } from "./src/spatial.ts"; export { transact } from "./src/model.ts";`);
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
  assert.deepEqual(pending, []);
} finally { await close(); }
done([]);
