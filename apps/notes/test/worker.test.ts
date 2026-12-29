import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import manifest from "../manifest.json";
import worker, { OWN_NOTE } from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("manifest and worker agree", () => {
  it("implements every worker action and nothing undeclared", () => {
    const declared = manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort();
    // Mini itself asks for the data an app shares, so that one is not an action (docs/CONTRACT.md, "sharedData").
    expect(manifest.sharedData.length).toBeGreaterThan(0);
    expect(Object.keys(worker).sort()).toEqual([...declared, OFFER_CALL].sort());
  });
  it("declares its capabilities and the right side effects", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["shell.views", "model", "storage.kv", "device.microphone", "storage.docs", "shell.sidebar", "collab.messages", "actions.invoke"]);
    // The microphone: only while the person records into a note (recordings.ui.test.tsx).
    // The team's messages: only to tell a teammate named in a comment (comment-notices.ui.test.tsx).
    // Other apps' actions: the three `kept.items` reads (developer/kept-items.md), and, by exact id, running a recipe or
    // notebook note in its engine app, which only the view's Run and Stop buttons call (runs.worker.test.ts), adding a note's to-dos to Board (boardSend.test.ts), publishing a note as a page (orgPage.test.ts),
    // keeping and reading a note's pictures with Files (pictures.ui.test.tsx), asking Reader how the PDFs of a note are cited (references.test.ts), asking which Board tasks a note is on (onTasks.ui.test.tsx), which Canvas boards (onBoards.ui.test.tsx), whether Terminal takes its commands (stepsThis.ui.test.tsx), and how code kept in it reads now (codeCards.ui.test.tsx).
    expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: ["*.kept.list.v1", "*.kept.about.v1", "*.kept.item.v1", "reader.cite.details.v1", "reader.passages.find.v1", "agent.report.facts.v1", "browser.tabs.sources.v1", "articles.copies.list.v1", "articles.copies.keep.v1", "articles.copies.check.v1",
      "recipes.note.run.v1", "recipes.note.stop.v1", "recipes.note.runs.v1", "moldable.notebook.run.v1", "moldable.notebook.stop.v1", "moldable.notebook.runs.v1",
      "recipes.note.schedule.v1", "teamboard.tasks.list.v1", "teamboard.project.people.v1", "teamboard.fields.list.v1", "teamboard.task.create.v1", "teamboard.task.update.v1", "portal.page.publish.v1", "portal.page.takeDown.v1", "files.picture.keep.v1", "files.picture.read.v1", "files.recording.keep.v1", "files.recording.read.v1", "teamboard.work.tasks.v1", "canvas.copies.where.v1", "terminal.steps.ready.v1", "editor.code.look.v1"] });
    expect((manifest as { consumes?: unknown }).consumes).toEqual([{ id: "kept.items", range: "^1.0.0", optional: true }, { id: "work.glance.creative", range: "^1.0.0", optional: true }]);
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(se).toEqual({ "notes.record.mentions.v1": "none", "notes.page.links.v1": "none", "notes.show.v1": "local", "notes.create.v1": "local", "notes.day.add.v1": "local", "notes.days.list.v1": "none", "notes.widget.journal.v1": "none", "notes.list.v1": "none", "notes.search.v1": "none", "notes.get.v1": "none", "notes.todos.dated.v1": "none", "notes.todos.ticked.v1": "none", "notes.todo.set.v1": "local", "notes.todo.add.v1": "local", "notes.todo.reword.v1": "local", "notes.todo.remove.v1": "local", "notes.widget.todos.v1": "none", "notes.widget.todoNotes.v1": "none", "notes.widget.one.v1": "none", "notes.widget.notes.v1": "none", "notes.line.add.v1": "local", "notes.meeting.team.v1": "none", "notes.meeting.find.v1": "none", "notes.meeting.start.v1": "local", "notes.todos.open.v1": "none", "notes.todos.about.v1": "none", "notes.append.v1": "local", "notes.append.undo.v1": "local", "notes.copy.v1": "local", "notes.unchanged.v1": "none", "notes.beside.find.v1": "none", "notes.beside.add.v1": "local", "notes.beside.undo.v1": "local", "notes.backup.v1": "none", "notes.update.v1": "local", "notes.delete.v1": "destructive", "notes.restore.v1": "local", "notes.trash.list.v1": "none", "notes.widget.pinned.v1": "none", "notes.widget.recent.v1": "none", "notes.revisions.list.v1": "none", "notes.revisions.restore.v1": "local", "notes.new.v1": "local", "notes.search.open.v1": "none", "notes.launcher.search.v1": "none", "notes.about.v1": "none", "notes.export.v1": "none", "notes.import.v1": "local", "notes.import.check.v1": "none", "notes.import.add.v1": "local", "notes.import.undo.v1": "destructive", "notes.highlights.check.v1": "none", "notes.highlights.add.v1": "local", "notes.export.all.v1": "none", "notes.meeting.add.v1": "local", "notes.meeting.undo.v1": "local", "notes.board.source.v1": "none", "notes.linked.items.v1": "none", "notes.move.give.v1": "none", "notes.move.take.v1": "local", "notes.move.leave.v1": "local", "notes.move.back.v1": "local", "notes.move.untake.v1": "local" });
  });
});

describe("notes worker actions", () => {
  it("says that a note made while a team's place is open is the person's own", async () => {
    const { ctx } = fakeCtx();
    expect(await worker["notes.create.v1"]({ text: "Mine" }, ctx)).not.toHaveProperty("message");
    ctx.context = { account: "acct_1", workspace: "ws_1", org: "org_1" } as never;
    expect(await worker["notes.create.v1"]({ text: "Mine too" }, ctx)).toMatchObject({ message: OWN_NOTE });
  });
  it("create → list → search → update → delete", async () => {
    const { ctx, store } = fakeCtx();
    const a = await worker["notes.create.v1"]({ text: "Groceries\nmilk and eggs" }, ctx);
    const b = await worker["notes.create.v1"]({ text: "Trip plan\nflights", pinned: true }, ctx);
    expect(a.id).toMatch(/^n_/);
    // A note made by another app's send can be opened from the notice (manifest `intents[].result`, CONTRACT § 3.8): the id is where it says.
    expect(manifest.intents.find((i) => i.intent === "create.note")).toMatchObject({ result: { view: "main", params: { noteId: "$.id", made: "app" } } });
    expect(a.note).toMatchObject({ title: "Groceries", pinned: false });
    expect([...store.keys()].sort()).toEqual([`note:${a.id}`, `note:${b.id}`].sort());

    const list = await worker["notes.list.v1"](undefined, ctx);
    expect(list.notes.map((n) => n.id)).toEqual([b.id, a.id]); // pinned first
    expect((await worker["notes.list.v1"]({ pinned: true }, ctx)).notes.map((n) => n.id)).toEqual([b.id]);
    expect((await worker["notes.list.v1"]({ limit: 1 }, ctx)).notes).toHaveLength(1);

    const found = await worker["notes.search.v1"]({ query: "milk" }, ctx);
    expect(found.notes).toHaveLength(1);
    expect(found.notes[0]).toMatchObject({ id: a.id, title: "Groceries" });
    expect(found.notes[0].snippet).toContain("milk");

    const upd = await worker["notes.update.v1"]({ id: a.id, text: "Groceries\nmilk, eggs, tea", pinned: true }, ctx);
    expect(upd.note).toMatchObject({ pinned: true });
    expect(upd.note.text).toContain("tea");
    expect(upd.note.updatedAt).toBeGreaterThanOrEqual(a.note.updatedAt);

    expect(await worker["notes.delete.v1"]({ id: a.id }, ctx)).toEqual({ deleted: true, undo: { action: "notes.restore.v1", input: { id: a.id, expectedTrashedAt: expect.any(Number) }, title: "Take “Groceries” out of Trash" } });
    expect(await worker["notes.delete.v1"]({ id: a.id }, ctx)).toEqual({ deleted: false });
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.id)).toEqual([b.id]);
  });

  it("a note in Trash is told from one that is gone by a code", async () => {
    const { ctx } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Packing" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    for (const act of ["notes.copy.v1", "notes.get.v1", "notes.export.v1", "notes.append.v1"] as const) await expect(worker[act]({ id, text: "x" } as never, ctx)).rejects.toMatchObject({ code: "conflict", detail: { reason: "in_trash" } });
  });

  it("rejects bad input with readable errors and never touches storage", async () => {
    const { ctx, calls } = fakeCtx();
    await expect(worker["notes.create.v1"]({ text: 5 as any }, ctx)).rejects.toThrow('"text" must be a string');
    await expect(worker["notes.create.v1"]({ text: "x".repeat(200_001) }, ctx)).rejects.toThrow(/too long/);
    await expect(worker["notes.update.v1"]({ id: "bad id" }, ctx)).rejects.toThrow(/"id"/);
    await expect(worker["notes.update.v1"]({ id: "n_missing" }, ctx)).rejects.toThrow(/No note with id n_missing/);
    await expect(worker["notes.copy.v1"]({ id: "n_missing" }, ctx)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["notes.search.v1"]({ query: 1 as any }, ctx)).rejects.toThrow(/"query"/);
    expect(calls.filter((c) => c.op === "set")).toHaveLength(0);
  });

  it("an update that changes nothing does not rewrite the note or bump updatedAt", async () => {
    const { ctx, calls } = fakeCtx();
    const { id, note } = await worker["notes.create.v1"]({ text: "same" }, ctx);
    const sets = calls.filter((c) => c.op === "set").length;
    const r = await worker["notes.update.v1"]({ id, text: "same" }, ctx);
    expect(r.note.updatedAt).toBe(note.updatedAt);
    expect(calls.filter((c) => c.op === "set")).toHaveLength(sets);
  });

  it("honours the sort setting", async () => {
    const { ctx } = fakeCtx({ sort: "title" });
    await worker["notes.create.v1"]({ text: "Zed" }, ctx);
    await worker["notes.create.v1"]({ text: "Alpha" }, ctx);
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.title)).toEqual(["Alpha", "Zed"]);
  });
});
