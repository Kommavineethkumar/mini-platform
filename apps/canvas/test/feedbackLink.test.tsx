// @vitest-environment happy-dom
// Feedback comes home (Trail, Labs): Canvas answers `work.feedback.canvas` with the comments on the frames a Builder app put on
// the board: the words, the part they are on, when, resolved or not; never who wrote them. Read without joining presence. Off,
// nothing answers. The host is faked; the rooms are real (personal scope).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), openView: vi.fn(), settings: {} as Record<string, unknown>, link: undefined as unknown,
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
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { FEEDBACK_ROOM, newThread, validNote, type Note, type Thread } from "../src/feedback";
import { arrivalsFrom, boardFeedback, findBoardNote, markBoardNote, readBoardFeedback, sharedBoardKey } from "../src/feedbackLink";
import { ChangedMark } from "../src/ChangedMark";
import { validShape, type Shape, type ShapeId } from "../src/model";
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
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const closed: string[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
      opened.push({ name, opts });
      const r = await createCollabRoom(host, name, opts);
      const close = r.close.bind(r);
      r.close = () => { closed.push(name); close(); };
      return r;
    }) as MiniCollab["room"],
  };
  return { collab, kv, opened, closed };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const BOARD = sharedBoardKey(SCOPE.key);
const ASHA = { id: "u_asha", name: "Asha Rao" };

const arrival = (o: Partial<TrailEntry> = {}): TrailEntry => ({
  key: `${BOARD}#bld12345abc`, ids: ["f:1", "f:2", "t:9"],
  trail: [{ from: "builder", title: "Launch tracker", at: 1, back: { project: "p1" } }], ...o,
});
const frame = (text: string): Shape => ({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 300, h: 200, rot: 0, text } as unknown as Shape);
const sticky = (text: string, parent: string): Shape => ({ kind: "sticky", parent: { id: parent, pos: "V" }, x: 10, y: 10, w: 100, h: 100, rot: 0, text } as unknown as Shape);
const thread = (frameId: string, text: string, at: number, o: Partial<Note> = {}) => ({ ...newThread(frameId as never, ASHA, text, at), ...o }) as Note;

describe("boardFeedback: what came back for one Builder project", () => {
  const doc = new Map<ShapeId, Shape>([["f:1", frame("Buttons")], ["s:1", sticky("Sign up", "f:1")], ["f:2", frame("Headings")]]);
  const entries = [
    { id: "t:aaaaaaaa", value: thread("f:1", "Make it say Join free", 30, { shape: "s:1" } as Partial<Note>) },
    { id: "t:bbbbbbbb", value: thread("f:2", "Shorter heading", 20, { resolved: { by: ASHA, at: 40 } } as Partial<Note>) },
    { id: "t:cccccccc", value: thread("f:9", "On another frame", 50) },
    { id: "r:dddddddd", value: { kind: "reply", thread: "t:aaaaaaaa", author: ASHA, text: "Agreed", created: 35 } as Note },
    { id: "t:eeeeeeee", value: { kind: "thread", frame: "f:1", text: "no author" } as unknown as Note },
  ];

  it("gives each thread's words, the part it is on, when, and resolved; never who, a reply, or another frame's", () => {
    const out = must(boardFeedback("p1", { book: [arrival()], board: BOARD, entries, doc }));
    expect(out.place).toEqual({ title: "Launch tracker", back: { go: "f:1,f:2" } });
    expect(out.notes).toEqual([
      { id: expect.stringMatching(/^n[0-9a-f]{16}$/), text: "Make it say Join free", part: "Sign up", at: 30 },
      { id: expect.stringMatching(/^n[0-9a-f]{16}$/), text: "Shorter heading", part: "Headings", at: 20, resolved: true },
    ]);
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "u_asha", "t:aaaaaaaa", "Agreed"]) expect(json).not.toContain(leak);
  });

  it("is nothing for another project, another board or a board where it all was undone", () => {
    expect(boardFeedback("p2", { book: [arrival()], board: BOARD, entries, doc })).toBeNull();
    expect(boardFeedback("p1", { book: [arrival({ key: "other|#bld12345abc" })], board: BOARD, entries, doc })).toBeNull();
    expect(boardFeedback("p1", { book: [arrival({ trail: [{ from: "creative", title: "S", at: 1, back: { session: "s1", title: "S", kind: "review" } }] })], board: BOARD, entries, doc })).toBeNull();
    expect(boardFeedback("p1", { book: [arrival()], board: BOARD, entries, doc: new Map<ShapeId, Shape>() })).toBeNull();
  });

  it("without the board open, keeps every note on the arrival's frames and leaves the parts out", () => {
    const out = must(boardFeedback("p1", { book: [arrival()], board: BOARD, entries }));
    expect(out.notes.map((n) => [n.text, n.part])).toEqual([["Make it say Join free", undefined], ["Shorter heading", undefined]]);
    expect(out.place.back).toEqual({ go: "f:1,f:2,t:9" });
  });

  it("finds only arrivals from that project on that board", () => {
    expect(arrivalsFrom([arrival(), arrival({ key: `${BOARD}#x`, trail: [{ from: "builder", title: "Other", at: 1, back: { project: "p2" } }] })], BOARD, "p1")).toHaveLength(1);
  });
});

describe("readBoardFeedback: reading without being seen", () => {
  it("opens the comments room with presence off when this pane has none open, and closes it", async () => {
    const f = fakeCollab(SCOPE);
    const seed = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await seed.batch([{ op: "set", id: "t:aaaaaaaa", value: thread("f:1", "Bigger button", 5), ifSeq: 0 }]);
    seed.close();
    f.opened.length = 0; f.closed.length = 0;
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [arrival()]);
    const out = await readBoardFeedback("p1", { collab: f.collab, kv: kv as never, feedbackRoom: null, doc: null });
    expect(out?.notes.map((n) => n.text)).toEqual(["Bigger button"]);
    expect(f.opened).toEqual([{ name: FEEDBACK_ROOM, opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(f.closed).toEqual([FEEDBACK_ROOM]);
  });

  it("opens nothing when nothing from that project arrived here", async () => {
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [arrival()]);
    expect(await readBoardFeedback("p2", { collab: f.collab, kv: kv as never, feedbackRoom: null, doc: null })).toBeNull();
    expect(await readBoardFeedback("p1", { collab: undefined, kv: kv as never, feedbackRoom: null, doc: null })).toBeNull();
    expect(f.opened).toEqual([]);
  });
});

describe("work.feedback.canvas in the app (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let f: ReturnType<typeof fakeCollab>;
  let appKv: ReturnType<typeof fakeKv>;
  function fakeLink() {
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    const link = {
      provide: (id: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    };
    return { link, served };
  }
  const mount = async () => { await act(async () => { render(<App />, root); }); await tick(60); };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(80);
  };
  const SENT = () => ({
    handoff: { v: 1, id: "bld12345abc", at: Date.now(), from: "builder", title: "Launch tracker", about: "Track our launches",
      groups: [{ title: "Buttons", items: ["Sign up", "Log in"] }], back: { project: "p1" } },
  });

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    f = fakeCollab(SCOPE);
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    r.close();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
  });
  afterEach(() => { render(null, root); });

  it("answers with the comments on what Builder put here, by the part they are on, and nothing about who", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    await mount();
    await viewParams(SENT());
    const book = must((await appKv.get(TRAIL_BOOK_KEY)) as TrailEntry[] | undefined, "book");
    const ids = must(book[0]?.ids, "ids");
    // Find the frame and the "Sign up" sticky that arrived, and comment on the sticky as another person would.
    const canvas = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    const shapes = canvas.entries();
    canvas.close();
    const frameId = must(ids.find((id) => shapes.find((e) => e.id === id)?.value.kind === "frame"), "frame");
    const signUp = must(shapes.find((e) => (e.value as { text?: string }).text === "Sign up"), "sticky").id;
    const room = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await room.batch([{ op: "set", id: "t:aaaaaaaa", value: thread(frameId, "Make it say Join free", Date.now(), { shape: signUp } as Partial<Note>), ifSeq: 0 }]);
    room.close();
    // Open Canvas again, so its own comments room holds what was written.
    render(null, root);
    await mount();
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    const out = (await served.onCall?.("notes", { project: "p1" }, { appId: "dev.mini.builder" })) as { notes: { text: string; part?: string }[]; place: { title: string; back: { go: string } } };
    expect(out.notes.map((n) => [n.text, n.part])).toEqual([["Make it say Join free", "Sign up"]]);
    expect(out.place.title).toBe("Launch tracker");
    expect(out.place.back.go.split(",")).toEqual(ids);
    expect(JSON.stringify(out)).not.toContain("Asha");
    // Closing the loop: Done in Builder marks it; the answer is { ok } and nothing else.
    const id = (out.notes[0] as unknown as { id: string }).id;
    expect(await served.onCall?.("answered", { project: "p1", id, done: true }, { appId: "dev.mini.builder" })).toEqual({ ok: true });
    expect(await served.onCall?.("answered", { project: "p1", id: "n0000000000000000", done: true }, { appId: "dev.mini.builder" })).toEqual({ ok: false });
    const marked = (await served.onCall?.("notes", { project: "p1" }, { appId: "dev.mini.builder" })) as { notes: { answered?: boolean }[] };
    expect(marked.notes[0]?.answered).toBe(true);
    expect(await served.onCall?.("notes", { project: "someone-else" }, { appId: "dev.mini.builder" })).toBeNull();
    expect(await served.onCall?.("notes", { project: "../p1" }, { appId: "dev.mini.builder" })).toBeNull();
  });

  it("with the lab off, serves nothing", async () => {
    mocks.settings = {};
    const l = fakeLink();
    mocks.link = l.link;
    await mount();
    expect(l.served.has("work.feedback.canvas")).toBe(false);
  });
});

describe("closing the loop: Done in Builder marks the thread on the board", () => {
  async function seeded() {
    const f = fakeCollab(SCOPE);
    const seed = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
    await seed.batch([
      { op: "set", id: "t:aaaaaaaa", value: thread("f:1", "Bigger button", 5), ifSeq: 0 },
      { op: "set", id: "t:cccccccc", value: thread("f:9", "Not from Builder", 6), ifSeq: 0 },
    ]);
    seed.close();
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [arrival()]);
    const pane = { collab: f.collab, kv: kv as never, feedbackRoom: null, doc: null };
    const read = async () => must(await readBoardFeedback("p1", pane), "feedback");
    const stored = async () => {
      const r = await f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
      try { return r.get("t:aaaaaaaa")?.value as Thread; } finally { r.close(); }
    };
    return { f, pane, read, stored };
  }

  it("marks the thread for everyone, with when and the Builder app's name and nothing about who; undo takes it off", async () => {
    const { f, pane, read, stored } = await seeded();
    const [n] = (await read()).notes;
    const id = must(n, "note").id;
    f.opened.length = 0; f.closed.length = 0;
    expect(await markBoardNote({ project: "p1", id, done: true }, pane, () => 77)).toBe(true);
    // Read and written with presence off, and closed.
    expect(f.opened.every((o) => o.opts.presenceMs === 0)).toBe(true);
    expect(f.closed).toEqual([FEEDBACK_ROOM]);
    const t = await stored();
    expect(t.changed).toEqual({ at: 77, app: "Launch tracker" });
    expect(t.resolved).toBeNull();
    expect(JSON.stringify(t.changed)).not.toMatch(/Asha|u_asha/);
    expect((await read()).notes).toEqual([{ id, text: "Bigger button", at: 5, answered: true }]);
    // Twice is still one mark.
    expect(await markBoardNote({ project: "p1", id, done: true }, pane, () => 99)).toBe(true);
    expect((await stored()).changed).toEqual({ at: 77, app: "Launch tracker" });
    expect(await markBoardNote({ project: "p1", id, done: false }, pane)).toBe(true);
    expect((await stored()).changed).toBeNull();
    expect((await read()).notes[0]?.answered).toBeUndefined();
  });

  it("an unknown note, another project's or one outside what that project sent here: not marked", async () => {
    const { pane, stored } = await seeded();
    expect(await markBoardNote({ project: "p1", id: "n0000000000000000", done: true }, pane)).toBe(false);
    expect(await markBoardNote({ project: "p2", id: "n0000000000000000", done: true }, pane)).toBe(false);
    expect(findBoardNote("p1", "x", { book: [arrival()], board: BOARD, entries: [] })).toBeNull();
    // The other thread is on a frame no arrival from p1 put down: even its right id reaches nothing.
    const { feedbackNoteId } = await import("@mini/sdk");
    expect(await markBoardNote({ project: "p1", id: feedbackNoteId("canvas", BOARD, "t:cccccccc"), done: true }, pane)).toBe(false);
    expect((await stored()).changed).toBeUndefined();
    expect(await markBoardNote({ project: "p1", id: "n1", done: true }, { ...pane, collab: undefined })).toBe(false);
  });

  it("a mark carries a time and an app's name only: a teammate's write with a person in it is refused", () => {
    const base = thread("f:1", "x", 1);
    expect(validNote("t:aaaaaaaa", { ...base, changed: { at: 1, app: "Launch tracker" } })).toBeNull();
    expect(validNote("t:aaaaaaaa", { ...base, changed: { at: 1 } })).toBeNull();
    expect(validNote("t:aaaaaaaa", { ...base, changed: null })).toBeNull();
    for (const bad of [{ at: 1, by: ASHA }, { at: -1 }, { app: "x" }, { at: 1, app: "" }, { at: 1, app: "x".repeat(81) }, "yes", true]) {
      expect(validNote("t:aaaaaaaa", { ...base, changed: bad })).not.toBeNull();
    }
  });
});

describe("the mark on a thread", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => { render(null, host); document.documentElement.removeAttribute("data-motion"); });
  const shown = () => host.querySelector<HTMLElement>(".fb-changed");

  it("says Changed in Builder and the app; fades in once only when it arrives while on screen", async () => {
    document.documentElement.setAttribute("data-motion", "full");
    await act(async () => { render(<ChangedMark mark={{ at: 1, app: "Launch tracker" }} />, host); });
    expect(shown()?.textContent).toBe("Changed in Builder · Launch tracker");
    expect(shown()?.hasAttribute("data-arriving")).toBe(false);
    await act(async () => { render(<ChangedMark mark={null} />, host); });
    expect(shown()).toBeNull();
    await act(async () => { render(<ChangedMark mark={{ at: 2 }} />, host); });
    expect(shown()?.textContent).toBe("Changed in Builder");
    expect(shown()?.hasAttribute("data-arriving")).toBe(true);
  });

  it("with reduced motion, or in a hidden frame, simply appears", async () => {
    for (const set of [() => document.documentElement.setAttribute("data-motion", "reduced"), () => { document.documentElement.setAttribute("data-motion", "full"); document.documentElement.setAttribute("data-frame-hidden", ""); }]) {
      render(null, host);
      set();
      await act(async () => { render(<ChangedMark mark={null} />, host); });
      await act(async () => { render(<ChangedMark mark={{ at: 2 }} />, host); });
      expect(shown()?.hasAttribute("data-arriving")).toBe(false);
      document.documentElement.removeAttribute("data-frame-hidden");
    }
  });
});
