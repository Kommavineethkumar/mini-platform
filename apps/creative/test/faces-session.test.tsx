// @vitest-environment happy-dom
// Faces (Labs) in a session: the session says the lab is on, the people row greets, and each card carries its writer's
// colour: the one they have here, a steady one of their own when they are not here, and none on your own cards.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  settings: {} as Record<string, unknown>,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
  peers: [] as unknown[],
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const amy = { id: "amy", name: "Amy" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => fx.peers,
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.settings = { labsFaces: true };
  fx.peers = [{ id: "amy", name: "Amy", role: "member", hue: 3, session: "s-amy" }];
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

async function open(entries: Row[]) {
  fx.room = fakeRoom(entries);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text);
const zoe = { id: "zoe", name: "Zoe" };

it("marks the session, and gives each card its writer's colour", async () => {
  await open([
    cardRow("a", "Mine"),
    { id: "b", value: { t: "card", text: "Amy's", lane: "ideas", by: amy, at: 2 } },
    { id: "c", value: { t: "card", text: "Zoe's", lane: "ideas", by: zoe, at: 3 } },
  ]);
  expect(root.querySelector("main.creative-app")?.hasAttribute("data-faces")).toBe(true);
  expect(root.querySelector(".faces-row .peer-chip[data-peer-hue=\"3\"]")).not.toBeNull();
  expect(card("Mine")?.hasAttribute("data-by-hue")).toBe(false);
  expect(card("Amy's")?.getAttribute("data-by-hue")).toBe("3");
  expect(card("Zoe's")?.getAttribute("data-by-hue")).toMatch(/^[0-7]$/);
});

it("leaves the session unmarked with the lab off", async () => {
  fx.settings = {};
  await open([{ id: "b", value: { t: "card", text: "Amy's", lane: "ideas", by: amy, at: 2 } }]);
  expect(root.querySelector("main.creative-app")?.hasAttribute("data-faces")).toBe(false);
  expect(root.querySelector(".faces-row")).toBeNull();
});
