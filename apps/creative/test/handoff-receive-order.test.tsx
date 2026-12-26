// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(),
  openView: vi.fn(),
  kv: new Map<string, unknown>(),
  writes: vi.fn(),
  read: null as null | ((k: string) => unknown),
  params: null as null | ((p: unknown) => unknown),
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    settings: {}, on: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }],
    kv: {
      get: async (k: string) => fx.read ? fx.read(k) : fx.kv.get(k),
      set: async (k: string, value: unknown) => { fx.writes(k, value); fx.kv.set(k, value); },
    },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { HANDOFF_SEEN_KEY as seen } from "../src/handoff";

const by = { id: "me", name: "Rico" };
function room(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(),
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    update: vi.fn(async (id: string, value: unknown) => {
      entries = [...entries.filter(e => e.id !== id), { id, value }];
      for (const fn of listeners) fn();
    }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.kv.clear(); fx.writes.mockReset(); fx.openView.mockReset(); fx.read = null;
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const first = () => arrival("firstdraft1", "Review: First fixture draft", "fixture-app-a");
const latest = () => arrival("nextdraft22", "Review: Next fixture draft", "fixture-app-b");
const replay = () => arrival("seendraft33", "Review: Already seen fixture draft", "fixture-app-seen");
function arrival(id: string, title: string, project: string) {
  return { handoff: { v: 1, id, at: Date.now(), from: "builder", title, kind: "review", cards: [], back: { project } } };
}
const direct = { session: "s-card", title: "Current session", kind: "brainstorm" };
const offer = () => document.body.querySelector<HTMLElement>(".creative-offer");
const session = () => root.querySelector("main.session");
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
async function mount() {
  const index = room([{ id: direct.session, value: { title: direct.title, kind: direct.kind, by, at: 1 } }]);
  const current = room([{ id: "c1", value: { t: "card", text: "Current fixture card", lane: "ideas", by, at: 1 } }]);
  fx.rooms.set("sessions", index); fx.rooms.set("s.s-card", current); fx.rooms.set("*", room([]));
  await act(() => render(<App />, root));
  await flush();
  return { index, current };
}
async function route(p: unknown) { await act(async () => { await fx.params?.(p); }); await flush(); }
async function hold(p: unknown) {
  let release!: (saved: unknown) => void;
  const pending = new Promise(resolve => { release = resolve; });
  fx.read = k => k === seen ? pending : fx.kv.get(k);
  let result: unknown;
  await act(() => { result = fx.params?.(p); });
  expect(offer()).toBeNull();
  fx.read = null;
  return async (saved: unknown = []) => { await act(async () => { release(saved); await result; }); await flush(); };
}
async function press(label: string) {
  const button = [...(offer()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(b => b.textContent?.trim() === label);
  if (!button) throw new Error(`Missing ${label}`);
  await act(() => button.click());
  await flush();
}

it("keeps the newer displayed review, its title edit and its exact backlink after an older read returns", async () => {
  const { index, current } = await mount();
  const oldRead = await hold(first());
  await route(latest());
  expect(offer()?.textContent).toContain("From Builder: Review: Next fixture draft");
  const title = offer()?.querySelector("input");
  if (!title) throw new Error("Missing review title");
  await act(() => {
    title.value = "Next fixture edited title";
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await oldRead();
  expect(index.update).not.toHaveBeenCalled();
  expect(current.update).not.toHaveBeenCalled();
  expect(offer()?.textContent).toContain("From Builder: Review: Next fixture draft");
  expect(offer()?.querySelector("input")).toBe(title);
  expect(title.value).toBe("Next fixture edited title");
  expect(fx.writes.mock.calls).toEqual([[seen, ["nextdraft22"]]]);
  await press("Open in Builder");
  expect(fx.openView.mock.calls).toEqual([[{ app: "dev.mini.builder", view: "main", params: { project: "fixture-app-b" } }]]);
  await press("Start session");
  expect(index.update).toHaveBeenCalledOnce();
  expect(index.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: "Next fixture edited title", kind: "review" }));
  expect(fx.writes.mock.calls).toEqual([[seen, ["nextdraft22"]]]);
});

it("does not count a later already-seen or duplicate handoff as a newer offer", async () => {
  await mount();
  fx.kv.set(seen, ["seendraft33"]);
  const oldRead = await hold(first());
  await route(replay());
  await route(first());
  expect(offer()).toBeNull();
  expect(fx.writes).not.toHaveBeenCalled();
  await oldRead(["seendraft33"]);
  expect(offer()?.textContent).toContain("From Builder: Review: First fixture draft");
  expect(fx.writes.mock.calls).toEqual([[seen, ["seendraft33", "firstdraft1"]]]);
});

it("keeps an explicitly opened session when an older review read finishes", async () => {
  const { index, current } = await mount();
  const oldRead = await hold(first());
  await route(direct);
  const opened = session();
  expect(opened?.textContent).toContain("Current fixture card");
  await oldRead();
  expect(offer()).toBeNull();
  expect(session()).toBe(opened);
  expect(index.update).not.toHaveBeenCalled();
  expect(current.update).not.toHaveBeenCalled();
  expect(fx.openView).not.toHaveBeenCalled();
  expect(fx.writes).not.toHaveBeenCalled();
});

it("still dismisses a current review to its original session and offers it only once", async () => {
  const { index, current } = await mount();
  await route(direct);
  await route(latest());
  expect(offer()?.textContent).toContain("From Builder: Review: Next fixture draft");
  await press("Cancel");
  expect(offer()).toBeNull();
  expect(session()?.textContent).toContain("Current fixture card");
  await route(latest());
  expect(offer()).toBeNull();
  expect(fx.writes.mock.calls).toEqual([[seen, ["nextdraft22"]]]);
  expect(index.update).not.toHaveBeenCalled();
  expect(current.update).not.toHaveBeenCalled();
});
