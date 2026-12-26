// An undo that was cut off (src/undoLock.ts), and runs that add to one note, taken back through Notes' own worker.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import notes from "../../notes/src/worker";
import { fakeCtx as notesCtx } from "../../notes/test/fake-ctx";
import { KEY, type RunRecord } from "../src/core";
import { BEING_UNDONE } from "../src/runUndo";
import { SHOWING } from "../src/showing";
import { QUIET_MS, UNDOING, undoState } from "../src/undoLock";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const ACTIONS = [["notes.append.v1", "local"], ["notes.append.undo.v1", "local"], ["notes.delete.v1", "destructive"]].map(([id, sideEffect]) => ({ id: id as string, appId: "dev.mini.notes", sideEffect: sideEffect as string }));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.UTC(2026, 11, 24, 9)); });
afterEach(() => { vi.useRealTimers(); });

async function rig() {
  const n = notesCtx();
  let hold: (() => Promise<void>) | undefined;
  const f = fakeCtx({ actor: PERSON, cas: true, actions: ACTIONS, invoke: async (a, input) => { if (a !== "notes.append.v1") await hold?.(); return (notes[a as keyof typeof notes] as (i: unknown, c: unknown) => Promise<unknown>)(input, n.ctx); } });
  await worker["recipes.save.v1"]({ recipe: { id: "log", title: "Log it", mode: "ask", actions: ["notes.append.v1"], inputs: [{ name: "what", label: "What", type: "text", required: true }], steps: [{ action: "notes.append.v1", input: { title: "Log", text: "- {{what}}" } }] } as never }, f.ctx);
  const run = (what: string, i: number) => worker["recipes.run.v1"]({ id: "log", inputs: { what }, list: { id: "list_1", n: i, name: what } }, f.ctx);
  const undo = (r: { id: string }) => worker["recipes.run.undo.v1"]({ runId: r.id, recipeId: "log", confirmed: [0] }, f.ctx);
  const text = () => [...n.store].filter(([k]) => k.startsWith("note:")).map(([, v]) => v as { text: string; trashedAt?: number }).map((x) => (x.trashedAt ? "in Trash" : x.text));
  return { ...f, n, run, undo, text, holding: (h?: () => Promise<void>) => { hold = h; } };
}

it("three runs that add to one note all go back, the last first, and the note they made goes to Trash", async () => {
  const f = await rig(), runs = [];
  for (const [i, w] of ["a", "b", "c"].entries()) runs.push(await f.run(w, i));
  expect(f.text()).toEqual(["# Log\n\n- a\n- b\n- c"]);
  for (const r of [...runs].reverse()) expect(await f.undo(r)).toMatchObject({ undone: [0], left: [] });
  expect(f.text()).toEqual(["in Trash"]);
});

it("one of them alone goes back too, and what the person wrote stays; an edited line is left with the reason", async () => {
  const f = await rig(), runs = [];
  for (const [i, w] of ["a", "b", "c"].entries()) runs.push(await f.run(w, i));
  const id = [...f.n.store.keys()].find((k) => k.startsWith("note:"))?.slice(5) ?? "";
  await notes["notes.update.v1"]({ id, text: "# Log\n\nMine.\n\n- a\n- b\n- c, changed" }, f.n.ctx);
  expect(await f.undo(runs[1] as RunRecord)).toMatchObject({ undone: [0] });
  expect(await f.undo(runs[2] as RunRecord)).toMatchObject({ undone: [], left: [{ step: 0, why: "The lines it added were edited or taken out since, so the note was left as it is.", final: true }] });
  expect(f.text()).toEqual(["# Log\n\nMine.\n\n- a\n- c, changed"]);
});

it("an undo that was cut off keeps the run for half a minute, not for eleven", async () => {
  const f = await rig(), now = Date.now();
  await f.run("a", 0);
  const r = await f.run("b", 1);
  f.store.set(UNDOING + r.id, { at: now - 60_000, beat: now - 1000 });
  await expect(f.undo(r)).rejects.toMatchObject({ code: "conflict", message: BEING_UNDONE });
  vi.setSystemTime(now + QUIET_MS);
  expect(await f.undo(r)).toMatchObject({ undone: [0] });
  expect(f.store.has(UNDOING + r.id)).toBe(false);
  expect([undoState(now, now + 60_000), undoState(now, now + 12 * 60_000), undoState(null, now)]).toEqual(["going", "cut", "none"]);
});

it("an undo that only slept stops when another has taken over, and leaves that one's lock", async () => {
  const f = await rig();
  const r = await f.run("a", 0), theirs = { at: 5, beat: 5 };
  // Before its way back runs, the lock is another's.
  const cap = f.ctx.cap.bind(f.ctx);
  let taken = false;
  f.ctx.cap = (async (c: string, op: string, a: { key?: string }) => {
    if (taken || c !== "actions.invoke") return cap(c as never, op as never, a as never);
    taken = true; f.store.set(UNDOING + r.id, theirs); vi.setSystemTime(Date.now() + 1000);
    return cap(c as never, op as never, a as never);
  }) as never;
  await expect(f.undo(r)).rejects.toMatchObject({ code: "conflict" });
  expect(f.text()).toEqual(["# Log\n\n- a"]);
  expect(f.store.get(UNDOING + r.id)).toEqual(theirs);
});

it("a routine run by hand is told in a pop-up only while no view shows its result", async () => {
  const f = await rig();
  f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId: "log", label: "Log", inputs: { what: "x" }, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1 });
  const told = () => f.caps.filter((c) => c.capability === "notify" && c.op === "toast").length;
  const fire = () => worker["recipes.routine.fire.v1"]({ routineId: "rt", manual: true } as never, f.ctx);
  f.store.set(`${SHOWING}rt`, Date.now());
  await fire();
  expect(told()).toBe(0);
  vi.setSystemTime(Date.now() + 11_000);
  await fire();
  expect(told()).toBe(1);
});
