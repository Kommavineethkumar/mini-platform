// @vitest-environment happy-dom
// Ask the board (Trail, Labs): Builder's question becomes one comment thread from Builder, written by no person, on the newest
// arrival from that app (its first frame, pinned to its heading). The person with the board open sees "Builder asked: …" with
// Undo until someone replies. Replies come home as answers, with no names or person ids; the question itself is never a note;
// resolving the thread is carried. At most 3 open questions; view only, history, presenting or the lab off: not done. The
// host is faked; the rooms are real (personal scope).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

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
import { QUESTION_FROM, QuestionFrom, useQuestionArrival } from "../src/AskedMark";
import { askAnchor, askBoardRoom, askedText, boardQuestionId, OPEN_BOARD_QUESTIONS_MAX, openBoardQuestions, questionThread } from "../src/askLink";
import { FEEDBACK_ROOM, newReply, newThread, validNote, type Note, type Thread } from "../src/feedback";
import { boardFeedback, findBoardNote, sharedBoardKey } from "../src/feedbackLink";
import { validShape, type Shape, type ShapeId } from "../src/model";
import { TRAIL_BOOK_KEY } from "../src/trail";
import { boardAction } from "./fixtures/boardMenus";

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

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const BOARD = sharedBoardKey(SCOPE.key);
const ASHA = { id: "u_asha", name: "Asha Rao" };
const Q = "Should sign-up come before the tour?";
const frame = (text: string): Shape => ({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 300, h: 200, rot: 0, text } as unknown as Shape);
const text = (words: string): Shape => ({ kind: "text", parent: { id: "root", pos: "W" }, x: 0, y: -80, w: 300, h: 30, rot: 0, text: words } as unknown as Shape);
const arrival = (o: Partial<TrailEntry> = {}): TrailEntry => ({
  key: `${BOARD}#bld12345abc`, ids: ["f:1", "f:2", "x:1", "x:2"],
  trail: [{ from: "builder", title: "Launch tracker", at: 1, back: { project: "p1" } }], ...o,
});
const DOC = new Map<ShapeId, Shape>([
  ["f:1", frame("Buttons")], ["f:2", frame("Headings")], ["x:1", text("Launch tracker")], ["x:2", text("From Builder · 17 December 2026")],
] as [ShapeId, Shape][]);

describe("a question on the board is a thread no person wrote", () => {
  const q = questionThread({ frame: "f:1" as ShapeId, shape: "x:1" as ShapeId }, Q, 10);
  it("has Builder's mark and no author, and the room takes it", () => {
    expect(q).toEqual({ kind: "thread", frame: "f:1", shape: "x:1", text: Q, created: 10, resolved: null, fromApp: { app: "builder", at: 10, ask: true } });
    expect("author" in q).toBe(false);
    expect(validNote("t:aaaaaaaa", q)).toBeNull();
    // Resolved by a person on the board: still a question from Builder.
    expect(validNote("t:aaaaaaaa", { ...q, resolved: { by: ASHA, at: 20 } })).toBeNull();
  });
  it("refuses an author beside the mark, a mark with anything else in it, a mark on a reply, and a thread with neither", () => {
    expect(validNote("t:aaaaaaaa", { ...q, author: ASHA })).not.toBeNull();
    for (const bad of [{ app: "builder", at: 10, ask: true, by: "u_asha" }, { app: "creative", at: 10, ask: true }, { app: "builder", at: 10, ask: "yes" },
      { app: "builder", at: -1, ask: true }, { app: "builder", at: 10 }, null, "builder"]) {
      expect(validNote("t:aaaaaaaa", { ...q, fromApp: bad })).not.toBeNull();
    }
    expect(validNote("r:aaaaaaaa", { ...newReply("t:aaaaaaaa", ASHA, "Yes", 5), fromApp: { app: "builder", at: 5, ask: true } })).not.toBeNull();
    const { fromApp: _drop, ...bare } = q;
    expect(validNote("t:aaaaaaaa", bare)).not.toBeNull();
    // A person's thread is as before.
    expect(validNote("t:aaaaaaaa", newThread("f:1" as ShapeId, ASHA, "Bigger", 1))).toBeNull();
  });
  it("is pinned to the arrival's heading in its first frame, else to the frame; with no frame left it is not asked", () => {
    expect(askAnchor(DOC, ["f:1", "f:2", "x:1", "x:2"], "Launch tracker")).toEqual({ frame: "f:1", shape: "x:1" });
    // The name was written over: the first text that is not the "From Builder" line.
    expect(askAnchor(DOC, ["f:2", "x:2", "x:1"], "Something else")).toEqual({ frame: "f:2", shape: "x:1" });
    expect(askAnchor(DOC, ["f:1", "x:2"], "Launch tracker")).toEqual({ frame: "f:1" });
    expect(askAnchor(DOC, ["x:1", "x:2"], "Launch tracker")).toBeNull();
    expect(askAnchor(DOC, ["f:9"], "Launch tracker")).toBeNull();
  });
  it("says what was asked, cut to one short line", () => {
    expect(askedText(Q)).toBe(`Builder asked: ${Q}`);
    expect(askedText("x".repeat(140))).toHaveLength("Builder asked: ".length + 80);
  });
});

describe("answers come home", () => {
  const question = { id: "t:qqqqqqqq", value: questionThread({ frame: "f:1" as ShapeId, shape: "x:1" as ShapeId }, Q, 10) as Note };
  const entries = [
    question,
    { id: "r:aaaaaaaa", value: newReply("t:qqqqqqqq", ASHA, "Yes, sign-up first", 20) as Note },
    { id: "r:bbbbbbbb", value: newReply("t:qqqqqqqq", { id: "u_ben", name: "Ben" }, "The tour can wait", 30) as Note },
    { id: "r:cccccccc", value: newReply("t:qqqqqqqq", { id: "bot:mini-review/v1", name: "Mini" }, "Saved as version 2", 40) as Note },
    { id: "t:pppppppp", value: newThread("f:2" as ShapeId, ASHA, "Shorter heading", 15) as Note },
  ];
  it("each reply is a note that answers the question; the question itself is not a note; no names or person ids", () => {
    const out = must(boardFeedback("p1", { book: [arrival()], board: BOARD, entries, doc: DOC }));
    const qid = boardQuestionId(BOARD, "t:qqqqqqqq");
    expect(out.notes).toEqual([
      { id: expect.stringMatching(/^n[0-9a-f]{16}$/), text: "The tour can wait", at: 30, answers: qid },
      { id: expect.stringMatching(/^n[0-9a-f]{16}$/), text: "Yes, sign-up first", at: 20, answers: qid },
      { id: expect.stringMatching(/^n[0-9a-f]{16}$/), text: "Shorter heading", part: "Headings", at: 15 },
    ]);
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "u_asha", "Ben", "u_ben", "t:qqqqqqqq", "r:aaaaaaaa", Q, "Saved as version 2", "builder"]) expect(json).not.toContain(leak);
    // Done in Builder on an answer never reaches the question thread.
    expect(findBoardNote("p1", must(out.notes[0]).id, { book: [arrival()], board: BOARD, entries })).toBeNull();
    expect(findBoardNote("p1", boardQuestionId(BOARD, "t:qqqqqqqq"), { book: [arrival()], board: BOARD, entries })).toBeNull();
  });
  it("a question resolved on the board sends its answers resolved; a question with no reply sends nothing", () => {
    const resolved = entries.map((e) => (e.id === question.id ? { ...e, value: { ...e.value, resolved: { by: ASHA, at: 50 } } as Note } : e));
    const out = must(boardFeedback("p1", { book: [arrival()], board: BOARD, entries: resolved, doc: DOC }));
    expect(out.notes.filter((n) => n.answers).every((n) => n.resolved === true)).toBe(true);
    expect(JSON.stringify(out)).not.toContain("Asha");
    const alone = must(boardFeedback("p1", { book: [arrival()], board: BOARD, entries: [question], doc: DOC }));
    expect(alone.notes).toEqual([]);
  });
});

// ------------------------------------------------------------------ writing it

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
  let scope: CollabScope = SCOPE;
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv, viewOnly: () => { scope = { ...scope, capabilities: { ...scope.capabilities, canWrite: false, canArrange: false } }; } };
}
const comments = (f: ReturnType<typeof fakeCollab>) => f.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });

describe("askBoardRoom", () => {
  let n = 0;
  const input = (room: Awaited<ReturnType<typeof comments>>, o: Partial<Parameters<typeof askBoardRoom>[0]> = {}) => ({
    room, board: BOARD, doc: DOC, ids: ["f:1", "x:1"], title: "Launch tracker", question: Q, until: Date.now() + 5000, clock: Date.now,
    newId: () => `t:q${String(++n).padStart(7, "0")}` as `t:${string}`, ...o,
  });
  it("opens the question and answers its opaque id; at most three stay open, and a resolved one makes room", async () => {
    const f = fakeCollab();
    const room = await comments(f);
    const ids: string[] = [];
    for (let i = 0; i < OPEN_BOARD_QUESTIONS_MAX; i++) ids.push(must(await askBoardRoom(input(room)), `question ${i}`));
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => /^n[0-9a-f]{16}$/.test(id))).toBe(true);
    expect(openBoardQuestions(room.entries())).toBe(3);
    expect(await askBoardRoom(input(room))).toBeNull();
    const first = must(room.entries().find((e) => (e.value as Thread).fromApp), "first");
    await room.patch(first.id, { resolved: { by: ASHA, at: 5 } }, first.value);
    expect(must(await askBoardRoom(input(room)))).toMatch(/^n/);
    room.close();
  });
  it("is not done on view-only comments, too late, or with no frame of the arrival left", async () => {
    const f = fakeCollab();
    const room = await comments(f);
    expect(await askBoardRoom(input(room, { until: Date.now() - 1 }))).toBeNull();
    expect(await askBoardRoom(input(room, { ids: ["x:1"] }))).toBeNull();
    expect(await askBoardRoom(input(room, { room: { ...room, readOnly: true, status: room.status, entries: () => room.entries(), get: (id: string) => room.get(id), batch: room.batch.bind(room) } }))).toBeNull();
    expect(room.entries()).toEqual([]);
    room.close();
  });
  it("offers Undo once written; Undo takes it back, but not once someone replied", async () => {
    const f = fakeCollab();
    const room = await comments(f);
    const told: { said: string; undo: () => Promise<string | null> }[] = [];
    await askBoardRoom(input(room, { tell: (said, undo) => told.push({ said, undo }) }));
    expect(told.map((t) => t.said)).toEqual([`Builder asked: ${Q}`]);
    expect(await must(told[0]).undo()).toBeNull();
    expect(room.entries()).toEqual([]);
    await askBoardRoom(input(room, { tell: (said, undo) => told.push({ said, undo }) }));
    const q = must(room.entries()[0]);
    await room.batch([{ op: "set", id: "r:aaaaaaaa", value: newReply(q.id as `t:${string}`, ASHA, "Yes", 5), ifSeq: 0 }]);
    expect(await must(told[1]).undo()).toBe("Someone already replied, so the question stays.");
    expect(room.get(q.id)).toBeTruthy();
    room.close();
  });
  it("keeps a question with a current pending reply without presenting it as confirmed", async () => {
    const f = fakeCollab();
    const room = await comments(f);
    const told: { undo: () => Promise<string | null> }[] = [];
    let pending: ReturnType<typeof room.entries>[number] | undefined;
    const batch = vi.fn(room.batch.bind(room));
    const local = {
      ...room, get: room.get.bind(room), batch,
      entries: () => pending ? [...room.entries(), pending] : room.entries(),
    };
    try {
      await askBoardRoom(input(room, { room: local, tell: (_said, undo) => told.push({ undo }) }));
      const q = must(room.entries()[0]);
      pending = { id: "r:aaaaaaaa", value: newReply(q.id as `t:${string}`, ASHA, "Yes", 5), seq: 0, by: ASHA.id, at: 5, pending: true };
      expect(await must(told[0]).undo()).toBe("Undo wasn't confirmed. Check the question in Comments.");
      expect(batch).toHaveBeenCalledTimes(1);
      expect(room.get(q.id)).toEqual(q);
    } finally { room.close(); }
  });
});

// ------------------------------------------------------------------ the header

describe("the question's header", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => { render(null, host); document.documentElement.removeAttribute("data-motion"); document.documentElement.removeAttribute("data-frame-hidden"); });
  const Row = ({ at }: { at: number }) => <li {...useQuestionArrival({ app: "builder", at, ask: true })}><QuestionFrom /></li>;
  it("reads Question from Builder with Builder's icon, and no name", async () => {
    await act(async () => { render(<QuestionFrom />, host); });
    expect(host.textContent).toBe(QUESTION_FROM);
    expect(host.querySelector(".fb-asked svg")).toBeTruthy();
  });
  it("fades in once when it just arrived, with full motion and the frame on screen; otherwise it simply appears", async () => {
    document.documentElement.setAttribute("data-motion", "full");
    await act(async () => { render(<Row at={Date.now()} />, host); });
    expect(host.querySelector("li")?.hasAttribute("data-arriving")).toBe(true);
    render(null, host);
    await act(async () => { render(<Row at={Date.now() - 60_000} />, host); });
    expect(host.querySelector("li")?.hasAttribute("data-arriving")).toBe(false);
    expect(host.querySelector("li")?.hasAttribute("data-asked")).toBe(true);
    for (const set of [() => document.documentElement.setAttribute("data-motion", "reduced"), () => document.documentElement.setAttribute("data-frame-hidden", "")]) {
      render(null, host);
      document.documentElement.setAttribute("data-motion", "full");
      set();
      await act(async () => { render(<Row at={Date.now()} />, host); });
      expect(host.querySelector("li")?.hasAttribute("data-arriving")).toBe(false);
      document.documentElement.removeAttribute("data-frame-hidden");
    }
  });
});

// ------------------------------------------------------------------ in the app, over the link

type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
function fakeLink() {
  const served = new Map<string, { onCall?: OnCall; features?: string[]; version?: string }>();
  return {
    served,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close: () => {} }),
    },
  };
}

describe("Ask the board, in Canvas (Labs, Trail)", () => {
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
  const putOnBoard = async () => {
    await mount();
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args: SENT() }); });
    await tick(80);
  };
  const call = async (name: string, args: unknown) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    let out: unknown;
    await act(async () => { out = await served.onCall?.(name, args, { appId: "dev.mini.builder" }); });
    await tick(60);
    return out;
  };
  const ask = (question = Q, project = "p1") => call("ask", { project, question });
  const notice = () => root.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice");
  const questionRow = async () => {
    for (let i = 0; i < 30 && !root.querySelector(".fb-thread[data-asked]"); i++) await tick(45);
    return must(root.querySelector(".fb-thread[data-asked]"), "question row");
  };
  const threadsNow = async () => { const r = await comments(f); try { return r.entries(); } finally { r.close(); } };
  const shapesNow = async () => { const c = await f.collab.room<Shape, never>("canvas", { validate: validShape }); try { return c.entries(); } finally { c.close(); } };

  beforeEach(async () => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true };
    f = fakeCollab();
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("pins the question from Builder on the arrival, says so with Undo, and its replies come home as answers", async () => {
    await putOnBoard();
    expect(l.served.get("work.feedback.canvas")?.features).toEqual(["answered", "update", "ask", "screen", "made", "boards", "talk-key", "talk-board", "board"]);
    const out = (await ask()) as { ok: boolean; id: string };
    expect(out).toEqual({ ok: true, id: expect.stringMatching(/^n[0-9a-f]{16}$/) });
    const [t] = await threadsNow();
    const value = must(t).value as Thread;
    const shapes = await shapesNow();
    const book = must(appKv.store.get(TRAIL_BOOK_KEY) as TrailEntry[] | undefined, "book");
    const ids = must(book.at(-1)?.ids, "ids");
    const firstFrame = ids.find((id) => shapes.find((s) => s.id === id)?.value.kind === "frame");
    const heading = must(shapes.find((s) => s.value.kind === "text" && (s.value as { text?: string }).text === "Launch tracker"), "heading").id;
    expect(value).toEqual({ kind: "thread", frame: firstFrame, shape: heading, text: Q, created: expect.any(Number), resolved: null, fromApp: { app: "builder", at: value.created, ask: true } });
    expect(value.author).toBeUndefined();
    // The person on the board is told, with Undo.
    const n = must(notice(), "notice");
    expect(n.textContent).toContain(`Builder asked: ${Q}`);
    // The comments show it as a question from Builder, with no name.
    const toggle = must([...root.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith("Comments")), "Comments");
    await act(async () => { toggle.click(); });
    await tick(120);
    const row = await questionRow();
    expect(row.querySelector(".chat-meta")?.textContent).toContain(QUESTION_FROM);
    expect(row.querySelector(".chat-who")).toBeNull();
    expect(row.textContent).not.toContain("Someone");

    // Someone replies, the normal way: the reply comes home as an answer, and Undo no longer takes the question back.
    await act(async () => { must(row.querySelector<HTMLButtonElement>(".fb-reply-trigger"), "Reply").click(); });
    await tick(20);
    expect(row.querySelector("textarea")?.getAttribute("aria-label")).toBe("Reply to Builder");
    const field = must(row.querySelector<HTMLTextAreaElement>("form.chat-compose textarea"), "reply field");
    await act(async () => { field.value = "Yes, sign-up first"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(field.closest("form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await tick(120);
    const home = (await call("notes", { project: "p1" })) as { notes: { text: string; answers?: string }[] };
    expect(home.notes).toEqual([{ id: expect.any(String), text: "Yes, sign-up first", at: expect.any(Number), answers: out.id }]);
    expect(JSON.stringify(home)).not.toMatch(/usr_|\b[tr]:|Builder/);
    const undo = must([...n.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(60);
    expect((await threadsNow()).some((e) => e.id === must(t).id)).toBe(true);
    expect(root.textContent).toContain("Someone already replied, so the question stays.");
  });

  it("Undo before anyone replied takes the question back in one step, and leaves the board as it was", async () => {
    await putOnBoard();
    const shapes = await shapesNow();
    await ask();
    expect(await threadsNow()).toHaveLength(1);
    const undo = must([...must(notice(), "notice").querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    await act(async () => { undo.click(); });
    await tick(80);
    expect(await threadsNow()).toEqual([]);
    expect(await shapesNow()).toEqual(shapes);
  });

  it("does not invent a reply if the asked question was resolved without one before Undo", async () => {
    await putOnBoard();
    await ask();
    const originalQuestion = must((await threadsNow())[0], "confirmed original question");
    expect(originalQuestion.pending).not.toBe(true);
    const n = must(notice(), "Builder asked notice");
    const undo = must([...n.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"), "Undo");
    const toggle = must([...root.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith("Comments")), "Comments");
    await act(async () => { toggle.click(); });
    await tick(120);
    const row = await questionRow();
    const resolve = must(row.querySelector<HTMLButtonElement>(".fb-resolve"), "Resolve");
    expect(resolve.textContent).toBe("Resolve");
    expect(resolve.disabled).toBe(false);
    await act(async () => { resolve.click(); });
    await tick(100);
    const resolved = await threadsNow();
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ id: originalQuestion.id, value: { kind: "thread", resolved: expect.any(Object) } });
    expect(must(resolved[0]).pending).not.toBe(true);
    expect(must(resolved[0]).seq).toBeGreaterThan(originalQuestion.seq);
    expect((await call("notes", { project: "p1" })) as object).toMatchObject({ notes: [] });
    expect(undo.isConnected).toBe(true);
    const shapes = await shapesNow();
    await act(async () => { undo.click(); });
    await tick(80);
    expect(await threadsNow()).toEqual(resolved);
    expect(await shapesNow()).toEqual(shapes);
    expect(root.textContent).not.toContain("Someone already replied");
    expect(root.textContent).toContain("Undo wasn't confirmed. Check the question in Comments.");
  });

  it("at most three open questions from Builder on a board", async () => {
    await putOnBoard();
    for (let i = 0; i < 3; i++) expect(await ask(`Question ${i}?`)).toMatchObject({ ok: true });
    expect(await ask("A fourth?")).toEqual({ ok: false });
    expect(await threadsNow()).toHaveLength(3);
  });

  it("another project, a view-only board, presenting or the board's history: not done, nothing written", async () => {
    await putOnBoard();
    expect(await ask(Q, "p2")).toEqual({ ok: false });
    await boardAction("Present frames as slides", root);
    await tick(40);
    expect(await ask()).toEqual({ ok: false });
    render(null, root);
    await mount();
    await boardAction("Board history", root);
    await vi.waitFor(() => must(root.querySelector('section[aria-label="Board history"]'), "Board history"), { timeout: 5000 });
    expect(await ask()).toEqual({ ok: false });
    render(null, root);
    f.viewOnly();
    await mount();
    expect(await ask()).toEqual({ ok: false });
    expect(await threadsNow()).toEqual([]);
    expect(notice()).toBeNull();
  });

  it("with the lab off, serves nothing and writes nothing", async () => {
    await putOnBoard();
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    await act(async () => { for (const cb of mocks.listeners.get("settings") ?? []) cb({ labsTrail: false }); });
    await tick(40);
    expect(l.served.has("work.feedback.canvas")).toBe(false);
    expect(await served.onCall?.("ask", { project: "p1", question: Q }, { appId: "dev.mini.builder" })).toEqual({ ok: false });
    expect(await threadsNow()).toEqual([]);
  });
});
