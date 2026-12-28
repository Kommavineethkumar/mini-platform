// A board goes to another workspace: Canvas's five steps (src/move) over the real worker, with a store for each workspace and, for a
// team's boards, what Mini's window does with the rooms a step names.
import { readWrites, type MoveParcel, type Needs, type RoomRow, type RoomRows } from "@mini/types/moveWork";
import { describe, expect, it } from "vitest";
import { boardsKey, type Boards, lapsed, LEFT_MS, MAX_BOARDS, readBoards } from "../src/boards";
import { chatBoard } from "../src/chatBoard";
import { readRoom } from "../src/collab";
import type { BoardBody } from "../src/move/model";
import worker from "../src/worker";

const TOKEN = "mf0abcde0123456789xyz", HOME = { workspace: "local:ws_1" }, AWAY = { workspace: "local:ws_2" };
const TEAM = { account: "acc", org: "org", workspace: "acc/wsp_team" }, TEAM_2 = { account: "acc", org: "org", workspace: "acc/wsp_two" };
const PLAN = "canvas.copy.plan", MOVED = `canvas.copy.${TOKEN}`, THERE = `canvas.team.${TOKEN}`, BRIEF = "canvas.team.brief01";

/** One workspace on this device: its storage, as the host keeps it, and the worker asked there. */
function place(context: object, kv: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(structuredClone(kv))), same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const hooks: { before?: (op: string, args: Record<string, unknown>) => void } = {};
  const ctx = {
    actor: { kind: "user" } as object, context, settings: {}, log() {},
    async cap(_cap: string, op: string, args: { key: string; keys: string[]; prefix: string; limit: number; entries: Record<string, unknown>; checks: Record<string, { present: boolean; value?: unknown }> }) {
      hooks.before?.(op, args);
      const under = () => [...store.keys()].filter((k) => k.startsWith(args.prefix)).sort();
      if (op === "get") return { value: structuredClone(store.get(args.key) ?? null) };
      if (op === "getMany") { if (args.keys.length > 500) throw new Error("too many keys"); return { values: Object.fromEntries(args.keys.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) }; }
      if (op === "list") return { keys: under() };
      if (op === "getPrefix") { if (args.limit > 2000) throw new Error("limit"); return { entries: under().slice(0, args.limit).map((key) => ({ key, value: structuredClone(store.get(key)) })) }; }
      if (op === "setMany" || op === "compareExchangeMany") {
        if (Object.keys(args.entries).length > 500) throw new Error("too many keys");
        if (op === "compareExchangeMany" && !Object.entries(args.checks).every(([k, c]) => (c.present ? store.has(k) && same(store.get(k), c.value) : !store.has(k)))) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries)) store.set(k, structuredClone(v));
        return { swapped: true };
      }
      throw new Error(`may not ${op}`);
    },
  };
  const act = (what: string, input: object) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<Record<string, unknown>>>)[`canvas.move.${what}.v1`]?.(structuredClone(input), ctx) as Promise<Record<string, unknown>>;
  return { store, ctx, act, hooks, list: (): Boards => readBoards(store.get(boardsKey((context as { workspace: string }).workspace))) };
}
/** The team's workspace: what Mini's window does with what a step needs and writes, fifty at a time, as the Portal takes them. */
function team(context: object = TEAM) {
  const at = place(context), rooms = new Map<string, Map<string, { value: unknown; seq: number }>>(), beside = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const cut = { after: Infinity };
  const room = (n: string) => { const r = rooms.get(n) ?? new Map<string, { value: unknown; seq: number }>(); rooms.set(n, r); return r; };
  const put = (n: string, id: string, value: unknown) => room(n).set(id, { value: structuredClone(value), seq: ++seq });
  const step = async (what: string, input: object) => {
    let out = await at.act(what, input);
    if ("need" in out) {
      const got: RoomRows = {};
      for (const { room: n, ids } of (out as unknown as Needs).need) got[n] = [...room(n)].filter(([id]) => !ids || ids.includes(id)).map(([id, e]): RoomRow => ({ id, ...structuredClone(e) }));
      out = await at.act(what, { ...input, rooms: got });
    }
    const writes = readWrites(JSON.parse(JSON.stringify(out.writes ?? [])));
    if (!writes) throw new Error("not what to write");
    for (const w of writes) for (const o of w.ops) {
      if (cut.after-- <= 0) throw new Error("connection lost");
      if (o.op === "arr") { beside.set(w.room, { ...beside.get(w.room), [o.key as string]: o.value }); seq++; continue; }
      if (o.ifSeq !== undefined && o.ifSeq !== (room(w.room).get(o.id)?.seq ?? 0)) throw new Error("Someone changed it at the same moment. Try again.");
      if (o.op === "set") put(w.room, o.id, o.value); else room(w.room).delete(o.id);
    }
    return out;
  };
  /** The board as the app reads it. */
  const doc = (n: string) => Object.fromEntries(readRoom({ entries: () => [...room(n)].map(([id, e]) => ({ id, ...e })) as never, arrangement: () => (beside.get(n) ?? {}) as never }).doc);
  return { ...at, room, put, step, doc, cut };
}

const box = (over: object = {}) => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 10, y: 20, w: 100, h: 60, rot: 0, fill: "neutral", stroke: "neutral", ...over });
const stored = (value: unknown, seq: number) => ({ value, seq, by: "me", at: 1 });
const room = (name: string, shapes: Record<string, unknown>, more: object = {}) => {
  const rows = Object.entries(shapes);
  return { ...Object.fromEntries(rows.map(([id, s], i) => [`collab/v1/p/${name}/e/${id}`, stored(s, i + 1)])), [`collab/v1/p/${name}/a/coords`]: stored({ relativeAfter: 0 }, rows.length + 1), [`collab/v1/p/${name}/meta`]: { v: 1, head: rows.length + 1 }, ...more };
};
const own = (workspace: string, boards: object[], gone: object[] = []) => ({ [boardsKey(workspace)]: { v: 1, boards, gone } });
const SHAPES = {
  "a:1": box({ kind: "frame", text: "Plan", w: 400, h: 300, notes: "Say hello", madeIn: { app: "builder", name: "Tracker", at: 5 } }),
  "a:2": box({ parent: { id: "a:1", pos: "V" }, text: "Fix login", thing: { kind: "task", id: "t1", title: "Fix login" } }),
  "a:3": box({ text: "Kitchen", thing: { kind: "note", id: "n1", title: "Kitchen" } }),
  "a:4": box({ kind: "sticky", fill: "accent", text: "A line", source: { kind: "document", path: "Papers/Bill.pdf", page: 2 } }),
  "a:5": box({ kind: "sticky", fill: "accent", text: "A page", source: { kind: "page", url: "https://example.com/" } }),
  "a:6": box({ kind: "sticky", fill: "accent", text: "Far", thing: undefined, source: { kind: "note", id: "n9", place: { workspace: "local:ws_9" } } }),
};
delete (SHAPES["a:6"] as { thing?: unknown }).thing;
const VERSION = { v: 1, at: 5, by: ["Ann"], base: null, set: { "a:3": SHAPES["a:3"] }, del: [], name: "First" };
const plan = () => place(HOME, {
  ...own("local:ws_1", [{ id: "canvas.copy.one", title: "One", at: 1 }, { id: PLAN, title: "Plan", at: 50 }, { id: "canvas.copy.two", title: "Two", at: 2 }]),
  ...room(PLAN, SHAPES), ...room("canvas.saved.plan", { "m:1": VERSION }), ...room("canvas.past.plan", { "m:2": { ...VERSION, name: undefined } }),
});
const give = async (at: { act(what: string, input: object): Promise<unknown> }, key = `mine:${PLAN}`) => (await at.act("give", { key })) as MoveParcel;
const shapesOf = (at: { store: Map<string, unknown> }, name: string) => Object.fromEntries([...at.store].flatMap(([k, v]) => { const [, id] = k.split(`collab/v1/p/${name}/e/`); return id ? [[id, (v as { value: unknown }).value]] : []; })) as Record<string, Record<string, unknown>>;
const took = async (at: { act(what: string, input: object): Promise<unknown> }, parcel: MoveParcel, from: object = HOME) => (await at.act("take", { token: TOKEN, from, parcel })) as { key: string; title: string; mark: string };

describe("a board of the person's own", () => {
  it("goes whole to another workspace of theirs, its links lead back, and Undo puts all as it was", async () => {
    const a = plan(), b = place(AWAY), before = structuredClone([...a.store]);
    const p = await give(a);
    expect(p).toMatchObject({ title: "Plan", kind: "board", shared: false, linksHere: 3, mine: ["Earlier versions"], goes: ["6 shapes", "Speaker notes"], stays: ["Which apps were made from its frames"] });
    expect(p).not.toHaveProperty("copyOnly"); expect(p).not.toHaveProperty("notTeam");
    expect([...a.store]).toEqual(before);

    const out = await took(b, p);
    expect(out).toMatchObject({ key: `mine:${MOVED}`, title: "Plan" });
    expect(b.list().boards).toMatchObject([{ id: MOVED, title: "Plan" }]);
    const { madeIn: _, ...frame } = SHAPES["a:1"] as Record<string, unknown>;
    expect(shapesOf(b, MOVED)).toEqual({
      ...SHAPES, "a:1": frame,
      "a:2": { ...SHAPES["a:2"], thing: { kind: "task", id: "t1", title: "Fix login", place: HOME } }, "a:3": { ...SHAPES["a:3"], thing: { kind: "note", id: "n1", title: "Kitchen", place: HOME } },
      "a:4": { ...SHAPES["a:4"], source: { kind: "document", path: "Papers/Bill.pdf", page: 2, place: HOME } },
    });
    expect(shapesOf(b, `canvas.saved.${TOKEN}`)["m:1"]).toMatchObject({ name: "First", set: { "a:3": { thing: { place: HOME } } } });
    expect(shapesOf(b, `canvas.past.${TOKEN}`)["m:2"]).toMatchObject({ by: ["Ann"] });
    // The app reads it as it was laid out: every shape in its frame's coordinates.
    expect(b.store.get(`collab/v1/p/${MOVED}/a/coords`)).toMatchObject({ value: { relativeAfter: 0 } });
    // Asked again after an answer that never came: one board, not two.
    const kept = structuredClone([...b.store]);
    expect(await took(b, p)).toEqual(out);
    expect([...b.store]).toEqual(kept);

    const leave = { key: p.key, mark: p.mark, token: TOKEN };
    await a.act("leave", leave); await a.act("leave", leave);
    expect(a.list().boards.map((x) => x.id)).toEqual(["canvas.copy.one", "canvas.copy.two"]);
    expect(shapesOf(a, PLAN)).toEqual(SHAPES);
    // Kept for as long as Mini may offer Undo, and emptied like any deleted board after that.
    expect(lapsed(a.list(), Date.now() + 60_000)).toEqual([]);
    expect(lapsed(a.list(), Date.now() + LEFT_MS + 1000).map((x) => x.id)).toEqual([PLAN]);
    await a.act("back", { key: p.key, token: TOKEN }); await a.act("back", { key: p.key, token: TOKEN });
    expect([...a.store]).toEqual(before);
    await b.act("untake", { key: out.key, token: TOKEN, mark: out.mark }); await b.act("untake", { key: out.key, token: TOKEN, mark: out.mark });
    expect(b.list().boards).toEqual([]);
    expect(lapsed(b.list(), Date.now() + 60_000).map((x) => x.id)).toEqual([MOVED]);
  });

  it("is at home again when it comes back: what it leads to is of that workspace once more", async () => {
    const a = plan(), b = place(AWAY);
    const there = await took(b, await give(a)), back = await give(b, there.key);
    expect(back.linksHere).toBe(0);
    await took(a, back, AWAY);
    const { madeIn: _, ...frame } = SHAPES["a:1"] as Record<string, unknown>;
    expect(shapesOf(a, MOVED)).toEqual({ ...SHAPES, "a:1": frame });
  });

  it("changed meanwhile, renamed, or with a version named since: it stays, and nothing done there is thrown away", async () => {
    const edit = (at: ReturnType<typeof place>, name: string) => { at.store.set(`collab/v1/p/${name}/e/a:9`, stored(box(), 90)); at.store.set(`collab/v1/p/${name}/meta`, { v: 1, head: 90 }); };
    const rename = (at: ReturnType<typeof place>, ws: string) => { const l = at.list(); at.store.set(boardsKey(ws), { ...l, boards: l.boards.map((x) => ({ ...x, title: "Other" })) }); };
    const version = (at: ReturnType<typeof place>, id: string) => { at.store.set(`collab/v1/p/canvas.saved.${id}/e/m:7`, stored(VERSION, 7)); at.store.set(`collab/v1/p/canvas.saved.${id}/meta`, { v: 1, head: 7 }); };
    for (const [here, there] of [
      [(a: ReturnType<typeof place>) => edit(a, PLAN), (b: ReturnType<typeof place>) => edit(b, MOVED)],
      [(a: ReturnType<typeof place>) => rename(a, "local:ws_1"), (b: ReturnType<typeof place>) => rename(b, "local:ws_2")],
      [(a: ReturnType<typeof place>) => version(a, "plan"), (b: ReturnType<typeof place>) => version(b, TOKEN)],
    ] as const) {
      const a = plan(), b = place(AWAY), p = await give(a), out = await took(b, p);
      here(a); there(b);
      await expect(a.act("leave", { key: p.key, mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict" });
      expect(a.list().boards).toHaveLength(3);
      // A move that never left has nothing to bring back.
      await a.act("back", { key: p.key, token: TOKEN });
      expect(a.list().boards).toHaveLength(3);
      await expect(b.act("untake", { key: out.key, token: TOKEN, mark: out.mark })).rejects.toMatchObject({ code: "conflict" });
      expect(b.list().boards).toHaveLength(1);
    }
  });

  it("edited between the last look and the write: it stays", async () => {
    const a = plan(), p = await give(a);
    a.hooks.before = (op) => { if (op === "compareExchangeMany") a.store.set(`collab/v1/p/${PLAN}/meta`, { v: 1, head: 99 }); };
    await expect(a.act("leave", { key: p.key, mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict" });
    expect(a.list().boards).toHaveLength(3); expect(a.list().gone).toEqual([]);
  });

  it("cut off while it arrives: on no list until all of it is there, finished when asked again, or emptied", async () => {
    const p = await give(plan());
    for (const again of [true, false]) {
      const b = place(AWAY);
      let writes = 0;
      b.hooks.before = (op) => { if (op === "setMany" && ++writes === 3) throw new Error("closed"); };
      await expect(took(b, p)).rejects.toThrow("closed");
      expect(b.list().boards).toEqual([]);
      delete b.hooks.before;
      if (again) { await took(b, p); expect(Object.keys(shapesOf(b, MOVED))).toHaveLength(6); expect(b.list().boards).toHaveLength(1); continue; }
      await b.act("untake", { key: "", token: TOKEN });
      expect(b.list()).toMatchObject({ boards: [], gone: [{ id: MOVED }] });
      // And taken again after that, it is a board like any other.
      await took(b, p);
      expect(b.list()).toMatchObject({ boards: [{ id: MOVED, title: "Plan" }], gone: [] });
    }
    // An Undo with nothing there changes nothing.
    const c = place(AWAY);
    await c.act("untake", { key: "", token: TOKEN });
    expect(c.store.size).toBe(0);
  });

  it("the first board can only be copied, with its name; a chat's board, one that is gone and one of a newer Canvas do not go at all", async () => {
    const a = place(HOME, { ...room("canvas", SHAPES), ...own("local:ws_1", [{ id: PLAN, title: "Plan", at: 1 }]), ...room(PLAN, { "a:1": { ...box(), x: "far" } }) }), p = await give(a, "mine:canvas");
    expect(p).toMatchObject({ title: "Personal canvas", copyOnly: expect.stringContaining("first board") });
    await expect(a.act("leave", { key: p.key, mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "forbidden" });
    expect(await took(place(AWAY), p)).toMatchObject({ title: "Personal canvas" });
    await expect(give(a, "mine:canvas.copy.none")).rejects.toMatchObject({ code: "not_found" });
    await expect(give(a, `mine:${chatBoard("conv_abcdef12")}`)).rejects.toMatchObject({ code: "forbidden" });
    await expect(give(a)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Update Mini") });
  });

  it("a board in the first Canvas's coordinates arrives laid out as it is", async () => {
    const a = plan();
    a.store.delete(`collab/v1/p/${PLAN}/a/coords`);
    const b = place(AWAY); await took(b, await give(a));
    expect(shapesOf(b, MOVED)["a:2"]).toMatchObject({ x: 0, y: 0 });
  });

  it("full lists and boards too large say so, and nothing is written", async () => {
    const p = await give(plan()), many = Array.from({ length: MAX_BOARDS }, (_, i) => ({ id: `canvas.copy.b${i}`, title: `B${i}`, at: i }));
    const b = place(AWAY, own("local:ws_2", many)), before = b.store.size;
    await expect(took(b, p)).rejects.toMatchObject({ message: expect.stringContaining("100 boards") });
    expect(b.store.size).toBe(before);

    // A move that left a list which is full again can't come back over another board, and says why; the board is still kept.
    const a = plan(); await a.act("leave", { key: p.key, mark: p.mark, token: TOKEN });
    a.store.set(boardsKey("local:ws_1"), { ...a.list(), boards: many });
    await expect(a.act("back", { key: p.key, token: TOKEN })).rejects.toMatchObject({ code: "too_large" });
    expect(a.list().gone.map((x) => x.id)).toEqual([PLAN]);
    await expect(place(HOME).act("back", { key: p.key, token: TOKEN })).rejects.toMatchObject({ code: "not_found" });

    // A share of what one call carries: the past is left behind first, and is named among what stays; a board larger than that says so.
    const big = (n: number, size: number, past = 0) => place(HOME, { ...own("local:ws_1", [{ id: PLAN, title: "Plan", at: 50 }]), ...room(PLAN, Object.fromEntries(Array.from({ length: n }, (_, i) => [`a:${i + 1}`, box({ code: "x".repeat(size) })]))), ...(past ? room("canvas.past.plan", { "m:1": { ...VERSION, more: "x".repeat(past) } }) : {}) });
    const heavy = await give(big(120, 32_000, 3_000_000));
    expect(heavy).toMatchObject({ stays: ["Earlier versions, too large to go along"], body: { past: [] } });
    expect(heavy.mine).toEqual([]); expect(heavy).not.toHaveProperty("notTeam");
    expect(await give(big(140, 32_000))).toMatchObject({ notTeam: expect.stringContaining("too large") });
    expect(await give(big(1, 65_400))).toMatchObject({ notTeam: expect.stringContaining("too large") });
    await expect(give(big(210, 32_000))).rejects.toMatchObject({ code: "too_large" });
  });

  it("much worked on, with more rows than one read of storage gives: every shape goes", async () => {
    const tombs = Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [`collab/v1/p/${PLAN}/e/a:${1000 + i}`, { tomb: true, seq: i, by: "me", at: 1 }]));
    const a = plan(); for (const [k, v] of Object.entries(tombs)) a.store.set(k, v);
    const b = place(AWAY); await took(b, await give(a));
    expect(Object.keys(shapesOf(b, MOVED))).toHaveLength(6);
  });
});

describe("with a team", () => {
  it("for everyone there: only what they can open stays a link, nobody's past goes along, and Undo leaves nothing", async () => {
    const p = await give(plan()), t = team();
    const out = await t.step("take", { token: TOKEN, from: HOME, parcel: p, team: true });
    expect(out).toMatchObject({ key: THERE, title: "Plan" });
    const doc = t.doc(THERE) as Record<string, Record<string, unknown>>;
    expect(doc["a:2"]).toEqual(box({ parent: { id: "a:1", pos: "V" }, text: "Fix login" }));
    expect(doc["a:3"]).toEqual(box({ text: "Kitchen" }));
    expect(doc["a:4"]).not.toHaveProperty("source"); expect(doc["a:6"]).not.toHaveProperty("source");
    expect(doc["a:5"]).toEqual(SHAPES["a:5"]);
    expect(t.room("canvas.boards").get(THERE)?.value).toMatchObject({ title: "Plan", by: { id: "moved", name: "" } });
    for (const secret of ["First", "local:ws_1", "Bill.pdf", "n1"]) expect(JSON.stringify([...t.room(THERE), ...t.room("canvas.boards")])).not.toContain(secret);
    // Asked again: the same board, untouched.
    const seqs = [...t.room(THERE)].map(([, e]) => e.seq);
    expect(await t.step("take", { token: TOKEN, from: HOME, parcel: p, team: true })).toMatchObject({ mark: out.mark });
    expect([...t.room(THERE)].map(([, e]) => e.seq)).toEqual(seqs);
    await t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true }); await t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true });
    expect(t.room(THERE).size + t.room("canvas.boards").size).toBe(0);
  });

  it("cut off on the way there, or on the way out again: on nobody's list, and asking again finishes it", async () => {
    const p = await give(plan()), t = team();
    t.cut.after = 4;
    await expect(t.step("take", { token: TOKEN, from: HOME, parcel: p, team: true })).rejects.toThrow("lost");
    expect(t.room("canvas.boards").size).toBe(0);
    t.cut.after = Infinity;
    const out = await t.step("take", { token: TOKEN, from: HOME, parcel: p, team: true });
    expect(Object.keys(t.doc(THERE))).toHaveLength(6);
    t.cut.after = 3;
    await expect(t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true })).rejects.toThrow("lost");
    expect(t.room("canvas.boards").size).toBe(0);
    t.cut.after = Infinity;
    await t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true });
    expect(t.room(THERE).size).toBe(0);
  });

  it("what a teammate drew, said or renamed there is never thrown away by an Undo, nor is a board one of them removed", async () => {
    const p = await give(plan());
    const put = { token: TOKEN, from: HOME, parcel: p, team: true };
    for (const did of ["drew", "said", "renamed"]) {
      const t = team(), out = await t.step("take", put), row = t.room("canvas.boards").get(THERE)?.value as object;
      if (did === "drew") t.put(THERE, "b:1", box()); else if (did === "said") t.put(`canvas-feedback.team.${TOKEN}`, "c1", { text: "Nice" }); else t.put("canvas.boards", THERE, { ...row, title: "Ours" });
      await expect(t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true }), did).rejects.toMatchObject({ code: "conflict" });
      expect(t.room("canvas.boards").size).toBe(1);
    }
    const t = team(), out = await t.step("take", put);
    t.put("canvas.boards", THERE, { ...(t.room("canvas.boards").get(THERE)?.value as object), gone: { id: "usr_2", name: "Bo", at: 5 } });
    await t.step("untake", { key: THERE, token: TOKEN, mark: out.mark, team: true });
    expect(t.room(THERE).size).toBe(6);
  });

  const brief = () => {
    const t = team();
    t.put("canvas.boards", BRIEF, { title: "Brief", by: { id: "usr_2", name: "Bo" }, at: 3 });
    t.put(BRIEF, "a:1", SHAPES["a:2"] && box({ text: "Fix login", thing: { kind: "task", id: "t1", title: "Fix login" } }));
    t.put(BRIEF, "a:2", box({ kind: "sticky", fill: "accent", text: "A line" }));
    return t;
  };
  it("out of a team: its tasks still lead there, what this device knows of it comes along, and it is marked as any removed board", async () => {
    const t = brief(), was = structuredClone(t.room("canvas.boards").get(BRIEF)?.value);
    t.store.set("mini.canvas.sources.v1", { v: 1, rows: [{ board: `w:acc/org/acc/wsp_team|${BRIEF}`, shape: "a:2", source: { kind: "note", id: "n1" }, at: 1 }, { board: "w:other|", shape: "a:1", source: { kind: "note", id: "n2" }, at: 1 }] });
    const p = (await t.step("give", { key: BRIEF })) as unknown as MoveParcel;
    expect(p).toMatchObject({ title: "Brief", shared: true, linksHere: 1, mine: ["1 link to a thing only you can open"], stays: ["Comments and chat", "Earlier versions", "Workshops and tasks made from it"] });
    const b = place(TEAM_2); await took(b, p, TEAM);
    expect(shapesOf(b, MOVED)).toMatchObject({ "a:1": { thing: { id: "t1", place: { workspace: "acc/wsp_team" } } }, "a:2": { source: { kind: "note", id: "n1", place: { workspace: "acc/wsp_team" } } } });
    // For everyone in the other team, the task still leads to where it is, and what is only this person's does not go.
    const other = team(TEAM_2); await other.step("take", { token: TOKEN, from: TEAM, parcel: p, team: true });
    expect(other.doc(THERE)).toMatchObject({ "a:1": { thing: { id: "t1", place: { workspace: "acc/wsp_team" } } } });
    expect(other.doc(THERE)["a:2"]).not.toHaveProperty("source");

    const leave = { key: BRIEF, mark: p.mark, token: TOKEN, me: { id: "usr_1", name: "Ann" } };
    await expect(t.step("leave", { ...leave, me: undefined })).rejects.toMatchObject({ code: "forbidden" });
    await t.step("leave", leave); await t.step("leave", leave);
    expect(t.room("canvas.boards").get(BRIEF)?.value).toMatchObject({ title: "Brief", by: { id: "usr_2" }, gone: { id: "usr_1", name: "Ann", moved: TOKEN } });
    expect(t.room(BRIEF).size).toBe(2);
    await expect(t.step("give", { key: BRIEF })).rejects.toMatchObject({ code: "not_found" });
    await t.step("back", { key: BRIEF, token: TOKEN }); await t.step("back", { key: BRIEF, token: TOKEN });
    expect(t.room("canvas.boards").get(BRIEF)?.value).toEqual({ ...(was as object), gone: null });
  });

  it("changed by a teammate meanwhile, it stays; removed by one since, an Undo leaves that as it is", async () => {
    const t = brief(), p = (await t.step("give", { key: BRIEF })) as unknown as MoveParcel, leave = { key: BRIEF, mark: p.mark, token: TOKEN, me: { id: "usr_1", name: "Ann" } };
    t.put(BRIEF, "a:3", box());
    await expect(t.step("leave", leave)).rejects.toMatchObject({ code: "conflict" });
    expect(t.room("canvas.boards").get(BRIEF)?.value).not.toHaveProperty("gone");
    t.put("canvas.boards", BRIEF, { title: "Brief", by: { id: "usr_2", name: "Bo" }, at: 3, gone: { id: "usr_2", name: "Bo", at: 5 } });
    await t.step("back", { key: BRIEF, token: TOKEN });
    expect(t.room("canvas.boards").get(BRIEF)?.value).toMatchObject({ gone: { id: "usr_2" } });
  });

  it("the team's first board can only be copied, and a full list says so before anything is written", async () => {
    const t = brief(); t.put("canvas", "a:1", box());
    const p = (await t.step("give", { key: "canvas" })) as unknown as MoveParcel;
    expect(p).toMatchObject({ title: "Team canvas", shared: true, copyOnly: expect.stringContaining("first board") });
    await expect(t.step("leave", { key: "canvas", mark: p.mark, token: TOKEN, me: { id: "usr_1", name: "Ann" } })).rejects.toMatchObject({ code: "forbidden" });
    const full = team(TEAM_2);
    for (let i = 0; i < 50; i++) full.put("canvas.boards", `canvas.team.other${100 + i}`, { title: `B${i}`, by: { id: "u", name: "" }, at: i });
    await expect(full.step("take", { token: TOKEN, from: TEAM, parcel: p, team: true })).rejects.toMatchObject({ message: expect.stringContaining("50 boards") });
    expect(full.room(THERE).size).toBe(0);
  });

  it("an organisation's board goes to no personal workspace, and a board with something else among its shapes is refused", async () => {
    const t = brief(), p = (await t.step("give", { key: BRIEF })) as unknown as MoveParcel;
    await expect(took(place(HOME), p, TEAM)).rejects.toMatchObject({ code: "forbidden" });
    const body = p.body as BoardBody;
    for (const shapes of [[...body.shapes, ["a:7", { kind: "rect" }]], [["../x", box()]], "x"]) await expect(took(place(TEAM_2), { ...p, body: { ...body, shapes } }, TEAM)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("only the person may ask: no agent, no other app", async () => {
    const a = plan(), before = structuredClone([...a.store]);
    for (const actor of [{ kind: "agent", runId: "r", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.canvas" }, { kind: "external", agentId: "x", name: "x" }]) {
      a.ctx.actor = actor;
      for (const what of ["give", "take", "leave", "back", "untake"]) await expect(a.act(what, { key: `mine:${PLAN}`, token: TOKEN, mark: "m" })).rejects.toMatchObject({ code: "forbidden" });
    }
    expect([...a.store]).toEqual(before);
  });
});
