// @vitest-environment happy-dom
// Living seams, round forty-one: a quote of text selected in the pane next to the Canvas lands on the person's own board as
// a sticky note with its source, only when the shell sends `seam.quote` (on the person's press of the Lasso card's row), and
// the seam's Undo takes that sticky back off while it is as it landed. A personal canvas (its room in the collab host's
// own kv) is real; the host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { parseSeamQuote } from "@mini/types/seam";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(),
  listeners: new Map<string, (data: unknown) => void>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: {} }; }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { mocks.listeners.set(event, cb); return () => { mocks.listeners.delete(event); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { MAX_TEXT, validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import {
  QUOTE_STEP, SEAM_QUOTE, SEAM_UNDO, createQuoteLandings, quoteCorner, quoteRefusal, quoteSourceLines, quoteStickyHeight, quoteStickyText, quoteUndoRefusal,
  type QuoteBoardState,
} from "../src/seams";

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

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const QUOTE = { text: "roasted within 48 hours of order", title: "Tideline Coffee", url: "https://tideline.example/beans", from: "Browser" };

describe("a quote on the board, by itself", () => {
  it("says the words, a blank line and where they came from", () => {
    expect(quoteSourceLines(QUOTE)).toEqual(["Tideline Coffee", "https://tideline.example/beans"]);
    expect(quoteSourceLines({ from: "Notes" })).toEqual(["From Notes"]);
    expect(quoteSourceLines({})).toEqual([]);
    const q = must(parseSeamQuote(QUOTE));
    expect(quoteStickyText(q)).toBe("roasted within 48 hours of order\n\nTideline Coffee\nhttps://tideline.example/beans");
    expect(quoteStickyText({ text: "one\n\n\n\ntwo  " })).toBe("one\n\ntwo");
  });

  it("takes the address only without its query or fragment, as the bridge cleans it", () => {
    const q = must(parseSeamQuote({ text: "x", url: "https://me:pw@tideline.example/a?session=1#top" }));
    expect(quoteStickyText(q)).toBe("x\n\nhttps://tideline.example/a");
  });

  it("refuses a quote longer than a shape holds rather than cutting it", () => {
    expect(quoteStickyText({ text: "a".repeat(MAX_TEXT - 10), title: "A long enough title" })).toBeNull();
    expect(quoteStickyText({ text: "a".repeat(MAX_TEXT) })).toBe("a".repeat(MAX_TEXT));
  });

  it("is refused, in words, on a board that is not open, a team's, view only, in its history, presented or full", () => {
    const ok: QuoteBoardState = { status: "live", team: false, readOnly: false, full: false, past: false, presenting: false };
    expect(quoteRefusal(ok)).toBeNull();
    expect(quoteRefusal({ ...ok, status: "loading" })).toBe("Open a board in that pane, then quote onto it.");
    expect(quoteRefusal({ ...ok, status: "none" })).toBe("Open a board in that pane, then quote onto it.");
    expect(quoteRefusal({ ...ok, team: true })).toBe("That board is shared with a team. Canvas takes a quote only on your own boards.");
    expect(quoteRefusal({ ...ok, readOnly: true })).toBe("That board is view only.");
    expect(quoteRefusal({ ...ok, past: true })).toBe("Canvas is showing an earlier version of that board.");
    expect(quoteRefusal({ ...ok, presenting: true })).toBe("Canvas is presenting that board.");
    expect(quoteRefusal({ ...ok, full: true })).toBe("That board is full.");
  });

  it("steps a new sticky down and right off one already at the same corner", () => {
    const doc: Doc = new Map<ShapeId, Shape>([["a:1", shape({ x: 10, y: 20 })], ["a:2", shape({ x: 10 + QUOTE_STEP, y: 20 + QUOTE_STEP })]]);
    expect(quoteCorner(doc, { x: 10, y: 20 })).toEqual({ x: 10 + 2 * QUOTE_STEP, y: 20 + 2 * QUOTE_STEP });
    expect(quoteCorner(doc, { x: 300, y: 20 })).toEqual({ x: 300, y: 20 });
    // a shape inside a frame is at a corner of the frame's space, not the board's
    const inFrame: Doc = new Map<ShapeId, Shape>([["a:1", shape({ x: 10, y: 20, parent: { id: "a:9", pos: "V" } })]]);
    expect(quoteCorner(inFrame, { x: 10, y: 20 })).toEqual({ x: 10, y: 20 });
  });

  it("grows the sticky for a long quote, never shorter than a sticky", () => {
    expect(quoteStickyHeight("short", 220, 140, 16)).toBe(140);
    expect(quoteStickyHeight("word ".repeat(200), 220, 140, 16)).toBeGreaterThan(400);
  });

  it("keeps a token per landing, ids only, and forgets the oldest past its limit", () => {
    const l = createQuoteLandings(2);
    const a = l.add({ board: "k|", id: "a:1", text: "x" }), b = l.add({ board: "k|", id: "a:2", text: "y" });
    expect(a).toMatch(/^[A-Za-z0-9_.-]{1,64}$/);
    expect(l.get(a)?.id).toBe("a:1");
    l.add({ board: "k|", id: "a:3", text: "z" });
    expect(l.get(a)).toBeUndefined();
    expect(l.get(b)?.id).toBe("a:2");
    l.drop(b);
    expect(l.get(b)).toBeUndefined();
    expect(l.get(42)).toBeUndefined();
  });

  it("takes a sticky back off only on its board, editable, out of history, and with the words it landed with", () => {
    const land = { board: "k|", id: "a:1" as ShapeId, text: "x" };
    const now = { board: "k|", readOnly: false, past: false, text: "x" as string | undefined };
    expect(quoteUndoRefusal(land, now)).toBeNull();
    expect(quoteUndoRefusal(land, { ...now, board: "k|copy" })).toBe("Open the board it went onto in this pane, then try again.");
    expect(quoteUndoRefusal(land, { ...now, board: null })).toBe("Open the board it went onto in this pane, then try again.");
    expect(quoteUndoRefusal(land, { ...now, readOnly: true })).toBe("That board is view only now.");
    expect(quoteUndoRefusal(land, { ...now, past: true })).toBe("Canvas is showing an earlier version of that board. Close it, then try again.");
    expect(quoteUndoRefusal(land, { ...now, text: undefined })).toBe("That sticky note is no longer on the board.");
    expect(quoteUndoRefusal(land, { ...now, text: "x, edited" })).toBe("It was changed since, so Canvas left it as it is.");
  });
});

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
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });

describe("Quote the selection onto the Canvas", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  type Answer = { ok: boolean; reason?: string; landing?: string };
  const send = async (name: string, input: unknown): Promise<Answer> => {
    const h = must(mocks.handlers.get(name), name);
    let out: Answer = { ok: false };
    await act(async () => { out = (await h(input)) as Answer; });
    await tick(40);
    return out;
  };
  /** The text shapes in the room, as the host's kv keeps them. */
  const stickies = (): Shape[] => {
    const out: Shape[] = [];
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (o.kind === "text" && typeof o.text === "string") { out.push(o as unknown as Shape); return; }
      for (const x of Object.values(o)) walk(x);
    };
    for (const v of roomKv.store.values()) walk(v);
    return out;
  };

  beforeEach(async () => {
    mocks.toast.mockReset(); mocks.listeners.clear(); mocks.handlers.clear();
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: shape({ x: 100, y: 100 }), ifSeq: 0 }]);
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(40);
  });
  afterEach(() => { render(null, host); });

  it("answers seam.quote and seam.undo, and nothing reaches the board until the shell sends one", () => {
    expect(mocks.handlers.has(SEAM_QUOTE)).toBe(true);
    expect(mocks.handlers.has(SEAM_UNDO)).toBe(true);
    expect(stickies()).toEqual([]);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
  });

  it("puts the quote on the board as a selected sticky with its source, without taking the keyboard", async () => {
    const before = document.activeElement;
    const got = await send(SEAM_QUOTE, QUOTE);
    expect(got.ok).toBe(true);
    expect(got.landing).toMatch(/^[A-Za-z0-9_.-]{1,64}$/);
    const [s] = stickies();
    expect(s?.text).toBe("roasted within 48 hours of order\n\nTideline Coffee\nhttps://tideline.example/beans");
    expect(s?.parent.id).toBe("root");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(document.activeElement).toBe(before);
    expect(host.querySelector("[role=status]")?.textContent).toBe("A quote from Browser is on the board as a sticky note.");
  });

  it("puts a second quote beside the first, not on top of it", async () => {
    await send(SEAM_QUOTE, QUOTE);
    await send(SEAM_QUOTE, { ...QUOTE, text: "ships in plant-based wrap" });
    const [a, b] = stickies();
    expect(b && a ? [b.x - a.x, b.y - a.y] : null).toEqual([QUOTE_STEP, QUOTE_STEP]);
  });

  it("takes the sticky back off on the seam's Undo, once", async () => {
    const got = await send(SEAM_QUOTE, QUOTE);
    expect(await send(SEAM_UNDO, { landing: got.landing })).toEqual({ ok: true });
    expect(stickies()).toEqual([]);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    expect(await send(SEAM_UNDO, { landing: got.landing })).toEqual({ ok: false, reason: "Canvas no longer knows where that went." });
  });

  it("keeps the sticky and an unsaved draft when the seam's Undo arrives during editing", async () => {
    const got = await send(SEAM_QUOTE, QUOTE);
    await act(() => {
      canvas().dispatchEvent(new MouseEvent("dblclick", { clientX: 400, clientY: 300, bubbles: true }));
    });
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "quote editor");
    expect(field.value).toBe(quoteStickyText(QUOTE));
    const draft = "My unfinished revision";
    await act(() => {
      field.value = draft;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const before = JSON.stringify([...roomKv.store.entries()]);
    expect(await send(SEAM_UNDO, { landing: got.landing })).toEqual({ ok: false, reason: "Finish editing this sticky note, then try again." });
    expect(JSON.stringify([...roomKv.store.entries()])).toBe(before);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(draft);
    await act(() => { field.blur(); });
    await vi.waitFor(() => expect(stickies()[0]?.text).toBe(draft));
    expect(await send(SEAM_UNDO, { landing: got.landing })).toEqual({ ok: false, reason: "It was changed since, so Canvas left it as it is." });
  });

  it("does not undo a newer quote from the pane reopened on the same board", async () => {
    const older = await send(SEAM_QUOTE, { ...QUOTE, text: "First review quote" });
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick(40);
    const newer = await send(SEAM_QUOTE, { ...QUOTE, text: "Second review quote" });
    expect(older.ok && newer.ok).toBe(true);
    expect(stickies().map(s => s.text?.split("\n")[0])).toEqual(["First review quote", "Second review quote"]);
    expect(await send(SEAM_UNDO, { landing: older.landing })).toEqual({ ok: false, reason: "Canvas no longer knows where that went." });
    expect(stickies().map(s => s.text?.split("\n")[0])).toEqual(["First review quote", "Second review quote"]);
    expect(await send(SEAM_UNDO, { landing: newer.landing })).toEqual({ ok: true });
    expect(stickies().map(s => s.text?.split("\n")[0])).toEqual(["First review quote"]);
  });

  it("says so, and changes nothing, when the sticky is gone or the words changed", async () => {
    const got = await send(SEAM_QUOTE, QUOTE);
    const undoButton = must([...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Undo"), "board Undo");
    await act(async () => { undoButton.click(); }); // the board's own Undo takes the sticky off first
    await tick(40);
    expect(await send(SEAM_UNDO, { landing: got.landing })).toEqual({ ok: false, reason: "That sticky note is no longer on the board." });
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
  });

  it("refuses what it cannot read", async () => {
    expect(await send(SEAM_QUOTE, { text: "" })).toEqual({ ok: false, reason: "Canvas could not read that quote." });
    expect(await send(SEAM_QUOTE, { text: "x".repeat(5000) })).toEqual({ ok: false, reason: "Canvas could not read that quote." });
    expect(await send(SEAM_UNDO, { landing: "canvas.q99" })).toEqual({ ok: false, reason: "Canvas no longer knows where that went." });
    expect(stickies()).toEqual([]);
  });
});
