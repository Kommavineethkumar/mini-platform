// @vitest-environment happy-dom
// How the talk is going (Trail, Labs; src/talkGoing.ts, KeptLine.tsx). Opening "Saved sketch and current frame" for a frame talked
// over from this device asks Creative once, by the talk's key (`work.feedback.creative`, `talk`): a session started there says how
// its cards are going ("Review started in Creative · 3 of 5 cards done"); none started shows the list as before the talk ("Talk it
// over", the same key); no answer is unconfirmed and keeps the action. Words first, then the list, then a board.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, params: {} as unknown, openView: vi.fn(),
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
    request: async () => [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type LinkStatus, type MiniCollab, type WorkTalk } from "@mini/sdk";
import { App } from "../src/App";
import { KeptLine } from "../src/KeptLine";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";
import type { KeptCompare } from "../src/sketchKept";
import { TALK_LABEL, type TalkCard } from "../src/talkOver";
import { OPEN_TALK_LABEL, readTalks, TALKS_KEY, type TalkRecord } from "../src/talkAgain";
import { talkedLine, talkProgressWords } from "../src/talkGoing";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const card = (text: string, t = "Name"): TalkCard => ({ text, part: { k: "field", t } });
const NAME = card("Not in this frame now: the field “Name”");
const DUE = card("Not in this frame now: the field “Due date”", "Due date");
const KEY = "abcdefgh12345678";
const talk = (o: Partial<TalkRecord> = {}): TalkRecord => ({ board: "local:ws_1|", frame: "f:1", key: KEY, sent: [NAME.text], at: 5, ...o });

describe("the words", () => {
  it("say how many cards are done, all of them, or one", () => {
    expect(talkProgressWords(5, 3)).toBe("3 of 5 cards done");
    expect(talkProgressWords(5, 0)).toBe("0 of 5 cards done");
    expect(talkProgressWords(5, 5)).toBe("all 5 cards done");
    expect(talkProgressWords(1, 1)).toBe("1 of 1 card done");
    expect(talkProgressWords(1, 0)).toBe("0 of 1 card done");
  });

  it("distinguishes a confirmed start from progress or no answer", () => {
    expect(talkedLine({ state: "started", cards: 5, done: 3 })).toBe("Review started in Creative · 3 of 5 cards done");
    expect(talkedLine({ state: "started", cards: 2, done: 2 })).toBe("Review started in Creative · all 2 cards done");
    expect(talkedLine({ state: "started" })).toBe("Review started in Creative");
    expect(talkedLine({ state: "started", cards: 0, done: 0 })).toBe("Review started in Creative");
    expect(talkedLine({ state: "absent" })).toBe("Creative review not confirmed");
    expect(talkedLine(null)).toBe("Creative review not confirmed");
    expect(talkedLine(undefined)).toBe("Creative review not confirmed");
  });
});

describe("the list's states", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); });
  const kept = (cards: TalkCard[]): KeptCompare => ({
    line: "Keeps 1 of 2 sketched parts", summary: "The app keeps 1 of 2 sketched parts.", counts: { sketched: 2, same: 1, renamed: 0, missing: 1, added: 0 },
    sketch: [{ state: "same", words: "Tally", meta: "Heading · In the app" }, { state: "missing", words: "Name", meta: "Field · Not in the app yet" }], added: [], talk: cards,
  });
  const line = () => must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line");
  const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]');
  const read = () => {
    const pop = must(panel(), "panel");
    return { buttons: [...pop.querySelectorAll("button")].map((b) => b.textContent?.trim()), said: pop.querySelector(".sketch-kept-talked")?.textContent ?? null };
  };
  const shown = async (cards: TalkCard[], talked: TalkRecord | null, answer: () => Promise<WorkTalk>) => {
    const ask = vi.fn(answer), onTalk = vi.fn();
    render(null, root);
    await act(async () => { render(<KeptLine kept={kept(cards)} talked={talked} onTalk={onTalk} ask={ask} />, root); });
    await act(async () => { line().click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return { ask, onTalk, ...read() };
  };

  it("keeps Tab inside the comparison so the talk action is reachable without a pointer", async () => {
    const state = await shown([NAME], null, async () => ({ state: "absent" }));
    const scroll = must(panel()?.querySelector<HTMLElement>(".sketch-kept-pop"), "comparison");
    scroll.focus();
    await act(async () => { scroll.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(read().buttons).toEqual([TALK_LABEL]);
    expect(state.onTalk).not.toHaveBeenCalled();
  });

  it("started: the line says how the cards are going, as plain words in the dialog, and the action stays", async () => {
    const s = await shown([NAME], talk(), async () => ({ state: "started", cards: 5, done: 3 }));
    expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.said).toBe("Review started in Creative · 3 of 5 cards done");
    expect(s.buttons).toEqual([OPEN_TALK_LABEL]);
    const p = must(panel()?.querySelector("p.sketch-kept-talked"), "line");
    expect(p.getAttribute("style")).toBeNull();
    expect(p.closest('[role="dialog"]')).not.toBeNull();
    const all = await shown([NAME, DUE], talk(), async () => ({ state: "started", cards: 5, done: 5 }));
    expect(all.said).toBe("Review started in Creative · all 5 cards done");
    expect(all.buttons).toEqual(["Add 1 new difference"]);
  });

  it("never started: as before the talk, Talk it over and no line; pressing it goes on with the same talk", async () => {
    const s = await shown([NAME], talk(), async () => ({ state: "none" }));
    expect(s.said).toBeNull();
    expect(s.buttons).toEqual([TALK_LABEL]);
    await act(async () => { must(panel()?.querySelector("button"), "action").click(); });
    expect(s.onTalk).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    // Nothing differing now and never started: nothing to offer, as before the talk.
    const none = await shown([], talk(), async () => ({ state: "none" }));
    expect(none.buttons).toEqual([]);
    expect(none.said).toBeNull();
  });

  it("shows unconfirmed or confirmed without counts and keeps the exact action", async () => {
    const absent = await shown([NAME], talk(), async () => ({ state: "absent" }));
    expect(absent.said).toBe("Creative review not confirmed");
    expect(absent.buttons).toEqual([OPEN_TALK_LABEL]);
    const started = await shown([NAME], talk(), async () => ({ state: "started" }));
    expect(started.said).toBe("Review started in Creative");
    expect(started.buttons).toEqual([OPEN_TALK_LABEL]);
    const failed = await shown([NAME], talk(), async () => { throw new Error("gone"); });
    expect(failed.said).toBe("Creative review not confirmed");
    expect(failed.buttons).toEqual([OPEN_TALK_LABEL]);
  });

  it("while waiting: progress is unconfirmed and the button already works", async () => {
    let answer: (g: WorkTalk) => void = () => {};
    const s = await shown([NAME], talk(), () => new Promise<WorkTalk>((r) => { answer = r; }));
    expect(s.said).toBe("Creative review not confirmed");
    expect(s.buttons).toEqual([OPEN_TALK_LABEL]);
    await act(async () => { must(panel()?.querySelector("button"), "action").click(); });
    expect(s.onTalk).toHaveBeenCalledTimes(1);
    // An answer for a list closed since changes nothing.
    await act(async () => { answer({ state: "none" }); await new Promise((r) => setTimeout(r, 0)); });
    expect(panel()).toBeNull();
  });

  it("asks once each time the list opens, never on a render, and never for a frame not talked over", async () => {
    const s = await shown([NAME], talk(), async () => ({ state: "started", cards: 2, done: 1 }));
    await act(async () => { render(<KeptLine kept={kept([NAME])} talked={talk()} onTalk={s.onTalk} ask={s.ask} />, root); });
    expect(s.ask).toHaveBeenCalledTimes(1);
    await act(async () => { line().click(); }); // closes
    await act(async () => { line().click(); }); // opens again
    expect(s.ask).toHaveBeenCalledTimes(2);
    const fresh = await shown([NAME], null, async () => ({ state: "none" }));
    expect(fresh.ask).not.toHaveBeenCalled();
    expect(fresh.buttons).toEqual([TALK_LABEL]);
  });
});

// ------------------------------------------------------------------ on a board

function fakeKv() {
  const store = new Map<string, unknown>();
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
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
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv };
}
type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
/** A link whose Creative answers `talk` with `answer` (or is not there, or is older and does not list `talk`). */
function fakeLink(creative: "none" | "older" | ((args: unknown) => unknown)) {
  const served = new Map<string, { onCall?: OnCall; features?: string[] }>();
  const calls: [string, string, unknown][] = [];
  return {
    served, calls,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => {
        const there = id === "work.feedback.creative" && creative !== "none";
        let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
        const subs = new Set<(s: LinkStatus) => void>();
        setTimeout(() => {
          status = there ? { link: id, state: "up", peer: { appId: "dev.mini.creative", version: creative === "older" ? "1.5.0" : "1.6.0", features: creative === "older" ? ["made"] : ["made", "talk"] } } : status;
          for (const f of subs) f(status);
        }, 0);
        return {
          get status() { return status; },
          on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
          call: async (name: string, args: unknown) => { calls.push([id, name, args]); return typeof creative === "function" ? creative(args) : null; },
          close: () => {},
        };
      },
    },
  };
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 20, y: 80, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 140, fill: "none", stroke: "neutral", text: "Name" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
]);
const GROUPS = [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add", "Export"] }, { title: "Fields", items: ["Name"] }];
const SCREEN = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];

describe("how the talk is going, on a board (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let l: ReturnType<typeof fakeLink>;
  const mount = async () => {
    const f = fakeCollab();
    mocks.collab = f.collab;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([...drawn()].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
    await act(async () => { render(<App />, root); });
    await tick(60);
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    await act(async () => { await served.onCall?.("made", { frame: "f:1", project: "p1", name: "Tally" }, { appId: "dev.mini.builder" }); });
    await act(async () => { await served.onCall?.("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen: SCREEN }, { appId: "dev.mini.builder" }); });
    await tick(60);
  };
  /** Open the list, wait for any answer, read it, and press its action. */
  const press = async () => {
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line").click(); });
    await tick(40);
    const pop = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "panel");
    const buttons = [...pop.querySelectorAll("button")];
    const said = pop.querySelector(".sketch-kept-talked")?.textContent ?? null;
    const label = buttons.map((b) => b.textContent?.trim());
    await act(async () => { buttons.at(-1)?.click(); });
    await tick(80);
    const sent = mocks.openView.mock.calls.at(-1)?.[0] as { params: { handoff: Record<string, unknown> } };
    return { said, label, h: sent.params.handoff };
  };
  const start = (creative: Parameters<typeof fakeLink>[0]) => { l = fakeLink(creative); mocks.link = l.link; };

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    mocks.kv = fakeKv();
  });
  afterEach(() => { render(null, root); });

  it("started in Creative: the line says how it is going, asked by the talk's key alone", async () => {
    start(() => ({ ok: true, started: true, cards: 2, done: 1 }));
    await mount();
    const first = await press();
    expect(first.label).toEqual([TALK_LABEL]);
    // Nothing is asked for a frame not talked over yet.
    expect(l.calls.filter(([, name]) => name === "talk")).toEqual([]);
    const key = (first.h.talk as { key: string }).key;
    const again = await press();
    expect(again.said).toBe("Review started in Creative · 1 of 2 cards done");
    expect(again.label).toEqual([OPEN_TALK_LABEL]);
    expect(again.h.talk).toEqual({ v: 1, key, add: [] });
    expect(l.calls.filter(([, name]) => name === "talk")).toEqual([["work.feedback.creative", "talk", { key }]]);
  });

  it("never started in Creative: Talk it over again, with the same key, so the session it starts is found", async () => {
    start(() => ({ ok: true, started: false }));
    await mount();
    const first = await press();
    const key = (first.h.talk as { key: string }).key;
    const again = await press();
    expect(again.said).toBeNull();
    expect(again.label).toEqual([TALK_LABEL]);
    expect((again.h.talk as { key: string }).key).toBe(key);
    // Every difference goes as seeded, so Creative's start sheet offers them all.
    expect((again.h.seeded as { cards: TalkCard[] }).cards.map((c) => c.text)).toEqual([
      "Not in this frame now: the field “Due date”", "Only in this frame: the button “Export”",
    ]);
    expect(readTalks(await (mocks.kv as ReturnType<typeof fakeKv>).get(TALKS_KEY)).map((t) => t.key)).toEqual([key]);
  });

  it("no Creative link, or an older Creative: Pick the talk up again as it was, and nothing called", async () => {
    for (const creative of ["none", "older"] as const) {
      start(creative);
      await mount();
      await press();
      const again = await press();
      expect(again.said).toBe("Creative review not confirmed");
      expect(again.label).toEqual([OPEN_TALK_LABEL]);
      expect(l.calls).toEqual([]);
      render(null, root);
    }
  });

  it("with the lab off, nothing is asked", async () => {
    start(() => ({ ok: true, started: false }));
    mocks.settings = { labsTrail: false };
    await act(async () => { render(<App />, root); });
    await tick(60);
    expect(root.querySelector("button.sketch-kept")).toBeNull();
    expect(l.calls).toEqual([]);
  });
});
