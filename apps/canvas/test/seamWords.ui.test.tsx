// @vitest-environment happy-dom
// Living seams: the words of a shape on both sides of a seam. A paste or drop into the words of the shape being edited gets
// a landing token, so the seam's ledger can take it back out (Undo) or swap a change in (Take the change); a copy out of
// those words gets a source token, and the Canvas says `seam.changed` once that passage reads differently. Only tokens leave
// the Canvas until the shell asks, on the person's press. A personal canvas (its room in the collab host's own kv) is real;
// the host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { SEAM_UNDO } from "@mini/types/seam";
import { makeSeam } from "@mini/sdk/seam";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), seam: undefined as unknown,
  listeners: new Map<string, (data: unknown) => void>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return mocks.seam; }, get view() { return { params: {} }; }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { mocks.listeners.set(event, cb); return () => { mocks.listeners.delete(event); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: vi.fn() },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { watchSeams } from "../src/seams";
import {
  SEAM_SOURCE, SEAM_UPDATE, createWordsFollow, mapWords, wordsEdit, wordsRefusal, wordsSwap, type WordsBoardNow, type WordsLanding,
} from "../src/seamWords";
import { wordsIn } from "../src/WordsField";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const TOKEN = /^[A-Za-z0-9_.-]{1,64}$/;

describe("following words in a shape, by itself", () => {
  it("finds the edit between two texts and moves a range through it", () => {
    expect(wordsEdit("abc", "abc")).toBeNull();
    expect(wordsEdit("roasted daily", "roasted twice daily")).toEqual({ at: 8, removed: 0, inserted: 6 });
    const r = { start: 8, end: 13 };
    expect(mapWords(r, { at: 0, removed: 0, inserted: 2 })).toEqual({ start: 10, end: 15, touched: false });
    expect(mapWords(r, { at: 13, removed: 0, inserted: 4 })).toEqual({ start: 8, end: 13, touched: false });
    expect(mapWords(r, { at: 9, removed: 2, inserted: 5 })).toEqual({ start: 8, end: 16, touched: true });
  });

  it("gives a landing token only when something arrived, and follows it through later typing", () => {
    const f = createWordsFollow(() => {}, 20, "p");
    expect(f.land("k|", "a:1", "same", "same")).toBeNull();
    const t = must(f.land("k|", "a:1", "Notes: ", "Notes: 48 hours"));
    expect(t).toMatch(TOKEN);
    expect(f.landing(t)).toMatchObject({ start: 7, end: 15, inserted: "48 hours", replaced: "" });
    f.sync("k|", "a:1", "My notes: 48 hours");
    expect(f.landing(t)).toMatchObject({ start: 10, end: 18 });
    expect(f.shapes("k|")).toEqual(["a:1"]);
    expect(f.shapes("other|")).toEqual([]);
  });

  it("names a source only for a selection with words, says once that it changed, and takes it afresh", () => {
    const changed: string[] = [];
    const f = createWordsFollow((t) => changed.push(t), 20, "p");
    expect(f.source("k|", "a:1", "Prices: 18 14 16", 3, 3)).toBeNull();
    expect(f.source("k|", "a:1", "Prices:   ", 7, 10)).toBeNull();
    const t = must(f.source("k|", "a:1", "Prices: 18 14 16", 8, 16));
    f.sync("k|", "a:1", "Our prices: 18 14 16");
    expect(changed).toEqual([]); // typing before it only moves it
    f.sync("k|", "a:1", "Our prices: 18 15 16");
    f.sync("k|", "a:1", "Our prices: 18 15 17");
    expect(changed).toEqual([t]); // once, until it is taken
    expect(f.take(t, "k|", "Our prices: 18 15 17")).toEqual({ ok: true, text: "18 15 17" });
    f.sync("k|", "a:1", "Our prices: 19 15 17");
    expect(changed).toEqual([t, t]);
    expect(f.take(t, "copy|", "x")).toEqual({ ok: false, reason: "Open the board it came from in that pane, then try again." });
    expect(f.take(t, "k|", undefined)).toEqual({ ok: false, reason: "That shape is no longer on the board." });
    expect(f.take(t, "k|", "Our prices: ")).toEqual({ ok: false, reason: "That passage is no longer in the shape." });
    expect(f.take("nope", "k|", "x")).toEqual({ ok: false, reason: "Canvas no longer knows where that came from." });
  });

  it("keeps the exact followed passage when one board update rewrites the text around it", () => {
    const changed: string[] = [];
    const f = createWordsFollow(token => changed.push(token), 20, "p");
    const before = "Old intro | ship Monday | old footer";
    const after = "New intro | ship Monday | revised ending";
    const at = before.indexOf("ship Monday");
    const source = must(f.source("k|", "a:1", before, at, at + "ship Monday".length));
    f.sync("k|", "a:1", after);

    expect(f.take(source, "k|", after)).toEqual({ ok: true, text: "ship Monday" });
    expect(changed).toEqual([]);
    const revised = after.replace("Monday", "Tuesday");
    f.sync("k|", "a:1", revised);
    expect(changed).toEqual([source]);
    expect(f.take(source, "k|", revised)).toEqual({ ok: true, text: "ship Tuesday" });
  });

  it("does not take a passage that was deleted for a change", () => {
    const changed: string[] = [];
    const f = createWordsFollow((t) => changed.push(t), 20, "p");
    must(f.source("k|", "a:1", "keep this", 5, 9));
    f.sync("k|", "a:1", "keep ");
    expect(changed).toEqual([]);
  });

  it("forgets the oldest past its limit", () => {
    const f = createWordsFollow(() => {}, 2, "p");
    const a = must(f.land("k|", "a:1", "", "x"));
    must(f.land("k|", "a:2", "", "y"));
    must(f.land("k|", "a:3", "", "z"));
    expect(f.landing(a)).toBeUndefined();
    expect(f.size.landings).toBe(2);
  });

  it("swaps a landing only while it is there as it landed", () => {
    const l = { start: 7, end: 15, inserted: "48 hours" };
    expect(wordsSwap(l, "Notes: 48 hours", "")).toBe("Notes: ");
    expect(wordsSwap(l, "Notes: 48 hours", "two days")).toBe("Notes: two days");
    expect(wordsSwap(l, "Notes: 72 hours", "")).toBeNull();
    expect(wordsSwap(l, "Notes", "")).toBeNull();
  });

  it("refuses in words: another board, view only, history, a change onto a team's board, gone, changed", () => {
    const l: WordsLanding = { board: "k|", id: "a:1", start: 7, end: 15, inserted: "48 hours", replaced: "", words: "Notes: 48 hours" };
    const ok: WordsBoardNow = { board: "k|", team: false, readOnly: false, past: false, words: "Notes: 48 hours" };
    expect(wordsRefusal(l, ok, false)).toBeNull();
    expect(wordsRefusal(l, ok, true)).toBeNull();
    expect(wordsRefusal(l, { ...ok, board: null }, false)).toBe("Open the board it went onto in this pane, then try again.");
    expect(wordsRefusal(l, { ...ok, readOnly: true }, false)).toBe("That board is view only now.");
    expect(wordsRefusal(l, { ...ok, past: true }, false)).toBe("Canvas is showing an earlier version of that board. Close it, then try again.");
    expect(wordsRefusal(l, { ...ok, team: true }, false)).toBeNull(); // taking back out what the person put there is fine
    expect(wordsRefusal(l, { ...ok, team: true }, true)).toBe("That board is shared with a team. Canvas takes a change only on your own boards.");
    expect(wordsRefusal(l, { ...ok, words: undefined }, false)).toBe("That shape is no longer on the board.");
    expect(wordsRefusal(l, { ...ok, words: "Notes: 72 hours" }, false)).toBe("It was changed since, so Canvas left it as it is.");
  });
});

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
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return { collab, kv };
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const WORDS = "Tideline notes: ";
const sticky: Shape = { kind: "text", parent: { id: "root", pos: "V" }, x: 100, y: 100, w: 240, h: 80, rot: 0, fill: "accent", stroke: "accent", text: WORDS } as Shape;

describe("a shape's words on both sides of a seam, in the Canvas", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  let sent: Record<string, unknown>[];
  let changed: Record<string, unknown>[];
  let stopWatch: () => void;
  let t = 0;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  type Answer = { ok: boolean; reason?: string; landing?: string; text?: string };
  const send = async (name: string, input: unknown): Promise<Answer> => {
    const h = must(mocks.handlers.get(name), name);
    let out: Answer = { ok: false };
    await act(async () => { out = (await h(input)) as Answer; });
    await tick(40);
    return out;
  };
  const seam = () => mocks.seam as ReturnType<typeof makeSeam>;
  const field = () => must(host.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "the shape's text field");
  /** The words of the sticky in the room, as the host's kv keeps them. */
  const stored = (): string | undefined => {
    let out: string | undefined;
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (o.kind === "text" && typeof o.text === "string") { out = o.text; return; }
      for (const x of Object.values(o)) walk(x);
    };
    for (const v of roomKv.store.values()) walk(v);
    return out;
  };
  const edit = async () => {
    await act(async () => { must(host.querySelector("canvas")).dispatchEvent(new MouseEvent("dblclick", { clientX: 260, clientY: 180, bubbles: true })); });
    await tick();
    return field();
  };
  const type = async (el: HTMLTextAreaElement, value: string) => {
    await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
  };
  /** A paste the field takes: the browser puts the words in, the SDK's watch reports it once it is known it landed. */
  const paste = async (el: HTMLTextAreaElement, words: string, at = el.value.length) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? words : "") } });
    await act(async () => {
      el.dispatchEvent(e);
      el.value = el.value.slice(0, at) + words + el.value.slice(at);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tick();
    t += 1000;
    return must(sent[sent.length - 1]?.landing as string | undefined, "a landing token");
  };
  const done = async (el: HTMLTextAreaElement) => { await act(async () => { el.blur(); }); await tick(40); };

  beforeEach(async () => {
    mocks.toast.mockReset(); mocks.listeners.clear(); mocks.handlers.clear();
    sent = []; changed = [];
    mocks.seam = makeSeam((p) => sent.push(p), () => t, () => document, (p) => changed.push(p));
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: sticky, ifSeq: 0 }]);
    r.close();
    mocks.collab = f.collab; mocks.kv = fakeKv();
    await act(async () => { render(<App />, host); });
    await tick(40);
    stopWatch = watchSeams(seam());
  });
  afterEach(() => { stopWatch(); render(null, host); });

  it("answers seam.source and seam.update, and sends the shell nothing but kinds and tokens", async () => {
    expect(mocks.handlers.has(SEAM_SOURCE)).toBe(true);
    expect(mocks.handlers.has(SEAM_UPDATE)).toBe(true);
    const el = await edit();
    expect(el.value).toBe(WORDS);
    const token = await paste(el, "roasted within 48 hours");
    expect(token).toMatch(TOKEN);
    expect(sent).toEqual([{ kind: "text", landing: token }]);
    expect(JSON.stringify(sent)).not.toMatch(/roasted|Tideline/);
  });

  it("takes a paste back out of the field while the shape is being edited, and the board keeps the words without it", async () => {
    const el = await edit();
    const token = await paste(el, "roasted within 48 hours");
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: true });
    expect(field().value).toBe(WORDS);
    await done(field());
    expect(stored()).toBe(WORDS);
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: false, reason: "Canvas no longer knows where that went." });
  });

  it("does the same in the field that shows each look", async () => {
    const el = await edit();
    await type(el, "- one\n- two ");
    const rich = must(host.querySelector<HTMLElement>(".words-field"), "the field that shows each look");
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], files: [], items: [], getData: (k: string) => (k === "text/plain" ? "48 hours" : "") } });
    await act(async () => { rich.dispatchEvent(e); });
    await tick();
    expect(wordsIn(rich)).toBe("- one\n- two 48 hours");
    const token = must(sent[sent.length - 1]?.landing as string | undefined, "a landing token");
    expect(await send(SEAM_UPDATE, { landing: token, text: "72 hours" })).toEqual({ ok: true });
    expect(wordsIn(rich)).toBe("- one\n- two 72 hours");
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: true });
    expect(wordsIn(rich)).toBe("- one\n- two ");
    await act(async () => { rich.blur(); });
    await tick(40);
    expect(stored()).toMatch(/^- one\n- two ?$/);
  });

  it("takes a paste back out of the board once the field closed, through the board's own change", async () => {
    const el = await edit();
    const token = await paste(el, "roasted within 48 hours");
    await done(el);
    expect(stored()).toBe(`${WORDS}roasted within 48 hours`);
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: true });
    expect(stored()).toBe(WORDS);
    expect(host.querySelector("[role=status]")?.textContent).toBe("Took that back out of the shape.");
  });

  it("follows the paste through typing before it, and leaves it alone once it was changed", async () => {
    const el = await edit();
    const token = await paste(el, "48 hours");
    await type(el, `My ${el.value}`);
    await type(el, el.value.replace("48 hours", "72 hours"));
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: false, reason: "It was changed since, so Canvas left it as it is." });
    expect(field().value).toBe(`My ${WORDS}72 hours`);
  });

  it("swaps a change in on Take the change, and Undo then takes the change back out", async () => {
    const el = await edit();
    const token = await paste(el, "Washed Ethiopia 18");
    await done(el);
    expect(await send(SEAM_UPDATE, { landing: token, text: "Washed Ethiopia 19" })).toEqual({ ok: true });
    expect(stored()).toBe(`${WORDS}Washed Ethiopia 19`);
    expect(await send(SEAM_UPDATE, { landing: token, text: "   " })).toEqual({ ok: false, reason: "Canvas could not take that change." });
    expect(await send(SEAM_UNDO, { landing: token })).toEqual({ ok: true });
    expect(stored()).toBe(WORDS);
  });

  it("names a copy out of the field as a living source, says once when it changes, and gives it only when asked", async () => {
    const el = await edit();
    await type(el, `${WORDS}Washed Ethiopia 18`);
    el.focus();
    el.setSelectionRange(WORDS.length, el.value.length);
    expect(seam().sourceNow("cut")).toBeUndefined();
    const source = must(seam().sourceNow("copy"), "a source token");
    expect(source).toMatch(TOKEN);
    await type(el, el.value.replace("18", "19"));
    await type(el, el.value.replace("19", "20"));
    expect(changed).toEqual([{ source }]);
    expect(await send(SEAM_SOURCE, { source })).toEqual({ ok: true, text: "Washed Ethiopia 20" });
    await done(el);
    expect(await send(SEAM_SOURCE, { source: "canvas.s.nope" })).toEqual({ ok: false, reason: "Canvas no longer knows where that came from." });
  });

  it("names nothing for a copy from outside a shape's field", async () => {
    expect(seam().sourceNow("copy")).toBeUndefined();
  });
});
