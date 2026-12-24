// @vitest-environment happy-dom
// Creative in Mini's frame, where `localStorage` throws: what it remembers on this device is there after it was closed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { onDevice } from "../src/kept";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), scope: undefined as unknown, onScope: new Set<(s: unknown) => void>(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, shown: new Set<(v: boolean) => void>(), gate: Promise.resolve() as Promise<void> }));
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  collab: {
    scope: () => fx.scope,
    onScope: (fn: (s: unknown) => void) => { fx.onScope.add(fn); return () => { fx.onScope.delete(fn); }; },
    room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
  },
  kv: {
    get: async (k: string) => fx.kv.get(k),
    set: async (k: string, v: unknown) => { fx.kv.set(k, v); },
    delete: async (k: string) => { fx.kv.delete(k); },
    list: async (p: string) => { await fx.gate; return [...fx.kv.keys()].filter((k) => k.startsWith(p)); },
  },
  onViewParams: () => () => {},
  activeInterval: () => () => {},
  get settings() { return fx.settings; },
  on: (type: string, fn: (v: boolean) => void) => { if (type === "visibility") fx.shown.add(fn); return () => { fx.shown.delete(fn); }; },
  ui: { setTitle: () => {} },
} }));

const rico = { id: "me", name: "Rico" }, amy = { id: "amy", name: "Amy" };
const team = (self: { id: string; name: string }) => ({ kind: "workspace", key: "w:a/o/ws", workspaceId: "ws", label: { workspace: "Studio" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self });
const card = (id: string, text: string, by = rico, at = 1) => ({ id, value: { t: "card", text, lane: "ideas", by, at } });
function fakeRoom(entries: { id: string; value: unknown }[]) {
  return {
    scope: fx.scope, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
let root: HTMLDivElement;
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const openCreative = async () => { await act(async () => { render(<App />, root); }); await settle(); };
/** Closing the frame: nothing of the page is left but what was stored. */
const closeCreative = async () => { await act(async () => { render(null, root); }); await settle(); onDevice.close(); };
const enter = async (id: string) => { await act(async () => { root.querySelector<HTMLButtonElement>(`.session-row[data-session="${id}"] .session-open`)?.click(); }); await settle(); };
const kind = () => root.querySelector('.kind-seg [aria-checked="true"]')?.getAttribute("data-kind");
const line = () => root.querySelector(".catch-up")?.textContent ?? "";
const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new DOMException("The document is sandboxed", "SecurityError"); } });
  fx.scope = team(rico); fx.onScope.clear(); fx.kv.clear(); fx.settings = {}; fx.shown.clear(); fx.gate = Promise.resolve();
  fx.rooms.set("sessions", fakeRoom([{ id: "x1", value: { title: "Offsite", kind: "brainstorm", by: rico, at: 1 } }]));
  fx.rooms.set("*", fakeRoom([card("c1", "Hack week")]));
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await closeCreative(); root.remove(); vi.restoreAllMocks();
  for (const n of document.body.querySelectorAll(".slide-out")) n.remove();
  if (real) Object.defineProperty(globalThis, "localStorage", real);
});

describe("in a frame without storage of its own", () => {
  it("remembers the kind of the last new session, for each person", async () => {
    await openCreative();
    expect(kind()).toBe("brainstorm");
    await act(async () => { root.querySelector<HTMLButtonElement>('.kind-seg [data-kind="review"]')?.click(); });
    await closeCreative();
    await openCreative();
    expect(kind()).toBe("review");
    await closeCreative();
    fx.scope = team(amy);
    await openCreative();
    expect(kind()).toBe("brainstorm");
  });

  it("lets go of what a session came to once it has left the list, also while Creative was closed", async () => {
    const key = (s: string) => `creative.kept.v1:["me"]:creative.cameTo.w:a/o/ws.${s}`;
    for (const s of ["x1", "gone"]) fx.kv.set(key(s), { v: '{"line":"1 decided"}', at: 1 });
    // A session that cannot be read keeps what it had.
    fx.rooms.set("*", { ...fakeRoom([]), status: "closed" });
    await openCreative();
    expect([fx.kv.has(key("x1")), fx.kv.has(key("gone"))]).toEqual([true, false]);
  });

  it("a kind chosen before the reading came back is not changed by it", async () => {
    fx.kv.set('creative.kept.v1:["me"]:mini.creative.newKind', { v: "review", at: 1 });
    let arrive = () => {};
    fx.gate = new Promise((r) => { arrive = r; });
    await openCreative();
    await act(async () => { root.querySelector<HTMLButtonElement>('.kind-seg [data-kind="meeting"]')?.click(); });
    arrive();
    await settle();
    expect(kind()).toBe("meeting");
    await vi.waitFor(() => expect(fx.kv.get('creative.kept.v1:["me"]:mini.creative.newKind')).toMatchObject({ v: "meeting" }));
  });

  it("a kind that comes in late shows on the list that is already open", async () => {
    fx.kv.set('creative.kept.v1:["me"]:mini.creative.newKind', { v: "review", at: 1 });
    let arrive = () => {};
    fx.gate = new Promise((r) => { arrive = r; });
    await openCreative();
    expect(kind()).toBe("brainstorm");
    arrive();
    await settle();
    expect(kind()).toBe("review");
  });

  it("Catch up says once what came in since you left, and nothing on the first visit or when nothing did", async () => {
    fx.settings = { labsCatchUp: true };
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await openCreative();
    await enter("x1");
    expect(line()).toBe("");
    now = 2000;
    await closeCreative();
    fx.rooms.set("*", fakeRoom([card("c1", "Hack week"), card("c2", "Customer day", amy, 3000)]));
    now = 4000;
    await openCreative();
    await enter("x1");
    expect(line()).toContain("Since you were here: 1 new card, from Amy.");
    await closeCreative();
    await openCreative();
    await enter("x1");
    expect(line()).toBe("");
  });

  it("does not count what came in while Creative was out of sight as seen", async () => {
    fx.settings = { labsCatchUp: true };
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await openCreative();
    await enter("x1");
    // Another app is in front from 2000 on; Mini is closed at 5000 without coming back.
    now = 2000;
    await act(async () => { for (const f of [...fx.shown]) f(false); });
    now = 5000;
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    await closeCreative();
    fx.rooms.set("*", fakeRoom([card("c1", "Hack week"), card("c2", "Customer day", amy, 3000)]));
    await openCreative();
    await enter("x1");
    expect(line()).toContain("1 new card, from Amy");
  });
});
