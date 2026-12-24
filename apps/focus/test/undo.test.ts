// The bar knows the pane, one undo in Focus (CONTRACT "Undo from the bar"): each timer change Focus can take back answers
// with one of Focus's own actions, and running that action takes it back only while the timer is still as the change left
// it. Cancel's undo brings the block back as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { blockName, restoreProblem, stateBefore, undoStart, type FocusUndo } from "../src/undo";

/** The fields of a cap call's arguments that the fake reads. */
type CapArgs = { key: string; value?: unknown; expected: { value?: unknown }; replacement: { value?: unknown } };

function fake() {
  const store = new Map<string, unknown>();
  const notifications: unknown[] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => { throw new Error("unexpected"); },
    cap: <T,>(cap: string, op: string, raw?: unknown) => (async (args: CapArgs): Promise<unknown> => {
      if (cap === "notify") { notifications.push(args); return {}; }
      if (cap === "schedule") return {};
      if (op === "compareExchange") {
        const swapped = JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected.value);
        if (swapped) store.set(args.key, JSON.parse(JSON.stringify(args.replacement.value)));
        return { swapped };
      }
      if (op === "get") return { value: store.get(args.key) };
      if (op === "set" || op === "setGuarded") { store.set(args.key, JSON.parse(JSON.stringify(args.value))); return {}; }
      throw new Error("unexpected");
    })(raw as CapArgs) as Promise<T>,
  };
  return Object.assign(ctx, { store, notifications });
}
type Out = { session: Record<string, unknown>; undo?: FocusUndo };
const run = (c: WorkerCtx, id: string, input: Record<string, unknown> = {}) =>
  must((worker as unknown as Record<string, (i: Record<string, unknown>, c: WorkerCtx) => Promise<Out>>)[id])(input, c);
/** Run an undo the way the shell does: its own action, with its input as JSON (what the host passes on). */
const undo = (c: WorkerCtx, u: FocusUndo | undefined) => run(c, must(u).action, JSON.parse(JSON.stringify(must(u).input)));
function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const status = (c: WorkerCtx) => run(c, "focus.session.status.v1") as unknown as Promise<{ status: string; remainingSeconds: number; todayCount: number }>;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 11, 11, 10, 0, 0)); });
afterEach(() => { vi.useRealTimers(); });

describe("each change answers with its undo", () => {
  it("start: Undo cancels that block, recording nothing", async () => {
    const c = fake();
    const r = await run(c, "focus.session.start.v1", { title: "Pricing copy", minutes: 25 });
    expect(r.undo).toMatchObject({ action: "focus.session.cancel.v1", title: "Cancel “Pricing copy”, which you just started", input: { expectedWorkspace: "local:one", expectedTimer: { status: "active" } } });
    vi.advanceTimersByTime(60_000);
    await undo(c, r.undo);
    expect(await status(c)).toMatchObject({ status: "idle", todayCount: 0 });
  });

  it("pause and resume undo each other, keeping the time left", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    vi.advanceTimersByTime(5 * 60_000);
    const paused = await run(c, "focus.session.pause.v1");
    expect(paused.undo).toMatchObject({ action: "focus.session.resume.v1", title: "Let the focus block go on" });
    vi.advanceTimersByTime(60_000);
    const resumed = await undo(c, paused.undo);
    expect(await status(c)).toMatchObject({ status: "active", remainingSeconds: 20 * 60 });
    expect(resumed.undo).toMatchObject({ action: "focus.session.pause.v1", title: "Pause the focus block again" });
    await undo(c, resumed.undo);
    expect(await status(c)).toMatchObject({ status: "paused", remainingSeconds: 20 * 60 });
  });

  it("cancel: Undo brings a running block back as it was, ending when it would have, and its undo cancels it again", async () => {
    const c = fake();
    const started = await run(c, "focus.session.start.v1", { title: "Pricing copy", minutes: 25 });
    vi.advanceTimersByTime(5 * 60_000);
    const cancelled = await run(c, "focus.session.cancel.v1");
    expect(cancelled.undo).toMatchObject({ action: "focus.session.restore.v1", title: "Bring back “Pricing copy”", input: { status: "active", expectedTimer: { status: "cancelled" } } });
    vi.advanceTimersByTime(2 * 60_000);
    const back = await undo(c, cancelled.undo);
    expect(back.session).toMatchObject({ status: "active", endsAt: started.session.endsAt, title: "Pricing copy" });
    expect(back.session.completedAt).toBeUndefined();
    expect(await status(c)).toMatchObject({ status: "active", remainingSeconds: 18 * 60 });
    expect(c.notifications.at(-1)).toMatchObject({ op: "start", id: "block", title: "Focus", endsAt: Date.now() + 18 * 60_000 });
    expect(back.undo).toMatchObject({ action: "focus.session.cancel.v1", title: "Cancel “Pricing copy” again" });
    await undo(c, back.undo);
    expect(await status(c)).toMatchObject({ status: "idle", todayCount: 0 });
  });

  it("cancel of a paused block brings it back paused with its time left", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    vi.advanceTimersByTime(10 * 60_000);
    await run(c, "focus.session.pause.v1");
    const cancelled = await run(c, "focus.session.cancel.v1");
    expect(cancelled.undo?.input).toMatchObject({ status: "paused" });
    vi.advanceTimersByTime(5 * 60_000);
    await undo(c, cancelled.undo);
    expect(await status(c)).toMatchObject({ status: "paused", remainingSeconds: 15 * 60 });
  });

  it("more time: Undo takes the minutes back, running or paused, and never ends the block", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { title: "Pricing copy", minutes: 25 });
    vi.advanceTimersByTime(20 * 60_000);
    const more = await run(c, "focus.session.extend.v1");
    expect(more.session).toMatchObject({ durationMin: 30, status: "active" });
    expect(await status(c)).toMatchObject({ remainingSeconds: 10 * 60 });
    expect(c.notifications.at(-1)).toMatchObject({ op: "update", id: "block", title: "Focus", endsAt: Date.now() + 10 * 60_000 });
    expect(more.undo).toMatchObject({ action: "focus.session.extend.v1", title: "Take back the 5 min added to “Pricing copy”", input: { minutes: -5 } });
    const back = await undo(c, more.undo);
    expect(back.undo?.title).toBe("Give “Pricing copy” its 5 min back");
    expect(await status(c)).toMatchObject({ remainingSeconds: 5 * 60 });

    await run(c, "focus.session.pause.v1");
    await run(c, "focus.session.extend.v1", { minutes: 10 });
    expect(await status(c)).toMatchObject({ status: "paused", remainingSeconds: 15 * 60 });
    await run(c, "focus.session.resume.v1");
    vi.advanceTimersByTime(14 * 60_000);
    await expect(run(c, "focus.session.extend.v1", { minutes: -5 })).rejects.toThrow("Those minutes are already used, so the block stays as it is.");
  });

  it("finish offers none: the minutes are already kept", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    expect((await run(c, "focus.session.complete.v1")).undo).toBeUndefined();
  });
});

describe("an undo touches only what the change left", () => {
  it("start's undo leaves a block paused since as it is", async () => {
    const c = fake();
    const r = await run(c, "focus.session.start.v1", { minutes: 25 });
    await run(c, "focus.session.pause.v1");
    await expect(undo(c, r.undo)).rejects.toMatchObject({ code: "conflict" });
    expect(await status(c)).toMatchObject({ status: "paused" });
  });

  it("cancel's undo refuses once another block has started, the time ran out, or 10 minutes have passed", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    const first = await run(c, "focus.session.cancel.v1");
    await run(c, "focus.session.start.v1", { title: "Newer", minutes: 50 });
    await expect(undo(c, first.undo)).rejects.toThrow("There is no cancelled focus block to bring back.");
    expect(await status(c)).toMatchObject({ status: "active", remainingSeconds: 50 * 60 });

    const d = fake();
    await run(d, "focus.session.start.v1", { minutes: 15 });
    vi.advanceTimersByTime(10 * 60_000);
    const late = await run(d, "focus.session.cancel.v1");
    vi.advanceTimersByTime(6 * 60_000);
    await expect(undo(d, late.undo)).rejects.toThrow("That block's time ran out after it was cancelled, so it stays cancelled.");

    const e = fake();
    await run(e, "focus.session.start.v1", { minutes: 25 });
    await run(e, "focus.session.pause.v1");
    const old = await run(e, "focus.session.cancel.v1");
    vi.advanceTimersByTime(10 * 60_000);
    await expect(undo(e, old.undo)).rejects.toThrow("That block was cancelled more than 10 minutes ago, so it stays cancelled.");
    expect(await status(e)).toMatchObject({ status: "idle" });
  });

  it("a second cancelled block is not the one the undo names", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    const first = await run(c, "focus.session.cancel.v1");
    vi.advanceTimersByTime(1000);
    await run(c, "focus.session.start.v1", { minutes: 30 });
    await run(c, "focus.session.cancel.v1");
    await expect(undo(c, first.undo)).rejects.toThrow("The focus block changed since, so it was left as it is.");
  });

  it("bring back without a hint, as the bar's own command, restores the block just cancelled", async () => {
    const c = fake();
    await run(c, "focus.session.start.v1", { minutes: 25 });
    await run(c, "focus.session.cancel.v1");
    await run(c, "focus.session.restore.v1");
    expect(await status(c)).toMatchObject({ status: "active", remainingSeconds: 25 * 60 });
    await expect(run(c, "focus.session.restore.v1")).rejects.toThrow("There is no cancelled focus block to bring back.");
  });
});

describe("the hint itself", () => {
  it("names only Focus's own local actions, stays small and keeps its line under the shell's 80 characters", () => {
    const ids = new Map(manifest.actions.map((a) => [a.id, a]));
    for (const id of ["focus.session.cancel.v1", "focus.session.resume.v1", "focus.session.pause.v1", "focus.session.restore.v1", "focus.session.extend.v1"]) {
      expect(ids.get(id)?.sideEffect).toBe("local");
      expect(Object.keys(ids.get(id)?.input.properties ?? {})).toContain("expectedTimer");
    }
    const u = undoStart({ title: "x".repeat(200), startedAt: "a", endsAt: "b", status: "active" }, "local:one");
    expect([...u.title].length).toBeLessThanOrEqual(80);
    expect(JSON.stringify(u.input).length).toBeLessThan(8 * 1024);
    expect(JSON.stringify(u.input)).not.toContain("xxx");
  });

  it("words a block without an intention, and hides invisible characters", () => {
    expect(blockName("")).toBe("the focus block");
    expect(blockName("a‮b")).toBe("“a b”");
  });

  it("reads the state before a cancel from the hint, else from the time the block kept", () => {
    expect(stateBefore("paused", {})).toBe("paused");
    expect(stateBefore(undefined, { remainingMs: 1 })).toBe("paused");
    expect(stateBefore("nonsense", {})).toBe("active");
    expect(restoreProblem("paused", 0, 0, 0, 1)).toBe("That block had no time left, so it stays cancelled.");
    expect(restoreProblem("active", 0, 10, undefined, 1)).toBeNull();
  });
});
