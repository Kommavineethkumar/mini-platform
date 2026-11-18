// @vitest-environment happy-dom
// Canvas over `mini.collab`: drawing and moving reach teammates, drags travel live on presence and land as one durable
// write, conflicts and room status are shown, view-only roles send nothing, and a personal workspace stays on the device.
// The rooms are the SDK's real ones; the transport (a relay with the portal's ifSeq and merge rules), `mini.kv` and the
// 2D context are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabDocEntry, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: { get collab() { return mocks.collab; }, context: { workspace: "ws_1" }, ui: { setTitle: vi.fn(), toast: vi.fn() } },
}));
// A small cap, read by the app from COLLAB_LIMITS, so the warning shows without writing 1800 shapes.
vi.mock("@mini/types", async (actual) => {
  const real = await actual<typeof import("@mini/types")>();
  return { ...real, COLLAB_LIMITS: { ...real.COLLAB_LIMITS, roomEntries: 10 } };
});
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import type { Shape } from "../src/model";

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
function relay() {
  let head = 0;
  const entries = new Map<string, { value?: unknown; seq: number; by: string; tomb?: true }>();
  const members = new Set<{ user: string; deliver: (m: CollabDriverEvent) => void; held: CollabDriverEvent[] | null }>();
  const log: WireOp[] = [];
  const net = {
    log, entries,
    /** Hold back what reaches `user` (a slow connection) until `release`. */
    hold(user: string) { for (const m of members) if (m.user === user) m.held = []; },
    release(user: string) { for (const m of members) if (m.user === user && m.held) { const q = m.held; m.held = null; q.forEach(m.deliver); } },
    status(status: "live" | "offline") { for (const m of members) m.deliver({ k: "status", status }); },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))), held: null as CollabDriverEvent[] | null };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) (x.held ? x.held.push(m) : x.deliver(m)); };
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          return { doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: {} }, head };
        },
        async send(ops) {
          const applied: { i: number; seq: number; value?: unknown }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
          ops.forEach((op, i) => {
            if (op.op === "arr") return;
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
afterEach(() => { render(null, host); opened.splice(0).forEach((r) => r.close()); mocks.collab = undefined; vi.restoreAllMocks(); });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (scope: CollabScope) => {
  const c = fakeCollab(scope, net);
  mocks.collab = c.collab;
  await act(async () => { render(<App />, host); });
  await tick(40);
  return c;
};
const teammate = async (name = "Asha", role: CollabRole = "member") => {
  const c = fakeCollab(teamScope(role, { id: `usr_${name.toLowerCase()}`, name }), net);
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
