// A recipe whose step runs another recipe, as one thing for the person (src/innerRuns.ts): the question of the inner one stops
// both and one answer goes on with both, an undo covers both and does nothing twice, and nothing says Done over a failure.
import { recipeNoteText } from "@mini/sdk/runs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RunOutput, type RunRecord, KEY, validateRecipe } from "../src/core";
import { innerRunsOf, innerToDrop } from "../src/innerRuns";
import { canUndo, didLine, didOf, undoBack, undoPlan, undoStays } from "../src/runDid";
import { mayDo } from "../src/mayDo";
import { leavesBehind } from "../src/needs";
import { practise } from "../src/practice";
import { previewLine } from "../src/previewWords";
import { WAIT_MS } from "../src/question";
import { withInner } from "../src/runsAnother";
import { recipeEntries } from "../src/sidebar";
import { NOT_WAITING } from "../src/waitingRuns";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const VIEW = { kind: "app", appId: "dev.mini.recipes" } as never;
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local", title: "Create a note" },
  { id: "notes.delete.v1", appId: "dev.mini.notes", sideEffect: "destructive", title: "Delete a note" },
  { id: "files.bookmark.add.v1", appId: "dev.mini.files", sideEffect: "local", title: "Bookmark a folder" },
  { id: "files.bookmark.remove.v1", appId: "dev.mini.files", sideEffect: "local", title: "Remove a bookmark" },
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", sideEffect: "external", title: "Create a task" },
  { id: "recipes.run.v1", appId: "dev.mini.recipes", sideEffect: "local", title: "Run a recipe" },
  { id: "recipes.routine.run.v1", appId: "dev.mini.recipes", sideEffect: "local", title: "Run a routine now" },
];
const runs = (id: string, o: object = {}) => ({ action: "recipes.run.v1", label: `Run ${id}`, input: { id }, ...o });
const mark = (path: string, o: object = {}) => ({ action: "files.bookmark.add.v1", label: `Mark ${path}`, input: { path }, ...o });
const asks = (question: string, o: object = {}) => ({ action: "recipes.question.v1", input: { question, kind: "words", ...o } });
const rec = (id: string, steps: object[], o: object = {}) => validateRecipe({ id, title: id.toUpperCase(), prompt: "", mode: "full", actions: ["notes.*", "files.*", "recipes.*", "teamboard.*"], inputs: [], steps, ...o });

type Given = { path?: string };
/** A host where a step that runs a recipe reaches this same worker, as it does in Mini. */
function world(recipes: object[], o: Partial<FakeOpts> & { fails?: (action: string, input: Given) => void } = {}) {
  const did: string[] = [];
  const f = fakeCtx({ cas: true, actor: VIEW, actions: ACTIONS as never, ...o, invoke: async (action, input) => {
    if (action.startsWith("recipes.")) return (worker as unknown as Record<string, (input: unknown, ctx: unknown) => unknown>)[action]?.(input, f.ctx);
    o.fails?.(action, input);
    did.push(`${action.split(".").slice(1, -1).join(".")} ${input.path ?? input.text ?? input.title ?? input.id ?? ""}`.trim());
    if (action === "files.bookmark.add.v1") return { bookmarks: [], undo: { action: "files.bookmark.remove.v1", input: { path: input.path }, title: `Remove the bookmark on “${input.path}”` } };
    if (action === "notes.create.v1") return { id: "n1", note: { id: "n1", title: input.text }, undo: { action: "notes.delete.v1", input: { id: "n1" }, title: `Move “${input.text}” to Trash` } };
    if (action === "teamboard.task.create.v1") return { task: { id: "t1", title: input.title } };
    return { ok: true };
  } });
  for (const r of recipes) f.store.set(KEY.recipe + (r as { id: string }).id, r);
  const run = (id: string, input: object = {}) => worker["recipes.run.v1"]({ id, ...input } as never, f.ctx) as Promise<RunOutput>;
  const answer = (r: RunRecord, o: object) => worker["recipes.run.answer.v1"]({ runId: r.id, step: r.waiting?.step ?? -1, at: r.waiting?.at, ...o } as never, f.ctx) as Promise<RunOutput>;
  const undo = (r: RunRecord, o: object = {}) => worker["recipes.run.undo.v1"]({ runId: r.id, ...(r.routineId ? { routineId: r.routineId } : { recipeId: r.recipeId }), ...o } as never, f.ctx);
  const recent = () => (f.store.get(KEY.recent) ?? []) as RunRecord[];
  const of = (recipeId: string) => recent().find((r) => r.recipeId === recipeId) as RunRecord;
  const didNow = async (r: RunRecord) => { const d = didOf(r, ACTIONS as never, Date.now(), await innerRunsOf([r], async (k) => f.store.get(k))); if (!d) throw new Error("not known"); return d; };
  const waiting = () => [...f.store.keys()].filter((k) => k.startsWith(KEY.waitingRun));
  const toasts = () => f.caps.filter((c) => c.capability === "notify" && c.op === "toast").map((c) => c.args.text as string);
  return { ...f, did, run, answer, undo, recent, of, didNow, waiting, toasts };
}
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z"), toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

const INNER = rec("inner", [mark("a"), asks("Which folder?"), mark("{{steps.1.output.answer}}")]);
const OUTER = rec("outer", [mark("before"), runs("inner"), mark("after {{steps.1.output.status}}")]);

describe("a question inside", () => {
  it("stops the outer run at that step with the question, and one answer goes on with both, each step once", async () => {
    const w = world([INNER, OUTER]);
    const out = await w.run("outer");
    expect(out).toMatchObject({ status: "waiting", summary: "Waiting for your answer: Which folder?", steps: [{ status: "ok" }], waiting: { step: 1, question: "Which folder?", inside: { title: "INNER", step: 1, name: "Run inner" } } });
    expect(w.did).toEqual(["bookmark.add before", "bookmark.add a"]);
    expect(w.of("inner")).toMatchObject({ status: "waiting", inside: { title: "OUTER" } });
    expect(w.toasts()).toEqual([]); // it is on screen, once
    // One thing to answer, on the row of the one the person ran.
    expect(recipeEntries(w.recent(), [], (id) => id, Date.now()).filter((e) => e.state?.asks).map((e) => e.title)).toEqual(["outer"]);
    later(60 * 60_000);
    const end = await w.answer(out, { text: "b" });
    expect(end).toMatchObject({ id: out.id, status: "ok", summary: "3/3 steps done", steps: [{}, { status: "ok", ran: [{ runId: w.of("inner").id, recipeId: "inner" }] }, { status: "ok" }] });
    expect(w.did).toEqual(["bookmark.add before", "bookmark.add a", "bookmark.add b", "bookmark.add after ok"]);
    expect(w.of("inner")).toMatchObject({ status: "ok", inside: { title: "OUTER" } });
    expect(w.recent()).toHaveLength(2);
    expect(w.waiting()).toEqual([]);
    expect(w.store.get(KEY.waitingRuns)).toEqual([]);
    await expect(w.answer(out, { text: "c" })).rejects.toThrow(NOT_WAITING);
  });
  it("goes on with the outer one too when the inner run is answered, and takes one answer whichever is pressed", async () => {
    const w = world([INNER, OUTER]);
    const out = await w.run("outer"), inner = w.of("inner");
    const both = await Promise.allSettled([w.answer(inner, { text: "b" }), w.answer(out, { text: "c" })]);
    expect(both.filter((b) => b.status === "fulfilled")).toHaveLength(1);
    expect([w.of("outer").status, w.of("inner").status]).toEqual(["ok", "ok"]);
    expect(w.did).toHaveLength(4);
  });
  it("asks the next question of the inner one at the same step, and a late press can't answer that", async () => {
    const w = world([rec("inner", [asks("First?"), asks("Then?"), mark("{{steps.0.output.answer}}{{steps.1.output.answer}}")]), OUTER]);
    const one = await w.run("outer");
    later(1000);
    const two = await w.answer(one, { text: "x" });
    expect(two).toMatchObject({ id: one.id, status: "waiting", waiting: { step: 1, question: "Then?", inside: { step: 1 } } });
    expect(w.waiting()).toHaveLength(2);
    await expect(w.answer(one, { text: "again" })).rejects.toThrow("answered already");
    await expect(w.answer(two, { text: "again", at: undefined })).rejects.toThrow("answered already");
    expect((await w.answer(two, { text: "y" })).status).toBe("ok");
    expect(w.did.slice(-2)).toEqual(["bookmark.add xy", "bookmark.add after ok"]);
  });
  it("goes three deep, and Stop ends them all where they are, with what was done still to undo", async () => {
    const w = world([INNER, rec("mid", [runs("inner"), mark("mid")]), rec("top", [runs("mid"), mark("top")])]);
    const out = await w.run("top");
    expect(out.waiting).toMatchObject({ step: 0, inside: { title: "MID", step: 0 } });
    expect(w.waiting()).toHaveLength(3);
    const go = await w.answer(out, { text: "b" });
    expect(go.status).toBe("ok");
    expect(w.did).toEqual(["bookmark.add a", "bookmark.add b", "bookmark.add mid", "bookmark.add top"]);
    const again = await w.run("top"), end = await w.answer(again, { stop: true });
    expect(end).toMatchObject({ status: "skipped", stopped: true, summary: "Stopped at “Which folder?”. 0 of 2 steps done.", steps: [{ status: "skipped", error: "it stopped at its question" }] });
    expect(w.recent().filter((r) => r.status === "waiting")).toEqual([]);
    expect(w.waiting()).toEqual([]);
    expect((await w.didNow(end)).changed.map((c) => c.label)).toEqual(["Mark a"]);
    expect((await w.undo(end)).text).toContain("Undone: Mark a");
    expect(w.did.at(-1)).toBe("bookmark.remove a");
  });
  it("ends both when nobody answers in a day, when either recipe changed, and when one of them is lost", async () => {
    const w = world([INNER, OUTER]);
    const late = await w.run("outer");
    later(WAIT_MS + 1);
    await expect(w.answer(late, { text: "b" })).rejects.toThrow(NOT_WAITING);
    expect(w.recent().map((r) => r.summary.split(".")[0])).toEqual(Array(2).fill("Nobody answered within a day, so it stopped at the question"));
    const out = await w.run("outer");
    w.store.set(`${KEY.recipe}inner`, rec("inner", [mark("z")]));
    await expect(w.answer(out, { text: "b" })).rejects.toThrow("“INNER” changed since the run stopped to ask");
    expect(w.waiting()).toEqual([]);
    expect(w.recent().filter((r) => r.status === "waiting")).toEqual([]);
    w.store.set(`${KEY.recipe}inner`, INNER);
    const lost = await w.run("outer");
    w.store.delete(KEY.waitingRun + w.of("inner").id);
    await expect(w.answer(lost, { text: "b" })).rejects.toThrow(NOT_WAITING);
    expect(w.recent().filter((r) => r.status === "waiting")).toEqual([]);
  });
  it("holds a routine and what waits for it, is told once, and goes on after Mini was closed", async () => {
    const w = world([INNER, OUTER, rec("next", [mark("next")])], { schedule: { onRun: () => ({ started: true }) } });
    const r = (await worker["recipes.routine.create.v1"]({ recipeId: "outer", label: "Morning", daily: "09:00" } as never, w.ctx)).routine;
    const n = (await worker["recipes.routine.create.v1"]({ recipeId: "next", triggerOnEvent: "recipes.recipe.finished", after: { routineId: r.id }, cooldownSec: 0 } as never, w.ctx)).routine;
    await worker["recipes.routine.fire.v1"]({ routineId: r.id }, w.ctx);
    const history = () => w.store.get(KEY.history + r.id) as RunRecord[];
    expect(history()[0]).toMatchObject({ status: "waiting", waiting: { inside: { title: "INNER" } } });
    expect(history()[0]?.started).toBeUndefined();
    expect(w.toasts()).toEqual(["Morning is waiting for your answer: Which folder?"]);
    // Everything that is needed is in storage: another worker, after a restart, goes on from it.
    const again = fakeCtx({ cas: true, actor: VIEW, actions: ACTIONS as never, schedule: { onRun: () => ({ started: true }) }, invoke: (a, i) => { w.did.push(`${a} ${i.path}`); return { ok: true }; } });
    for (const [k, v] of w.store) again.store.set(k, JSON.parse(JSON.stringify(v)));
    for (const [k, v] of w.sched) again.sched.set(k, v);
    const wait = history()[0] as RunRecord;
    // The next time it is due it does not start a second one.
    await worker["recipes.routine.fire.v1"]({ routineId: r.id }, again.ctx);
    expect((again.store.get(KEY.history + r.id) as RunRecord[])[0]).toMatchObject({ status: "skipped" });
    const end = await worker["recipes.run.answer.v1"]({ runId: wait.id, step: 1, at: wait.waiting?.at, text: "b" } as never, again.ctx);
    expect(end).toMatchObject({ status: "ok", routineId: r.id, started: [{ id: n.id }] });
    expect(w.did.slice(-2)).toEqual(["files.bookmark.add.v1 b", "files.bookmark.add.v1 after ok"]);
  });
  it("is not asked for each thing in a list, nor in a recipe note, and says so instead of saying Done", async () => {
    const w = world([INNER, rec("each", [{ action: "recipes.text.lines.v1", input: { text: "x\ny" } }, runs("inner", { each: "{{steps.0.output.items}}" })])]);
    const out = await w.run("each");
    expect(out).toMatchObject({ status: "partial", steps: [{}, { status: "error", error: "It can’t run for a list: it runs “INNER”, where “Which folder?” waits for your answer, at every run. Run it for one thing at a time." }] });
    expect(w.did).toEqual([]);
    const text = recipeNoteText(rec("n", [mark("a"), runs("inner")]));
    const note = await worker["recipes.note.run.v1"]({ noteId: "n_1", text } as never, w.ctx);
    expect(note.steps[1]).toMatchObject({ status: "error", error: "It runs “INNER”, where “Which folder?” waits for your answer, at every run, and a recipe note can’t stop to ask yet." });
    expect(w.waiting()).toEqual([]);
  });
});

describe("how it went", () => {
  it("does not call a step done when its recipe failed, was refused or left something out", async () => {
    const w = world([rec("bad", [mark("a"), mark("broken")]), rec("half", [mark("a"), mark("b", { ask: true })]), rec("o1", [runs("bad"), mark("after")]), rec("o2", [runs("half"), mark("after")]), rec("o3", [runs("bad", { onFail: "carry" }), mark("after")])], { fails: (_a, i) => { if (i.path === "broken") throw new Error("The disk is full"); } });
    expect(await w.run("o1")).toMatchObject({ status: "error", steps: [{ status: "error", error: ("“BAD” did not finish at “Mark broken”: The disk is full"), ran: [{ recipeId: "bad" }] }] });
    const half = await w.run("o2");
    expect(half).toMatchObject({ status: "partial", steps: [{ status: "ok", missed: 1 }, { status: "ok" }] });
    expect(half.summary).toMatch(/^Run half did not do all of it: Skipped Mark b/);
    expect((await w.run("o3")).steps.map((s) => s.status)).toEqual(["error", "ok"]);
    // What the one that failed did change is still there to undo.
    expect((await w.didNow(w.of("o1"))).changed.map((c) => c.label)).toEqual(["Mark a"]);
  });
  it("never lets a recipe say yes for the person to a step that asks first", async () => {
    const w = world([rec("half", [mark("a", { ask: true })]), rec("o", [runs("half", { input: { id: "half", confirmed: [0] } })])]);
    await w.run("o");
    expect(w.did).toEqual([]);
  });
  it("refuses a circle when it is saved, and when one is run all the same", async () => {
    const w = world([rec("a", [runs("b")]), rec("b", [mark("b"), runs("a")])]);
    await expect(worker["recipes.save.v1"]({ recipe: rec("b", [runs("a")]) } as never, w.ctx)).rejects.toThrow("“B” runs “A”, which would run “B” again. It would never end.");
    await expect(worker["recipes.save.v1"]({ recipe: rec("c", [runs("c")]) } as never, w.ctx)).rejects.toThrow("“C” would run itself.");
    const out = await w.run("a");
    expect(out.status).toBe("error");
    expect(out.summary).toContain("would run itself again");
    expect(w.did).toEqual(["bookmark.add b"]);
  });
});

describe("undo", () => {
  const TWO = rec("inner", [mark("a"), { action: "notes.create.v1", label: "Write it", input: { text: "Plan" } }]);
  const O = rec("outer", [mark("one"), runs("inner"), { action: "teamboard.task.create.v1", label: "Add a task", input: { title: "Fix" } }, mark("two")]);

  it("covers what the inner recipe did, newest first, asks about what is deleted, and says what stays", async () => {
    const w = world([TWO, O]);
    const out = await w.run("outer"), did = await w.didNow(out);
    expect(didLine(did)).toBe("Changed 5 things");
    expect(canUndo(did).map((c) => [c.step, c.label, !!c.deletes])).toEqual([[3, "Mark two", false], [1, "Write it", true], [1, "Mark a", false], [0, "Mark one", false]]);
    expect(undoPlan(did)).toBe("Removes the bookmark on “two”. Moves “Plan” to Trash. Removes the bookmark on “a”. Removes the bookmark on “one”. A note edited since the run is left as it is. “Fix” stays: your team may have seen it.");
    // Without the yes, nothing of the inner run is touched.
    const first = await w.undo(out);
    expect(first.undone).toEqual([3, 0]);
    expect(first.left).toEqual([{ step: 1, why: "Undoing it deletes something, so it needs your yes first." }]);
    w.did.length = 0;
    const r = await w.undo(w.of("outer"), { confirmed: [1] });
    expect(r).toMatchObject({ undone: [1], left: [] });
    expect(r.text).toBe("Undone: Write it (“Plan”), Mark a.");
    expect(w.did).toEqual(["delete n1", "bookmark.remove a"]);
    const now = await w.didNow(w.of("outer"));
    expect(now.changed.filter((c) => c.undone)).toHaveLength(4);
    expect([undoBack(now), undoStays(now)]).toEqual(["", "“Fix” stays: your team may have seen it."]);
  });
  it("takes nothing back twice, whichever history it is started from", async () => {
    const w = world([TWO, O]);
    const out = await w.run("outer"), inner = w.of("inner");
    await w.undo(inner, { confirmed: [1] });
    w.did.length = 0;
    expect((await w.didNow(out)).changed.filter((c) => c.undone).map((c) => c.label)).toEqual(["Mark a", "Write it"]);
    expect((await w.undo(out, { confirmed: [1] })).undone).toEqual([3, 0]);
    expect(w.did).toEqual(["bookmark.remove two", "bookmark.remove one"]);
    w.did.length = 0;
    const b = await w.run("outer");
    w.did.length = 0;
    await w.undo(b, { confirmed: [1] });
    expect((await w.undo(w.recent().find((r) => r.recipeId === "inner") as RunRecord, { confirmed: [1] })).text).toBe("This run was already undone.");
    expect(w.did.filter((d) => d.startsWith("delete"))).toHaveLength(1);
    // At the same moment from both: one of them does it.
    const c = await w.run("outer");
    w.did.length = 0;
    await Promise.allSettled([w.undo(c, { confirmed: [1] }), w.undo(w.recent().find((r) => r.recipeId === "inner") as RunRecord, { confirmed: [1] })]);
    expect(w.did.filter((d) => d === "bookmark.remove a")).toHaveLength(1);
  });
  it("leaves what one app refuses, goes on with the rest, and can be tried again", async () => {
    let no = true;
    const w = world([TWO, O], { fails: (a, i) => { if (a === "files.bookmark.remove.v1" && i.path === "a" && no) throw Object.assign(new Error("Files is busy"), { code: "internal" }); } });
    const out = await w.run("outer"), r = await w.undo(out, { confirmed: [1] });
    expect(r.undone).toEqual([3, 0]);
    expect(r.left).toEqual([{ step: 1, why: "Files is busy.", partly: true }]);
    expect((await w.didNow(w.of("outer"))).changed.find((c) => c.label === "Mark a")).toMatchObject({ left: "Files is busy.", undo: expect.any(String) });
    no = false;
    expect((await w.undo(w.of("outer"))).undone).toEqual([1]);
  });
  it("finds the inner run long after the latest runs have let go of it, also from a list, and lets it go in time", async () => {
    const w = world([rec("one", [mark("a")]), rec("outer", [{ action: "recipes.text.lines.v1", input: { text: "x\ny\nz" } }, runs("one", { each: "{{steps.0.output.items}}" })]), rec("other", [mark("o")])]);
    const out = await w.run("outer", { list: { id: "l1", n: 0, name: "First" } });
    expect(out.steps[1]?.ran).toHaveLength(3);
    for (let i = 0; i < 25; i++) { later(1000); await w.run("other"); }
    expect(w.recent().filter((r) => r.recipeId === "one").length).toBeLessThan(2);
    w.did.length = 0;
    expect((await w.undo((w.store.get(`${KEY.listRuns}outer`) as RunRecord[])[0] as RunRecord)).undone).toEqual([1]);
    expect(w.did).toEqual(Array(3).fill("bookmark.remove a"));
    expect([...w.store.keys()].filter((k) => k.startsWith(KEY.innerRun))).toHaveLength(3);
    later(31 * 86_400_000);
    await w.run("outer");
    expect([...w.store.keys()].filter((k) => k.startsWith(KEY.innerRun))).toHaveLength(3);
    expect(innerToDrop(Array.from({ length: 305 }, (_, i) => `inner-run:run_${(Date.now() - i).toString(36)}abcd`), Date.now())).toHaveLength(5);
  });
});

describe("before it runs", () => {
  const LISTED = [...ACTIONS, { id: "recipes.text.lines.v1", appId: "dev.mini.recipes", sideEffect: "none", title: "Lines of a text" }, { id: "notes.list.v1", appId: "dev.mini.notes", sideEffect: "none", title: "List my notes" }, { id: "files.trash.v1", appId: "dev.mini.files", sideEffect: "destructive", title: "Move to Trash" }];
  const read = { action: "notes.list.v1", label: "Look at notes" };
  const preview = async (r: ReturnType<typeof rec>, others: object[], values: Record<string, string> = {}) => {
    const calls: string[] = [];
    const p = await practise(r, values, { now: Date.now(), tz: 0, list: async () => LISTED, call: async (a) => { calls.push(a); return a.includes("lines") ? { items: ["a", "b"] } : { notes: [{ id: "n1", title: "Plan" }] }; }, explain: String, signal: new AbortController().signal, recipe: async (id) => others.find((o) => (o as { id: string }).id === id) as never });
    return { ...p, calls, says: previewLine(p.steps, p.agent, p.stopped, LISTED) };
  };
  const inner = rec("inner", [read, { action: "notes.create.v1", label: "Write it", input: { text: "{{what}}" } }, asks("Which?"), mark("x", { ask: true })], { inputs: [{ name: "what", label: "What", type: "text", required: true }], actions: ["notes.*", "files.*"] });

  it("goes through the steps of the recipe it runs, and counts them in the line", async () => {
    const p = await preview(rec("outer", [runs("inner", { input: { id: "inner", inputs: { what: "Hello" } } }), { ...read, label: "Look again" }, mark("y")]), [inner]);
    expect(p.says).toBe("Would write 1 note and bookmark 1 folder. It would stop to ask you a question on the way. 1 step can only be seen in a real run. 1 step would be skipped. Nothing has changed yet.");
    expect(p.steps[0]).toMatchObject({ fate: "held", why: "It runs “INNER”.", inside: [{ fate: "read" }, { fate: "held", input: { text: "Hello" } }, { fate: "question" }, { fate: "skipped" }] });
    expect(p.steps[1]).toMatchObject({ fate: "waits", why: "It only reads, but step 1 may change what it finds, so it waits for a real run." });
    expect(p.calls).toEqual(["notes.list.v1"]);
  });
  it("counts for each thing, reads nothing an earlier step changes, and says when it only reads or would stop inside", async () => {
    const each = await preview(rec("outer", [{ action: "recipes.text.lines.v1", input: { text: "a\nb" } }, runs("w", { each: "{{steps.0.output.items}}" })]), [rec("w", [mark("1"), mark("2")])]);
    expect(each.says).toBe("Would bookmark 4 folders. Nothing has changed yet.");
    const after = await preview(rec("outer", [{ action: "notes.create.v1", input: { text: "a" } }, runs("r")]), [rec("r", [read])]);
    expect(after.calls).toEqual([]);
    expect(after.steps[1]).toMatchObject({ fate: "waits", why: "It runs “R”, which only reads.", inside: [{ fate: "waits", why: "It only reads, but a step before this recipe may change what it finds, so it waits for a real run." }] });
    expect((await preview(rec("outer", [runs("r")]), [rec("r", [read])])).says).toBe("Would only read. Nothing has changed yet.");
    const stop = await preview(rec("outer", [mark("1"), runs("bad"), mark("2")]), [rec("bad", [mark("3"), { action: "gone.away.v1" }], { actions: ["files.*", "gone.*"] })]);
    expect(stop.says).toBe("Would bookmark 2 folders. It would stop at step 2. Nothing has changed yet.");
    expect(stop.steps[2]?.fate).toBe("after");
    const needs = await preview(rec("outer", [runs("inner")]), [inner]);
    expect(needs.steps[0]).toMatchObject({ fate: "failed", why: "“INNER” needs “What”, which this step leaves empty, so a real run would stop here." });
  });
  it("refuses a circle, and stops looking five deep", async () => {
    const a = rec("a", [mark("a"), runs("b")]), b = rec("b", [mark("b"), runs("a")]);
    const p = await preview(a, [a, b]);
    expect(p.steps[1]?.inside?.[1]).toMatchObject({ fate: "failed", why: "“A” would run itself again and never end, so a real run would stop here." });
    expect(p.says).toBe("Would bookmark 2 folders. It would stop at step 2. Nothing has changed yet.");
    const many = Array.from({ length: 8 }, (_, i) => rec(`r${i}`, [mark(`${i}`), runs(`r${i + 1}`)]));
    expect((await preview(many[0] as never, many)).says).toMatch(/^Would bookmark 5 folders and/);
    expect(mayDo(a, LISTED as never, { recipe: (id) => [a, b].find((r) => r.id === id) })?.leftOut).toEqual(["Run a: “A” would run itself again and never end"]);
  });
  it("says what the recipe it runs may do, by that one's own mode, and what is left out of it", () => {
    const del = rec("del", [{ action: "files.trash.v1", label: "Tidy up", input: { path: "{{where}}" } }, asks("Sure?"), mark("x", { ask: true })], { inputs: [{ name: "where", label: "Where", type: "text" }], prompt: "Sum it up" });
    const all = [del, rec("reads", [{ action: "files.trash.v1", label: "Tidy up" }], { mode: "read" })];
    const o = rec("outer", [runs("del", { input: { id: "del", inputs: { where: "Old" } } }), runs("reads"), runs("gone")]);
    const may = mayDo(o, LISTED as never, { recipe: (id) => all.find((r) => r.id === id) });
    expect(may).toMatchObject({ changes: ["Moves to Trash in Files: “Old”"], asks: ["Waits for your answer: Sure?"], risk: "can delete", unknown: ["Run gone: the recipe it runs is not here"] });
    expect(leavesBehind(withInner(rec("o", [mark("a"), runs("w")]), () => rec("w", [{ action: "notes.create.v1", input: { text: "x" } }, mark("b", { ask: true })]), LISTED as never), LISTED as never)).toBe("What “Bookmark a folder” changes and a new note in Notes.");
    expect(may?.leftOut).toEqual(["Run del: the part for Mini’s agent in “DEL”", "Mark x: it asks you first", "Tidy up: this recipe only reads"]);
  });
});
