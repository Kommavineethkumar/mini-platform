// "What this run did" and "Undo this run" (src/runHints.ts, runDid.ts, runUndo.ts): what a run keeps of its steps' ways back,
// what is said about them, and `recipes.run.undo.v1`, which runs them for the person only.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { KEY, type RunRecord, type StepResult } from "../src/core";
import { canUndo, didLine, didOf, readLine, undoBack, undoPlan, undoStays, undoneText, withUndone } from "../src/runDid";
import { RUN_HINTS_MAX, RUN_UNDO, UNDO_INPUT_MAX, lettingGo, madeOf, undoHintOf, withHints } from "../src/runHints";
import { NEEDS_YES, ONLY_YOU, undoTarget } from "../src/runUndo";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local", title: "Create a note" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "destructive", title: "Delete a note" },
  { id: "notes.list.v1", appId: "dev.mini.notes", sideEffect: "none", title: "List notes" },
  { id: "files.write.v1", appId: "dev.mini.files", sideEffect: "local", title: "Write a workspace file" },
  { id: "files.checkpoint.restore.v1", appId: "dev.mini.files", sideEffect: "local", title: "Restore file checkpoint" },
  { id: "files.bookmark.add.v1", appId: "dev.mini.files", sideEffect: "local", title: "Bookmark a folder" },
  { id: "files.bookmark.remove.v1", appId: "dev.mini.files", sideEffect: "local", title: "Remove a bookmark" },
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", sideEffect: "external", title: "Create a team board task" },
];
const NOW = Date.now();
const noteOut = { id: "n_1", note: { id: "n_1", title: "Standup", text: "# Standup\nHi" }, undo: { action: "notes.delete.v1", input: { id: "n_1", expectedUpdatedAt: 5 }, title: "Move “Standup” to Trash" } };
const fileOut = { path: "log/today.md", bytes: 3, undo: { action: "files.checkpoint.restore.v1", input: { id: "cp_1", review: { path: "log/today.md", currentHash: "abc" } }, title: "Put “today.md” back as it was before the write" } };
const markOut = { bookmarks: ["log"], undo: { action: "files.bookmark.remove.v1", input: { path: "log" }, title: "Remove the bookmark on “log”" } };
const taskOut = { task: { id: "t_1", title: "Fix login" } };
const ANSWERS: Record<string, unknown> = { "notes.list.v1": { notes: [] }, "notes.create.v1": noteOut, "files.write.v1": fileOut, "files.bookmark.add.v1": markOut, "teamboard.task.create.v1": taskOut };
const step = (action: string, output: unknown, o: Partial<StepResult> = {}): StepResult => ({ action, status: "ok", output, ms: 1, ...o });
const record = (steps: StepResult[], o: Partial<RunRecord> = {}): RunRecord => ({ id: "run_1", recipeId: "r", at: NOW - 1000, durationMs: 1, via: "manual", status: "ok", summary: "", steps, ...o });
const kept = (steps: StepResult[], actions = ACTIONS) => withHints(record(steps), async () => actions as never);
const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };

describe("what a run keeps", () => {
  it("keeps a step's way back and what it made, whole, though the answer itself is cut", async () => {
    const long = { ...noteOut, note: { ...noteOut.note, text: "x".repeat(9000) } };
    const f = fakeCtx({ actor: PERSON, actions: ACTIONS, invoke: () => long });
    await worker["recipes.save.v1"]({ recipe: { id: "r", title: "R", mode: "full", steps: [{ action: "notes.create.v1" }], actions: ["notes.*"] } as never }, f.ctx);
    const out = await worker["recipes.run.v1"]({ id: "r" }, f.ctx);
    expect(out.steps[0]?.undo).toEqual(noteOut.undo);
    const s = must((f.store.get(KEY.recent) as RunRecord[])[0]?.steps[0]);
    expect(String(s.output)).toHaveLength(2001);
    expect(s.undo).toEqual(noteOut.undo);
    expect(s.made).toEqual({ name: "Standup", open: { app: "dev.mini.notes", params: { noteId: "n_1" } } });
  });

  it("drops a hint that is malformed, too large, secret-looking, another app's or Recipes' own undo", () => {
    const hint = (undo: unknown) => undoHintOf("notes.create.v1", { undo });
    expect(hint({ action: "notes.delete.v1" })).toEqual({ action: "notes.delete.v1", input: {} });
    for (const bad of [
      null, "notes.delete.v1", { action: 3 }, { action: "notes delete" }, { action: "notes.delete.v1", input: [1] },
      { action: "notes.delete.v1", input: { text: "x".repeat(UNDO_INPUT_MAX) } },
      { action: "notes.delete.v1", input: { apiKey: "abc" } }, { action: "notes.delete.v1", input: { text: "4111 1111 1111 1111" } },
      { action: "notes.delete.v1", input: { text: "use sk-abcdefghijklmnopqrstuvwx" } }, { action: "notes.delete.v1", input: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } },
      { action: "files.trash.v1", input: { path: "a" } },
    ]) expect(hint(bad), JSON.stringify(bad)?.slice(0, 80)).toBeUndefined();
    expect(undoHintOf("recipes.run.v1", { undo: { action: RUN_UNDO, input: { runId: "x" } } })).toBeUndefined();
    expect(hint({ action: "notes.delete.v1", title: `Move\n“${"x".repeat(200)}` })?.title).toMatch(/^Move “x+…$/);
  });

  it("goes by the host's list: another app's action under the same name, one that sends out, or one that is gone is dropped", async () => {
    const undoOf = async (actions: unknown) => (await kept([step("notes.create.v1", noteOut)], actions as never)).steps[0]?.undo;
    expect(await undoOf(ACTIONS)).toBeTruthy();
    expect(await undoOf(ACTIONS.map((a) => (a.id === "notes.delete.v1" ? { ...a, appId: "com.other.notes" } : a)))).toBeUndefined();
    expect(await undoOf(ACTIONS.map((a) => (a.id === "notes.delete.v1" ? { ...a, sideEffect: "external" } : a)))).toBeUndefined();
    expect(await undoOf(ACTIONS.filter((a) => a.id !== "notes.delete.v1"))).toBeUndefined();
  });

  it("keeps a bounded amount for a run, the newest first, and lets go of the ones past 30 days", async () => {
    const big = (i: number) => step("notes.create.v1", { undo: { action: "notes.delete.v1", input: { id: `n${i}`, text: "x".repeat(6000) } } });
    const r = await kept([big(0), big(1), big(2)]);
    expect(r.steps.map((s) => !!s.undo)).toEqual([false, true, true]);
    expect(JSON.stringify(r.steps.map((s) => s.undo)).length).toBeLessThan(RUN_HINTS_MAX);
    const old = { ...r, at: NOW - 31 * 86_400_000 };
    expect(lettingGo([r, old], NOW).map((x) => x.steps.some((s) => s.undo))).toEqual([true, false]);
  });

  it("asks the host nothing when no step gave a way back, and still names what was made", async () => {
    let asked = 0;
    const r = await withHints(record([step("teamboard.task.create.v1", taskOut), step("notes.list.v1", { notes: [], undo: noteOut.undo })]), async () => { asked++; return []; });
    expect(asked).toBe(0);
    expect(r.steps[0]?.made).toEqual({ name: "Fix login", open: { app: "dev.mini.teamboard", params: { task: "t_1" } } });
    expect(r.steps[1]?.undo).toBeUndefined();
  });

  it("opens only a path inside the workspace, and names a change that only says it was done from its way back", () => {
    expect(madeOf("files.write.v1", { path: "a/b.md" })).toEqual({ name: "a/b.md", open: { app: "dev.mini.files", params: { path: "a/b.md" } } });
    for (const path of ["/etc/passwd", "../x", "a/../../x", "~/x"]) expect(madeOf("files.write.v1", { path })?.open).toBeUndefined();
    expect(madeOf("notes.delete.v1", { deleted: true }, { action: "notes.restore.v1", input: {}, title: "Take “Standup” out of Trash" })).toEqual({ name: "Standup" });
    expect(madeOf("focus.session.pause.v1", { ok: true })).toBeUndefined();
  });
});

describe("what is said about it", () => {
  const all = () => kept([step("notes.list.v1", { notes: [] }), step("notes.create.v1", noteOut, { label: "Save a note" }), step("teamboard.task.create.v1", taskOut), step("files.write.v1", fileOut)]);

  it("lists what changed by name, folds what only read, and says exactly what an undo will do", async () => {
    const run = await all();
    const did = must(didOf(run, ACTIONS as never, NOW));
    expect(did.changed.map((c) => [c.label, c.name, c.open?.app])).toEqual([["Save a note", "Standup", "dev.mini.notes"], ["Create a team board task", "Fix login", "dev.mini.teamboard"], ["Write a workspace file", "log/today.md", "dev.mini.files"]]);
    expect(readLine(did)).toBe("Read 1 thing");
    expect(didLine(did)).toBe("Changed 3 things");
    expect(canUndo(did).map((c) => [c.step, !!c.deletes])).toEqual([[3, false], [1, true]]);
    expect(undoPlan(did)).toBe("Puts “today.md” back as it was before the write. Moves “Standup” to Trash. A note or file edited since the run is left as it is. “Fix login” stays: your team may have seen it.");
    expect(didOf(run, [], NOW)).toBeNull();
    expect(canUndo(must(didOf({ ...run, at: NOW - 31 * 86_400_000 }, ACTIONS as never, NOW)))).toEqual([]);
  });

  it("says several that stay together, and that the agent's part stays", async () => {
    const run = { ...(await kept([step("files.write.v1", fileOut), step("teamboard.task.create.v1", taskOut), step("teamboard.task.create.v1", { task: { id: "t_2", title: "Fix logout" } })])), text: "Done." };
    expect(undoPlan(must(didOf(run, ACTIONS as never, NOW)))).toBe("Puts “today.md” back as it was before the write. A file edited since the run is left as it is. “Fix login” and “Fix logout” stay: your team may have seen them. What Mini’s agent did after these steps stays too.");
  });

  it("says why a command, a mail and an old run stay as they are", async () => {
    const listed = [...ACTIONS, { id: "terminal.run.v1", appId: "dev.mini.terminal", title: "Run a command", sideEffect: "destructive" }, { id: "mail.send.v1", appId: "com.other.mail", title: "Send a mail", sideEffect: "external" }];
    const run = await kept([step("terminal.run.v1", { exitCode: 0 }, { label: "Build" }), step("terminal.run.v1", { exitCode: 0 }, { label: "Test" }), step("mail.send.v1", { sent: true }, { label: "Send it" })], listed as never);
    const did = must(didOf(run, listed as never, NOW));
    expect(canUndo(did)).toEqual([]);
    expect(undoBack(did)).toBe("");
    expect(undoStays(did)).toBe("“Build” and “Test” stay: the commands have already run. “Send it” stays: it reached something outside Mini.");
    const old = must(didOf({ ...(await kept([step("notes.create.v1", noteOut)])), at: NOW - 31 * 86_400_000 }, ACTIONS as never, NOW));
    expect(undoStays(old)).toBe("“Standup” stays: it ran more than 30 days ago.");
  });

  it("marks what was undone, forgets its way back, and never offers what can't be undone again", async () => {
    const run = withUndone(await all(), [3], [{ step: 1, why: "That note changed since, so it was left as it is.", final: true }], NOW);
    expect(run.steps[3]?.undo).toBeUndefined();
    const did = must(didOf(run, ACTIONS as never, NOW));
    expect(didLine(did)).toBe("Changed 3 things, 1 undone");
    expect(did.changed.map((c) => [!!c.undone, c.left, !!c.open])).toEqual([[false, "That note changed since, so it was left as it is.", true], [false, undefined, true], [true, undefined, false]]);
    expect(canUndo(did)).toEqual([]);
    const more = withUndone(run, [1], [], NOW + 1);
    expect(more.undone).toEqual({ at: NOW + 1, steps: [1, 3] });
    expect(undoneText(run, [3], run.undone?.left ?? [])).toBe("Undone: Write (Files) (“log/today.md”). “Standup” was not undone. That note changed since, so it was left as it is.");
  });
});

describe("recipes.run.undo.v1", () => {
  const RECIPE = { id: "r", title: "Evening", mode: "full", actions: ["notes.*", "files.*", "teamboard.*"], steps: ["notes.list.v1", "notes.create.v1", "files.write.v1", "teamboard.task.create.v1", "files.bookmark.add.v1"].map((action) => ({ action })) };
  async function ran(back: FakeOpts["invoke"] = () => ({ ok: true }), o: FakeOpts = {}) {
    const f = fakeCtx({ actor: PERSON, actions: ACTIONS, ...o, invoke: (a, input) => ANSWERS[a] ?? back?.(a, input) });
    await worker["recipes.save.v1"]({ recipe: RECIPE as never }, f.ctx);
    const run = await worker["recipes.run.v1"]({ id: "r" }, f.ctx);
    f.invoked.length = 0;
    const undo = (more: object = {}) => worker["recipes.run.undo.v1"]({ runId: run.id, recipeId: "r", ...more }, f.ctx);
    const stored = () => must((f.store.get(KEY.recent) as RunRecord[]).find((r) => r.id === run.id));
    return { ...f, run, undo, stored, did: () => f.invoked.map((i) => i.action) };
  }

  it("runs the ways back newest first, with their own input, and marks the run", async () => {
    const f = await ran();
    const r = await f.undo({ confirmed: [1] });
    expect(f.invoked).toEqual([
      { action: "files.bookmark.remove.v1", input: { path: "log" } },
      { action: "files.checkpoint.restore.v1", input: fileOut.undo.input },
      { action: "notes.delete.v1", input: noteOut.undo.input },
    ]);
    expect(r).toMatchObject({ undone: [4, 2, 1], left: [] });
    expect(f.stored().undone).toMatchObject({ steps: [1, 2, 4] });
    expect(f.stored().steps.some((s) => s.undo)).toBe(false);
    expect([...f.store.keys()].some((k) => k.startsWith("undoing-run:"))).toBe(false);
  });

  it("never runs one twice, one after the other or at the same time", async () => {
    const during: unknown[] = [];
    const f = await ran(async () => { during.push(await Promise.resolve().then(() => f.undo({ confirmed: [1] })).catch((e: { code: string }) => e.code)); return {}; });
    await f.undo({ confirmed: [1] });
    expect(during).toEqual(["conflict", "conflict", "conflict"]);
    expect(await f.undo({ confirmed: [1], steps: [1, 2, 4] })).toMatchObject({ undone: [], left: [], text: "This run was already undone." });
    expect(f.did()).toHaveLength(3);
  });

  it("leaves one that deletes until the person said yes to it, and does it on the next press", async () => {
    const f = await ran();
    const r = await f.undo();
    expect(r.undone).toEqual([4, 2]);
    expect(r.left).toEqual([{ step: 1, why: NEEDS_YES }]);
    expect(f.stored().undone?.left).toBeUndefined();
    expect((await f.undo({ confirmed: [1] })).undone).toEqual([1]);
    expect(f.did()).toEqual(["files.bookmark.remove.v1", "files.checkpoint.restore.v1", "notes.delete.v1"]);
  });

  it("goes on past one the app refuses because it changed since, says why, and does not try it again", async () => {
    const f = await ran((a) => { if (a === "files.checkpoint.restore.v1") throw Object.assign(new Error("The file changed since the write."), { code: "conflict" }); return { deleted: true }; });
    const r = await f.undo({ confirmed: [1] });
    expect(r).toMatchObject({ undone: [4, 1], left: [{ step: 2, why: "The file changed since the write.", final: true }] });
    expect(r.text).toContain("“log/today.md” was not undone. The file changed since the write.");
    expect(f.stored().undone?.left).toEqual([{ step: 2, why: "The file changed since the write.", final: true }]);
    expect((await f.undo({ confirmed: [1] })).undone).toEqual([]);
    expect(f.did()).toHaveLength(3);
  });

  it("one that was not allowed, or got no answer, can be tried again; one with nothing left to undo can't", async () => {
    let code = "request_denied";
    const f = await ran((a) => { if (a === "notes.delete.v1") return { deleted: false }; if (a === "files.checkpoint.restore.v1") throw Object.assign(new Error("Error: sk-abcdefghijklmnopqrstuvwx"), { code, detail: { request: "q" } }); return {}; });
    expect((await f.undo({ confirmed: [1] })).left).toEqual([{ step: 2, why: "It was not allowed." }, { step: 1, why: "There was nothing left to undo.", final: true }]);
    code = "timeout";
    expect((await f.undo()).left).toEqual([{ step: 2, why: "Nobody answered when Mini asked about it." }]);
    code = "worker_error";
    expect((await f.undo()).left).toEqual([{ step: 2, why: "(hidden)." }]);
  });

  it("takes back only the steps it is given, and says when one has no way back", async () => {
    const f = await ran();
    const r = await f.undo({ steps: [2, 3] });
    expect(r).toMatchObject({ undone: [2], left: [{ step: 3, why: "There is no way to undo it." }] });
    await expect(f.undo({ steps: ["2"] })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("looks at the host's list again: an app gone since, or an action that sends out now, is never called", async () => {
    const actions = ACTIONS.map((a) => ({ ...a }));
    const f = await ran(undefined, { actions });
    must(actions.find((a) => a.id === "files.checkpoint.restore.v1")).sideEffect = "external";
    actions.splice(actions.findIndex((a) => a.id === "files.bookmark.remove.v1"), 1);
    const r = await f.undo({ confirmed: [1] });
    expect(r.undone).toEqual([1]);
    expect(f.did()).toEqual(["notes.delete.v1"]);
  });

  it("is only for the person: not an agent, another app, a task or a recipe's own step", async () => {
    const f = await ran();
    for (const actor of [{ kind: "agent", runId: "a" }, { kind: "external" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "system" }]) {
      f.ctx.actor = actor as never;
      await expect(f.undo({ confirmed: [1] })).rejects.toMatchObject({ code: "forbidden", message: ONLY_YOU });
    }
    f.ctx.actor = PERSON; f.ctx.task = "run_9";
    await expect(f.undo()).rejects.toMatchObject({ code: "forbidden" });
    delete f.ctx.task;
    await worker["recipes.save.v1"]({ recipe: { id: "sneaky", title: "Sneaky", mode: "full", actions: ["recipes.*"], steps: [{ action: RUN_UNDO, input: { runId: f.run.id, recipeId: "r" } }] } as never }, f.ctx);
    const out = await worker["recipes.run.v1"]({ id: "sneaky" }, f.ctx);
    expect(out.steps[0]).toMatchObject({ status: "skipped", error: ONLY_YOU });
    expect(f.did()).toEqual([]);
    f.ctx.actor = { kind: "app", appId: "dev.mini.recipes" } as never; // Recipes' own view
    expect((await f.undo({ confirmed: [1] })).undone).toHaveLength(3);
  });

  it("refuses a run that is not kept, is another recipe's or is past 30 days, and an unclear place", async () => {
    const f = await ran();
    await expect(f.undo({ runId: "nope" })).rejects.toMatchObject({ code: "not_found" });
    await expect(f.undo({ recipeId: "other" })).rejects.toMatchObject({ code: "not_found" });
    f.store.set(KEY.recent, [{ ...f.stored(), at: NOW - 31 * 86_400_000 }]);
    await expect(f.undo()).rejects.toThrow(/more than 30 days old/);
    expect(() => undoTarget({ runId: "a" })).toThrow(/either/);
    expect(() => undoTarget({ runId: "a", recipeId: "r", routineId: "rt" })).toThrow(/either/);
    expect(f.did()).toEqual([]);
  });

  it("undoes a routine's run in its history, and the message it finishes with opens that run", async () => {
    const f = await ran();
    f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId: "r", label: "Evening", inputs: {}, schedule: { kind: "minutes", every: 5 }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1 });
    f.ctx.actor = { kind: "app", appId: "dev.mini.recipes" } as never;
    const run = await worker["recipes.routine.fire.v1"]({ routineId: "rt" }, f.ctx);
    expect(f.caps.filter((c) => c.capability === "notify").at(-1)?.args).toMatchObject({ action: "See the run", view: { viewId: "main", params: { tab: "routines", routineId: "rt", runId: run.id } } });
    const r = await worker["recipes.run.undo.v1"]({ runId: run.id, routineId: "rt", confirmed: [1] }, f.ctx);
    expect(r.undone).toEqual([4, 2, 1]);
    expect((f.store.get(`${KEY.history}rt`) as RunRecord[])[0]?.undone?.steps).toEqual([1, 2, 4]);
    expect(f.stored().undone).toBeUndefined();
  });

  it("is declared as a change on this device, for the person", () => {
    const a = must(manifest.actions.find((x) => x.id === RUN_UNDO));
    expect(a.sideEffect).toBe("local");
    expect(a.input.required).toEqual(["runId"]);
    expect(a.description).toContain("never for an agent");
  });
});
