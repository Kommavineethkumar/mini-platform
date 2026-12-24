// The round over the pages a team watches, by computers that share one room: a page is looked at once however many wait, another
// computer goes on when one is off, everybody is told once, and one change is one task.
import { beforeEach, describe, expect, it } from "vitest";
import { heardKey, meKey, runTeamWatches, watchScope, type Look, type RunCtx } from "./teamWatchRun";
import { aimOf, teamWatchRows, type Looked, type TeamWatch, type TeamWatchState, type TeamWatchTask } from "./core/teamWatches";

const MIN = 60_000, HOUR = 60 * MIN, START = Date.UTC(2026, 11, 24, 9);
const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const context = { account: "acc", org: "acc/org1", workspace: "acc/ws1" };
const scope = watchScope(context) as string;

let clock = START;
const now = () => clock;

/** The Portal's room, as crates/mini-portal/src/service/collab.rs answers: every write numbered, and refused when `ifSeq` is not what stands. */
function portal() {
  const rows = new Map<string, { value?: unknown; tomb?: true; seq: number; by: string; at: number }>();
  let head = 0;
  const p = {
    status: 200, rows, paths: [] as string[],
    put(id: string, value: unknown, by: string) { rows.set(id, { value, seq: ++head, by, at: clock }); },
    drop(id: string) { rows.set(id, { tomb: true, seq: ++head, by: "", at: clock }); },
    get<T>(id: string) { const e = rows.get(id); return e?.tomb ? undefined : e?.value as T | undefined; },
    ask(user: string, a: { method: string; path: string; body?: { ops: { id: string; value: unknown; ifSeq: number }[] } }) {
      p.paths.push(`${a.method} ${a.path}`);
      if (p.status !== 200) return { status: p.status, body: {} };
      if (a.method === "GET") return { status: 200, body: { head, entries: structuredClone(Object.fromEntries(rows)) } };
      const applied: object[] = [], rejected: object[] = [];
      a.body?.ops.forEach((op, i) => {
        const live = rows.get(op.id);
        if ((live && !live.tomb ? live.seq : 0) !== op.ifSeq) { rejected.push({ i, code: "conflict" }); return; }
        p.put(op.id, structuredClone(op.value), user);
        applied.push({ i, seq: head, at: clock });
      });
      return { status: 200, body: { head, applied, rejected } };
    },
  };
  return p;
}
interface Task { id: string; title: string; notes: string; done: boolean }
/** The team's Board. `lose`: the task is made and the answer never comes. */
const board = () => ({ tasks: [] as Task[], here: true, lose: false, asked: 0 });

function computer(who: typeof asha, room: ReturnType<typeof portal>, on = board(), hasBoard = true) {
  const kv = new Map<string, unknown>([[meKey(scope), who]]), notices: string[] = [], removed: string[] = [];
  const ctx: RunCtx = {
    context,
    async cap(cap, op, args = {}) {
      if (cap === "portal.api") return room.ask(who.id, args as never);
      if (cap === "storage.kv" && op === "get") return { value: kv.get(args.key as string) };
      if (cap === "storage.kv" && op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) };
      if (cap === "storage.kv" && op === "set") { kv.set(args.key as string, args.value); return {}; }
      if (cap === "notify") { notices.push(args.text as string); return {}; }
      if (cap === "schedule" && op === "remove") { removed.push(args.id as string); return {}; }
      throw new Error(`${cap}/${op}`);
    },
    async invoke(action, input) {
      if (!hasBoard || !on.here) throw Object.assign(new Error("no Board"), { code: "not_found" });
      on.asked++;
      const i = input as { query?: string; id?: string; title?: string; notes?: string };
      if (action === "teamboard.tasks.list.v1") return { board: {}, tasks: on.tasks.filter((t) => t.notes.includes(i.query ?? "")) };
      if (action === "teamboard.task.get.v1") { const t = on.tasks.find((x) => x.id === i.id); if (!t) throw new Error("gone"); return t; }
      const t = { id: `tsk_${on.tasks.length + 1}`, title: i.title ?? "", notes: i.notes ?? "", done: false };
      on.tasks.push(t);
      if (on.lose) { on.lose = false; throw Object.assign(new Error("late"), { code: "timeout" }); }
      return { task: t };
    },
  };
  return { ctx, kv, notices, removed, who };
}

/** A web page whose words change, and how often it was asked for. */
const site = (text = "one") => {
  const s = { text, looks: 0, as: undefined as Looked | undefined, during: undefined as (() => Promise<void> | void) | undefined };
  const look: Look = async (_page, before) => {
    s.looks++;
    await s.during?.();
    return s.as ?? { is: "read", text: s.text, changed: before !== undefined && before !== s.text, ...(before !== undefined ? { was: before } : {}), now: s.text };
  };
  return Object.assign(s, { look });
};
const watch = (more: Partial<TeamWatch> = {}): TeamWatch => ({ v: 1, url: "https://tides.example/", title: "Tide tables", every: 60, at: START, by: asha, ...more });
const follow = (p: ReturnType<typeof portal>, who: typeof asha, ...on: string[]) => p.put(`f:${who.id}`, { v: 1, on, by: who }, who.id);
const state = (p: ReturnType<typeof portal>) => p.get<TeamWatchState>("c:tide1");
const task = (p: ReturnType<typeof portal>) => p.get<TeamWatchTask>("k:tide1");

describe("the pages a team watches", () => {
  let p: ReturnType<typeof portal>;
  beforeEach(() => {
    clock = START;
    p = portal();
    p.put("w:tide1", watch(), asha.id);
    follow(p, asha, "tide1");
    follow(p, ben, "tide1");
  });

  it("asks for the page once an hour, however many wait for it", async () => {
    const s = site(), a = computer(asha, p), b = computer(ben, p);
    await Promise.all([runTeamWatches(a.ctx, s.look, undefined, now), runTeamWatches(b.ctx, s.look, undefined, now)]);
    expect(s.looks).toBe(1);
    for (let i = 1; i <= 24; i++) { clock = START + i * 5 * MIN; await runTeamWatches(a.ctx, s.look, undefined, now); await runTeamWatches(b.ctx, s.look, undefined, now); }
    expect(s.looks).toBe(3);
    expect(p.paths[0]).toBe("GET orgs/org1/collab/workspace/ws1/dev.mini.browser/team-watches");
  });

  it("tells everybody who waits, once, and not somebody who does not", async () => {
    const vic = { id: "u_vic", name: "Vic" }, s = site(), all = [computer(asha, p), computer(ben, p), computer(vic, p)];
    follow(p, vic);
    const [a, b, v] = all as [typeof all[0], typeof all[0], typeof all[0]];
    const round = async () => { for (const c of all) await runTeamWatches(c.ctx, s.look, undefined, now); };
    await round();
    clock += HOUR; s.text = "High water at six";
    await round(); await round(); clock += 5 * MIN; await round();
    expect(a.notices).toEqual(["“Tide tables” changed: High water at six"]);
    expect(b.notices).toEqual(a.notices);
    expect(v.notices).toEqual([]);
    expect([...new Set(v.removed)]).toEqual(["team.watch"]);
  });

  it("says nothing of changes from before the person asked to be told on this computer", async () => {
    const s = site(), a = computer(asha, p);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    clock += HOUR; s.text = "two";
    await runTeamWatches(a.ctx, s.look, undefined, now);
    const laptop = computer(asha, p);
    await runTeamWatches(laptop.ctx, s.look, undefined, now);
    expect(laptop.notices).toEqual([]);
    expect(laptop.kv.get(heardKey(scope, "tide1"))).toBe(1);
  });

  it("goes on from another computer when the one that looked is off, and says a change is not sure then", async () => {
    p.put("w:tide1", watch({ board: true }), asha.id);
    const s = site(), on = board(), a = computer(asha, p, on), b = computer(ben, p, on);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    // Asha's Mini is closed. Ben's gives it a little longer than the hour, then looks.
    clock += HOUR + 5 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(s.looks).toBe(1);
    clock += 15 * MIN; s.text = "two"; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(s.looks).toBe(2);
    expect(state(p)).toMatchObject({ n: 1, by: ben, changes: [{ unsure: true, now: "two" }] });
    expect(b.notices).toEqual(["“Tide tables” may have changed, or it looks different on another teammate’s computer."]);
    // No task of something nobody is sure of. The next change on the same computer is one.
    expect(on.tasks).toEqual([]);
    clock += HOUR; s.text = "three"; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(on.tasks).toHaveLength(1);
  });

  it("is sure of words that came to the page, whoever looks", async () => {
    p.put("w:tide1", watch({ words: "in stock" }), asha.id);
    const s = site(), a = computer(asha, p), b = computer(ben, p);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    clock += 2 * HOUR; s.text = "In stock"; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(state(p)?.changes?.[0]).toEqual({ n: 1, at: clock, was: "one", now: "In stock" });
  });

  it("lets another computer try when one was closed in the middle of a look", async () => {
    const s = site(), a = computer(asha, p), b = computer(ben, p);
    s.during = () => { p.status = 500; };
    await runTeamWatches(a.ctx, s.look, undefined, now);
    p.status = 200; s.during = undefined;
    expect(state(p)?.busy).toBe(START + 3 * MIN);
    clock += 2 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(s.looks).toBe(1);
    clock += 20 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
    expect(s.looks).toBe(2);
    expect(state(p)?.busy).toBeUndefined();
  });

  it("drops what it saw when the watch was removed or looked at anew meanwhile", async () => {
    const s = site(), a = computer(asha, p);
    s.during = () => { for (const k of ["w", "c"]) p.drop(`${k}:tide1`); };
    await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(state(p)).toBeUndefined();
    expect(a.notices).toEqual([]);
  });

  it("starts afresh when somebody points the watch at another page, and goes on when only its name or pace changed", async () => {
    const s = site(), a = computer(asha, p);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    p.put("w:tide1", watch({ title: "Tides", every: 360, by: ben }), ben.id);
    clock += HOUR; s.text = "two"; await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(state(p)?.n).toBe(1);
    p.put("w:tide1", watch({ url: "https://boats.example/", by: ben }), ben.id);
    s.text = "Boats"; await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(state(p)).toMatchObject({ aim: aimOf({ url: "https://boats.example/" }), n: 0, seen: { text: "Boats" } });
  });

  it("keeps what is wrong with a page, never as a change, and asks less often", async () => {
    const s = site(), a = computer(asha, p);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    s.as = { is: "signIn" };
    for (let i = 0; i < 60; i++) { clock += HOUR; await runTeamWatches(a.ctx, s.look, undefined, now); }
    expect(s.looks).toBeLessThan(12);
    expect(state(p)).toMatchObject({ n: 0, seen: { text: "one" }, trouble: { is: "signIn", since: START + HOUR } });
    s.as = undefined; clock += 25 * HOUR; await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(state(p)?.trouble).toBeUndefined();
    expect(a.notices).toEqual([]);
  });

  it("stops asking once the person has left the team, and waits while the Portal is away", async () => {
    const s = site(), a = computer(asha, p);
    p.status = 503; await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(a.removed).toEqual([]);
    p.status = 404; await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(a.removed).toEqual(["team.watch"]);
    expect(s.looks).toBe(0);
  });

  it("looks at one page on a press, also before its time", async () => {
    const s = site(), a = computer(asha, p);
    p.put("w:boat1", watch({ url: "https://boats.example/", title: "Boats" }), asha.id);
    follow(p, asha, "tide1", "boat1");
    expect(await runTeamWatches(a.ctx, s.look, "tide1", now)).toMatchObject({ looked: 1, page: "read" });
    expect(await runTeamWatches(a.ctx, s.look, "tide1", now)).toMatchObject({ looked: 1, page: "read" });
    expect(s.looks).toBe(2);
  });

  describe("a task for each change", () => {
    const setUp = async (on = board(), s = site()) => {
      p.put("w:tide1", watch({ board: true }), asha.id);
      const a = computer(asha, p, on), b = computer(ben, p, on);
      await runTeamWatches(a.ctx, s.look, undefined, now);
      clock += HOUR; s.text = "two";
      return { on, s, a, b };
    };

    it("is made once, by whichever computer is first", async () => {
      const { on, s, a, b } = await setUp();
      await Promise.all([runTeamWatches(a.ctx, s.look, undefined, now), runTeamWatches(b.ctx, s.look, undefined, now)]);
      for (let i = 0; i < 6; i++) { clock += 5 * MIN; await Promise.all([a, b].map((c) => runTeamWatches(c.ctx, s.look, undefined, now))); }
      expect(on.tasks).toEqual([{ id: "tsk_1", title: "Page changed: Tide tables", done: false,
        notes: "https://tides.example/\n\nBefore: one\n\nNow: two\n\nSeen 2026-12-24 10:00 UTC. Added by a page your team watches in the Browser." }]);
      expect(task(p)).toMatchObject({ n: 1, state: "made", task: "tsk_1" });
    });

    it("is not made when nobody asked for it, nor for a change from before they did", async () => {
      const on = board(), s = site(), a = computer(asha, p, on);
      await runTeamWatches(a.ctx, s.look, undefined, now);
      clock += HOUR; s.text = "two"; await runTeamWatches(a.ctx, s.look, undefined, now);
      p.put("w:tide1", watch({ board: true, by: ben }), ben.id);
      clock += 5 * MIN; await runTeamWatches(a.ctx, s.look, undefined, now);
      expect(on.tasks).toEqual([]);
      expect(on.asked).toBe(0);
    });

    it("is found again when only the answer was lost", async () => {
      const { on, s, a, b } = await setUp();
      on.lose = true;
      await runTeamWatches(a.ctx, s.look, undefined, now);
      clock += 10 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ state: "made", task: "tsk_1" });
    });

    it("is not made twice when Mini closed before it could say that it was made", async () => {
      const { on, s, a, b } = await setUp();
      const invoke = a.ctx.invoke;
      a.ctx.invoke = async (action, input) => { const r = await invoke?.(action, input); if (action === "teamboard.task.create.v1") p.status = 500; return r; };
      await runTeamWatches(a.ctx, s.look, undefined, now);
      p.status = 200;
      expect(task(p)?.state).toBe("making");
      clock += 2 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
      clock += 5 * MIN; await runTeamWatches(b.ctx, s.look, undefined, now);
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ state: "made", task: "tsk_1" });
    });

    it("waits for a computer that has the Board", async () => {
      const on = board(), s = site();
      p.put("w:tide1", watch({ board: true }), asha.id);
      const a = computer(asha, p, on, false), b = computer(ben, p, on);
      await runTeamWatches(a.ctx, s.look, undefined, now);
      clock += HOUR; s.text = "two"; await runTeamWatches(a.ctx, s.look, undefined, now);
      expect(task(p)).toBeUndefined();
      await runTeamWatches(b.ctx, s.look, undefined, now);
      expect(on.tasks).toHaveLength(1);
    });

    it("does not come on top of an earlier one that is still open", async () => {
      const { on, s, a } = await setUp();
      await runTeamWatches(a.ctx, s.look, undefined, now);
      clock += HOUR; s.text = "three"; await runTeamWatches(a.ctx, s.look, undefined, now);
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ n: 2, state: "open", task: "tsk_1" });
      (on.tasks[0] as Task).done = true;
      clock += HOUR; s.text = "four"; await runTeamWatches(a.ctx, s.look, undefined, now);
      expect(on.tasks).toHaveLength(2);
      expect(task(p)).toMatchObject({ n: 3, state: "made", task: "tsk_2" });
    });
  });

  it("does not believe what is written in somebody else’s name", async () => {
    const s = site(), a = computer(asha, p);
    p.put("w:fake1", watch({ url: "https://fake.example/", by: asha }), ben.id);
    p.put(`f:${asha.id}`, { v: 1, on: ["tide1", "fake1"], by: asha }, ben.id);
    expect(teamWatchRows([...p.rows].map(([id, e]) => ({ id, value: e.value, seq: e.seq, by: e.by, at: e.at })), asha.id)).toMatchObject([{ id: "tide1", told: false }]);
    await runTeamWatches(a.ctx, s.look, undefined, now);
    expect(s.looks).toBe(0);
  });
});
