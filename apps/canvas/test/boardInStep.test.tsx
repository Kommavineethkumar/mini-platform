// @vitest-environment happy-dom
// Keeping the board in step (Trail, Labs): Builder's "Update the board" brings what an app put on the board up to date in place.
// Parts still in the app keep their stickies exactly as they are (and their comments); new parts arrive at the end of their
// frame; parts no longer in the app are dimmed and marked, never deleted, and the mark comes off when they come back; all of it
// is one step of Undo. Lab off, a view-only board: nothing changes. The plan is pure; the app runs on a faked host with real rooms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";
import type { WorkOutline } from "@mini/sdk";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, link: undefined as unknown,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params }; }, get settings() { return mocks.settings; }, get link() { return mocks.link; },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { arrivalRecord, INSTEP_KEY, inStepPlan, inStepWords, readInStep, sameWords, type InStepRecord } from "../src/boardInStep";
import { FEEDBACK_ROOM, newThread, validNote, type Note } from "../src/feedback";
import { sharedBoardKey } from "../src/feedbackLink";
import { arrivalOps, type BoardArrival } from "../src/handoff";
import { buildTree, transact, validShape, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { layerName } from "../src/review";
import { TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const ARRIVAL: BoardArrival = {
  id: "bld12345abc", from: "builder", title: "Launch tracker", about: "Track our launches",
  groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in"] }], back: { app: "builder", params: { project: "p1" } },
};
const NOW: WorkOutline = { title: "Launch tracker", groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Export"] }, { title: "Fields", items: ["Email"] }] };

/** A board with one arrival from Builder put down the way Canvas puts it down, and what this device kept of it. */
function arrived() {
  let n = 0;
  const nextId = () => `t:${++n}` as ShapeId;
  const empty: Doc = new Map();
  const placed = arrivalOps(ARRIVAL, { doc: empty, tree: buildTree(empty), beside: null, anchor: { x: 0, y: 0 }, nextId, source: "From Builder · 17 December 2026" });
  const doc = transact(empty, placed.ops).doc;
  const record = arrivalRecord("b|#bld12345abc", placed.ops, ARRIVAL.title);
  const byText = (d: Doc, text: string) => must([...d].find(([, s]) => (s as BoxShape).text === text)?.[0], text);
  return { doc, record, ids: placed.top as string[], nextId, byText };
}
const plan = (doc: Doc, o: { ids: string[]; record: InStepRecord | null; nextId: () => ShapeId }, outline: WorkOutline = NOW, now = 500) =>
  inStepPlan({ doc, tree: buildTree(doc), bounds: (id) => { const s = doc.get(id) as BoxShape | undefined; return s && s.parent.id === "root" ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; }, ids: o.ids, key: "b|#bld12345abc", record: o.record, outline, nextId: o.nextId, now });
const touched = (ops: readonly DocOp[]) => new Set(ops.map((op) => op.id));

describe("inStepPlan: what an update does to the board", () => {
  it("keeps a part still in the app exactly as it is, adds new parts in their frame and a new frame, and dims what is gone", () => {
    const a = arrived();
    const p = must(plan(a.doc, a));
    const signUp = a.byText(a.doc, "Sign up"), logIn = a.byText(a.doc, "Log in"), launches = a.byText(a.doc, "Launches");
    expect(touched(p.ops).has(signUp)).toBe(false);
    expect(touched(p.ops).has(launches)).toBe(false);
    expect(p.gone).toEqual([logIn]);
    expect(p.ops).toContainEqual({ op: "update", id: logIn, patch: { notInApp: { at: 500 } } });
    // Never deleted.
    expect(p.ops.some((op) => op.op === "delete")).toBe(false);
    const after = transact(a.doc, p.ops).doc;
    const buttons = must(after.get(must(a.record.frames.find(([, g]) => g === "Buttons"))[0] as ShapeId)) as BoxShape;
    const exportId = a.byText(after, "Export");
    const exp = after.get(exportId) as BoxShape;
    expect(exp.parent.id).toBe(a.record.frames.find(([, g]) => g === "Buttons")?.[0]);
    // At the end of the frame: below what it held, inside the frame, which grew to hold it.
    const kids = [signUp, logIn].map((id) => after.get(id) as BoxShape);
    expect(exp.y).toBeGreaterThan(Math.max(...kids.map((k) => k.y)));
    expect(exp.y + exp.h).toBeLessThanOrEqual(buttons.h);
    expect(exp.parent.pos > must(kids[1]).parent.pos).toBe(true);
    // A group that had no frame gets one, beside the others, named for the group, holding its part.
    expect(p.frames).toHaveLength(1);
    const fields = after.get(must(p.frames[0])) as BoxShape;
    expect(fields).toMatchObject({ kind: "frame", text: "Fields", parent: { id: "root" } });
    expect(fields.x).toBeGreaterThanOrEqual(buttons.x + buttons.w);
    expect((after.get(a.byText(after, "Email")) as BoxShape).parent.id).toBe(p.frames[0]);
    expect(p.added).toHaveLength(2);
    expect(p.creates).toBe(3);
    expect(inStepWords(p.added.length + p.back.length, p.gone.length)).toBe("2 new, 1 not in the app now");
  });

  it("clears the mark when the part comes back, and asks nothing more of a board already in step", () => {
    const a = arrived();
    const first = must(plan(a.doc, a));
    const doc = transact(a.doc, first.ops).doc;
    const logIn = a.byText(doc, "Log in");
    expect((doc.get(logIn) as BoxShape).notInApp).toEqual({ at: 500 });
    const again = must(plan(doc, { ...a, record: first.record }, { ...NOW, groups: [...NOW.groups.slice(0, 1), { title: "Buttons", items: ["Sign up", "Export", "Log in"] }, ...NOW.groups.slice(2)] }));
    expect(again.back).toEqual([logIn]);
    expect(again.added).toEqual([]);
    expect(again.ops).toEqual([{ op: "update", id: logIn, patch: { notInApp: undefined } }]);
    expect((transact(doc, again.ops).doc.get(logIn) as BoxShape).notInApp).toBeUndefined();
    // In step: nothing to do.
    expect(must(plan(doc, { ...a, record: first.record })).ops).toEqual([]);
  });

  it("all of it is one change: its inverse puts the board back exactly", () => {
    const a = arrived();
    const p = must(plan(a.doc, a));
    const t = transact(a.doc, p.ops);
    expect(transact(t.doc, t.inverse).doc).toEqual(a.doc);
  });

  it("leaves people's own stickies in the frame alone, and keeps a sticky they wrote over", () => {
    const a = arrived();
    const buttons = must(a.record.frames.find(([, g]) => g === "Buttons"))[0] as ShapeId;
    const signUp = a.byText(a.doc, "Sign up");
    const theirs: BoxShape = { kind: "sticky", parent: { id: buttons, pos: "z" }, x: 300, y: 30, w: 100, h: 100, rot: 0, fill: "ok", stroke: "none", text: "Add a cancel button" };
    const doc = transact(a.doc, [{ op: "create", id: "u:1" as ShapeId, shape: theirs }, { op: "update", id: signUp, patch: { text: "Sign up free", fill: "danger" } }]).doc;
    const p = must(plan(doc, a));
    expect(touched(p.ops).has("u:1" as ShapeId)).toBe(false);
    expect(touched(p.ops).has(signUp)).toBe(false);
  });

  it("changes the name when the app's changed, unless someone wrote over it", () => {
    const a = arrived();
    const head = a.byText(a.doc, "Launch tracker");
    const p = must(plan(a.doc, a, { ...NOW, title: "Launch board" }));
    expect(p.titled).toBe(true);
    expect(p.ops).toContainEqual({ op: "update", id: head, patch: { text: "Launch board" } });
    // After the update (and after an Undo of it), the next one still knows the name is Canvas's own.
    const back = must(plan(a.doc, { ...a, record: p.record }, { ...NOW, title: "Launch board" }));
    expect(back.titled).toBe(true);
    const edited = transact(a.doc, [{ op: "update", id: head, patch: { text: "Our launches" } }]).doc;
    expect(must(plan(edited, a, { ...NOW, title: "Launch board" })).titled).toBe(false);
  });

  it("works from the frames alone for an arrival put down before this was kept", () => {
    const a = arrived();
    const p = must(plan(a.doc, { ...a, record: null }));
    expect(p.gone).toEqual([a.byText(a.doc, "Log in")]);
    expect(p.added).toHaveLength(2);
  });

  it("is nothing when what arrived is no longer on the board", () => {
    const a = arrived();
    const gone = transact(a.doc, [...a.doc.keys()].map((id) => ({ op: "delete" as const, id }))).doc;
    expect(plan(gone, a)).toBeNull();
  });

  it("matches a part whose words were cut to fit the link", () => {
    expect(sameWords("Sign up for the news…", "Sign up for the newsletter")).toBe(true);
    expect(sameWords("Sign up", "Sign up now")).toBe(false);
    expect(sameWords("…", "anything")).toBe(false);
  });

  it("keeps on this device only ids and the app's own words, read back strictly", () => {
    const a = arrived();
    const stored = { v: 1, arrivals: [a.record, { key: "x", frames: [["bad id", "x"]], notes: "no", by: "Asha" }, null] };
    const read = readInStep(copy(stored));
    expect(read[0]).toEqual(a.record);
    expect(read[1]).toEqual({ key: "x", frames: [], notes: [] });
    expect(readInStep(null)).toEqual([]);
  });
});

describe("the mark on a shape", () => {
  const base = { kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "progress", stroke: "none", text: "Log in" };
  it("is when and nothing else: a teammate's write with a person in it is refused", () => {
    expect(validShape("a:1", { ...base, notInApp: { at: 5 } })).toBeNull();
    expect(validShape("a:1", base)).toBeNull();
    for (const bad of [{ at: 5, by: "u_asha" }, { at: -1 }, {}, { at: "5" }, true, null, [5]]) expect(validShape("a:1", { ...base, notInApp: bad })).not.toBeNull();
    expect(validShape("a:2", { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", notInApp: { at: 1 } })).not.toBeNull();
  });
  it("is said in Layers too, not only drawn", () => {
    expect(layerName({ ...base, notInApp: { at: 5 } })).toBe("Sticky note: Log in, not in the app now");
    expect(layerName(base)).toBe("Sticky note: Log in");
  });
});

// ------------------------------------------------------------------ in the app, over the link

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab() {
  const kv = fakeKv();
  let scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv, viewOnly: () => { scope = { ...scope, capabilities: { ...scope.capabilities, canWrite: false, canArrange: false } }; } };
}
type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
function fakeLink() {
  const served = new Map<string, { onCall?: OnCall; features?: string[] }>();
  return {
    served,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    },
  };
}

describe("Update the board, in Canvas (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  let l: ReturnType<typeof fakeLink>;
  const mount = async () => { await act(async () => { render(<App />, root); }); await tick(60); };
  const SENT = () => ({
    handoff: { v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Launch tracker", about: "Track our launches",
      groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in"] }], back: { project: "p1" } },
  });
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as BoxShape])); } finally { c.close(); }
  };
  const update = async (outline: WorkOutline = NOW) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    let out: unknown;
    await act(async () => { out = await served.onCall?.("update", { project: "p1", outline }, { appId: "dev.mini.builder" }); });
    await tick(60);
    return out;
  };
  const putOnBoard = async () => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: SENT() }); });
    await tick(80);
  };
  const notice = () => root.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice");

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("keeps what is still in the app and its comments untouched, adds and dims in place, says so, and Undo takes it all back", async () => {
    await putOnBoard();
    expect(l.served.get("work.feedback.canvas")?.features).toContain("update");
    const kept = must((appKv.store.get(INSTEP_KEY) as { arrivals: InStepRecord[] } | undefined)?.arrivals[0], "record");
    expect(kept.notes.map(([, w]) => w)).toEqual(["Launches", "Sign up", "Log in"]);
    const before = await board();
    const byText = (m: Map<ShapeId, BoxShape>, t: string) => must([...m].find(([, s]) => s.text === t)?.[0], t);
    const signUp = byText(before, "Sign up"), logIn = byText(before, "Log in");
    // Someone comments on "Sign up".
    const buttons = must(before.get(signUp)).parent.id as ShapeId;
    const comments = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await comments.batch([{ op: "set", id: "t:aaaaaaaa", value: newThread(buttons, { id: "u_asha", name: "Asha Rao" }, "Make it say Join free", 5, signUp), ifSeq: 0 }]);
    const thread = copy(comments.get("t:aaaaaaaa")?.value);
    comments.close();

    expect(await update()).toEqual({ ok: true, added: 2, gone: 1 });
    const after = await board();
    expect(after.get(signUp)).toEqual(before.get(signUp));
    expect(after.get(logIn)).toEqual({ ...before.get(logIn), notInApp: { at: expect.any(Number) } });
    expect(Object.keys(must(after.get(logIn)?.notInApp))).toEqual(["at"]);
    expect(after.get(byText(after, "Export"))?.parent.id).toBe(buttons);
    expect(after.get(byText(after, "Email"))?.parent.id).not.toBe(buttons);
    expect(after.size).toBe(before.size + 3);
    const again = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    expect(again.get("t:aaaaaaaa")?.value).toEqual(thread);
    again.close();
    // Nothing about people on the board's shapes.
    expect(JSON.stringify([...after.values()])).not.toMatch(/Asha|u_asha/);
    // The new frame is one of the arrival's now: its comments come home too.
    const book = must(appKv.store.get(TRAIL_BOOK_KEY) as TrailEntry[] | undefined, "book");
    expect(book.at(-1)?.ids).toContain(after.get(byText(after, "Email"))?.parent.id);
    expect(book.at(-1)?.key).toBe(`${sharedBoardKey(personalCollabScope("local:ws_1", { workspace: "My space" }).key)}#bld12345abc`);

    const n = must(notice(), "notice");
    expect(n.textContent).toContain("Updated from Builder: 2 new, 1 not in the app now");
    const undo = must([...n.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(80);
    expect(await board()).toEqual(before);
    // Redo brings the whole update back, new frame and its sticky included.
    const redo = must(root.querySelector<HTMLButtonElement>("button[aria-label^='Redo']"), "Redo");
    await act(async () => { redo.click(); });
    await tick(80);
    const redone = await board();
    expect(redone.size).toBe(after.size);
    expect(redone.get(byText(redone, "Email"))?.parent.id).toBe(after.get(byText(after, "Email"))?.parent.id);
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button[aria-label^='Undo']"), "Undo button").click(); });
    await tick(80);
    expect(await board()).toEqual(before);

    // A part that comes back loses its mark.
    expect(await update()).toEqual({ ok: true, added: 2, gone: 1 });
    expect(await update({ ...NOW, groups: [NOW.groups[0], { title: "Buttons", items: ["Sign up", "Export", "Log in"] }, NOW.groups[2]] as WorkOutline["groups"] })).toEqual({ ok: true, added: 1, gone: 0 });
    expect((await board()).get(logIn)?.notInApp).toBeUndefined();
  });

  it("keeps the placed shapes but not delayed arrival metadata if Trail turns off during the reads", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const read = appKv.get.bind(appKv);
    const get = vi.spyOn(appKv, "get").mockImplementation(async (key) => {
      if (key === TRAIL_BOOK_KEY || key === INSTEP_KEY) await pending;
      return read(key);
    });
    await putOnBoard();
    expect(get).toHaveBeenCalledWith(TRAIL_BOOK_KEY);
    expect(get).toHaveBeenCalledWith(INSTEP_KEY);
    const placed = await board();
    expect([...placed.values()].some((item) => item.text === "Sign up")).toBe(true);
    await act(async () => { for (const cb of mocks.listeners.get("settings") ?? []) cb({ labsTrail: false }); });
    release();
    await tick();
    expect(appKv.store.has(TRAIL_BOOK_KEY)).toBe(false);
    expect(appKv.store.has(INSTEP_KEY)).toBe(false);
    expect(await board()).toEqual(placed);
  });

  it("with the lab turned off, changes nothing and serves nothing", async () => {
    await putOnBoard();
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    const before = await board();
    await act(async () => { for (const cb of mocks.listeners.get("settings") ?? []) cb({ labsTrail: false }); });
    await tick(40);
    expect(l.served.has("work.feedback.canvas")).toBe(false);
    expect(await served.onCall?.("update", { project: "p1", outline: NOW }, { appId: "dev.mini.builder" })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(await board()).toEqual(before);
  });

  it("on a board that is view only for this person, or from another project: not done, nothing changed", async () => {
    await putOnBoard();
    const before = await board();
    expect(await l.served.get("work.feedback.canvas")?.onCall?.("update", { project: "p2", outline: NOW }, { appId: "dev.mini.builder" })).toEqual({ ok: false, added: 0, gone: 0 });
    render(null, root);
    f.viewOnly();
    await mount();
    expect(await update()).toEqual({ ok: false, added: 0, gone: 0 });
    expect(await board()).toEqual(before);
    expect(notice()).toBeNull();
  });
});
