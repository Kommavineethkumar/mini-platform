// @vitest-environment happy-dom
// A link to one card of a session (a task made from it, opened from Board): the card is brought into sight and lit once, also in
// a session that is on the screen already, and a card that is gone is said in one calm line.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(),
  openView: vi.fn(),
  kv: new Map<string, unknown>(),
  writes: vi.fn(),
  params: null as null | ((p: unknown, h?: { resume: boolean }) => unknown),
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown, h?: { resume: boolean }) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    settings: {}, on: () => () => {},
    request: async () => [{ id: "dev.mini.builder", enabled: true }],
    kv: {
      get: async (k: string) => fx.kv.get(k),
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
import { CARD_GONE, cardAsked } from "../src/landing";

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
  fx.rooms.clear(); fx.kv.clear(); fx.writes.mockReset(); fx.openView.mockReset();
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const LIST = { id: "s-retro", value: { title: "Retro", kind: "review", by, at: 1 } };
const card = (id: string, text: string, lane = "good") => ({ id, value: { t: "card", text, lane, by, at: 1 } });
const link = (id?: string) => ({ session: "s-retro", title: "An old title", kind: "review", ...(id ? { card: id } : {}) });
const session = () => root.querySelector("main.session");
const lit = () => root.querySelector(".catch-pulse")?.closest("[data-card]")?.getAttribute("data-card") ?? null;
const sight = vi.fn();
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const route = async (p: unknown, h?: { resume: boolean }) => { await act(async () => { await fx.params?.(p, h); }); await flush(); };
async function mount(cards = [card("c1", "Ship it"), card("c2", "Slow reviews"), card("l:n0123456789abcdef", "Book the room")]) {
  const index = room([LIST]);
  fx.rooms.set("sessions", index); fx.rooms.set("s.s-retro", room(cards)); fx.rooms.set("*", room([]));
  await act(() => render(<App />, root));
  await flush();
  return index;
}
beforeEach(() => { sight.mockReset(); Element.prototype.scrollIntoView = function (this: Element) { sight(this.getAttribute("data-card")); }; });

it("opens the session at the card, with the keyboard on it, and keeps the title the list has", async () => {
  const index = await mount();
  await route(link("c2"));
  expect(session()?.textContent).toContain("Retro");
  expect([lit(), sight.mock.calls, document.activeElement?.getAttribute("data-card")]).toEqual(["c2", [["c2"]], "c2"]);
  expect(session()?.textContent).not.toContain(CARD_GONE);
  // The card is not part of what the list knows of a session.
  expect(index.update).not.toHaveBeenCalled();
});

it("shows it in a session that is open already, each time a link is pressed", async () => {
  await mount();
  await route(link());
  const same = session();
  expect(lit()).toBeNull();
  for (const id of ["l:n0123456789abcdef", "c1", "c1"]) {
    sight.mockReset();
    await route(link(id));
    expect([lit(), sight.mock.calls]).toEqual([id, [[id]]]);
  }
  expect(session()).toBe(same);
});

it("says that a card is gone in one line that can be put away", async () => {
  await mount();
  await route(link("c9"));
  const line = root.querySelector(".creative-notice");
  expect(line?.textContent).toContain(CARD_GONE);
  expect([lit(), sight.mock.calls, root.querySelector('[role="alert"]')]).toEqual([null, [], null]);
  await act(async () => { line?.querySelector("button")?.click(); });
  await flush();
  expect(root.textContent).not.toContain(CARD_GONE);
});

it("opens only the session when a layout comes back, or when the card is no card's id", async () => {
  await mount();
  await route(link("c1"), { resume: true });
  expect(session()).toBeTruthy();
  await route(link("v:c1:me"));
  expect([lit(), sight.mock.calls, root.textContent?.includes(CARD_GONE)]).toEqual([null, [], false]);
  // Nor is it shown again when the session is opened from the list afterwards.
  await route(link("c1"));
  await act(async () => { root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click(); });
  await flush();
  sight.mockReset();
  await route(link());
  expect(sight).not.toHaveBeenCalled();
});

it("reads only what can be a card's id", () => {
  for (const id of ["c1", "0f8fad5b-d9cb-469f-a165-70867728950e", "l:n0123456789abcdef"]) expect(cardAsked({ card: id })).toBe(id);
  for (const bad of [undefined, null, 4, "", "rules:x", "v:c1:me", "a:c1:me", "../c1", "x".repeat(81)]) expect(cardAsked({ card: bad })).toBeNull();
  expect([cardAsked(null), cardAsked("c1"), cardAsked({})]).toEqual([null, null, null]);
});
