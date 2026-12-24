// @vitest-environment happy-dom
// A session to begin, from the launcher's "New" rows (handoff.ts readBegin): the list's form is filled in and waits. Nothing is
// started, and nothing is said to anyone, before the person presses Open session.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type How = { id?: string; initial?: boolean; resume?: boolean; redelivered?: boolean };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), params: null as null | ((p: unknown, h?: How) => unknown), openView: vi.fn(), request: vi.fn(async () => []), send: vi.fn(), kvSet: vi.fn(),
  opening: null as Promise<void> | null, on: new Map<string, (d: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {},
      room: async (name: string) => { await fx.opening; return fx.rooms.get(name) ?? fx.rooms.get("*"); },
    },
    onViewParams: (fn: (p: unknown, h?: How) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    sidebar: { set: async () => {}, on: (n: string, fn: (d: unknown) => unknown) => { fx.on.set(n, fn); return () => {}; } },
    activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: fx.request, intents: { send: fx.send },
    kv: { get: async () => undefined, set: async (...a: unknown[]) => { fx.kvSet(...a); } },
    ui: { setTitle: () => {}, openView: fx.openView },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { readBegin } from "../src/handoff";
import { KIND_KEY } from "../src/Home";
import { onDevice } from "../src/kept";

const by = { id: "me", name: "Rico" };
function room(initial: { id: string; value: unknown }[], readOnly = false) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly, capabilities: { canArrange: true, canRead: true, canWrite: !readOnly },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), remove: vi.fn(async () => {}),
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter(e => e.id !== id), { id, value }]; for (const fn of listeners) fn(); }),
  };
}
const listed = { id: "s1", value: { title: "Offsite", kind: "meeting", by, at: 1 } };
let root: HTMLDivElement;
const flush = async () => { await act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); }); };
beforeEach(() => {
  localStorage.clear(); fx.rooms.clear(); fx.on.clear(); fx.opening = null; vi.clearAllMocks();
  fx.rooms.set("*", room([]));
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const n of document.body.querySelectorAll(".slide-out, .mini-dialog")) n.remove(); });

async function mount(entries = [listed], readOnly = false) {
  const sessions = room(entries, readOnly);
  fx.rooms.set("sessions", sessions);
  await act(() => render(<App />, root));
  await flush();
  return sessions;
}
const route = async (p: unknown, how?: How) => { await act(async () => { await fx.params?.(p, how); }); await flush(); };
const title = () => root.querySelector("form.new input") as HTMLInputElement;
const kind = () => root.querySelector<HTMLElement>('form.new [aria-checked="true"]')?.dataset.kind;
const inSession = () => !!root.querySelector("main.session");
const type = (v: string) => act(() => { title().value = v; title().dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async () => { await act(async () => { root.querySelector("form.new")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
const brainstorm = { begin: { title: "Pricing ideas", kind: "brainstorm" } };

describe("readBegin", () => {
  it("takes a title on one line, cut to its length, and one of the four kinds", () => {
    expect(readBegin(brainstorm)).toEqual({ title: "Pricing ideas", kind: "brainstorm" });
    expect(readBegin({ begin: { title: "  Week\n52  " } })).toEqual({ title: "Week 52" });
    expect(readBegin({ begin: { title: "x".repeat(500) } })?.title).toHaveLength(120);
    expect(readBegin({ begin: { kind: "review" } })).toEqual({ title: "", kind: "review" });
    expect(readBegin({ begin: { title: "A", kind: "party", session: "s1", cards: ["x"] } })).toEqual({ title: "A" });
  });
  it("is nothing for anything else", () => {
    for (const p of [null, undefined, "x", {}, { begin: null }, { begin: "x" }, { begin: [] }, { begin: {} }, { begin: { title: 7, kind: "party" } }, { begin: { title: "  " } }]) expect(readBegin(p)).toBeNull();
  });
});

describe("a session to begin", () => {
  it("fills in the form with the cursor after the title, and creates nothing", async () => {
    const s = await mount();
    vi.clearAllMocks();
    await route({ begin: { title: "Checkout", kind: "build" } }, { initial: true });
    expect([title().value, kind(), inSession()]).toEqual(["Checkout", "build", false]);
    expect(document.activeElement).toBe(title());
    expect([title().selectionStart, title().selectionEnd]).toEqual([8, 8]);
    for (const f of [s.update, s.patch, s.batch, s.remove, s.setPresence, fx.openView, fx.request, fx.send, fx.kvSet]) expect(f).not.toHaveBeenCalled();
    expect(s.entries()).toEqual([listed]);
  });

  it("is started by the person's press, with what the form says", async () => {
    const s = await mount();
    await route(brainstorm);
    await submit();
    expect(s.update).toHaveBeenCalledTimes(1);
    expect(s.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: "Pricing ideas", kind: "brainstorm" }));
    expect(inSession()).toBe(true);
    // Back on the list the form is empty: what was asked for is used up.
    await act(async () => { root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click(); });
    await flush();
    expect(title().value).toBe("");
  });

  it("does nothing when a layout comes back, and the same hand-off fills the form once", async () => {
    const s = await mount();
    await route(brainstorm, { initial: true, resume: true });
    expect(title().value).toBe("");
    await route(brainstorm, { id: "h1" });
    await type("Mine");
    await route(brainstorm, { id: "h1", redelivered: true });
    expect(title().value).toBe("Mine");
    // A new press is a new ask, though it says the same.
    await route(brainstorm, { id: "h2" });
    expect(title().value).toBe("Pricing ideas");
    expect(s.update).not.toHaveBeenCalled();
  });

  it("goes to the list when a session is open, as the sidebar's New session does", async () => {
    const s = await mount();
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-session="s1"] .session-open')?.click(); });
    await flush();
    expect(inSession()).toBe(true);
    await route(brainstorm);
    expect([inSession(), title().value, document.activeElement === title()]).toEqual([false, "Pricing ideas", true]);
    expect(s.update).not.toHaveBeenCalled();
  });

  it("waits for the list, and is let go of when the person goes to a session first", async () => {
    let arrive = () => {};
    fx.opening = new Promise((r) => { arrive = r; });
    const s = await mount();
    await route(brainstorm);
    expect(title()).toBeNull();
    await act(async () => { arrive(); });
    await flush();
    expect([title().value, kind()]).toEqual(["Pricing ideas", "brainstorm"]);
    expect(s.update).not.toHaveBeenCalled();
    await act(() => render(null, root));
    fx.opening = new Promise((r) => { arrive = r; });
    await mount();
    await route(brainstorm);
    fx.on.get("activate")?.({ id: "s1" });
    await act(async () => { arrive(); });
    await flush();
    expect(inSession()).toBe(true);
    await act(async () => { root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click(); });
    await flush();
    expect(title().value).toBe("");
    expect(s.update).not.toHaveBeenCalled();
  });

  it("is harmless where the list can only be read", async () => {
    const s = await mount([listed], true);
    await route(brainstorm);
    expect([title(), root.querySelector('[role="alert"]'), s.update.mock.calls]).toEqual([null, null, []]);
  });

  it("goes by the title's words without a kind, also after a kind chosen for other words", async () => {
    await mount();
    await route({ begin: { title: "Retro Week 52" } });
    expect(kind()).toBe("review");
    await act(() => { root.querySelector<HTMLButtonElement>('form.new [data-kind="build"]')?.click(); });
    await route({ begin: { title: "Weekly sync" } });
    expect(kind()).toBe("meeting");
  });

  it("keeps a given kind for this title alone, and does not remember it", async () => {
    localStorage.setItem(KIND_KEY, "meeting");
    await mount();
    await route({ begin: { title: "Pricing", kind: "build" } });
    await type("Retro of pricing");
    expect(kind()).toBe("build");
    expect(localStorage.getItem(KIND_KEY)).toBe("meeting");
    await type("");
    expect(kind()).toBe("meeting");
  });

  it("shows a kind that came without a name, on an empty list too, and keeps what was typed", async () => {
    await mount([]);
    await route({ begin: { kind: "review" } });
    expect([title().value, kind(), title().placeholder.startsWith("Review")]).toEqual(["", "review", true]);
    await type("Checkout");
    await route({ begin: { kind: "build" } });
    expect([title().value, kind()]).toEqual(["Checkout", "build"]);
  });

  it("ignores what it cannot read, calmly", async () => {
    await mount();
    for (const p of [{ begin: "x" }, { begin: {} }, { begin: { title: 7, kind: "party" } }]) await route(p);
    expect([title().value, root.querySelector('[role="alert"]')]).toEqual(["", null]);
  });

  it("leaves params that name a session to that", async () => {
    await mount();
    await route({ session: "s1", title: "Offsite", kind: "meeting", ...brainstorm });
    expect(inSession()).toBe(true);
  });
});

it("keeps the kind it was given when what this device remembers comes in late", async () => {
  const heard = vi.spyOn(onDevice, "onArrive");
  await mount();
  await route({ begin: { title: "Pricing", kind: "build" } });
  localStorage.setItem(KIND_KEY, "review");
  await act(() => { for (const [fn] of heard.mock.calls) fn(); });
  expect(kind()).toBe("build");
  heard.mockRestore();
});
