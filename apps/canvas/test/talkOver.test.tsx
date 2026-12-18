// @vitest-environment happy-dom
// Talk over the differences (Trail, Labs; src/talkOver.ts): "Saved sketch and current frame" on a frame made into a Builder app ends with
// one quiet action, "Talk it over", which starts a Creative review session about the frame with one card per difference, in plain
// words, each about its part, at most 12. No differences: no action. Pure first, then on a board with a faked host.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { compareWorkScreens, type WorkScreen } from "@mini/sdk";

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
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { KeptLine } from "../src/KeptLine";
import type { Outline } from "../src/handoff";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";
import { keptRow, type KeptCompare } from "../src/sketchKept";
import { TALK_LABEL, TALK_LIMITS, talkCard, talkCards, toCreativeTalk } from "../src/talkOver";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const rows = (sketch: WorkScreen, app: WorkScreen) => must(compareWorkScreens(sketch, app), "comparison").rows;

describe("the cards Talk it over seeds", () => {
  it("say each difference in plain words, about its part: the sketch's when the app lacks it, else the app's", () => {
    const r = rows(
      [{ k: "heading", t: "Tally" }, { k: "button", t: "Log in" }, { k: "field", t: "Due date" }],
      [{ k: "heading", t: "Tally" }, { k: "button", t: "Sign in" }, { k: "button", t: "Export" }],
    );
    expect(talkCards(r)).toEqual([
      { text: "Sketch said “Log in”, this frame says “Sign in”", part: { k: "button", t: "Sign in" } },
      { text: "Not in this frame now: the field “Due date”", part: { k: "field", t: "Due date" } },
      { text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } },
    ]);
    // A part that is the same in both is nothing to talk over.
    expect(talkCard({ state: "same", k: "heading", sketch: "Tally", app: "Tally", at: 0, appAt: 0 })).toBeNull();
    expect(talkCard({ state: "missing", k: "heading", sketch: "Welcome", at: 0 })?.text).toBe("Not in this frame now: the heading “Welcome”");
  });

  it("are at most 12, in the comparison's order; none when nothing differs", () => {
    const sketch: WorkScreen = Array.from({ length: 20 }, (_, i) => ({ k: "field", t: `Field ${i}` }));
    const many = talkCards(rows(sketch, [{ k: "heading", t: "Tally" }]));
    expect(many).toHaveLength(TALK_LIMITS.cards);
    expect(many[0]?.text).toBe("Not in this frame now: the field “Field 0”");
    expect(many.at(-1)?.text).toBe("Not in this frame now: the field “Field 11”");
    expect(talkCards(rows(sketch, sketch))).toEqual([]);
  });

  it("go on the review hand-off as one versioned field, with the screen and no sketch key", () => {
    const o: Outline = { title: "Tally", items: ["Tally", "Add"] };
    const screen: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }];
    const cards = talkCards(rows([{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }], screen));
    const sent = toCreativeTalk(o, "abcdefgh12345678", 10, { go: "f:1" }, screen, cards).handoff;
    expect(sent).toEqual({
      v: 1, id: "abcdefgh12345678", at: 10, from: "canvas", title: "Tally", kind: "review", cards: [], screen,
      seeded: { v: 1, cards: [
        { text: "Not in this frame now: the field “Name”", part: { k: "field", t: "Name" } },
        { text: "Only in this frame: the button “Add”", part: { k: "button", t: "Add" } },
      ] },
      back: { go: "f:1" },
    });
    expect("sketchKey" in sent).toBe(false);
    // A frame that does not read as a screen still starts a review, with the cards and no plain ones.
    const bare = toCreativeTalk(o, "abcdefgh12345678", 10, null, null, cards).handoff;
    expect(bare).toMatchObject({ kind: "review", cards: [], seeded: { v: 1 } });
    expect("screen" in bare || "back" in bare).toBe(false);
    expect("seeded" in toCreativeTalk(o, "abcdefgh12345678", 10, null, screen, []).handoff).toBe(false);
  });
});

describe("the action in the list", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); });
  const kept = (talk: KeptCompare["talk"]): KeptCompare => ({
    line: "Keeps 1 of 2 sketched parts", summary: "The app keeps 1 of 2 sketched parts.", counts: { sketched: 2, same: 1, renamed: 0, missing: 1, added: 0 },
    sketch: [{ state: "same", words: "Tally", meta: "Heading · In the app" }, { state: "missing", words: "Name", meta: "Field · Not in the app yet" }], added: [], talk,
  });
  const open = async () => {
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line").click(); });
    return must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "panel");
  };

  it("is not shown with nothing to talk over, or with no way to start a session", async () => {
    const onTalk = vi.fn();
    await act(async () => { render(<KeptLine kept={kept([])} onTalk={onTalk} />, root); });
    expect((await open()).querySelectorAll("button")).toHaveLength(0);
    render(null, root);
    await act(async () => { render(<KeptLine kept={kept([{ text: "Not in this frame now: the field “Name”", part: { k: "field", t: "Name" } }])} />, root); });
    expect((await open()).querySelectorAll("button")).toHaveLength(0);
  });

  it.each([12, 13, 14])("describes only the differences left out of the starting cards (%i differences)", async (n) => {
    const sketch: WorkScreen = [{ k: "heading", t: "Tally" }];
    const frame: WorkScreen = [...sketch, ...Array.from({ length: n }, (_, i) => ({ k: "field" as const, t: `Field ${i}` }))];
    const compare = must(compareWorkScreens(sketch, frame));
    const talk = talkCards(compare.rows);
    const onTalk = vi.fn();
    await act(async () => { render(<KeptLine kept={{
      ...kept(talk), counts: compare.counts,
      sketch: compare.rows.filter((r) => r.state !== "added").map(keptRow),
      added: compare.rows.filter((r) => r.state === "added").map(keptRow),
    }} onTalk={onTalk} />, root); });
    const panel = await open();
    const button = must(panel.querySelector("button"), "Talk it over");
    expect(panel.querySelectorAll('[data-state="added"]')).toHaveLength(n);
    const description = button.getAttribute("aria-describedby");
    if (n === 12) {
      // The regular title tooltip is not an omitted-differences description.
      expect(description).toBeNull();
    } else {
      const id = must(description, "limit description");
      expect(document.getElementById(id)?.textContent).toBe(
        `The review can start with the first 12 of ${n} differences. ${n === 13 ? "1 stays" : "2 stay"} on this board.`,
      );
    }
    expect(onTalk).not.toHaveBeenCalled();
  });

  it("is one quiet button that closes the list and starts the session", async () => {
    const onTalk = vi.fn();
    await act(async () => { render(<KeptLine kept={kept([{ text: "Not in this frame now: the field “Name”", part: { k: "field", t: "Name" } }])} onTalk={onTalk} />, root); });
    const buttons = [...(await open()).querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([TALK_LABEL]);
    await act(async () => { buttons[0]?.click(); });
    expect(onTalk).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[aria-label="Saved sketch and current frame"]')).toBeNull();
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
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
/** A screen drawn by hand: a title, a button, two fields, top to bottom. */
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 20, y: 80, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 140, fill: "none", stroke: "neutral", text: "Name" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
]);
const GROUPS = [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add", "Export"] }, { title: "Fields", items: ["Name"] }];

describe("Talk it over, on a board (Labs, Trail)", () => {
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
  };
  const call = async (name: string, args: unknown) => {
    const served = must(l.served.get("work.feedback.canvas"), "provider");
    let out: unknown;
    await act(async () => { out = await served.onCall?.(name, args, { appId: "dev.mini.builder" }); });
    await tick(60);
    return out;
  };

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    mocks.kv = fakeKv();
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("starts a Creative review about the frame, its parts now as the screen and the differences as its first cards", async () => {
    await mount();
    expect(await call("made", { frame: "f:1", project: "p1", name: "Tally" })).toEqual({ ok: true });
    // The app dropped "Due date" and added "Export".
    const screen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
    expect(await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen })).toEqual({ ok: true, added: 1, gone: 1 });
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button.sketch-kept"), "line").click(); });
    await tick(40);
    const pop = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "panel");
    const talk = must([...pop.querySelectorAll("button")].find((b) => b.textContent?.trim() === TALK_LABEL), "action");
    await act(async () => { talk.click(); });
    await tick(80);
    expect(document.querySelector('[aria-label="Saved sketch and current frame"]')).toBeNull();
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    const sent = mocks.openView.mock.calls[0]?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
    expect(sent.app).toBe("dev.mini.creative");
    const h = sent.params.handoff;
    expect(h).toMatchObject({ v: 1, from: "canvas", title: "Tally", kind: "review", cards: [] });
    // The screen is the frame as it shows now: the dimmed "Due date" left out, "Export" in.
    expect((h.screen as WorkScreen).map((p) => `${p.k} ${p.t}`)).toEqual(["heading Tally", "button Add", "field Name", "button Export"]);
    expect(h.seeded).toEqual({ v: 1, cards: [
      { text: "Not in this frame now: the field “Due date”", part: { k: "field", t: "Due date" } },
      { text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } },
    ] });
    // The app is made already: no key for a later app to follow, and nothing about people.
    expect(h.sketchKey).toBeUndefined();
    expect(JSON.stringify(h)).not.toMatch(/"by"|"votes"|"name"/);
  });

  it("with the lab off, nothing shows", async () => {
    mocks.settings = { labsTrail: false };
    await mount();
    expect(root.querySelector(".sketch-kept")).toBeNull();
    expect(mocks.openView).not.toHaveBeenCalled();
  });
});
