// @vitest-environment happy-dom
// New cards from the session (Trail, Labs): a board a Creative session was put on asks that session for its cards now and offers
// the new ones in one quiet line. Bringing them in adds stickies at the end of their lane's frame (a new lane gets a frame beside
// the others), as one step of Undo, touching no sticky people made or moved; a card taken out of the session stays on the board
// with no mark; the ids are remembered so nothing is offered twice. View only, history, presenting or the lab off: no line. The
// plan is pure; the app runs on a faked host with real rooms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";
import type { WorkCards, WorkCardsSource } from "@mini/sdk";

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
    request: async () => [{ id: "dev.mini.creative", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { arrivalOps, type BoardArrival } from "../src/handoff";
import { buildTree, transact, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import {
  arrivalCardIds, bringInPlan, broughtText, broughtWhere, litOnArrival, newCards, newsText, noteWords, readSessionCards, SESSION_CARDS_KEY, sessionArrivalRecord,
  sessionArrivals, useSessionNews, type SessionCardsRecord,
} from "../src/sessionInStep";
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

const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const ARRIVAL: BoardArrival = {
  id: "crt12345abc", from: "creative", title: "Spring launch", about: "Brainstorm · 3 cards",
  groups: [{ title: "Ideas", items: ["Idea: Launch on a Tuesday", "Free shipping week\n\n2 votes"] }, { title: "Shortlist", items: [] }, { title: "Decided", items: ["Go with the blue box"] }],
  back: { app: "creative", params: BACK },
};
const IDS = [["ca", "cb"], [], ["cc"]];
const NOW: WorkCards = {
  lanes: [
    { title: "Ideas", cards: [{ id: "ca", text: "Launch on a Tuesday" }, { id: "cb", text: "Free shipping week" }, { id: "cd", text: "Pop-up shop" }] },
    { title: "Shortlist", cards: [{ id: "ce", text: "Tuesday launch" }] },
    { title: "Decided", cards: [{ id: "cc", text: "Go with the blue box" }] },
  ],
  at: 9,
};

/** A board with one arrival from a session put down the way Canvas puts it down, and what this device kept of it. */
function arrived() {
  let n = 0;
  const nextId = () => `t:${++n}` as ShapeId;
  const empty: Doc = new Map();
  const placed = arrivalOps(ARRIVAL, { doc: empty, tree: buildTree(empty), beside: null, anchor: { x: 0, y: 0 }, nextId, source: "From Creative · 17 December 2026" });
  const doc = transact(empty, placed.ops).doc;
  const record = sessionArrivalRecord("b|#crt12345abc", placed.ops, IDS);
  const byText = (d: Doc, text: string) => must([...d].find(([, s]) => (s as BoxShape).text === text)?.[0], text);
  return { doc, record, ids: placed.top as string[], nextId, byText };
}
const bounds = (doc: Doc) => (id: ShapeId) => { const s = doc.get(id) as BoxShape | undefined; return s && s.parent.id === "root" ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; };

describe("arrivalCardIds: the ids a Put on a board carried", () => {
  const sent = (o: Record<string, unknown> = {}) => ({ handoff: { from: "creative", groups: ARRIVAL.groups, cards: IDS, ...o } });
  it("takes them only lined up exactly with the groups' notes", () => {
    expect(arrivalCardIds(sent())).toEqual(IDS);
    for (const bad of [{ cards: undefined }, { cards: [["ca"], [], ["cc"]] }, { cards: IDS.slice(0, 2) }, { cards: [["ca", "bad id"], [], ["cc"]] }, { cards: "ca" }, { from: "builder" }]) {
      expect(arrivalCardIds(sent(bad))).toBeNull();
    }
    expect(arrivalCardIds(null)).toBeNull();
    expect(arrivalCardIds({})).toBeNull();
  });
  it("keeps what the arrival put down: its frames by lane and the card ids", () => {
    const a = arrived();
    expect(a.record.frames.map(([, lane]) => lane)).toEqual(["Ideas", "Decided"]);
    expect(a.record.cards).toEqual(["ca", "cb", "cc"]);
    expect(readSessionCards(copy({ v: 1, arrivals: [a.record, { key: "", cards: [] }, { key: "x", frames: [["../x", "A"]], cards: ["ok", "bad id", 3] }] })))
      .toEqual([a.record, { key: "x", frames: [], cards: ["ok"] }]);
  });
});

describe("newCards: what the board does not have yet", () => {
  it("by the ids kept with the arrival", () => {
    const a = arrived();
    const n = must(newCards({ doc: a.doc, tree: buildTree(a.doc), ids: a.ids, record: a.record, answer: NOW }));
    expect(n.count).toBe(2);
    expect(n.lanes).toEqual([{ title: "Ideas", cards: [{ id: "cd", text: "Pop-up shop" }] }, { title: "Shortlist", cards: [{ id: "ce", text: "Tuesday launch" }] }]);
    expect(newsText(n.count, "Spring launch")).toBe("2 new cards in Spring launch");
    expect(newsText(1, "Spring launch")).toBe("1 new card in Spring launch");
  });
  it("by words for an arrival from before ids were kept: the label word and the vote count aside", () => {
    const a = arrived();
    expect(noteWords("Idea: Launch on a Tuesday")).toBe("Launch on a Tuesday");
    expect(noteWords("Free shipping week\n\n2 votes")).toBe("Free shipping week");
    const n = must(newCards({ doc: a.doc, tree: buildTree(a.doc), ids: a.ids, record: null, answer: NOW }));
    expect(n.lanes.flatMap((l) => l.cards.map((c) => c.id))).toEqual(["cd", "ce"]);
    expect(n.known).toEqual(["ca", "cb", "cc"]);
  });
  it("nothing when the arrival is gone from the board, and nothing new when the session has nothing new", () => {
    const a = arrived();
    expect(newCards({ doc: new Map(), tree: buildTree(new Map()), ids: a.ids, record: a.record, answer: NOW })).toBeNull();
    const same = { ...NOW, lanes: NOW.lanes.map((l) => ({ ...l, cards: l.cards.filter((c) => a.record.cards.includes(c.id)) })) };
    expect(newCards({ doc: a.doc, tree: buildTree(a.doc), ids: a.ids, record: a.record, answer: same })?.count).toBe(0);
  });
});

describe("bringInPlan: putting the new cards on the board", () => {
  const plan = (doc: Doc, a: ReturnType<typeof arrived>, record: SessionCardsRecord | null = a.record, answer: WorkCards = NOW) => {
    const tree = buildTree(doc);
    const news = must(newCards({ doc, tree, ids: a.ids, record, answer }));
    return bringInPlan({ doc, tree, bounds: bounds(doc), ids: a.ids, key: "b|#crt12345abc", record, news, nextId: a.nextId });
  };

  it("adds at the end of the lane's frame, a new frame for a new lane beside the others, and only creates", () => {
    const a = arrived();
    const p = plan(a.doc, a);
    expect(p.added).toHaveLength(2);
    expect(p.frames).toHaveLength(1);
    expect(p.creates).toBe(3);
    expect(p.ops.every((op) => op.op === "create" || (op.op === "update" && Object.keys(op.patch).every((k) => k === "w" || k === "h")))).toBe(true);
    const after = transact(a.doc, p.ops).doc;
    const ideas = must(a.record.frames.find(([, l]) => l === "Ideas"))[0] as ShapeId;
    const pop = after.get(a.byText(after, "Pop-up shop")) as BoxShape;
    expect(pop.parent.id).toBe(ideas);
    const kids = [a.byText(a.doc, "Idea: Launch on a Tuesday"), a.byText(a.doc, "Free shipping week\n\n2 votes")].map((id) => after.get(id) as BoxShape);
    expect(pop.y).toBeGreaterThan(Math.max(...kids.map((k) => k.y)));
    expect(pop.y + pop.h).toBeLessThanOrEqual((after.get(ideas) as BoxShape).h);
    expect(pop.parent.pos > must(kids[1]).parent.pos).toBe(true);
    const shortlist = after.get(must(p.frames[0])) as BoxShape;
    expect(shortlist).toMatchObject({ kind: "frame", text: "Shortlist", parent: { id: "root" } });
    const frames = a.record.frames.map(([id]) => after.get(id as ShapeId) as BoxShape);
    expect(shortlist.x).toBeGreaterThanOrEqual(Math.max(...frames.map((f) => f.x + f.w)));
    expect((after.get(a.byText(after, "Tuesday launch")) as BoxShape).parent.id).toBe(p.frames[0]);
    expect(p.lanes).toEqual(["Ideas", "Shortlist"]);
    expect(broughtWhere(p.lanes)).toBe("At the end of Ideas and Shortlist");
    expect(broughtText(2, "Spring launch")).toBe("Brought in 2 cards from Spring launch");
    // Remembered: the next look finds nothing new.
    expect(p.record.cards).toEqual(["ca", "cb", "cc", "cd", "ce"]);
    expect(newCards({ doc: after, tree: buildTree(after), ids: a.ids, record: p.record, answer: NOW })?.count).toBe(0);
    expect(p.record.frames.map(([, l]) => l)).toEqual(["Ideas", "Decided", "Shortlist"]);
  });

  it("is one change: its inverse puts the board back exactly", () => {
    const a = arrived();
    const t = transact(a.doc, plan(a.doc, a).ops);
    expect(transact(t.doc, t.inverse).doc).toEqual(a.doc);
  });

  it("never touches a sticky people made, moved or wrote over, and leaves a card taken out of the session as it is", () => {
    const a = arrived();
    const ideas = must(a.record.frames.find(([, l]) => l === "Ideas"))[0] as ShapeId;
    const tuesday = a.byText(a.doc, "Idea: Launch on a Tuesday"), blue = a.byText(a.doc, "Go with the blue box");
    const theirs: BoxShape = { kind: "sticky", parent: { id: ideas, pos: "z" }, x: 30, y: 400, w: 200, h: 120, rot: 0, fill: "ok", stroke: "none", text: "Ask the shop" };
    const doc = transact(a.doc, [
      { op: "create", id: "u:1" as ShapeId, shape: theirs },
      { op: "update", id: tuesday, patch: { text: "Launch on a Wednesday", fill: "danger" } },
      { op: "update", id: blue, patch: { parent: { id: "root", pos: "zz" }, x: 2000, y: 2000 } },
    ]).doc;
    // "Go with the blue box" was taken out of the session.
    const answer = { ...NOW, lanes: NOW.lanes.filter((l) => l.title !== "Decided") };
    const p = plan(doc, a, a.record, answer);
    const touched = new Set(p.ops.map((op) => op.id));
    for (const id of ["u:1" as ShapeId, tuesday, blue]) expect(touched.has(id)).toBe(false);
    const after = transact(doc, p.ops).doc;
    expect(after.get(blue)).toEqual(doc.get(blue));
    expect((after.get(blue) as BoxShape).notInApp).toBeUndefined();
    // The new card goes below everything in the frame, theirs included.
    expect((after.get(a.byText(after, "Pop-up shop")) as BoxShape).y).toBeGreaterThan(theirs.y);
  });

  it("outlines the new stickies only with motion on and the frame on screen", () => {
    const ids = ["t:1", "t:2"] as ShapeId[];
    expect(litOnArrival(ids, false, false)).toEqual(ids);
    expect(litOnArrival(ids, true, false)).toEqual([]);
    expect(litOnArrival(ids, false, true)).toEqual([]);
  });

  it("finds the newest arrival of each session on this board", () => {
    const stop = (session: string, title: string) => ({ from: "creative" as const, title, at: 1, back: { session, title, kind: "brainstorm" } });
    const book: TrailEntry[] = [
      { key: "b|#a1", trail: [stop("s1", "Old")], ids: ["t:1"] },
      { key: "b|#a2", trail: [stop("s2", "Other")], ids: ["t:2"] },
      { key: "b|#a3", trail: [stop("s1", "Spring launch")], ids: ["t:3"] },
      { key: "c|#a4", trail: [stop("s3", "Elsewhere")], ids: ["t:4"] },
      { key: "b|#a5", trail: [{ from: "builder", title: "App", at: 1, back: { project: "p1" } }], ids: ["t:5"] },
    ];
    expect(sessionArrivals(book, "b|").map((a) => [a.entry.key, a.title])).toEqual([["b|#a3", "Spring launch"], ["b|#a2", "Other"]]);
    expect(sessionArrivals(book, null)).toEqual([]);
  });
});

describe("useSessionNews: when it asks", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); });
  it("asks nothing while the board is view only, in its history or presenting, or with the lab off", async () => {
    let asked = 0;
    const source: WorkCardsSource = { ask: async () => { asked++; return null; }, rest: () => {} };
    const find = async () => { asked++; return { key: "k", title: "Spring launch", count: 2, answer: NOW }; };
    let shown: ReturnType<typeof useSessionNews> | null = null;
    const Probe = ({ src, blocked }: { src: WorkCardsSource | null; blocked: boolean }) => { shown = useSessionNews(src, "b|", blocked, find); return null; };
    await act(async () => { render(h(Probe, { src: source, blocked: true }), root); });
    await act(async () => { render(h(Probe, { src: null, blocked: false }), root); });
    expect(asked).toBe(0);
    expect(must(shown as ReturnType<typeof useSessionNews> | null).news).toBeNull();
    await act(async () => { render(h(Probe, { src: source, blocked: false }), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(asked).toBe(1);
    expect(must(shown as ReturnType<typeof useSessionNews> | null).news?.count).toBe(2);
    // Blocked again (history opened, presenting): the line goes at once.
    await act(async () => { render(h(Probe, { src: source, blocked: true }), root); });
    expect(must(shown as ReturnType<typeof useSessionNews> | null).news).toBeNull();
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
/** A link whose `work.cards.creative` is up and answers what the session holds now. */
function fakeLink() {
  const asked: unknown[] = [];
  let answer: WorkCards | null = null;
  const bySession = new Map<string, WorkCards>();
  return {
    asked,
    set answer(a: WorkCards | null) { answer = a; },
    setAnswer(session: string, cards: WorkCards) { bySession.set(session, cards); },
    link: {
      provide: () => ({ publish() {}, signal() {}, close() {} }),
      consume: (id: string) => (id === "work.cards.creative"
        ? { status: { link: id, state: "up" }, on: () => () => {}, call: async (_name: string, args: unknown) => { asked.push(args); return bySession.get((args as { back?: { session?: string } }).back?.session ?? "") ?? answer; }, close: () => {} }
        : { status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    },
  };
}

describe("Bring them in, in Canvas (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  let l: ReturnType<typeof fakeLink>;
  const mount = async () => { await act(async () => { render(<App />, root); }); await tick(60); };
  const SENT = (o: Record<string, unknown> = {}) => ({
    handoff: { v: 1, id: "crt12345abc", at: Date.now(), from: "creative", title: "Spring launch", about: "Brainstorm · 3 cards", groups: ARRIVAL.groups, back: BACK, cards: IDS, ...o },
  });
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as BoxShape])); } finally { c.close(); }
  };
  const putOnBoard = async (o: Record<string, unknown> = {}) => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: SENT(o) }); });
    await tick(80);
  };
  /** The window gets focus: Canvas asks again. */
  const look = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await tick(60); };
  const line = () => root.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .session-news");
  const notice = () => root.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .handoff-notice");
  const dismiss = async () => { const x = notice()?.querySelector<HTMLButtonElement>("button[aria-label='Dismiss']"); if (x) await act(async () => { x.click(); }); await tick(400); };
  const byText = (m: Map<ShapeId, BoxShape>, t: string) => must([...m].find(([, s]) => s.text === t)?.[0], t);

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("shows the line only for new cards, brings them in as one step, remembers them, and Undo offers them again", async () => {
    l.answer = { ...NOW, lanes: NOW.lanes.map((x) => ({ ...x, cards: x.cards.filter((c) => IDS.flat().includes(c.id)) })) };
    await putOnBoard();
    const kept = must((appKv.store.get(SESSION_CARDS_KEY) as { arrivals: SessionCardsRecord[] } | undefined)?.arrivals[0], "record");
    expect(kept.cards).toEqual(["ca", "cb", "cc"]);
    await dismiss();
    await look();
    expect(l.asked.at(-1)).toEqual({ back: BACK });
    expect(line()).toBeNull();

    l.answer = NOW;
    await look();
    expect(must(line(), "line").textContent).toBe("2 new cards in Spring launch · Bring them in");
    const before = await board();
    // Someone adds a sticky of their own to Ideas, and moves one of the arrival's out.
    const ideas = must(before.get(byText(before, "Idea: Launch on a Tuesday"))).parent.id as ShapeId;
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    const blue = byText(before, "Go with the blue box");
    await c.batch([
      { op: "set", id: "u:1", value: { kind: "sticky", parent: { id: ideas, pos: "zz" }, x: 30, y: 600, w: 200, h: 120, rot: 0, fill: "ok", stroke: "none", text: "Ask the shop" }, ifSeq: 0 },
    ]);
    c.close();
    // Open the board again so this device reads the sticky they added.
    render(null, root);
    await mount();
    await look();
    const mid = await board();
    expect(mid.size).toBe(before.size + 1);
    expect(must(line(), "line after reopening").textContent).toContain("2 new cards in Spring launch");

    await act(async () => { must(line()?.querySelector<HTMLButtonElement>("button"), "Bring them in").click(); });
    await tick(80);
    const after = await board();
    expect(after.size).toBe(mid.size + 3);
    for (const [id, s] of mid) if (s.kind !== "frame") expect(after.get(id)).toEqual(s);
    expect(after.get(byText(after, "Pop-up shop"))?.parent.id).toBe(ideas);
    expect(after.get(byText(after, "Pop-up shop"))?.y).toBeGreaterThan(600);
    const shortlist = must(after.get(byText(after, "Tuesday launch"))).parent.id;
    expect(after.get(shortlist as ShapeId)).toMatchObject({ kind: "frame", text: "Shortlist" });
    expect(after.get(blue)).toEqual(mid.get(blue));
    const added = [...after].filter(([id]) => !mid.has(id)).map(([, s]) => s.text);
    expect(added.sort()).toEqual(["Pop-up shop", "Shortlist", "Tuesday launch"]);
    expect(must(notice(), "notice").textContent).toContain(broughtText(2, "Spring launch"));
    expect(line()).toBeNull();
    const record = must((appKv.store.get(SESSION_CARDS_KEY) as { arrivals: SessionCardsRecord[] }).arrivals.at(-1));
    expect(record.cards).toEqual(["ca", "cb", "cc", "cd", "ce"]);
    // The new frame is one of the arrival's now.
    expect((appKv.store.get(TRAIL_BOOK_KEY) as TrailEntry[]).at(-1)?.ids).toContain(shortlist);

    // Undo from the notice: one step takes all of it back, and the cards are offered again.
    const undo = must([...must(notice()).querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(120);
    expect(await board()).toEqual(mid);
    expect(must(line(), "line again").textContent).toContain("2 new cards in Spring launch");
    // Brought in again, they stay remembered: the next look offers nothing.
    await act(async () => { must(line()?.querySelector<HTMLButtonElement>("button")).click(); });
    await tick(80);
    await dismiss();
    await look();
    expect(line()).toBeNull();
    expect((await board()).size).toBe(mid.size + 3);
  });

  it("retires keyboard focus when a different Creative arrival takes over the same-named offer", async () => {
    const oldCards = new Set(IDS.flat());
    const unchanged = { ...NOW, lanes: NOW.lanes.map(lane => ({ ...lane, cards: lane.cards.filter(card => oldCards.has(card.id)) })) };
    l.setAnswer("s1", NOW);
    l.setAnswer("s2", unchanged);
    await putOnBoard();
    await dismiss();
    await act(async () => {
      for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: SENT({ id: "crt12345def", back: { ...BACK, session: "s2" } }) });
    });
    await tick(120);
    await dismiss();
    await look();
    expect(l.asked.at(-2)).toEqual({ back: { ...BACK, session: "s2" } });
    expect(l.asked.at(-1)).toEqual({ back: BACK });
    const original = must(line()?.querySelector<HTMLButtonElement>("button"), "Bring from the first session");
    expect(line()?.textContent).toBe("2 new cards in Spring launch · Bring them in");
    original.focus();
    expect(document.activeElement).toBe(original);
    const unchangedBoard = await board();
    // A refresh of the exact same offer leaves the user's keyboard position intact.
    await look();
    expect(document.activeElement).toBe(original);
    expect(line()?.querySelector("button")).toBe(original);
    const changed = { ...NOW, lanes: [...unchanged.lanes, { title: "Friday follow-up", cards: [
      { id: "cnew2a", text: "Launch session two on Friday" }, { id: "cnew2b", text: "Prepare the Friday review" },
    ] }] };
    l.setAnswer("s2", changed);
    await look();
    expect(l.asked.at(-1)).toEqual({ back: { ...BACK, session: "s2" } });
    expect(line()?.textContent).toBe("2 new cards in Spring launch · Bring them in");
    expect(await board()).toEqual(unchangedBoard);
    const replacement = must(line()?.querySelector<HTMLButtonElement>("button"), "Bring from the second session");
    expect(replacement, "the focused control must not change to an exact different arrival").not.toBe(original);
    expect(document.activeElement).toBe(root.querySelector("canvas"));
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      l.setAnswer("s2", unchanged);
      await look();
      expect(document.activeElement).toBe(outside);
      l.setAnswer("s2", changed);
      await look();
      expect(document.activeElement).toBe(outside);
      expect(await board()).toEqual(unchangedBoard);
    } finally { outside.remove(); }
    const current = must(line()?.querySelector<HTMLButtonElement>("button"), "Bring after a deliberate refocus");
    current.focus();
    await act(async () => { current.click(); });
    await tick(120);
    const after = await board();
    expect([...after.values()].map(v => v.text)).toContain("Launch session two on Friday");
    expect([...after.values()].map(v => v.text)).not.toContain("Pop-up shop");
    const undo = must([...must(notice(), "notice after second source import").querySelectorAll("button")].find(b => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(120);
    expect(await board()).toEqual(unchangedBoard);
  });

  it("a card taken out of the session leaves its sticky as it is, with no mark, and offers nothing", async () => {
    l.answer = { ...NOW, lanes: [{ title: "Ideas", cards: [{ id: "cb", text: "Free shipping week" }] }] };
    await putOnBoard();
    await dismiss();
    const before = await board();
    await look();
    expect(line()).toBeNull();
    expect(await board()).toEqual(before);
  });

  it("an arrival with no ids is matched by its words", async () => {
    l.answer = NOW;
    await putOnBoard({ cards: undefined });
    expect(appKv.store.get(SESSION_CARDS_KEY)).toBeUndefined();
    await dismiss();
    await look();
    expect(must(line(), "line").textContent).toContain("2 new cards in Spring launch");
  });

  it("on a board that is view only for this person: no line, and nothing is asked", async () => {
    l.answer = NOW;
    await putOnBoard();
    render(null, root);
    l.asked.length = 0;
    f.viewOnly();
    await mount();
    await look();
    expect(line()).toBeNull();
    expect(l.asked).toEqual([]);
  });

  it("with the lab off: nothing new is kept, asked or shown", async () => {
    mocks.settings = { labsTrail: false };
    l.answer = NOW;
    await putOnBoard();
    await dismiss();
    await look();
    expect(appKv.store.get(SESSION_CARDS_KEY)).toBeUndefined();
    expect(l.asked).toEqual([]);
    expect(line()).toBeNull();
  });
});
