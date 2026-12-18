// @vitest-environment happy-dom
// The talk travels with the board (Trail, Labs; src/talkAgain.ts, docs/design/trail.md "The talk travels with the board"): a made
// frame talked over in Creative carries the talk's key on the board (`talk: { key }`), so a person on another device finds the same
// talk, opens it and never starts a second one. The card words sent stay on the device that sent them. Pure first, then two
// devices on one board.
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
import type { TrailEntry } from "@mini/kit";
import { App } from "../src/App";
import { withoutMadeIn } from "../src/madeIn";
import { validShape, type BoxShape as Shape, type Connector, type Doc, type ShapeId } from "../src/model";
import { madeKey } from "../src/sketchMade";
import { TALK_LABEL, type TalkCard } from "../src/talkOver";
import {
  frameTalkKey, markTalkInRoom, OPEN_TALK_LABEL, readTalkKeyIn, readTalks, storedTalks, talkAction, talkAgainIn, talkFor, talkHere, talkKeyFor,
  talkOps, TALKS_KEY, type TalkRecord,
} from "../src/talkAgain";
import { TRAIL_BOOK_KEY } from "../src/trail";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const card = (text: string, t = "Name"): TalkCard => ({ text, part: { k: "field", t } });
const NAME = card("Not in this frame now: the field “Name”");
const DUE = card("Not in this frame now: the field “Due date”", "Due date");
const A = "aaaaaaaa11111111", B = "bbbbbbbb22222222";
const BOARD = "local:ws_1|";
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const frame = (o: Partial<Shape> = {}): Shape => shape({ kind: "frame", w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally", ...o });
const record = (o: Partial<TalkRecord> = {}): TalkRecord => ({ board: BOARD, frame: "f:1", key: A, sent: [NAME.text], at: 5, ...o });

function memKv() {
  const store = new Map<string, unknown>();
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
  return {
    store,
    async get<T>(key: string): Promise<T | undefined> { const v = store.get(key); return v === undefined ? undefined : (copy(v) as T); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

describe("the key on the frame", () => {
  it("is read strictly: only a frame's, exactly { key }, 16 letters and digits", () => {
    expect(frameTalkKey(frame({ talk: { key: A } }))).toBe(A);
    expect(frameTalkKey(frame())).toBeNull();
    expect(frameTalkKey(shape({ talk: { key: A } }))).toBeNull();
    expect(frameTalkKey(undefined)).toBeNull();
    for (const talk of [{ key: "short" }, { key: A, session: "c1" }, { key: A, by: "u_1" }, A, [A], { key: 7 }, null]) {
      expect(frameTalkKey(frame({ talk } as never))).toBeNull();
    }
  });

  it("never makes the board refuse a frame, and a connector cannot carry one", () => {
    expect(validShape("f:1", frame({ talk: { key: A } }))).toBeNull();
    // A later build's talk this one cannot read is kept, and read as none.
    expect(validShape("f:1", frame({ talk: { key: A, v: 2 } } as never))).toBeNull();
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" };
    expect(validShape("c:1", { ...line, talk: { key: A } })).toBe("a connector has no talk");
  });

  it("is left off a copy of the frame, with the made mark", () => {
    const copy = withoutMadeIn(frame({ madeIn: { app: "builder", name: "Tally", at: 1 }, talk: { key: A } }));
    expect("talk" in copy).toBe(false);
    expect("madeIn" in copy).toBe(false);
  });

  it("is written only on a frame that carries none, so the first key the board holds stays", () => {
    const doc: Doc = new Map<ShapeId, Shape>([["f:1" as ShapeId, frame()], ["r:1" as ShapeId, shape({})], ["f:2" as ShapeId, frame({ talk: { key: B } })]]);
    expect(talkOps(doc, "f:1" as ShapeId, A)).toEqual([{ op: "update", id: "f:1", patch: { talk: { key: A } } }]);
    expect(talkOps(doc, "f:2" as ShapeId, A)).toEqual([]);
    expect(talkOps(doc, "r:1" as ShapeId, A)).toEqual([]);
    expect(talkOps(doc, "f:1" as ShapeId, "not a key")).toEqual([]);
  });

  it("goes straight into the room, merged, and never over another key or on a board this person can only view", async () => {
    const stored = new Map<string, Shape>([["f:1", frame()], ["f:2", frame({ talk: { key: B } })]]);
    const writes: unknown[] = [];
    const room = (readOnly = false) => ({
      status: "live" as const, readOnly,
      get: (id: string) => { const v = stored.get(id); return v ? { id, value: v, seq: 1, at: 0 } : undefined; },
      batch: async (ops: unknown[]) => { writes.push(...ops); },
    });
    expect(await markTalkInRoom(room(true) as never, "f:1", A)).toBe(false);
    expect(await markTalkInRoom(room() as never, "f:2", A)).toBe(false);
    expect(await markTalkInRoom(room() as never, "f:2", B)).toBe(true);
    expect(writes).toEqual([]);
    expect(await markTalkInRoom(room() as never, "f:1", A)).toBe(true);
    expect(writes).toEqual([{ op: "set", id: "f:1", value: { ...frame(), talk: { key: A } }, base: frame() }]);
    expect(await markTalkInRoom(null, "f:1", A)).toBe(false);
  });
});

describe("which talk a frame has", () => {
  it("is the board's key first, the device's record when the board names none", () => {
    expect(talkHere(record(), null)).toEqual({ key: A, sent: [NAME.text] });
    // The same key on both: what this device sent still counts.
    expect(talkHere(record(), A)).toEqual({ key: A, sent: [NAME.text] });
    // Only the board knows it, or the board holds another key (two first presses before the board synced): the board's wins,
    // and what was sent is not known here.
    expect(talkHere(null, B)).toEqual({ key: B, sent: null });
    expect(talkHere(record(), B)).toEqual({ key: B, sent: null });
    expect(talkHere(null, null)).toBeNull();
    expect(talkHere(record(), "nope")).toEqual({ key: A, sent: [NAME.text] });
  });

  it("known only from the board, opens the talk and adds nothing", () => {
    expect(talkAction([NAME, DUE], { sent: null })).toEqual({ kind: "open" });
    expect(talkAction([], { sent: null })).toEqual({ kind: "open" });
  });

  it("sends the board's key on another device, adds nothing, then counts what the frame showed as seen there", async () => {
    const kv = memKv();
    const first = must(await talkAgainIn(kv, BOARD, "f:1", [NAME], undefined, false, B));
    expect(first.mark).toEqual({ v: 1, key: B, add: [] });
    await first.keep();
    expect(talkFor(readTalks(await kv.get(TALKS_KEY)), BOARD, "f:1")).toMatchObject({ key: B, sent: [NAME.text] });
    // A difference that turns up later is new on this device too, and goes to the same talk.
    const later = must(await talkAgainIn(kv, BOARD, "f:1", [NAME, DUE], undefined, false, B));
    expect(later.mark).toEqual({ v: 1, key: B, add: [DUE.text] });
  });

  it("follows the board's key over this device's own when they differ, and starts no third talk", async () => {
    const kv = memKv();
    await kv.set(TALKS_KEY, storedTalks([record({ key: A })]));
    const t = must(await talkAgainIn(kv, BOARD, "f:1", [NAME, DUE], () => 0.5, false, B));
    expect(t.mark).toEqual({ v: 1, key: B, add: [] });
    await t.keep();
    expect(readTalks(await kv.get(TALKS_KEY)).map((r) => r.key)).toEqual([B]);
    // With no key anywhere, a fresh one, as before.
    const fresh = must(await talkAgainIn(memKv(), BOARD, "f:1", [NAME]));
    expect(fresh.mark.key).not.toBe(B);
    expect(fresh.mark.add).toBeUndefined();
  });
});

describe("the talk in Where this app is, from the board", () => {
  const made = (board: string, frameId: string, project: string, at = 10): TrailEntry => ({
    key: madeKey(board, project), ids: [frameId], trail: [{ from: "builder", title: "Tally", at, back: { project } }],
  } as TrailEntry);

  it("names the key the frame carries on the board even when this device never talked it over", () => {
    const book = [made(BOARD, "f:1", "p1")];
    expect(talkKeyFor(book, [], "p1")).toBeNull();
    expect(talkKeyFor(book, [], "p1", (b, f) => (b === BOARD && f === "f:1" ? B : null))).toBe(B);
    // The board's key wins over this device's.
    expect(talkKeyFor(book, [record({ key: A })], "p1", () => B)).toBe(B);
    expect(talkKeyFor(book, [record({ key: A })], "p1", () => null)).toBe(A);
    expect(talkKeyFor(book, [], "p2", () => B)).toBeNull();
  });

  it("reads the board for `talk-key`, falling back to this device when it cannot", async () => {
    const kv = memKv();
    await kv.set(TRAIL_BOOK_KEY, [made(BOARD, "f:1", "p1")]);
    const onBoard = async (board: string) => (board === BOARD ? (f: string) => (f === "f:1" ? B : null) : null);
    expect(await readTalkKeyIn(kv, "p1", onBoard)).toEqual({ key: B });
    expect(await readTalkKeyIn(kv, "p1")).toEqual({});
    // A board that cannot be read here: this device's record answers, as before.
    await kv.set(TALKS_KEY, storedTalks([record({ key: A })]));
    expect(await readTalkKeyIn(kv, "p1", async () => { throw new Error("no board"); })).toEqual({ key: A });
    expect(await readTalkKeyIn(kv, "p1", async () => null)).toEqual({ key: A });
    expect(await readTalkKeyIn(kv, "p1", onBoard)).toEqual({ key: B });
  });
});

// ------------------------------------------------------------------ two devices, one board

function sharedCollab() {
  const kv = memKv();
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return collab;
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

const inF = (pos: string) => ({ id: "f:1" as ShapeId, pos });
const drawn = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, frame({ x: 0, y: 0 })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["b:1" as ShapeId, shape({ parent: inF("W"), x: 20, y: 80, text: "Add" })],
  ["r:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 140, fill: "none", stroke: "neutral", text: "Name" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
]);
const GROUPS = [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add", "Export"] }, { title: "Fields", items: ["Name"] }];

describe("two devices on one board (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  let l: ReturnType<typeof fakeLink>;
  const open = async (kv: ReturnType<typeof memKv>) => {
    render(null, root);
    mocks.kv = kv;
    l = fakeLink(); mocks.link = l.link;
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
    const before = mocks.openView.mock.calls.length;
    await act(async () => { buttons.at(-1)?.click(); });
    await tick(80);
    expect(mocks.openView.mock.calls.length).toBe(before + 1);
    const sent = mocks.openView.mock.calls.at(-1)?.[0] as { params: { handoff: Record<string, unknown> } };
    return { said, label, h: sent.params.handoff };
  };
  const boardFrame = async (): Promise<Shape> => {
    const r = await (mocks.collab as MiniCollab).room<Shape, never>("canvas", { validate: validShape });
    await new Promise((res) => setTimeout(res, 10));
    const v = r.get("f:1")?.value as Shape;
    r.close();
    return v;
  };

  beforeEach(() => {
    mocks.listeners.clear(); mocks.params = {}; mocks.settings = { labsTrail: true }; mocks.openView.mockReset();
  });
  afterEach(() => { render(null, root); });

  it("device B sees the talk, opens the same one, and pressing again on B reuses its key", async () => {
    mocks.collab = sharedCollab();
    const r = await (mocks.collab as MiniCollab).room<Shape, never>("canvas", { validate: validShape });
    await r.batch([...drawn()].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();

    // Device A: Builder made the app here and brought the frame in step; A talks it over.
    const kvA = memKv();
    await open(kvA);
    expect(await call("made", { frame: "f:1", project: "p1", name: "Tally" })).toEqual({ ok: true });
    const screen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
    await call("update", { project: "p1", outline: { title: "Tally", groups: GROUPS }, screen });
    const onA = await press();
    expect(onA.label).toEqual([TALK_LABEL]);
    const key = (onA.h.talk as { key: string }).key;
    // The frame carries the key on the board: the key alone, nothing about the cards or anyone.
    const f = await boardFrame();
    expect(f.talk).toEqual({ key });
    expect(frameTalkKey(f)).toBe(key);
    expect(JSON.stringify(f.talk)).not.toMatch(/Due date|Export/);
    // The card words stay on device A.
    expect(readTalks(await kvA.get(TALKS_KEY))[0]?.sent.length).toBeGreaterThan(0);

    // Device B: same board, its own kv with no record and no book. It sees the talk (not confirmed: no Creative here) and opens it.
    const kvB = memKv();
    await open(kvB);
    expect(await kvB.get(TALKS_KEY)).toBeUndefined();
    const onB = await press();
    expect(onB.said).toBe("Creative review not confirmed");
    expect(onB.label).toEqual([OPEN_TALK_LABEL]);
    expect(onB.h.talk).toEqual({ v: 1, key, add: [] });
    // Every difference still travels as seeded, for a Creative that cannot find the talk.
    expect((onB.h.seeded as { cards: TalkCard[] }).cards.length).toBeGreaterThan(0);
    // A second press on B: the same key, nothing to add, no new talk.
    const again = await press();
    expect(again.label).toEqual([OPEN_TALK_LABEL]);
    expect(again.h.talk).toEqual({ v: 1, key, add: [] });
    expect(readTalks(await kvB.get(TALKS_KEY)).map((t) => t.key)).toEqual([key]);
    expect((await boardFrame()).talk).toEqual({ key });
  });
});
