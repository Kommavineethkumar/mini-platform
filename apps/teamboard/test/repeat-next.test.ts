// The one task that follows a finished one: made once, whoever finishes it, however often, and whatever answers are lost.
import { describe, expect, it } from "vitest";
import { boardDoneColumn } from "../src/core";
import type { Task } from "../src/core";
import { personalApi } from "../src/personal";
import type { KvStore } from "../src/personal";
import { readMark, readPattern, repeatOf, withMark } from "../src/repeat";
import type { Repeat } from "../src/repeat";
import { CLAIM_MS, makeNext, nextTask, owed, takeBack } from "../src/repeatNext";
import type { NextApi, NextCtx } from "../src/repeatNext";
import { ME, PRIYA } from "./fake-portal";
import { refuse, teamBoard } from "./repeat-portal";

const rule = (w = "every week on Monday"): Repeat => { const r = readPattern(w, "2027-01-04"); if (!r) throw new Error(w); return r; };
const notes = (body = "- [x] Numbers\n- [ ] Send", w?: string) => withMark(body, { on: true, rule: rule(w) });
type Team = ReturnType<typeof teamBoard>;
const ctx = (b: Team, more: Partial<NextCtx> = {}): NextCtx => ({ data: b.data(), milestones: [], meId: ME.id, today: "2027-01-04", ...more });
const report = (b: Team, more = {}) => b.as().createTask({ title: "Send the report", notes: notes(), due: "2027-01-04", labels: ["Money"], assignee: "user:usr_priya", ...more });
const live = (tasks: readonly Task[]) => tasks.filter((t) => repeatOf(t.notes));
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
/** As the board does it: the move, then what follows from it. */
const finish = async (api: NextApi & { moveTask: Team extends never ? never : ReturnType<Team["as"]>["moveTask"] }, id: string, c: NextCtx) => makeNext(api, await api.moveTask(id, "done"), c);
const reopen = async (api: ReturnType<Team["as"]>, id: string, c: NextCtx, clock?: () => number) => takeBack(api, await api.moveTask(id, "todo"), c, "", clock);

describe("the next task", () => {
  it("is the same work, all open again, on the next date in the first column", async () => {
    const b = teamBoard(), api = b.as(), t = await report(b, { risk: "low" });
    const r = await finish(api, t.id, ctx(b));
    expect(r).toMatchObject({ kind: "next", due: "2027-01-11", needs: "", made: { title: "Send the report", column: "todo", due: "2027-01-11", labels: ["Money"], assignee: "user:usr_priya", notes: "Repeats every week on Monday\n\n- [ ] Numbers\n- [ ] Send" } });
    expect(b.tasks).toHaveLength(2);
    expect(b.tasks[0]?.notes).toBe("Repeated every week on Monday. The next one is due 2027-01-11 (tsk_2)\n\n- [x] Numbers\n- [ ] Send");
    expect(live(b.tasks).map((x) => x.id)).toEqual(["tsk_2"]);
  });
  it("starts in the column that was chosen, and in the first one when that column is gone", () => {
    const b = teamBoard(), t = { ...b.data(), id: "tsk_1", title: "x", notes: "", labels: [], fields: {}, column: "done", due: null } as unknown as Task;
    expect(nextTask(t, { ...rule(), column: "doing" }, "2027-01-11", ctx(b)).column).toBe("doing");
    expect(nextTask(t, { ...rule(), column: "Gone" }, "2027-01-11", ctx(b)).column).toBe("todo");
    expect(nextTask(t, { ...rule(), column: "Done" }, "2027-01-11", ctx(b)).column).toBe("todo");
  });
  it("does not start in Done or in the middle of a review", async () => {
    const b = teamBoard({ review: true }), t = await report(b);
    expect(boardDoneColumn(b.board)).toBe("done");
    expect(await makeNext(b.as(), await b.as().moveTask(t.id, "review"), ctx(b))).toEqual({ kind: "none" });
    expect(await finish(b.as(), t.id, ctx(b))).toMatchObject({ kind: "next", made: { column: "todo" } });
  });
  it("carries no blocker, and is not given to a bot, which would start on it at once", async () => {
    const b = teamBoard(), t = await report(b, { assignee: "bot:usr_me/scout" });
    const r = await finish(b.as(), t.id, ctx(b));
    expect(r).toMatchObject({ kind: "next", needs: "It has nobody yet, because a bot would start on it now.", made: { assignee: null } });
  });
  it("is not made for a task that does not repeat, or that has its next one", async () => {
    const b = teamBoard(), t = await report(b, { notes: "Repeats every day at noon" });
    expect(await finish(b.as(), t.id, ctx(b))).toEqual({ kind: "none" });
    const u = await report(b);
    await finish(b.as(), u.id, ctx(b));
    expect(await finish(b.as(), u.id, ctx(b))).toMatchObject({ kind: "next", made: null, due: "2027-01-11" });
    expect(live(b.tasks)).toHaveLength(1);
  });
});

describe("taken out of Done", () => {
  it("takes the untouched next one away, repeats again, and makes one again when it is finished again", async () => {
    const b = teamBoard(), api = b.as(), t = await report(b);
    for (let i = 0; i < 3; i++) {
      await finish(api, t.id, ctx(b));
      expect(b.tasks).toHaveLength(2);
      expect(await reopen(api, t.id, ctx(b))).toMatchObject({ kind: "back", due: "2027-01-11" });
      expect(b.tasks.map((x) => x.notes)).toEqual([notes()]);
    }
  });
  it.each([
    ["was changed", async (b: Team) => { await b.as().updateTask("tsk_2", { title: "Send it" }); }, "It was already changed."],
    ["was commented on", (b: Team) => { must(b.tasks[1]).commentCount = 1; }, "It was already changed."],
    ["is waited for", (b: Team) => { must(b.tasks[0]).blockedBy = [{ id: "tsk_2", title: "x" }]; }, "It was already changed."],
  ])("leaves one that %s, and says so", async (_what, touch, why) => {
    const b = teamBoard(), api = b.as(), t = await report(b);
    await finish(api, t.id, ctx(b));
    await touch(b);
    expect(await reopen(api, t.id, ctx(b))).toMatchObject({ kind: "stays", text: `The next one, due Mon, Jan 11, stays. ${why}` });
    // The pattern goes on in the other one alone: finishing this one again makes nothing.
    await finish(api, t.id, ctx(b));
    expect(b.tasks).toHaveLength(2);
    expect(live(b.tasks).map((x) => x.id)).toEqual(["tsk_2"]);
  });
  it("leaves one somebody else made, which only they can delete", async () => {
    const b = teamBoard(), t = await report(b);
    await finish(b.as(PRIYA), t.id, ctx(b));
    expect(await reopen(b.as(ME), t.id, ctx(b))).toMatchObject({ kind: "stays", text: "The next one, due Mon, Jan 11, stays. Somebody else made it, so they can delete it." });
  });
  it("leaves one that has work linked to it", async () => {
    const b = teamBoard(), t = await report(b);
    await finish(b.as(), t.id, ctx(b));
    expect(await reopen(b.as(), t.id, ctx(b, { linked: (id) => id === "tsk_2" }))).toMatchObject({ kind: "stays" });
  });
  it("does not start the pattern again when somebody deleted the next one", async () => {
    const b = teamBoard(), t = await report(b);
    await finish(b.as(), t.id, ctx(b));
    b.tasks.pop();
    expect(await reopen(b.as(), t.id, ctx(b))).toEqual({ kind: "none" });
    expect(live(b.tasks)).toHaveLength(0);
  });
});

describe("when something goes wrong", () => {
  it("repeats still when the next one was refused, and makes it when asked", async () => {
    let full = true;
    const b = teamBoard({ way: (at, op) => { if (at === "ask" && op === "create" && full && b.tasks.length) throw refuse("conflict", "This board is full."); } });
    full = false;
    const t = await report(b);
    full = true;
    const r = await finish(b.as(), t.id, ctx(b));
    expect(r).toMatchObject({ kind: "failed", text: "This board is full." });
    expect(owed(must(b.tasks[0]), b.clock())).toBe(true);
    full = false;
    expect(await makeNext(b.as(), must(b.tasks[0]), ctx(b), true, b.clock)).toMatchObject({ kind: "next", due: "2027-01-11" });
    expect(live(b.tasks)).toHaveLength(1);
  });
  it.each(["update", "create", "board", "task"])("finds the one that was made when the answer to %s is lost", async (lost) => {
    let left = 0;
    const b = teamBoard({ way: (at, op) => { if (at === "answer" && op === lost && left-- > 0) throw new Error("The connection was lost."); } });
    const t = await report(b), moved = await b.as().moveTask(t.id, "done");
    left = 1;
    expect(await makeNext(b.as(), moved, ctx(b))).toMatchObject({ kind: "next", due: "2027-01-11" });
    expect(live(b.tasks)).toHaveLength(1);
    expect(b.tasks).toHaveLength(2);
    expect(await reopen(b.as(), t.id, ctx(b))).toMatchObject({ kind: "back" });
  });
  it("lets the person make it from the finished task when the window went away half way, and finds one that is there", async () => {
    for (const stop of ["create", "note"] as const) {
      let dead = false, updates = 0;
      const b = teamBoard({ way: (at, op) => { if (op === "update" && at === "ask") updates++; if (at === "ask" && (stop === "create" ? op === "create" && updates === 1 : updates === 2)) dead = true; if (dead) throw new Error("gone"); } });
      const t = await report(b);
      await finish(b.as(), t.id, ctx(b)).catch(() => {});
      dead = false; updates = 9;
      expect(live(b.tasks)).toHaveLength(stop === "create" ? 0 : 1);
      expect(owed(must(b.tasks[0]), b.clock())).toBe(false);
      expect(await makeNext(b.as(), must(b.tasks[0]), ctx(b), true, b.clock)).toMatchObject({ made: null }); // somebody may still be at it
      b.later(CLAIM_MS + 1);
      expect(owed(must(b.tasks[0]), b.clock())).toBe(true);
      const again = await Promise.all([b.as(ME), b.as(PRIYA)].map((api) => makeNext(api, must(b.tasks[0]), ctx(b), true, b.clock)));
      expect(again.filter((r) => r.kind === "next" && r.made)).toHaveLength(1);
      expect(live(b.tasks)).toHaveLength(1);
      expect(b.tasks).toHaveLength(2);
    }
  });
});

/** The same story over and over with everything in another order: waits, lost questions and lost answers by chance. */
const chance = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
describe("exactly one, whatever comes first", () => {
  it("for three people who finish it at once, with answers that are lost", async () => {
    let made = 0, lostSome = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = chance(seed);
      let shaky = false;
      const b = teamBoard({ way: async (_at, op) => {
        for (let i = Math.floor(rnd() * 6); i > 0; i--) await Promise.resolve();
        if (shaky && op !== "move" && rnd() < 0.08) { lostSome++; throw new Error("lost"); }
      } });
      const t = await report(b);
      shaky = true;
      const all = [ME, PRIYA, ME].map((who) => b.as(who));
      const out = await Promise.all(all.map((api) => finish(api, t.id, ctx(b))));
      expect(live(b.tasks).length, `seed ${seed}`).toBeLessThanOrEqual(1);
      if (out.every((r) => r.kind !== "failed")) expect(live(b.tasks).length, `seed ${seed}`).toBe(1);
      // What was left half way is put right from the finished task, by two people at once.
      shaky = false;
      b.later(CLAIM_MS + 1);
      if (owed(must(b.tasks[0]), b.clock())) await Promise.all([ME, PRIYA].map((who) => makeNext(b.as(who), must(b.tasks[0]), ctx(b), true, b.clock)));
      expect(live(b.tasks).length, `seed ${seed}`).toBe(1);
      expect(b.tasks.length, `seed ${seed}`).toBe(2);
      made++;
    }
    expect(made).toBe(400);
    expect(lostSome).toBeGreaterThan(100);
  });
  // "cold": to the one who takes it out, the other has been at it for minutes (a laptop that slept), and comes back all the same.
  it.each([["", false], [", who thinks nobody is still at it", true]])("for one person who finishes it while another takes it out again%s", async (_words, cold) => {
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = chance(seed);
      const b = teamBoard({ way: async () => { for (let i = Math.floor(rnd() * 8); i > 0; i--) await Promise.resolve(); } });
      const t = await report(b), a = b.as(ME), other = b.as(ME);
      await Promise.all([finish(a, t.id, ctx(b)), (async () => { for (let i = Math.floor(rnd() * 30); i > 0; i--) await Promise.resolve(); await reopen(other, t.id, ctx(b), cold ? () => b.clock() + CLAIM_MS + 1 : b.clock); })()]);
      const f = must(b.tasks[0]);
      expect(live(b.tasks).length, `seed ${seed} ${JSON.stringify(b.tasks.map((x) => [x.column, x.notes]))}`).toBe(1);
      if (f.column === "done") expect(b.tasks, `seed ${seed}`).toHaveLength(2);
      else expect(b.tasks, `seed ${seed}`).toHaveLength(1);
    }
  });
});

describe("on the personal board", () => {
  const store = (): KvStore => {
    const kv = new Map<string, string>();
    const text = (v: unknown) => (v === undefined || v === null ? undefined : JSON.stringify(v));
    return { get: async (k) => { const v = kv.get(k); return v === undefined ? undefined : JSON.parse(v); }, set: async (k, v) => { kv.set(k, JSON.stringify(v)); },
      compareExchange: async (k, was, next) => { if (kv.get(k) !== text(was)) return false; kv.set(k, JSON.stringify(next)); return true; } };
  };
  it("makes one for the window and an agent who finish it at once, and takes it back", async () => {
    const kv = store(), ws = { workspace: "local:ws_1" }, mine = personalApi(kv, ws), agent = personalApi(kv, ws, Date.now, "agent");
    const t = await mine.createTask({ title: "Water the plants", notes: notes("", "every 3 days"), due: "2027-01-04" });
    const c = async (): Promise<NextCtx> => ({ data: await mine.board(), milestones: [], meId: "me", today: "2027-01-04" });
    const [x, y] = [await c(), await c()];
    const both = await Promise.all([mine, agent].map(async (api, i) => makeNext(api, await api.moveTask(t.id, "done"), i ? { ...y, by: { via: "Mini agent" } } : x)));
    expect(both.map((r) => r.kind)).toEqual(["next", "next"]);
    const after = (await mine.board()).tasks.filter((z) => z.title === "Water the plants");
    expect(after).toHaveLength(2);
    expect(live(after)).toMatchObject([{ due: "2027-01-07", column: "todo" }]);
    expect(await takeBack(mine, await mine.moveTask(t.id, "todo"), await c())).toMatchObject({ kind: "back" });
    expect((await mine.board()).tasks.filter((z) => z.title === "Water the plants").map((z) => readMark(z.notes)?.on)).toEqual([true]);
  });
});
