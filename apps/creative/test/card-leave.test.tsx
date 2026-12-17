// @vitest-environment happy-dom
// A card that leaves the board folds away where it stood, instead of blinking out; one that only moves lanes does not.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LEAVE_MAX, LEAVE_MS } from "../src/cardLeave";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const amy = { id: "amy", name: "Amy" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane = "ideas", who = amy): Row => ({ id, value: { t: "card", text, lane, by: who, at: 1 } });

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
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
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-motion-off");
  await act(() => render(null, root));
  root.remove();
});

async function open(rows: Row[]) {
  const room = fakeRoom(rows);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const gone = () => [...root.querySelectorAll<HTMLElement>(".card-gone")];
const cards = () => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].map(c => c.querySelector(".card-text")?.textContent);
const drop = (rows: Row[], id: string) => rows.splice(rows.findIndex(r => r.id === id), 1);

it("leaves a picture of a deleted card where it stood, out of reach, and clears it", async () => {
  const rows = [cardRow("a", "Hack week"), cardRow("b", "Book club"), cardRow("c", "Picnic")];
  const room = await open(rows);
  vi.useFakeTimers();
  drop(rows, "b");
  await act(() => room.change());
  expect(cards()).toEqual(["Hack week", "Picnic"]);
  const [pic] = gone();
  expect(gone()).toHaveLength(1);
  expect(pic.textContent).toContain("Book club");
  expect(pic.getAttribute("aria-hidden")).toBe("true");
  expect(pic.hasAttribute("inert")).toBe(true);
  expect(pic.hasAttribute("data-card")).toBe(false);
  expect(pic.hasAttribute("data-flip-key")).toBe(false);
  expect(pic.hasAttribute("tabindex")).toBe(false);
  expect(pic.querySelector("[id]")).toBeNull();
  expect(pic.querySelector(".card")?.hasAttribute("data-in")).toBe(true);
  expect(pic.classList.contains("card")).toBe(false);
  expect(root.querySelectorAll("ul > .card:not([data-card])")).toHaveLength(0);
  await act(() => { vi.advanceTimersByTime(LEAVE_MS); });
  expect(gone()).toHaveLength(0);
});

it("goes as soon as its fold ends", async () => {
  const rows = [cardRow("a", "Hack week"), cardRow("b", "Book club")];
  const room = await open(rows);
  drop(rows, "a");
  await act(() => room.change());
  const [pic] = gone();
  pic.dispatchEvent(new Event("animationend", { bubbles: true }));
  expect(gone()).toHaveLength(0);
});

it("does not fold a card that moved to another lane", async () => {
  const rows = [cardRow("a", "Hack week"), cardRow("b", "Book club")];
  const room = await open(rows);
  rows[1] = cardRow("b", "Book club", "maybe");
  await act(() => room.change());
  expect(gone()).toHaveLength(0);
});

it("lets cards go at once when many leave together or motion is reduced", async () => {
  const many = Array.from({ length: LEAVE_MAX + 1 }, (_, i) => cardRow(`c${i}`, `Card ${i}`));
  const rows = [cardRow("keep", "Keep"), ...many];
  const room = await open(rows);
  rows.splice(1);
  await act(() => room.change());
  expect(gone()).toHaveLength(0);

  rows.push(cardRow("z", "Zebra"));
  await act(() => room.change());
  document.documentElement.setAttribute("data-motion", "reduced");
  drop(rows, "z");
  await act(() => room.change());
  expect(gone()).toHaveLength(0);
});
