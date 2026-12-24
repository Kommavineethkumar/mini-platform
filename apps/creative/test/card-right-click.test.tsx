// @vitest-environment happy-dom
// A right click, or the context-menu key, opens the card's own menu where it was asked for.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ownMenu, Session } from "../src/Session";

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
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
];

function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open() {
  fx.room = fakeRoom(entries());
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text) as HTMLElement;
const more = (text: string) => card(text).querySelector<HTMLElement>(`button[aria-label="More for ${text}"]`) as HTMLElement;
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];


const right = async (el: Element, o: MouseEventInit = { clientX: 40, clientY: 60 }) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ...o });
  await act(() => { el.dispatchEvent(e); });
  return e;
};

it("opens the same menu as the card's More button", async () => {
  await open();
  await act(() => { more("Hack week").click(); });
  const rows = items().map((i) => i.textContent);
  expect(rows.length).toBeGreaterThan(3);
  await act(() => { more("Hack week").click(); });
  await vi.waitFor(() => expect(items()).toHaveLength(0));
  const e = await right(card("Hack week").querySelector(".card-text") as Element);
  expect(e.defaultPrevented).toBe(true);
  expect(items().map((i) => i.textContent)).toEqual(rows);
});

it("leaves a resting finger alone, which selects the card, but not the context-menu key after it", async () => {
  await open();
  const el = card("Customer day");
  await act(() => { el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })); });
  expect((await right(el)).defaultPrevented).toBe(false);
  expect(items()).toHaveLength(0);
  expect((await right(el, {})).defaultPrevented).toBe(true);
  expect(items().length).toBeGreaterThan(3);
});

it("keeps the browser's menu where a person writes, on a link and over marked words", () => {
  const el = document.createElement("div");
  el.innerHTML = '<p>words <a href="https://example.com">link</a></p><textarea></textarea>';
  const p = el.querySelector("p") as Element;
  expect(ownMenu(p, el, null)).toBe(true);
  expect(ownMenu(el.querySelector("a"), el, null)).toBe(false);
  expect(ownMenu(el.querySelector("textarea"), el, null)).toBe(false);
  expect(ownMenu(p, el, { isCollapsed: false, anchorNode: p.firstChild })).toBe(false);
  expect(ownMenu(p, el, { isCollapsed: false, anchorNode: document.body })).toBe(true);
  expect(ownMenu(document.body, el, null)).toBe(false);
});
