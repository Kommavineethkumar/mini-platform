// @vitest-environment happy-dom
// Canvas over `mini.collab`: drawing and moving reach teammates, drags travel live on presence and land as one durable
// write, conflicts and room status are shown, view-only roles send nothing, and a personal workspace stays on the device.
// The rooms are the SDK's real ones; the transport (a relay with the portal's ifSeq and merge rules), `mini.kv` and the
// 2D context are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabDocArrangement, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, messages: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: { get collab() { return mocks.collab; }, get messages() { return mocks.messages; }, context: { workspace: "ws_1" }, view: { params: {} }, on: () => () => {}, ui: { setTitle: vi.fn(), toast: vi.fn() } },
}));
// A small cap, read by the app from COLLAB_LIMITS, so the warning shows without writing 1800 shapes.
vi.mock("@mini/types", async (actual) => {
  const real = await actual<typeof import("@mini/types")>();
  return { ...real, COLLAB_LIMITS: { ...real.COLLAB_LIMITS, roomEntries: 10 } };
});
import { MiniApiError, createCollabRoom, makeMessages, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab, type MiniMessages } from "@mini/sdk";
import type { Message, MiniEvent } from "@mini/types";
import { App } from "../src/App";
import { openCanvasChannel } from "../src/chat";
import type { CanvasRoom } from "../src/collab";
import type { Shape } from "../src/model";
import { FEEDBACK_ROOM, newReply, newThread, noteId, resolution, validNote, type Note, type ThreadId } from "../src/feedback";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---- the 2D context records what it is asked to draw
const drawn: unknown[][] = [];
const ctx2d = new Proxy({} as Record<string | symbol, unknown>, {
  get: (t, k) => (k in t ? t[k] : k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : (...args: unknown[]) => { drawn.push([k, ...args]); }),
  set: (t, k, v) => { t[k] = v; return true; },
});
HTMLCanvasElement.prototype.getContext = (() => ctx2d) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;

function teamScope(role: CollabRole, self = { id: "usr_me", name: "Me" }): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self };
}

/** Top-level fields, as the SDK's mergeFields: each side's change kept, the same field changed twice is a conflict. */
function merge(base: any, mine: any, theirs: any): unknown | null {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (same(mine[k], theirs[k]) || same(base[k], theirs[k])) out[k] = mine[k];
    else if (same(base[k], mine[k])) out[k] = theirs[k];
    else return null;
  }
  return out;
}

/** One portal for every team room: numbers ops with its ifSeq and merge rules, and passes ops and presence on. */
type Stored = { value?: unknown; seq: number; by: string; tomb?: true };
/** Another room in the same workspace (the canvas's comments): its own entries, log and seq. */
interface OtherRoom { log: WireOp[]; entries: Map<string, Stored>; driver: (ctx: CollabDriverContext) => CollabDriver }
function relay(name = "canvas") {
  let head = 0, paused = false, allowed = Infinity;
  const rooms = new Map<string, OtherRoom>();
  const other = (room: string): OtherRoom => { let r = rooms.get(room); if (!r) rooms.set(room, (r = relay(room))); return r; };
  const entries = new Map<string, Stored>();
  const arrangement = new Map<string, Stored>();
  const members = new Set<{ user: string; deliver: (m: CollabDriverEvent) => void; held: CollabDriverEvent[] | null }>();
  const log: WireOp[] = [];
  const waiting: (() => void)[] = [];
  const net = {
    log, entries, arrangement,
    /** The relay for another room by name; this one serves only `name`. */
    room: other,
    /** Hold back what reaches `user` (a slow connection) until `release`. */
    hold(user: string) { for (const m of members) if (m.user === user) m.held = []; },
    release(user: string) { for (const m of members) if (m.user === user && m.held) { const q = m.held; m.held = null; q.forEach(m.deliver); } },
    status(status: "live" | "offline") { for (const m of members) m.deliver({ k: "status", status }); },
    /** Requests wait at the portal's door: `step` lets the oldest one in, `resume` all of them. */
    pause() { paused = true; },
    step() { waiting.shift()?.(); },
    resume() { paused = false; waiting.splice(0).forEach((go) => go()); },
    get waiting() { return waiting.length; },
    /** Let `n` more requests in, then refuse every later one whole, as the portal refuses invalid ops. */
    refuseAfter(n: number) { allowed = n; },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      if (ctx.room !== name) return other(ctx.room).driver(ctx);
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))), held: null as CollabDriverEvent[] | null };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) (x.held ? x.held.push(m) : x.deliver(m)); };
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          const arr = Object.fromEntries([...arrangement].map(([k, a]): [string, CollabDocArrangement<unknown>] => [k, a.tomb ? { tomb: true, seq: a.seq, by: a.by } : { value: copy(a.value), seq: a.seq, by: a.by }]));
          return { doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: arr }, head };
        },
        async send(ops) {
          if (paused) await new Promise<void>((go) => waiting.push(go));
          if (allowed-- <= 0) throw new MiniApiError("invalid_input", "The portal refused these ops.", 400);
          const applied: { i: number; seq: number; value?: unknown }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") {
              const seq = ++head, by = me.user;
              arrangement.set(op.key, op.value === null ? { tomb: true, seq, by } : { value: copy(op.value), seq, by });
              applied.push({ i, seq });
              numbered.push({ op: "arr", key: op.key, value: copy(op.value), seq, by });
              return;
            }
            const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
            let value = op.op === "set" ? op.value : undefined;
            if (op.ifSeq !== undefined && op.ifSeq !== live) {
              const merged = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? merge(op.base, op.value, cur.value) : null;
              if (!merged) { rejected.push({ i, code: "conflict", ...(cur ? { current: { ...copy(cur), at: 1 } } : {}) }); return; }
              value = merged;
            }
            const seq = ++head, by = me.user;
            entries.set(op.id, op.op === "del" ? { tomb: true, seq, by } : { value: copy(value), seq, by });
            applied.push({ i, seq, ...(op.op === "set" && !same(value, op.value) ? { value: copy(value) } : {}) });
            numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by, at: 1 } : { op: "set", id: op.id, value: copy(value), seq, by, at: 1 });
          });
          log.push(...numbered);
          if (numbered.length) others({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
          return { head, applied, rejected };
        },
        presence(p: WirePresence) { others({ k: "presence", peer: copy(p) }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
  return net;
}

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

/** A `mini.collab` for one device: team rooms go through `net`, personal ones live in its own `mini.kv`. */
function fakeCollab(scope: CollabScope, net: ReturnType<typeof relay>) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>();
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => cur.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = {
    scope: () => cur, onScope: host.onScope,
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, cur.kind === "personal" ? opts : { ...opts, driver: net.driver })) as MiniCollab["room"],
    setMode: vi.fn(),
  };
  return { collab, kv, setScope(s: CollabScope) { cur = s; [...subs].forEach((cb) => cb(s)); } };
}

const host = document.createElement("div");
document.body.append(host);
const opened: { close(): void }[] = [];
let net: ReturnType<typeof relay>;
beforeEach(() => { net = relay(); drawn.length = 0; });
afterEach(() => { render(null, host); opened.splice(0).forEach((r) => r.close()); mocks.collab = undefined; mocks.messages = undefined; vi.restoreAllMocks(); });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (scope: CollabScope) => {
  const c = fakeCollab(scope, net);
  mocks.collab = c.collab;
  await act(async () => { render(<App />, host); });
  await tick(40);
  return c;
};
const teammate = async (name = "Asha", role: CollabRole = "member", id = `usr_${name.toLowerCase()}`) => {
  const c = fakeCollab(teamScope(role, { id, name }), net);
  const room = (await c.collab.room<Shape, never>("canvas")) as CanvasRoom;
  opened.push(room);
  return room;
};
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

const canvas = () => host.querySelector("canvas")!;
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number, o: PointerEventInit = {}) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, ...o })); });
};
const drag = async (from: [number, number], to: [number, number]) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
  await tick();
};
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
const tab = (label: string) => [...host.querySelectorAll('button[role="tab"]')].find((b) => b.textContent === label) ?? null;
const click = async (b: Element | null) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); }); await tick(); };
const rectsDrawn = () => drawn.filter((d) => d[0] === "rect").map((d) => d.slice(1));
const peerOf = (room: CanvasRoom, id: string) => room.presence().find((p) => p.id === id);

describe("Canvas in a team workspace", () => {
  it("a drawn rectangle reaches a teammate, and theirs shows up here", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ x: 300, y: 0 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    expect(host.querySelector(".collab-pill")?.textContent).toContain("Design");
    expect(host.querySelector(".bar")?.textContent).toContain("Live");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    await tick(40);
    expect(rectsDrawn()).toContainEqual([300, 0, 100, 100]);

    await click(tab("Rectangle"));
    await drag([10, 20], [130, 100]);
    await tick(150);
    const mine = asha.entries().find((e) => e.id !== "asha1:1");
    expect(mine?.value).toMatchObject({ kind: "rect", x: 10, y: 20, w: 120, h: 80, parent: { id: "root" } });
    expect(mine!.id).toMatch(/^[a-z0-9]+:1$/);
    expect(mine!.value.parent.pos > asha.get("asha1:1")!.value.parent.pos).toBe(true); // drawn in front
    // the tool goes back to Select, with the new shape selected
    expect(host.querySelector('button[role="tab"][aria-selected="true"]')?.textContent).toBe("Select");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    expect(peerOf(asha, "usr_me")?.selection).toEqual([mine!.id]);

    // a teammate's new shape shows up without a reload
    await asha.batch([{ op: "set", id: "asha1:2", value: rect({ kind: "ellipse", x: 500 }), ifSeq: 0 }]);
    await tick();
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 3 shapes, 1 selected");
  });

  it("a drag travels live on presence and lands as one durable write on release", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    const sent = net.log.length;
    await pointer("pointerdown", 50, 50);
    await pointer("pointermove", 80, 50);
    await pointer("pointermove", 100, 60);
    await tick(150);
    expect(peerOf(asha, "usr_me")?.live).toEqual({ drag: { ids: ["asha1:1"], dx: 50, dy: 10 } });
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    expect(net.log.length).toBe(sent); // nothing numbered while the drag is short

    await pointer("pointerup", 100, 60);
    await tick(150);
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 50, y: 10 });
    expect(net.log.length).toBe(sent + 1);
    expect(peerOf(asha, "usr_me")?.live).toBeUndefined();

    // and undo puts it back for everyone
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    await click(button("Redo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 50, y: 10 });
  });

  it("a long drag writes at most every 250 ms, as one undo step", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const sent = net.log.length;
    await pointer("pointerdown", 50, 50);
    for (let i = 1; i <= 12; i++) { now += 50; await pointer("pointermove", 50 + i * 10, 50); }
    expect(net.log.length - sent).toBe(2); // 600 ms of dragging: written at 250 and 500 ms
    expect(asha.get("asha1:1")?.value.x).toBe(100);
    await pointer("pointerup", 170, 50);
    await tick();
    expect(asha.get("asha1:1")?.value.x).toBe(120);
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value.x).toBe(0);
  });

  it("shows teammates' cursors and their in-flight drags", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    // Nothing changed: nothing is drawn.
    drawn.length = 0;
    await tick(60);
    expect(drawn).toEqual([]);

    asha.setPresence({ cursor: { x: 10, y: 20 }, selection: ["asha1:1"], live: { drag: { ids: ["asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    const cursor = host.querySelector<HTMLElement>(".peer-cursor");
    expect(cursor?.textContent).toContain("Asha");
    expect(cursor?.style.transform).toBe("translate(50px, 60px)");
    expect(host.querySelector(".presence-stack")?.textContent).toContain("A");
    expect(rectsDrawn()).toContainEqual([30, 5, 100, 100]);
    expect(drawn.filter((d) => d[0] === "setLineDash").length).toBeGreaterThan(0); // her selection, dotted
    drawn.length = 0;
    asha.setPresence({ live: null });
    await tick(150);
    expect(rectsDrawn()).toContainEqual([0, 0, 100, 100]);
    expect(rectsDrawn()).not.toContainEqual([30, 5, 100, 100]);
  });

  /** Asha's frame at (100, 100) holding two shapes, placed relative to its corner (the room says so). */
  const frameWithTwo = (asha: CanvasRoom) => asha.batch([
    { op: "arr", key: "coords", value: { relativeAfter: 0 } },
    { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
    { op: "set", id: "asha1:2", value: rect({ x: 20, y: 20, w: 50, h: 50, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0 },
    { op: "set", id: "asha1:3", value: rect({ x: 100, y: 50, w: 40, h: 40, parent: { id: "asha1:1", pos: "W" } }), ifSeq: 0 },
  ]);
  /** What the canvas draws now. */
  const repaint = async (asha: CanvasRoom) => { drawn.length = 0; asha.setPresence({ cursor: { x: Math.random(), y: 1 } }); await tick(150); return rectsDrawn(); };

  it("moving a frame is one write whatever it holds, and its live drag carries only the frame", async () => {
    const asha = await teammate();
    await frameWithTwo(asha);
    await mount(teamScope("member"));
    expect(await repaint(asha)).toEqual(expect.arrayContaining([[100, 100, 300, 200], [120, 120, 50, 50], [200, 150, 40, 40]]));
    // Select the frame and one of its shapes, then drag by the shape.
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    await pointer("pointerdown", 130, 130, { shiftKey: true }); await pointer("pointerup", 130, 130);
    expect(canvas().getAttribute("aria-label")).toContain("2 selected");
    const sent = net.log.length;
    await pointer("pointerdown", 130, 130);
    await pointer("pointermove", 160, 140);
    await pointer("pointermove", 180, 150);
    await tick(150);
    expect(peerOf(asha, "usr_me")?.live).toEqual({ drag: { ids: ["asha1:1"], dx: 50, dy: 20 } });
    await pointer("pointerup", 180, 150);
    await tick(150);
    expect(net.log.slice(sent).map((o) => o.op === "set" && o.id)).toEqual(["asha1:1"]);
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 150, y: 120 });
    expect(asha.get("asha1:2")?.value).toMatchObject({ x: 20, y: 20, parent: { id: "asha1:1" } });
    const after = await repaint(asha);
    expect(after).toEqual(expect.arrayContaining([[150, 120, 300, 200], [170, 140, 50, 50], [250, 170, 40, 40]]));
    expect(after).not.toContainEqual([120, 120, 50, 50]);
    await click(button("Undo"));
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 100, y: 100 });
    expect(net.log.length).toBe(sent + 2);
  });

  it("a teammate's live drag of a frame moves what it holds here, from the frame's id alone", async () => {
    const asha = await teammate();
    await frameWithTwo(asha);
    await mount(teamScope("member"));
    asha.setPresence({ live: { drag: { ids: ["asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[130, 105, 300, 200], [150, 125, 50, 50], [230, 155, 40, 40]]));
    // A peer that also lists a shape inside the frame does not move it twice.
    drawn.length = 0;
    asha.setPresence({ live: { drag: { ids: ["asha1:2", "asha1:1"], dx: 30, dy: 5 } } });
    await tick(150);
    expect(rectsDrawn()).toContainEqual([150, 125, 50, 50]);
    expect(rectsDrawn()).not.toContainEqual([180, 130, 50, 50]);
  });

  it("shapes drawn, resized and written inside a frame are stored relative to it", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await click(tab("Rectangle"));
    await drag([150, 150], [210, 190]);
    await tick(150);
    const mine = () => asha.entries().find((e) => e.value.kind === "rect")!;
    expect(mine().value).toMatchObject({ parent: { id: "asha1:1" }, x: 50, y: 50, w: 60, h: 40 });
    // Resizing by a handle works in canvas coordinates and stores the frame's.
    await drag([210, 190], [230, 200]);
    await tick(150);
    expect(mine().value).toMatchObject({ x: 50, y: 50, w: 80, h: 50 });
    await drag([150, 150], [140, 145]); // the top-left handle moves the corner
    await tick(150);
    expect(mine().value).toMatchObject({ x: 40, y: 45, w: 90, h: 55 });
    await drag([185, 172], [175, 167]);
    await tick(150);
    expect(mine().value).toMatchObject({ parent: { id: "asha1:1" }, x: 30, y: 40, w: 90, h: 55 });
    // The text field opens over a text shape inside the frame, at its place on the canvas.
    await click(tab("Text"));
    await pointer("pointerdown", 200, 220); await pointer("pointerup", 200, 220);
    await tick();
    const field = host.querySelector<HTMLTextAreaElement>("textarea.text-edit")!;
    expect([field.style.left, field.style.top]).toEqual(["240px", "260px"]);
    await act(async () => { field.value = "Inside"; field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new FocusEvent("blur")); });
    await tick(150);
    expect(asha.entries().find((e) => e.value.kind === "text")?.value).toMatchObject({ parent: { id: "asha1:1" }, x: 100, y: 120, text: "Inside" });
  });

  it("concurrent edits of different properties merge; the same property shows a conflict toast", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    await mount(teamScope("member"));
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    await tick(150);
    await click(button("Layers"));
    await click(host.querySelector(".layers button"));
    expect(canvas().getAttribute("aria-label")).toContain("1 selected");

    // Asha resizes while my nudge is in flight: both survive
    net.hold("usr_me");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...asha.get("asha1:1")!.value, w: 250 }, base: asha.get("asha1:1")!.value }]);
    await key("ArrowRight", { shiftKey: true });
    net.release("usr_me");
    await tick();
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 10, w: 250 });

    // Asha moves it while my nudge is in flight: the same property, so mine is refused and I am told
    net.hold("usr_me");
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...asha.get("asha1:1")!.value, x: 400 }, base: asha.get("asha1:1")!.value }]);
    await key("ArrowRight");
    net.release("usr_me");
    await tick(150);
    expect(asha.get("asha1:1")?.value.x).toBe(400);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("Asha changed this shape at the same time. Their change was kept.");
  });

  it("deletes with the keyboard, and undo brings the shape back with its props", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ fill: "ok", x: 7 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    await key("Delete");
    expect(asha.get("asha1:1")).toBeUndefined();
    await key("z", { metaKey: true });
    expect(asha.get("asha1:1")?.value).toEqual(rect({ fill: "ok", x: 7 }));
  });

  it("an undo issued while the delete is still on its way brings the shape back, and history matches the canvas", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect({ fill: "ok", x: 7 }), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await pointer("pointerdown", 20, 20);
    await pointer("pointerup", 20, 20);
    net.pause(); // the portal has not answered the delete yet
    await key("Delete");
    await key("z", { metaKey: true });
    net.resume();
    await tick(100);
    expect(asha.get("asha1:1")?.value).toEqual(rect({ fill: "ok", x: 7 }));
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 1 shape");
    expect(button("Undo")?.disabled).toBe(true);
    expect(button("Redo")?.disabled).toBe(false);
    // and redo, issued at once as well, removes it again
    net.pause();
    await key("z", { metaKey: true, shiftKey: true });
    await key("z", { metaKey: true });
    await key("z", { metaKey: true, shiftKey: true });
    net.resume();
    await tick(100);
    expect(asha.get("asha1:1")).toBeUndefined();
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("Canvas with 0 shapes");
  });

  it("shows the room status, and warns near the room's entry cap", async () => {
    const asha = await teammate();
    await asha.batch(Array.from({ length: 9 }, (_, i) => ({ op: "set" as const, id: `asha1:${i + 1}`, value: rect({ x: i * 120 }), ifSeq: 0 })));
    await mount(teamScope("member"));
    expect(host.querySelector(".cap-note")?.textContent).toBe("This canvas holds 9 of 10 shapes. Start another canvas for more.");
    await act(async () => { net.status("offline"); });
    await tick();
    expect(host.querySelector(".bar")?.textContent).toContain("Offline");
    expect(host.querySelector('[aria-live="polite"].sr-only')?.textContent).toContain("Offline.");
    await act(async () => { net.status("live"); });
    await asha.batch([{ op: "set", id: "asha1:10", value: rect({ y: 500 }), ifSeq: 0 }]);
    await tick();
    expect(host.querySelector(".cap-note")?.textContent).toContain("This canvas is full");
    // a full room takes no new shapes
    await click(tab("Ellipse"));
    await drag([10, 700], [60, 760]);
    expect(asha.entries()).toHaveLength(10);
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("This canvas is full");
  });

  it("a view-only role sees the canvas but has no tools and sends nothing", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const sent = net.log.length;
    await mount(teamScope("viewer"));
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector(".collab-pill")?.textContent).toContain("View only");
    await drag([50, 50], [200, 200]);
    await key("Delete");
    expect(net.log.length).toBe(sent);
    expect(asha.get("asha1:1")?.value).toMatchObject({ x: 0, y: 0 });
    // selecting still works, and teammates see it
    await tick(150);
    expect(peerOf(asha, "usr_me")?.selection).toEqual(["asha1:1"]);
  });
});

describe("A canvas the first Canvas wrote, in canvas coordinates", () => {
  /** What the first Canvas stored: a frame at (100, 100) and `n` shapes inside it at canvas positions, no marker. */
  const absolute = (asha: CanvasRoom, n = 2) => asha.batch([
    { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
    ...Array.from({ length: n }, (_, i) => ({ op: "set" as const, id: `asha1:${i + 2}`, value: rect({ x: 120 + (i % 10) * 25, y: 120 + Math.floor(i / 10) * 25, w: 20, h: 20, parent: { id: "asha1:1", pos: "V" } }), ifSeq: 0 })),
    { op: "set", id: "asha1:99", value: rect({ x: 600, y: 0, w: 20, h: 20 }), ifSeq: 0 },
  ]);
  /** Where shape `i` of `absolute` was drawn, and so must stay: relative to the frame's corner. */
  const local = (i: number) => ({ x: 20 + (i % 10) * 25, y: 20 + Math.floor(i / 10) * 25 });
  const second = document.createElement("div");
  document.body.append(second);
  afterEach(() => { render(null, second); });
  /** A second person's Canvas, open next to mine. */
  const mountSecond = async (scope: CollabScope) => {
    mocks.collab = fakeCollab(scope, net).collab;
    await act(async () => { render(<App />, second); });
    await tick(40);
  };
  const ben = teamScope("member", { id: "usr_ben", name: "Ben" });

  it("a viewer sees it where it was drawn, and sends nothing", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    await mount(teamScope("viewer"));
    await tick(60);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[100, 100, 300, 200], [120, 120, 20, 20], [145, 120, 20, 20], [600, 0, 20, 20]]));
    expect(net.log.length).toBe(sent);
  });

  it("the first writer to open it converts it once: the marker first, then each shape inside a frame", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    await mount(teamScope("member"));
    await tick(60);
    expect(net.log.slice(sent).map((o) => (o.op === "arr" ? `arr ${o.key}` : o.id))).toEqual(["arr coords", "asha1:2", "asha1:3"]);
    expect(asha.arrangement()).toEqual({ coords: { relativeAfter: sent } });
    expect([asha.get("asha1:2")?.value, asha.get("asha1:3")?.value]).toMatchObject([local(0), local(1)]);
    expect(asha.get("asha1:99")?.value).toMatchObject({ x: 600, y: 0 }); // on the root: the same either way
    drawn.length = 0;
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    await tick(150);
    expect(rectsDrawn()).toEqual(expect.arrayContaining([[120, 120, 20, 20], [145, 120, 20, 20]]));
    // Opened again, there is nothing left to convert; and the frame now moves as one write.
    render(null, host);
    await mount(teamScope("member"));
    const after = net.log.length;
    expect(after).toBe(sent + 3);
    await drag([300, 250], [350, 250]);
    await tick(150);
    expect(net.log.slice(after).map((o) => o.op === "set" && o.id)).toEqual(["asha1:1"]);
    expect(asha.get("asha1:2")?.value).toMatchObject(local(0));
    expect(host.querySelector(".toast-wrap")).toBeNull();
  });

  it("two writers opening it at once both convert, and nothing moves twice", async () => {
    const asha = await teammate();
    await absolute(asha);
    const sent = net.log.length;
    net.pause();
    await mount(teamScope("member"));
    await mountSecond(ben); // loads before my conversion reaches the portal
    expect(net.waiting).toBe(2);
    net.resume();
    await tick(150);
    const converted = net.log.slice(sent).filter((o) => o.op === "set").map((o) => [o.by, o.id]);
    expect(converted).toEqual([["usr_me", "asha1:2"], ["usr_me", "asha1:3"], ["usr_ben", "asha1:2"], ["usr_ben", "asha1:3"]]);
    expect([asha.get("asha1:2")?.value, asha.get("asha1:3")?.value]).toMatchObject([local(0), local(1)]);
    expect(asha.arrangement().coords).toEqual({ relativeAfter: sent });
    drawn.length = 0;
    asha.setPresence({ cursor: { x: 2, y: 1 } });
    await tick(150);
    // Both canvases draw every shape where it was, none moved twice.
    const kids = rectsDrawn().filter((r) => r[2] === 20 && r[0] !== 600);
    expect(kids.length).toBeGreaterThanOrEqual(4);
    expect(new Set(kids.map(String))).toEqual(new Set(["120,120,20,20", "145,120,20,20"]));
    expect(document.querySelector(".toast-wrap")).toBeNull();
  });

  it("a writer opening it half-way through someone's conversion converts only what is left", async () => {
    const asha = await teammate();
    await absolute(asha, 60); // the marker and 60 shapes: two requests of at most 50 ops
    const sent = net.log.length;
    net.pause();
    await mount(teamScope("member"));
    net.step(); // my first request lands: the marker and 49 shapes
    await tick();
    expect(net.log.length - sent).toBe(50);
    await mountSecond(ben);
    net.resume();
    await tick(150);
    const bens = net.log.slice(sent).filter((o) => o.by === "usr_ben");
    expect(bens.map((o) => o.op)).toEqual(Array(11).fill("set"));
    for (let i = 0; i < 60; i++) expect(asha.get(`asha1:${i + 2}`)?.value).toMatchObject(local(i));
    expect(document.querySelector(".toast-wrap")).toBeNull();
  });

  for (const when of ["while it opens", "once it is open"]) {
    it(`a conversion the portal refuses part of (${when}) is shown as the room holds it, and the next writer finishes it`, async () => {
      const asha = await teammate();
      await absolute(asha, 60);
      const sent = net.log.length;
      if (when === "once it is open") net.pause();
      else net.refuseAfter(1); // the marker and 49 shapes land; the request with the other 11 is refused
      await mount(teamScope("member"));
      if (when === "once it is open") { net.refuseAfter(1); net.resume(); }
      await tick(60);
      expect(net.log.length - sent).toBe(50);
      const left = Array.from({ length: 60 }, (_, i) => i).filter((i) => asha.get(`asha1:${i + 2}`)!.seq <= sent);
      expect(left).toHaveLength(11);
      net.refuseAfter(Infinity);
      // The frame moves as one write: what was converted moves with it, what is still in canvas coordinates stays,
      // here as on every other screen.
      await drag([390, 290], [440, 290]);
      await tick(150);
      drawn.length = 0;
      asha.setPresence({ cursor: { x: 3, y: 1 } });
      await tick(150);
      const at = (i: number) => `${100 + local(i).x + (left.includes(i) ? 0 : 50)},${100 + local(i).y},20,20`;
      expect(new Set(rectsDrawn().filter((r) => r[2] === 20 && r[0] !== 600).map(String))).toEqual(new Set(Array.from({ length: 60 }, (_, i) => at(i))));
      // The next writer converts the 11 left, in the frame's new place, so they stay where they are.
      await mountSecond(ben);
      expect(net.log.filter((o) => o.by === "usr_ben").length).toBe(11);
      for (const i of left) expect(asha.get(`asha1:${i + 2}`)?.value).toMatchObject({ x: local(i).x - 50, y: local(i).y });
      expect(document.querySelector(".toast-wrap")).toBeNull();
    });
  }
});

describe("Canvas in a personal workspace", () => {
  it("keeps the canvas on this device and opens nothing on the network", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const sent = net.log.length;
    const c = await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(host.querySelector(".bar")?.textContent).toContain("On this device");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 0 shapes");
    await click(tab("Frame"));
    await pointer("pointerdown", 0, 0);
    await pointer("pointerup", 0, 0);
    await tick();
    expect(net.log.length).toBe(sent);
    const keys = [...c.kv.store.keys()].filter((k) => k.startsWith("collab/v1/p/canvas/e/"));
    expect(keys).toHaveLength(1);
    expect(c.kv.store.get(keys[0]!)).toMatchObject({ value: { kind: "frame", w: 400, h: 300 } });
    expect(host.querySelector(".presence-stack")).toBeNull();
  });

  it("moving to a team workspace opens that workspace's canvas", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "asha1:1", value: rect(), ifSeq: 0 }]);
    const c = await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 0 shapes");
    await act(async () => { c.setScope(teamScope("member")); });
    await tick(40);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
  });
});

// ---- chat: the real mini.messages (makeMessages) over a fake of the portal's conversation routes
const PEOPLE: Record<string, string> = { usr_me: "Me", usr_asha: "Asha Rao", usr_ben: "Ben" };

/** The portal's conversations behind the host, in memory: open channels joined by title, writers only, one feed. */
function chatNet() {
  type Conv = { id: string; title: string; scope: { kind: string; id: string }; open: boolean; members: Set<string>; read: Map<string, number>; head: number };
  const convs = new Map<string, Conv>();
  const messages: Message[] = [];
  const creates: any[] = [], reads: { user: string; seq: number }[] = [];
  const feeds = new Set<(e: MiniEvent) => void>(), resyncs = new Set<(e: MiniEvent) => void>();
  const view = (c: Conv, user: string) => ({
    id: c.id, org: "org_1", kind: "channel", title: c.title, scope: c.scope, open: c.open || undefined, members: [...c.members], createdBy: "x", createdAt: 1, head: c.head, lastAt: 1,
    mine: [{ address: `user:${user}`, readSeq: c.read.get(user) ?? 0, unread: c.head - (c.read.get(user) ?? 0) }], unread: 0,
    names: Object.fromEntries([...c.members].map((a) => [a, PEOPLE[a.slice(5)] ?? a])),
  });
  const net = {
    up: true, convs, messages, creates, reads,
    store(conversation: string, user: string, body: string, clientId?: string): Message {
      const c = convs.get(conversation)!;
      const m: Message = { id: `msg_${messages.length + 1}`, conversation, seq: ++c.head, from: `user:${user}`, body, mentions: [], hops: 0, at: Date.UTC(2026, 10, 18, 9, messages.length), ...(clientId ? { clientId } : {}) };
      messages.push(m);
      for (const cb of feeds) cb({ type: "portal.message.created", at: 1, data: { conversation, seq: m.seq, kind: "channel", message: m } } as unknown as MiniEvent);
      return m;
    },
    channel(title = "canvas:canvas", members: string[] = []) {
      const c: Conv = { id: `cnv_${convs.size + 1}`, title, scope: { kind: "workspace", id: "ws_1" }, open: true, members: new Set(members.map((u) => `user:${u}`)), read: new Map(), head: 0 };
      convs.set(c.id, c);
      return c;
    },
    resync() { for (const cb of resyncs) cb({ type: "portal.resync", at: 1, orgId: "org_1" } as unknown as MiniEvent); },
    /** `mini.messages` as `user` sees it, with `role` in the workspace. */
    api(user: string, role: CollabRole = "member"): MiniMessages {
      const request = async (method: string, path: string, body?: any): Promise<any> => {
        if (!net.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
        const p = path.split("?")[0]!;
        const one = /^\/api\/v1\/messages\/conversations\/([^/]+)(\/messages|\/read)?$/.exec(p);
        if (p === "/api/v1/messages/conversations" && method === "POST") {
          creates.push({ user, ...body });
          if (role === "viewer" || role === "guest") throw new MiniApiError("forbidden", "You can read conversations here but not start or write in them.", 403, { code: "read_only" });
          let c = [...convs.values()].find((x) => x.open && body.open && x.title === body.title && x.scope.kind === body.scope.kind && x.scope.id === body.scope.id);
          if (!c) { c = net.channel(body.title); c.scope = body.scope; c.open = !!body.open; }
          c.members.add(`user:${user}`);
          return { conversation: view(c, user) };
        }
        if (p === "/api/v1/messages/conversations" && method === "GET") return { conversations: [...convs.values()].filter((c) => c.members.has(`user:${user}`)).map((c) => view(c, user)) };
        const c = one ? convs.get(decodeURIComponent(one[1]!)) : undefined;
        if (!c || !c.members.has(`user:${user}`)) throw new MiniApiError("forbidden", "You are not in this conversation.", 403, { code: "not_a_member" });
        if (!one![2] && method === "GET") return { conversation: view(c, user) };
        if (one![2] === "/read") { reads.push({ user, seq: body.seq }); c.read.set(user, body.seq); return { conversation: c.id, readSeq: body.seq }; }
        if (method === "GET") return { messages: messages.filter((m) => m.conversation === c.id), more: false };
        if (role === "viewer") throw new MiniApiError("forbidden", "Read only.", 403, { code: "read_only" });
        const again = messages.find((m) => m.conversation === c.id && m.clientId === body.clientId);
        return { message: again ?? net.store(c.id, user, body.body, body.clientId) };
      };
      return makeMessages({
        kv: fakeKv() as unknown as Parameters<typeof makeMessages>[0]["kv"], request, target: () => ({ account: "acc_1", org: "org_1", self: user }),
        hostEvent: (type, cb) => { const set = type === "portal.resync" ? resyncs : feeds; set.add(cb); return () => { set.delete(cb); }; },
      });
    },
  };
  return net;
}

const chatButton = () => [...host.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.textContent?.startsWith("Chat")) ?? null;
const rows = () => [...host.querySelectorAll(".chat-msg")].map((li) => `${li.querySelector(".chat-who")?.textContent}: ${li.querySelector(".chat-body")?.textContent}${li.querySelector(".chat-state") ? ` (${li.querySelector(".chat-state")!.textContent!.trim()})` : ""}`);
const composer = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
const typeIn = async (text: string) => {
  const el = composer()!;
  await act(async () => { el.value = text; el.setSelectionRange(text.length, text.length); el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const press = async (k: string) => { await act(async () => { composer()!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };

describe("Canvas chat", () => {
  it("joins the canvas's channel, shows what is unread, and mentions someone picked from the people here", async () => {
    const chat = chatNet();
    const ashaChat = chat.api("usr_asha");
    const asha = await teammate("Asha Rao", "member", "usr_asha");
    asha.setPresence({ cursor: { x: 1, y: 1 } });
    // Asha opened the canvas first and wrote; the app reaches her channel through its qualified workspace id.
    const ch = await openCanvasChannel(ashaChat, { kind: "workspace", workspaceId: "acc_1/ws_1" }, "canvas");
    chat.store(ch!.conversation!.id, "usr_asha", "Hi from Asha");
    mocks.messages = chat.api("usr_me");
    await mount({ ...teamScope("member"), workspaceId: "acc_1/ws_1" });
    await tick(60);
    expect(chat.creates.map((c) => [c.user, c.kind, c.title, c.scope, c.open])).toEqual([
      ["usr_asha", "channel", "canvas:canvas", { kind: "workspace", id: "ws_1" }, true],
      ["usr_me", "channel", "canvas:canvas", { kind: "workspace", id: "ws_1" }, true],
    ]);
    expect(chat.convs.size).toBe(1);
    expect(chatButton()?.getAttribute("aria-label")).toBe("Chat, 1 unread");
    expect(chat.reads).toEqual([]);

    await click(chatButton());
    expect(host.querySelector('aside[aria-label="Chat"]')).toBeTruthy();
    expect(rows()).toEqual(["Asha Rao: Hi from Asha"]);
    expect(chat.reads).toEqual([{ user: "usr_me", seq: 1 }]);
    expect(chatButton()?.getAttribute("aria-label")).toBe("Chat");

    // "@as" offers Asha (on the canvas and in the chat); Enter picks her, and she is sent as an address.
    await typeIn("Look @as");
    expect([...host.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Asha Rao"]);
    await press("Enter");
    expect(composer()!.value).toBe("Look @Asha Rao ");
    await typeIn("Look @Asha Rao here");
    await press("Enter");
    await tick(40);
    expect(chat.messages.at(-1)?.body).toBe("Look @{user:usr_asha} here");
    expect(rows().at(-1)).toBe("You: Look @Asha Rao here");
    expect(host.querySelector(".chat-msg:last-child .mention")?.textContent).toBe("@Asha Rao");
    expect(composer()!.value).toBe("");

    // Her answer shows up live and, with the panel open, is read; a mention of me stands out.
    chat.store(ch!.conversation!.id, "usr_asha", "@{user:usr_me} on it");
    await tick(40);
    expect(rows().at(-1)).toBe("Asha Rao: @Me on it");
    expect(host.querySelector(".chat-msg:last-child .mention")?.hasAttribute("data-me")).toBe(true);
    expect(chat.reads.at(-1)).toEqual({ user: "usr_me", seq: 3 });
  });

  it("shows a message sent offline as waiting, and stores it once when the portal is back", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await tick(40);
    await click(chatButton());
    expect(host.querySelector(".chat-note")?.textContent).toContain("No messages yet");
    chat.up = false;
    await typeIn("written on a train");
    await press("Enter");
    await tick(40);
    expect(rows()).toEqual(["You: written on a train (Waiting to send)"]);
    chat.up = true;
    await act(async () => { chat.resync(); });
    await tick(60);
    expect(rows()).toEqual(["You: written on a train"]);
    expect(host.querySelector(".chat-msg time")).toBeTruthy();
    expect(chat.messages.map((m) => m.body)).toEqual(["written on a train"]);
  });

  it("a chat that could not open while the portal was away opens when the canvas is live again", async () => {
    const chat = chatNet();
    chat.up = false;
    mocks.messages = chat.api("usr_me");
    await mount(teamScope("member"));
    await tick(40);
    await click(chatButton());
    expect(host.querySelector(".chat")?.textContent).toContain("The portal cannot be reached.");
    await act(async () => { net.status("offline"); });
    chat.up = true;
    await act(async () => { net.status("live"); });
    await tick(60);
    expect(composer()).toBeTruthy();
    expect(host.querySelector(".chat-note")?.textContent).toContain("No messages yet");
    expect(chat.convs.size).toBe(1);
  });

  it("a viewer reads the chat without a composer, and someone not in it is told how to get in", async () => {
    const chat = chatNet();
    const c = chat.channel("canvas:canvas", ["usr_asha", "usr_me"]);
    chat.store(c.id, "usr_asha", "Welcome");
    mocks.messages = chat.api("usr_me", "viewer");
    await mount(teamScope("viewer"));
    await tick(40);
    await click(chatButton());
    expect(rows()).toEqual(["Asha Rao: Welcome"]);
    expect(composer()).toBeNull();
    expect(host.querySelector(".chat")?.textContent).toContain("You can read this chat but not write in it.");
    await act(async () => { render(null, host); });

    c.members.delete("user:usr_me");
    mocks.messages = chat.api("usr_me", "viewer");
    await mount(teamScope("viewer"));
    await tick(40);
    await click(chatButton());
    expect(host.querySelector(".chat")?.textContent).toContain("You can read this chat once someone who edits the canvas adds you or mentions you.");
    expect(composer()).toBeNull();
  });

  it("has no chat on a personal canvas", async () => {
    const chat = chatNet();
    mocks.messages = chat.api("usr_me");
    await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    await tick(40);
    expect(chatButton()).toBeNull();
    expect(chat.creates).toEqual([]);
  });
});

// ---- comments on frames: a second room per canvas, beside the shapes
const ASHA = { id: "usr_asha", name: "Asha" };
const notesOf = async (name = "Asha", role: CollabRole = "member") => {
  const c = fakeCollab(teamScope(role, { id: `usr_${name.toLowerCase()}`, name }), net);
  const room = await c.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote });
  opened.push(room);
  return room;
};
const twoFrames = (asha: CanvasRoom) => asha.batch([
  { op: "arr", key: "coords", value: { relativeAfter: 0 } },
  { op: "set", id: "asha1:1", value: rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 },
  { op: "set", id: "asha1:2", value: rect({ kind: "frame", x: 500, y: 100, w: 200, h: 200 }), ifSeq: 0 },
]);
const pins = () => [...host.querySelectorAll<HTMLButtonElement>(".fb-pin")];
const pinAt = (frame: string) => pins().find((p) => p.dataset.frame === frame)!.style.transform;
const commentButton = () => [...host.querySelectorAll<HTMLButtonElement>(".bar button")].find((b) => b.textContent === "Comment") ?? null;
const shownThreads = () => [...host.querySelectorAll(".fb-thread")];
const field = (label: string) => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
const write = async (label: string, text: string) => {
  const t = field(label);
  expect(t).toBeTruthy();
  await act(async () => { t!.value = text; t!.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(t!.closest("form")!.querySelector('button[type="submit"]'));
  await tick(40);
};

describe("Comments on frames", () => {
  it("a comment left on a frame reaches a teammate on exactly that frame, and their reply and resolution show up live", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await mount(teamScope("member"));
    await tick(40); // the comments room opens once the canvas room has
    expect(pins()).toEqual([]);
    expect(commentButton()?.disabled).toBe(true);
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    expect(commentButton()?.getAttribute("aria-label")).toBe("Comment on Frame 1");
    await click(commentButton());
    await write("Comment on Frame 1", "Tighten the heading");
    const t = notes.entries().find((e) => e.value.kind === "thread")!;
    expect(t.value).toMatchObject({ kind: "thread", frame: "asha1:1", text: "Tighten the heading", author: { id: "usr_me", name: "Me" }, resolved: null });
    expect(notes.entries()).toHaveLength(1);
    // One marker, on frame 1's top-right corner (view at -40,-40, zoom 1), none on frame 2.
    expect(pins().map((p) => [p.dataset.frame, p.textContent])).toEqual([["asha1:1", "1"]]);
    expect(pinAt("asha1:1")).toContain("translate(440px, 140px)");
    // The teammate replies, then resolves.
    await notes.batch([{ op: "set", id: noteId("r"), value: newReply(t.id as ThreadId, ASHA, "Done, have a look", 2), ifSeq: 0 }]);
    await tick(40);
    expect(shownThreads()[0]?.textContent).toContain("Done, have a look");
    await notes.patch(t.id, resolution(ASHA, 3), t.value);
    await tick(40);
    expect(shownThreads()[0]?.textContent).toContain("Resolved by Asha");
    expect(pins()[0]?.dataset.resolved).toBe("");
    // Reopened here, it is open again for the teammate.
    await click(button("Reopen"));
    expect(notes.get(t.id)?.value).toMatchObject({ resolved: null });
    expect(pins()[0]?.dataset.resolved).toBeUndefined();
  });

  it("a marker follows its frame when moved; a deleted frame keeps its thread as frame removed, and undo brings it back", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    const tid = noteId("t");
    await notes.batch([{ op: "set", id: tid, value: newThread("asha1:1", ASHA, "Too tight", 1), ifSeq: 0 }]);
    await mount(teamScope("member"));
    await tick(40); // the comments room opens once the canvas room has
    expect(pinAt("asha1:1")).toContain("translate(440px, 140px)");
    // Open it from the marker and reply.
    await click(pins()[0]!);
    await click(button("Reply"));
    await write("Reply to Asha", "Loosened it");
    expect(notes.entries().find((e) => e.value.kind === "reply")?.value).toMatchObject({ thread: tid, text: "Loosened it", author: { id: "usr_me" } });
    // The teammate moves the frame: the marker goes with it.
    const f = asha.get("asha1:1")!;
    await asha.batch([{ op: "set", id: "asha1:1", value: { ...(f.value as Shape), x: 150, y: 120 }, ifSeq: f.seq }]);
    await tick(150);
    expect(pinAt("asha1:1")).toContain("translate(490px, 160px)");
    // Deleting the frame leaves the thread in the room, listed as frame removed, with no marker.
    await pointer("pointerdown", 300, 250); await pointer("pointerup", 300, 250);
    await key("Delete");
    await tick(40);
    expect(asha.get("asha1:1")).toBeUndefined();
    expect(pins()).toEqual([]);
    expect(notes.get(tid)).toBeDefined();
    const orphan = host.querySelector(".fb-thread[data-orphan]");
    expect(orphan?.textContent).toContain("Frame removed");
    expect(orphan?.textContent).toContain("Too tight");
    await click(button("Undo"));
    await tick(40);
    expect(pins().map((p) => p.dataset.frame)).toEqual(["asha1:1"]);
    expect(host.querySelector(".fb-thread[data-orphan]")).toBeNull();
  });

  it("a view-only role sees the markers and threads but cannot add, and says so", async () => {
    const asha = await teammate();
    await twoFrames(asha);
    const notes = await notesOf();
    await notes.batch([{ op: "set", id: noteId("t"), value: newThread("asha1:2", ASHA, "Wrong colour", 1), ifSeq: 0 }]);
    const sent = net.room(FEEDBACK_ROOM).log.length;
    await mount(teamScope("viewer"));
    await tick(40);
    expect(pins().map((p) => p.dataset.frame)).toEqual(["asha1:2"]);
    expect(commentButton()).toBeNull();
    await click(pins()[0]!);
    expect(shownThreads()[0]?.textContent).toContain("Wrong colour");
    expect(host.querySelector(".chat")?.textContent).toContain("You can read these comments but not add to them");
    expect(button("Reply")).toBeNull();
    expect(button("Resolve")).toBeNull();
    expect(host.querySelector(".chat textarea")).toBeNull();
    expect(net.room(FEEDBACK_ROOM).log.length).toBe(sent);
  });
});
