// The round over the pages a team watches, by computers that share one room: a page is looked at once however many wait, another
// computer goes on when one is off, everybody is told once, and one change is one task.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teamLooker, firstLook } from "./teamWatchLook";
import { heardKey, meKey, runTeamWatches, watchScope, type RunCtx } from "./teamWatchRun";
import { aimOf, seenRoom, teamWatchRows, type TeamSeen, type TeamWatch, type TeamWatchState, type TeamWatchTask } from "./core/teamWatches";

const MIN = 60_000, HOUR = 60 * MIN, START = Date.UTC(2026, 11, 24, 9);
const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const context = { account: "acc", org: "acc/org1", workspace: "acc/ws1" };
const scope = watchScope(context) as string;

let clock = START;
const at = (ms: number) => { clock = ms; vi.setSystemTime(ms); };
const later = (ms: number) => at(clock + ms);
// What the page says. The watcher does not count figures and dates, so the lines are words.
const OPEN = "The harbour gate is open to every boat this week", SHUT = "The harbour gate stays shut until the repairs are finished";
const DONE = "Repairs are over and small boats may come in again", KEEPER = "A new lock keeper starts in the harbour after the holidays";

interface Portal {
  open(path: string): Portal; status: number; rows: Map<string, { value?: unknown; tomb?: true; seq: number; by: string; at: number }>; paths: string[];
  put(id: string, value: unknown, by: string): void; drop(id: string): void; get<T>(id: string): T | undefined;
  ask(user: string, a: { method: string; path: string; body?: { ops: { id: string; value: unknown; ifSeq: number }[] } }): { status: number; body: unknown };
}
/** The Portal's rooms, by name. */
const rooms = (main: Portal) => { const all = new Map([["team-watches", main]]); return (path: string) => { const name = decodeURIComponent(path.split("/")[6] ?? ""), room = all.get(name) ?? portal(); all.set(name, room); return room; }; };
/** The Portal's room, as crates/mini-portal/src/service/collab.rs answers: every write numbered, and refused when `ifSeq` is not what stands. */
function portal(): Portal {
  const rows = new Map<string, { value?: unknown; tomb?: true; seq: number; by: string; at: number }>();
  let head = 0;
  const p: Portal = {
    open: () => p,
    status: 200, rows, paths: [] as string[],
    put(id: string, value: unknown, by: string) { rows.set(id, { value, seq: ++head, by, at: clock }); },
    drop(id: string) { rows.set(id, { tomb: true, seq: ++head, by: "", at: clock }); },
    get<T>(id: string): T | undefined { const e = rows.get(id); return e?.tomb ? undefined : e?.value as T | undefined; },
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
const team = () => { const p = portal(); p.open = rooms(p); return p; };
interface Task { id: string; title: string; notes: string; done: boolean }
/** The team's Board. `lose`: the task is made and the answer never comes. */
const board = () => ({ tasks: [] as Task[], here: true, lose: false, asked: 0 });

function computer(who: typeof asha, room: Portal, page: ReturnType<typeof site>, on = board(), hasBoard = true) {
  const kv = new Map<string, unknown>([[meKey(scope), who]]), notices: string[] = [], removed: string[] = [];
  const ctx: RunCtx = {
    context,
    async cap(cap, op, args = {}) {
      if (cap === "portal.api") { const r = room.open(args.path as string); r.status = room.status; return r.ask(who.id, args as never); }
      if (cap === "net.fetch") return page.answer(args.url as string);
      if (cap === "host.webview") throw new Error("no window");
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
  const round = (only?: string) => runTeamWatches(ctx, teamLooker(ctx, only !== undefined), only);
  return { ctx, kv, notices, removed, who, round };
}

/** A web page whose words change, and how often it was asked for. */
const site = (text = OPEN) => {
  const s = {
    text, looks: 0, status: 200, /** Where the address leads now. */ to: "", /** What the host says instead of asking the site. */ refuse: undefined as { code: string } | undefined, during: undefined as (() => Promise<void> | void) | undefined,
    async answer(url: string) {
      if (s.refuse) throw Object.assign(new Error("no"), s.refuse);
      s.looks++;
      await s.during?.();
      const body = `<html><head><title>Tide tables</title></head><body><h1>Harbour office</h1><p>${s.text}</p><p>The office answers letters on working days and by telephone in the morning, and boats that are longer than the quay have to call before they come in.</p></body></html>`;
      return { status: s.status, headers: { "content-type": "text/html" }, url: s.to || url, body: s.status === 200 ? body : "", size: body.length };
    },
  };
  return s;
};
const watch = (more: Partial<TeamWatch> = {}): TeamWatch => ({ v: 1, url: "https://tides.example/", title: "Tide tables", every: 60, at: START, by: asha, ...more });
const follow = (p: Portal, who: typeof asha, ...on: string[]) => p.put(`f:${who.id}`, { v: 1, on, by: who }, who.id);
const state = (p: Portal) => p.get<TeamWatchState>("c:tide1");
const task = (p: Portal) => p.get<TeamWatchTask>("k:tide1");

describe("the pages a team watches", () => {
  let p: Portal;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at(START);
    p = team();
    p.put("w:tide1", watch(), asha.id);
    follow(p, asha, "tide1");
    follow(p, ben, "tide1");
  });
  afterEach(() => { vi.useRealTimers(); });

  it("asks for the page once an hour, however many wait for it", async () => {
    const s = site(), a = computer(asha, p, s), b = computer(ben, p, s);
    await Promise.all([a.round(), b.round()]);
    expect(s.looks).toBe(1);
    for (let i = 1; i <= 24; i++) { at(START + i * 5 * MIN); await a.round(); await b.round(); }
    expect(s.looks).toBe(3);
    expect(p.paths[0]).toBe("GET orgs/org1/collab/workspace/ws1/dev.mini.browser/team-watches");
  });

  it("tells everybody who waits, once, and not somebody who does not", async () => {
    const vic = { id: "u_vic", name: "Vic" }, s = site(), all = [computer(asha, p, s), computer(ben, p, s), computer(vic, p, s)];
    follow(p, vic);
    const [a, b, v] = all as [typeof all[0], typeof all[0], typeof all[0]];
    const round = async () => { for (const c of all) await c.round(); };
    await round();
    later(HOUR); s.text = SHUT;
    await round(); await round(); later(5 * MIN); await round();
    expect(a.notices).toEqual(["“Tide tables” changed: The harbour gate stays shut until the repairs are finished"]);
    expect(b.notices).toEqual(a.notices);
    expect(v.notices).toEqual([]);
    expect([...new Set(v.removed)]).toEqual(["team.watch"]);
  });

  it("says nothing of changes from before the person asked to be told on this computer", async () => {
    const s = site(), a = computer(asha, p, s);
    await a.round();
    later(HOUR); s.text = SHUT;
    await a.round();
    const laptop = computer(asha, p, s);
    await laptop.round();
    expect(laptop.notices).toEqual([]);
    expect(laptop.kv.get(heardKey(scope, "tide1"))).toBe(1);
  });

  it("goes on from another computer when the one that looked is off, and says a change is not sure then", async () => {
    p.put("w:tide1", watch({ board: true }), asha.id);
    const s = site(), on = board(), a = computer(asha, p, s, on), b = computer(ben, p, s, on);
    await a.round();
    // Asha's Mini is closed. Ben's gives it a little longer than the hour, then looks.
    later(HOUR + 5 * MIN); await b.round();
    expect(s.looks).toBe(1);
    later(15 * MIN); s.text = SHUT; await b.round();
    expect(s.looks).toBe(2);
    expect(state(p)).toMatchObject({ n: 1, by: ben, changes: [{ unsure: true, now: SHUT }] });
    expect(b.notices).toEqual(["“Tide tables” may have changed, or it looks different on another teammate’s computer."]);
    // No task of something nobody is sure of. The next change on the same computer is one.
    expect(on.tasks).toEqual([]);
    later(HOUR); s.text = DONE; await b.round();
    expect(on.tasks).toHaveLength(1);
  });

  it("is sure of words that came to the page, whoever looks", async () => {
    p.put("w:tide1", watch({ ask: "when it says “small boats”" }), asha.id);
    const s = site(), a = computer(asha, p, s), b = computer(ben, p, s);
    await a.round();
    later(2 * HOUR); s.text = DONE; await b.round();
    expect(state(p)?.changes?.[0]).toEqual({ n: 1, at: clock, now: DONE });
    // Still there at the next look: that is not news again.
    later(HOUR); await b.round();
    expect(state(p)?.n).toBe(1);
  });

  it("lets another computer try when one was closed in the middle of a look", async () => {
    const s = site(), a = computer(asha, p, s), b = computer(ben, p, s);
    s.during = () => { p.status = 500; };
    await a.round();
    p.status = 200; s.during = undefined;
    expect(state(p)?.busy).toBe(START + 3 * MIN);
    later(2 * MIN); await b.round();
    expect(s.looks).toBe(1);
    later(20 * MIN); await b.round();
    expect(s.looks).toBe(2);
    expect(state(p)?.busy).toBeUndefined();
  });

  it("drops what it saw when the watch was removed or looked at anew meanwhile", async () => {
    const s = site(), a = computer(asha, p, s);
    s.during = () => { for (const k of ["w", "c"]) p.drop(`${k}:tide1`); };
    await a.round();
    expect(state(p)).toBeUndefined();
    expect(a.notices).toEqual([]);
  });

  it("starts afresh when somebody points the watch at another page, and goes on when only its name or pace changed", async () => {
    const s = site(), a = computer(asha, p, s);
    await a.round();
    p.put("w:tide1", watch({ title: "Tides", every: 360, by: ben }), ben.id);
    later(HOUR); s.text = SHUT; await a.round();
    expect(state(p)?.n).toBe(1);
    p.put("w:tide1", watch({ url: "https://boats.example/", by: ben }), ben.id);
    s.text = DONE; await a.round();
    expect(state(p)).toMatchObject({ aim: aimOf({ url: "https://boats.example/" }), n: 0 });
    expect(p.open(`x/x/x/x/x/x/${seenRoom("tide1")}`).get<TeamSeen>("seen")?.text).toContain(DONE);
  });

  it("keeps what is wrong with a page, never as a change, and asks less often", async () => {
    const s = site(), a = computer(asha, p, s);
    await a.round();
    s.status = 401;
    for (let i = 0; i < 60; i++) { later(HOUR); await a.round(); }
    expect(s.looks).toBeLessThan(12);
    expect(state(p)).toMatchObject({ n: 0, at: START, run: { problem: { code: "sign_in", since: START + HOUR } } });
    s.status = 200; later(25 * HOUR); await a.round();
    expect(state(p)?.run?.problem).toBeUndefined();
    expect(a.notices).toEqual([]);
  });

  it("stops asking once the person has left the team, and waits while the Portal is away", async () => {
    const s = site(), a = computer(asha, p, s);
    p.status = 503; await a.round();
    expect(a.removed).toEqual([]);
    p.status = 404; await a.round();
    expect(a.removed).toEqual(["team.watch"]);
    expect(s.looks).toBe(0);
  });

  it("looks at one page on a press, also before its time", async () => {
    const s = site(), a = computer(asha, p, s);
    p.put("w:boat1", watch({ url: "https://boats.example/", title: "Boats" }), asha.id);
    follow(p, asha, "tide1", "boat1");
    expect(await a.round("tide1")).toMatchObject({ looked: 1, page: "read" });
    expect(await a.round("tide1")).toMatchObject({ looked: 1, page: "read" });
    expect(s.looks).toBe(2);
  });

  describe("a task for each change", () => {
    const setUp = async (on = board(), s = site()) => {
      p.put("w:tide1", watch({ board: true }), asha.id);
      const a = computer(asha, p, s, on), b = computer(ben, p, s, on);
      await a.round();
      later(HOUR); s.text = SHUT;
      return { on, s, a, b };
    };

    it("is made once, by whichever computer is first", async () => {
      const { on, a, b } = await setUp();
      await Promise.all([a.round(), b.round()]);
      for (let i = 0; i < 6; i++) { later(5 * MIN); await Promise.all([a, b].map((c) => c.round())); }
      expect(on.tasks).toEqual([{ id: "tsk_1", title: "Page changed: Tide tables", done: false,
        notes: "https://tides.example/\n\nBefore: The harbour gate is open to every boat this week\n\nNow: The harbour gate stays shut until the repairs are finished\n\nSeen 2026-12-24 10:00 UTC. Added by a page your team watches in the Browser." }]);
      expect(task(p)).toMatchObject({ n: 1, state: "made", task: "tsk_1" });
    });

    it("is not made when nobody asked for it, nor for a change from before they did", async () => {
      const on = board(), s = site(), a = computer(asha, p, s, on);
      await a.round();
      later(HOUR); s.text = SHUT; await a.round();
      p.put("w:tide1", watch({ board: true, by: ben }), ben.id);
      later(5 * MIN); await a.round();
      expect(on.tasks).toEqual([]);
      expect(on.asked).toBe(0);
    });

    it("is found again when only the answer was lost", async () => {
      const { on, a, b } = await setUp();
      on.lose = true;
      await a.round();
      later(10 * MIN); await b.round();
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ state: "made", task: "tsk_1" });
    });

    it("is not made twice when Mini closed before it could say that it was made", async () => {
      const { on, a, b } = await setUp();
      const invoke = a.ctx.invoke;
      a.ctx.invoke = async (action, input) => { const r = await invoke?.(action, input); if (action === "teamboard.task.create.v1") p.status = 500; return r; };
      await a.round();
      p.status = 200;
      expect(task(p)?.state).toBe("making");
      later(2 * MIN); await b.round();
      later(5 * MIN); await b.round();
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ state: "made", task: "tsk_1" });
    });

    it("waits for a computer that has the Board", async () => {
      const on = board(), s = site();
      p.put("w:tide1", watch({ board: true }), asha.id);
      const a = computer(asha, p, s, on, false), b = computer(ben, p, s, on);
      await a.round();
      later(HOUR); s.text = SHUT; await a.round();
      expect(task(p)).toBeUndefined();
      await b.round();
      expect(on.tasks).toHaveLength(1);
    });

    it("does not come on top of an earlier one that is still open", async () => {
      const { on, s, a } = await setUp();
      await a.round();
      later(HOUR); s.text = DONE; await a.round();
      expect(on.tasks).toHaveLength(1);
      expect(task(p)).toMatchObject({ n: 2, state: "open", task: "tsk_1" });
      (on.tasks[0] as Task).done = true;
      later(HOUR); s.text = KEEPER; await a.round();
      expect(on.tasks).toHaveLength(2);
      expect(task(p)).toMatchObject({ n: 3, state: "made", task: "tsk_2" });
    });
  });

  it("tells nothing twice when the page’s lines could not be kept", async () => {
    const s = site(), a = computer(asha, p, s), lines = p.open(`x/x/x/x/x/x/${seenRoom("tide1")}`);
    await a.round();
    const kept = lines.get<TeamSeen>("seen");
    later(HOUR); s.text = SHUT; await a.round();
    // As if Mini had closed between the two writes: the older lines are still there.
    lines.put("seen", kept, asha.id);
    later(HOUR); await a.round(); later(HOUR); await a.round();
    expect(state(p)?.n).toBe(1);
    expect(a.notices).toHaveLength(1);
  });

  it("does not take the end of a very long page for news", async () => {
    const s = site(), long = (n: number) => Array.from({ length: 1500 }, (_, i) => `Entry ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i / 26) % 26))}${String.fromCharCode(97 + ((i / 676) % 26))} in the harbour book tells of a boat and its crew`).slice(0, n).join("</p><p>");
    const a = computer(asha, p, s);
    s.text = long(1400); await a.round();
    later(HOUR); await a.round();
    later(HOUR); s.text = long(1402); await a.round();
    expect(state(p)?.n).toBe(0);
    later(HOUR); s.text = `${SHUT}</p><p>${long(1402)}`; await a.round();
    expect(state(p)?.changes?.[0]?.now).toBe(SHUT);
  });

  it("waits with its notice until the person's quiet hours end", async () => {
    const day = new Date(START), night = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 0).getTime(), s = site(), a = computer(asha, p, s);
    at(night); await a.round();
    s.text = "The tide tables of the new year are out.";
    at(night + 2 * 60 * MIN); await a.round();
    expect([state(p)?.changes?.length, a.notices]).toEqual([1, []]);
    at(night + 9 * 60 * MIN); await a.round();
    expect(a.notices).toHaveLength(1);
  });

  it("tells of a page that changes at every look only now and then", async () => {
    const s = site(), a = computer(asha, p, s), said = [OPEN, SHUT, DONE, KEEPER];
    for (let i = 0; i < 12; i++) { s.text = said[i % 4] as string; await a.round(); later(HOUR); }
    expect(state(p)?.n).toBe(11);
    expect(a.notices.length).toBeLessThan(5);
  });

  it("never asks for a page this person never keeps, or one on their own network", async () => {
    const s = site(), a = computer(asha, p, s);
    a.kv.set("browser.lookAgainNever", { v: 1, hosts: ["tides.example"] });
    await a.round();
    expect(await a.round("tide1")).toMatchObject({ page: "never_kept" });
    expect(s.looks).toBe(0);
    expect(state(p)).toBeUndefined();
  });

  it("says that a page moved, tells nobody of it as news, and keeps where it leads to itself", async () => {
    const s = site(), a = computer(asha, p, s);
    p.put("w:tide1", watch({ url: "https://tides.example/harbour/tables" }), asha.id);
    await a.round();
    expect(p.open("a/b/c/d/e/f/team-watch.tide1").get<TeamSeen>("seen")?.home).toBe("https://tides.example/harbour/tables");
    const { answer } = s;
    s.answer = async (url) => ({ ...await answer(url), url: "https://other.example/offers?for=asha-key", body: `<title>Offers</title><p>${"Boats and ropes and paint for everyone who sails in the summer. ".repeat(20)}</p>` });
    later(HOUR); await a.round();
    expect(state(p)).toMatchObject({ n: 0, run: { problem: { code: "moved" } } });
    expect(JSON.stringify([...p.rows.values()])).not.toContain("asha-key");
    expect(a.notices).toEqual([]);
  });

  it("does not look where the organisation or a permission forbids it, writes no trouble of its own, and leaves it to a teammate", async () => {
    const s = site(), closed = site(), a = computer(asha, p, closed), b = computer(ben, p, s);
    a.ctx.policy = { browser: { httpsOnly: true } };
    p.put("w:tide1", watch({ url: "http://tides.example/" }), asha.id);
    expect(await a.round("tide1")).toMatchObject({ looked: 0, page: "blocked" });
    expect(await firstLook(a.ctx, "http://tides.example/", "")).toMatchObject({ ok: false, problem: "blocked" });
    expect(closed.looks).toBe(0);
    expect(state(p)).toBeUndefined();
    a.ctx.policy = undefined;
    closed.refuse = { code: "capability_not_granted" };
    await a.round();
    expect(state(p)?.run?.problem).toBeUndefined();
    // Hers for a quarter of an hour, then anybody's.
    for (let i = 0; i < 4; i++) { later(5 * MIN); await a.round(); await b.round(); }
    expect(s.looks).toBe(1);
    expect(state(p)?.seenBy?.name).toBe("Ben");
  });

  it("looks once before a page is shared, and says when it needs a sign-in or is so already", async () => {
    const s = site(), { ctx } = computer(asha, p, s);
    expect(await firstLook(ctx, "https://tides.example/", "")).toMatchObject({ ok: true, title: "Tide tables", says: expect.stringContaining(OPEN) });
    expect(await firstLook(ctx, "https://tides.example/", "when it says “open to every boat”")).toMatchObject({ ok: true, already: true, says: OPEN });
    s.status = 401;
    expect(await firstLook(ctx, "https://tides.example/", "")).toMatchObject({ ok: false, problem: "sign_in" });
    expect(await firstLook(ctx, "http://192.168.1.4/", "")).toMatchObject({ ok: false, problem: "not_public" });
  });

  it("does not believe what is written in somebody else’s name", async () => {
    const s = site(), a = computer(asha, p, s);
    p.put("w:fake1", watch({ url: "https://fake.example/", by: asha }), ben.id);
    p.put(`f:${asha.id}`, { v: 1, on: ["tide1", "fake1"], by: asha }, ben.id);
    expect(teamWatchRows([...p.rows].map(([id, e]) => ({ id, value: e.value, seq: e.seq, by: e.by, at: e.at })), asha.id)).toMatchObject([{ id: "tide1", told: false }]);
    await a.round();
    expect(s.looks).toBe(0);
  });
});
