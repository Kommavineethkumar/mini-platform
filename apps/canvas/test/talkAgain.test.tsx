// @vitest-environment happy-dom
// Pick the talk up again (Trail, Labs; src/talkAgain.ts): "Talk it over" for a frame already talked over in Creative opens that
// talk again ("Open the talk"), or adds only the differences not sent before ("Add 2 new differences"), by the talk's random key
// kept on this device, `talk: { v: 1, key, add? }` on the hand-off. Pure first, then the list's states, then on a board.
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
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { KeptLine } from "../src/KeptLine";
import type { Outline } from "../src/handoff";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";
import type { KeptCompare } from "../src/sketchKept";
import { TALK_LABEL, toCreativeTalk, type TalkCard } from "../src/talkOver";
import {
  addTalkLabel, keepTalk, newTalkCards, OPEN_TALK_LABEL, readTalks, sentAfter, storedTalks, talkAction, talkAgainIn, talkFor, TALKS_KEY,
  TALKS_LIMITS, type TalkRecord,
} from "../src/talkAgain";
import { TALK_UNCONFIRMED } from "../src/talkGoing";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const card = (text: string, t = "Name"): TalkCard => ({ text, part: { k: "field", t } });
const NAME = card("Not in this frame now: the field “Name”");
const DUE = card("Not in this frame now: the field “Due date”", "Due date");
const EXPORT: TalkCard = { text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } };
const KEY = "abcdefgh12345678";
const talk = (o: Partial<TalkRecord> = {}): TalkRecord => ({ board: "local:ws_1|", frame: "f:1", key: KEY, sent: [NAME.text], at: 5, ...o });

describe("which differences are new", () => {
  it("are those whose words were not sent before, spacing and case aside, once each, in order", () => {
    expect(newTalkCards([NAME, DUE, EXPORT], [NAME.text])).toEqual([DUE, EXPORT]);
    expect(newTalkCards([NAME, DUE], ["  not in THIS frame now:   the field “Name”  ", DUE.text])).toEqual([]);
    expect(newTalkCards([DUE, DUE], [])).toEqual([DUE]);
    expect(newTalkCards([], [NAME.text])).toEqual([]);
  });

  it("decide the action: start with no talk here, open it with nothing new, else add just the new ones", () => {
    expect(talkAction([NAME], null)).toEqual({ kind: "start" });
    expect(talkAction([], null)).toBeNull();
    expect(talkAction([NAME], talk())).toEqual({ kind: "open" });
    // With no differences now, the talk can still be opened.
    expect(talkAction([], talk())).toEqual({ kind: "open" });
    expect(talkAction([NAME, DUE, EXPORT], talk())).toEqual({ kind: "add", cards: [DUE, EXPORT] });
    expect(addTalkLabel(1)).toBe("Add 1 new difference");
    expect(addTalkLabel(2)).toBe("Add 2 new differences");
  });

  it("are remembered as sent: the newest last, once each, at most 48", () => {
    expect(sentAfter([NAME.text], [DUE])).toEqual([NAME.text, DUE.text]);
    expect(sentAfter([NAME.text, DUE.text], [NAME])).toEqual([DUE.text, NAME.text]);
    const many = Array.from({ length: 60 }, (_, i) => card(`Card ${i}`));
    const sent = sentAfter([], many);
    expect(sent).toHaveLength(TALKS_LIMITS.sent);
    expect(sent.at(-1)).toBe("Card 59");
  });
});

describe("the record on this device", () => {
  it("reads only exactly { board, frame, key, sent, at } within the rules, one per board and frame, the last kept", () => {
    const good = talk();
    expect(readTalks(storedTalks([good]))).toEqual([good]);
    const bad: unknown[] = [
      null, "talk", { ...good, by: "Asha" }, { ...good, key: "short" }, { ...good, key: "abcdefgh1234567!" }, { ...good, frame: "frame one" },
      { ...good, board: "" }, { ...good, board: "x".repeat(TALKS_LIMITS.board + 1) }, { ...good, sent: "Name" }, { ...good, sent: [""] }, { ...good, sent: [7] },
      { ...good, sent: ["x".repeat(TALKS_LIMITS.text + 1)] }, { ...good, sent: Array.from({ length: TALKS_LIMITS.sent + 1 }, () => "a") },
      { ...good, at: -1 }, { ...good, at: "now" }, { board: good.board, frame: good.frame, key: good.key, at: 1 },
    ];
    for (const b of bad) expect(readTalks({ v: 1, talks: [b] })).toEqual([]);
    for (const s of [undefined, null, [], { talks: [good] }, { v: 2, talks: [good] }, { v: 1, talks: good }]) expect(readTalks(s)).toEqual([]);
    // A bad entry is dropped on its own.
    expect(readTalks({ v: 1, talks: [null, good, { ...good, key: "nope" }] })).toEqual([good]);
    const newer = talk({ key: "zzzzzzzz12345678", at: 9 });
    expect(readTalks({ v: 1, talks: [good, newer] })).toEqual([newer]);
    expect(talkFor([good], good.board, "f:1")).toEqual(good);
    expect(talkFor([good], good.board, "f:2")).toBeNull();
    expect(talkFor([good], null, "f:1")).toBeNull();
  });

  it("keeps the newest 40, and never a bad entry", () => {
    let list: TalkRecord[] = [];
    for (let i = 0; i < 45; i++) list = keepTalk(list, talk({ frame: `f:${i}` }));
    expect(list).toHaveLength(TALKS_LIMITS.entries);
    expect(list[0]?.frame).toBe("f:5");
    expect(keepTalk(list, talk({ key: "bad" }))).toEqual(list);
  });

  it("sends a fresh key the first time, then the same key with the words to add, and keeps what was sent", async () => {
    const store = new Map<string, unknown>();
    const kv = { get: async <T,>(k: string) => store.get(k) as T | undefined, set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); } };
    const first = must(await talkAgainIn(kv, "b", "f:1", [NAME, DUE]));
    expect(first.mark).toEqual({ v: 1, key: expect.stringMatching(/^[a-z0-9]{16}$/) });
    // Nothing is kept until the hand-off went.
    expect(store.get(TALKS_KEY)).toBeUndefined();
    await first.keep();
    expect(readTalks(store.get(TALKS_KEY))).toEqual([{ board: "b", frame: "f:1", key: first.mark.key, sent: [NAME.text, DUE.text], at: expect.any(Number) }]);
    const again = must(await talkAgainIn(kv, "b", "f:1", [NAME, DUE]));
    expect(again.mark).toEqual({ v: 1, key: first.mark.key, add: [] });
    const more = must(await talkAgainIn(kv, "b", "f:1", [NAME, EXPORT]));
    expect(more.mark).toEqual({ v: 1, key: first.mark.key, add: [EXPORT.text] });
    await more.keep();
    expect(readTalks(store.get(TALKS_KEY))[0]?.sent).toEqual([NAME.text, DUE.text, EXPORT.text]);
    // Another frame, or another board, is another talk.
    expect((await talkAgainIn(kv, "b", "f:2", [NAME]))?.mark.key).not.toBe(first.mark.key);
    expect((await talkAgainIn(kv, "c", "f:1", [NAME]))?.mark.add).toBeUndefined();
    // No kv or no board: a new session, as before.
    expect(await talkAgainIn(undefined, "b", "f:1", [NAME])).toBeNull();
    expect(await talkAgainIn(kv, null, "f:1", [NAME])).toBeNull();
  });

  it("goes on the hand-off as one versioned field beside the seeded cards", () => {
    const o: Outline = { title: "Tally", items: ["Tally"] };
    const h = toCreativeTalk(o, "abcdefgh12345678", 10, null, null, [NAME, DUE], { v: 1, key: KEY, add: [DUE.text] }).handoff;
    expect(h.talk).toEqual({ v: 1, key: KEY, add: [DUE.text] });
    // Every difference still travels, so a Creative that cannot find the talk starts a new one with all of them.
    expect(h.seeded?.cards.map((c) => c.text)).toEqual([NAME.text, DUE.text]);
    expect("talk" in toCreativeTalk(o, "abcdefgh12345678", 10, null, null, [NAME]).handoff).toBe(false);
    // Open the talk with nothing differing now: the key alone.
    const bare = toCreativeTalk(o, "abcdefgh12345678", 10, null, null, [], { v: 1, key: KEY, add: [] }).handoff;
    expect(bare.talk).toEqual({ v: 1, key: KEY, add: [] });
    expect("seeded" in bare).toBe(false);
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
  const open = async () => {
    await act(async () => { line().click(); });
    return must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Saved sketch and current frame"]'), "panel");
  };
  const shown = async (cards: TalkCard[], talked: TalkRecord | null) => {
    const onTalk = vi.fn();
    render(null, root);
    await act(async () => { render(<KeptLine kept={kept(cards)} talked={talked} onTalk={onTalk} />, root); });
    const pop = await open();
    return { pop, onTalk, buttons: [...pop.querySelectorAll("button")], said: pop.querySelector(".sketch-kept-talked")?.textContent ?? null };
  };

  it("a new talk: Talk it over, and no line", async () => {
    const s = await shown([NAME], null);
    expect(s.buttons.map((b) => b.textContent?.trim())).toEqual([TALK_LABEL]);
    expect(s.said).toBeNull();
  });

  it("a talk with nothing new: the line, and Open the talk, even with nothing differing now", async () => {
    for (const cards of [[NAME], []]) {
      const s = await shown(cards, talk());
      expect(s.said).toBe(TALK_UNCONFIRMED);
      expect(s.buttons.map((b) => b.textContent?.trim())).toEqual([OPEN_TALK_LABEL]);
      expect(s.buttons[0]?.title).toBe("Open the review session in Creative about this frame");
    }
  });

  it("new differences: the line, and Add 2 new differences, which closes the list and picks the talk up", async () => {
    const s = await shown([NAME, DUE, EXPORT], talk());
    expect(s.said).toBe(TALK_UNCONFIRMED);
    expect(s.buttons.map((b) => b.textContent?.trim())).toEqual(["Add 2 new differences"]);
    await act(async () => { s.buttons[0]?.click(); });
    expect(s.onTalk).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[aria-label="Saved sketch and current frame"]')).toBeNull();
  });

  it("no way to start a session: no action and no line", async () => {
    render(null, root);
    await act(async () => { render(<KeptLine kept={kept([NAME])} talked={talk()} />, root); });
    const pop = await open();
    expect(pop.querySelectorAll("button")).toHaveLength(0);
    expect(pop.querySelector(".sketch-kept-talked")).toBeNull();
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

describe("Talk it over twice, on a board (Labs, Trail)", () => {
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

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
    mocks.kv = fakeKv();
    l = fakeLink(); mocks.link = l.link;
  });
  afterEach(() => { render(null, root); });

  it("sends the same talk again: open it, then add only what is new", async () => {
    await mount();
    expect(await call("made", { frame: "f:1", project: "p1", name: "Tally" })).toEqual({ ok: true });
    const screen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
    await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen });
    const first = await press();
    expect(first.said).toBeNull();
    expect(first.label).toEqual([TALK_LABEL]);
    const t = first.h.talk as { v: number; key: string };
    expect(t).toEqual({ v: 1, key: expect.stringMatching(/^[a-z0-9]{16}$/) });
    // Kept on this device: words and a key, nothing about people.
    const kept = readTalks(await (mocks.kv as ReturnType<typeof fakeKv>).get(TALKS_KEY));
    expect(kept.map((k) => ({ frame: k.frame, key: k.key, sent: k.sent }))).toEqual([{ frame: "f:1", key: t.key, sent: [
      "Not in this frame now: the field “Due date”", "Only in this frame: the button “Export”",
    ] }]);

    const again = await press();
    expect(again.said).toBe(TALK_UNCONFIRMED);
    expect(again.label).toEqual([OPEN_TALK_LABEL]);
    expect(again.h.talk).toEqual({ v: 1, key: t.key, add: [] });

    // The app now has a Share button too: one new difference to add, to the same talk.
    await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen: [...screen, { k: "button", t: "Share" }] });
    const more = await press();
    expect(more.label).toEqual(["Add 1 new difference"]);
    expect(more.h.talk).toEqual({ v: 1, key: t.key, add: ["Only in this frame: the button “Share”"] });
    // Every difference still travels as seeded, for a Creative that cannot find the talk any more.
    expect((more.h.seeded as { cards: TalkCard[] }).cards.map((c) => c.text)).toContain("Not in this frame now: the field “Due date”");
    expect((await press()).label).toEqual([OPEN_TALK_LABEL]);
  });
});
