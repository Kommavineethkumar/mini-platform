// @vitest-environment happy-dom
// Update from the session (Trail, Labs; src/sessionUpdate.ts): Creative's Update opens the board through Canvas's own link with
// one hint, `inStep: { v: 1, session }`. Read strictly. With new cards from that session, Canvas's own "Bring them in" offer shows at
// once and takes the focus, and the board says so in words; nothing changes on the board without the press. Nothing new: one
// quiet line, "This board already shows the session's cards". Not on this board, a hint out of shape, or the lab off: the board
// just opens, as Open leaves it. The app runs on a faked host with real rooms, as in sessionInStep.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";
import type { WorkCards } from "@mini/sdk";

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
import { validShape, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { ALREADY_SHOWN, ALREADY_SHOWN_MS, IN_STEP_WAIT_MS, readInStepHint, useInStepHint, wantedFirst } from "../src/sessionUpdate";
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

describe("readInStepHint: the hint, read strictly", () => {
  const hint = { v: 1, session: "s1" };
  it("rides only on a Canvas link, exactly { v: 1, session }", () => {
    expect(readInStepHint({ go: "f:1", inStep: hint })).toEqual({ session: "s1", board: null });
    expect(readInStepHint({ go: "f:1,f:2", board: "canvas.copy.abc", inStep: hint })).toEqual({ session: "s1", board: "canvas.copy.abc" });
    for (const bad of [
      { go: "f:1" }, { inStep: hint }, { go: "../x", inStep: hint }, { go: "f:1", board: "no good", inStep: hint },
      { go: "f:1", inStep: { v: 2, session: "s1" } }, { go: "f:1", inStep: { v: "1", session: "s1" } }, { go: "f:1", inStep: { session: "s1" } },
      { go: "f:1", inStep: { v: 1, session: "s1", name: "Rico" } }, { go: "f:1", inStep: { v: 1, session: "S 1" } }, { go: "f:1", inStep: { v: 1, session: "" } },
      { go: "f:1", inStep: { v: 1, session: "x".repeat(80) } }, { go: "f:1", inStep: [1, "s1"] }, { go: "f:1", inStep: "s1" },
    ]) expect(readInStepHint(bad), JSON.stringify(bad)).toBeNull();
    expect(readInStepHint(null)).toBeNull();
    expect(readInStepHint("go=f:1")).toBeNull();
  });
  it("looks at the wanted session first, the rest in their order", () => {
    const list = [{ session: "a" }, { session: "b" }, { session: "c" }];
    expect(wantedFirst(list, "c").map((x) => x.session)).toEqual(["c", "a", "b"]);
    expect(wantedFirst(list, null).map((x) => x.session)).toEqual(["a", "b", "c"]);
    expect(wantedFirst(list, "z").map((x) => x.session)).toEqual(["a", "b", "c"]);
  });
});

describe("useInStepHint: once, and only while fresh", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); });
  it("wants the session only on the board its link opens, for a short while, and only the first outcome counts", async () => {
    let t = 1_000;
    const spoken: string[] = [];
    let s: ReturnType<typeof useInStepHint> | null = null;
    const Probe = () => { s = useInStepHint((x) => spoken.push(x), () => t); return null; };
    const get = () => must(s as ReturnType<typeof useInStepHint> | null, "hint");
    await act(async () => { render(h(Probe, {}), root); });
    expect(get().take({ go: "f:1", inStep: { v: 1, session: "s1" } }, false)).toBe(false);
    expect(get().wanted(null)).toBeNull();
    expect(get().take({ go: "f:1", board: "canvas.copy.abc", inStep: { v: 1, session: "s1" } }, true)).toBe(true);
    expect(get().wanted(null)).toBeNull();
    expect(get().wanted("canvas.copy.abc")).toBe("s1");
    t += IN_STEP_WAIT_MS + 1;
    expect(get().wanted("canvas.copy.abc")).toBeNull();
    await act(async () => { get().settle({ kind: "news", key: "k", count: 2, title: "Spring launch" }); });
    expect(get().focus).toBeNull();
    expect(spoken).toEqual([]);
    get().take({ go: "f:1", inStep: { v: 1, session: "s1" } }, true);
    await act(async () => { get().settle({ kind: "news", key: "k", count: 2, title: "Spring launch" }); get().settle({ kind: "none", key: "k" }); });
    expect(get().focus).toBe("k");
    expect(get().quiet).toBeNull();
    expect(spoken).toEqual(["2 new cards in Spring launch. Nothing changes on the board until you press Bring them in."]);
    await act(async () => { get().focused(); });
    expect(get().focus).toBeNull();
  });
  it("the quiet line says nothing new for a few seconds, then goes", async () => {
    vi.useFakeTimers();
    try {
      let s: ReturnType<typeof useInStepHint> | null = null;
      const Probe = () => { s = useInStepHint(() => {}); return null; };
      const get = () => must(s as ReturnType<typeof useInStepHint> | null, "hint");
      await act(async () => { render(h(Probe, {}), root); });
      get().take({ go: "f:1", inStep: { v: 1, session: "s1" } }, true);
      await act(async () => { get().settle({ kind: "none", key: "k" }); });
      expect(get().quiet).toBe("k");
      expect(get().focus).toBeNull();
      await act(async () => { vi.advanceTimersByTime(ALREADY_SHOWN_MS - 1); });
      expect(get().quiet).toBe("k");
      await act(async () => { vi.advanceTimersByTime(1); });
      expect(get().quiet).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

// ------------------------------------------------------------------ in the app, over the link

const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const GROUPS = [{ title: "Ideas", items: ["Idea: Launch on a Tuesday", "Free shipping week"] }, { title: "Decided", items: ["Go with the blue box"] }];
const IDS = [["ca", "cb"], ["cc"]];
const THEN: WorkCards = {
  lanes: [{ title: "Ideas", cards: [{ id: "ca", text: "Launch on a Tuesday" }, { id: "cb", text: "Free shipping week" }] }, { title: "Decided", cards: [{ id: "cc", text: "Go with the blue box" }] }],
  at: 5,
};
const NOW: WorkCards = { ...THEN, lanes: [{ title: "Ideas", cards: [...(THEN.lanes[0]?.cards ?? []), { id: "cd", text: "Pop-up shop" }] }, ...THEN.lanes.slice(1)], at: 9 };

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

describe("Update from the session, in Canvas (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  let l: ReturnType<typeof fakeLink>;
  const send = async (args: unknown) => { await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); }); };
  const board = async () => {
    const c = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    try { return new Map(c.entries().map((e) => [e.id as ShapeId, e.value as BoxShape])); } finally { c.close(); }
  };
  const line = () => root.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .session-news");
  const notice = () => root.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .handoff-notice");
  const said = () => root.querySelector<HTMLElement>('.sr-only[aria-live="polite"]')?.textContent ?? "";
  /** Mount, put the session on the board, and clear the arrival's notice, as a person would before going back to Creative. */
  const putOnBoard = async () => {
    await act(async () => { render(<App />, root); });
    await tick(60);
    await send({ handoff: { v: 1, id: "crt12345abc", at: Date.now(), from: "creative", title: "Spring launch", about: "Brainstorm · 3 cards", groups: GROUPS, back: BACK, cards: IDS } });
    await tick(80);
    const x = notice()?.querySelector<HTMLButtonElement>("button[aria-label='Dismiss']");
    if (x) await act(async () => { x.click(); });
    await tick(400);
  };
  /** Creative's Update: the board's link, as the Where panel's row has it, with the hint. */
  const update = async (o: Record<string, unknown> = {}) => {
    const ids = (appKv.store.get(TRAIL_BOOK_KEY) as TrailEntry[] | undefined)?.at(-1)?.ids ?? ["a:1"];
    await send({ go: ids.slice(0, 2).join(","), inStep: { v: 1, session: "s1" }, ...o });
    await tick(120);
  };

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("with new cards: the offer shows at once with the focus on Bring them in, said in words, and the board is not changed", async () => {
    l.answer = THEN;
    await putOnBoard();
    expect(line()).toBeNull();
    l.answer = NOW;
    const before = await board(), asked = l.asked.length;
    await update();
    expect(l.asked.length).toBeGreaterThan(asked);
    expect(l.asked.at(-1)).toEqual({ back: BACK });
    expect(must(line(), "offer").textContent).toBe("1 new card in Spring launch · Bring them in");
    expect(document.activeElement).toBe(line()?.querySelector("button"));
    expect(said()).toBe("1 new card in Spring launch. Nothing changes on the board until you press Bring them in.");
    expect(await board()).toEqual(before);
    // Words only: no person, no card words in what travelled or what is said.
    expect(said()).not.toContain("Pop-up shop");
    // A later look keeps the line, and never moves the focus again.
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await tick(80);
      expect(line()?.textContent).toContain("1 new card in Spring launch");
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it("nothing new: one quiet line that the board already shows the session's cards, with no button", async () => {
    l.answer = THEN;
    await putOnBoard();
    const before = await board();
    await update();
    expect(must(line(), "quiet line").textContent).toBe(ALREADY_SHOWN);
    expect(line()?.querySelector("button")).toBeNull();
    expect(said()).toBe(`${ALREADY_SHOWN}.`);
    expect(await board()).toEqual(before);
  });

  it("a session not on this board, or no answer from Creative: the board just opens, and nothing is said", async () => {
    l.answer = THEN;
    await putOnBoard();
    await update({ inStep: { v: 1, session: "s9" } });
    expect(line()).toBeNull();
    expect(said()).not.toContain(ALREADY_SHOWN);
    l.answer = null;
    await update();
    expect(line()).toBeNull();
    expect(said()).not.toContain(ALREADY_SHOWN);
  });

  it("a hint out of shape is no hint: nothing more is asked than Open would", async () => {
    l.answer = NOW;
    await putOnBoard();
    const asked = l.asked.length;
    await update({ inStep: { v: 2, session: "s1" } });
    await update({ inStep: { v: 1, session: "s1", by: "Rico" } });
    expect(l.asked.length).toBe(asked);
    expect(document.activeElement).not.toBe(line()?.querySelector("button") ?? undefined);
  });

  it("with the lab off: the hint is ignored, nothing is asked or shown", async () => {
    mocks.settings = { labsTrail: false };
    l.answer = NOW;
    await putOnBoard();
    await update();
    expect(l.asked).toEqual([]);
    expect(line()).toBeNull();
  });
});
