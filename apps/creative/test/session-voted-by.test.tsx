// @vitest-environment happy-dom
// Who voted, without hover: the card's More menu shows it as a line to read, and the vote button tells screen readers.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { votedBy } from "../src/model";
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
const vote = (card: string, id: string, name: string, at: number) => ({ id: `v:${card}:${id}`, value: { t: "vote", card, by: { id, name }, at } });
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
  vote("c1", "asha", "Asha", 3), vote("c1", "ben", "Ben", 4), vote("c1", "cy", "Cy", 5),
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

it("says who voted in short words: every name up to five, then two names and a count", () => {
  expect(votedBy([])).toBe("");
  expect(votedBy(["Asha"])).toBe("Voted by Asha");
  expect(votedBy(["Asha", "Ben"])).toBe("Voted by Asha and Ben");
  expect(votedBy(["Asha", "Ben", "Cy", "Dee", "Eve"])).toBe("Voted by Asha, Ben, Cy, Dee and Eve");
  expect(votedBy(["Asha", "Ben", "Cy", "Dee", "Eve", "Fay"])).toBe("Voted by Asha, Ben and 4 others");
  for (const n of [1, 3, 6]) expect(votedBy(Array.from({ length: n }, (_, i) => `P${i}`))).not.toContain("!");
});

it("shows who voted at the top of the card's menu, as a line to read and not a stop", async () => {
  await open();
  await act(() => { more("Hack week").click(); });
  const row = items()[0];
  expect(row?.textContent?.trim()).toBe("Voted by Asha, Ben and Cy");
  expect(row?.getAttribute("aria-disabled")).toBe("true");
  expect(row?.tagName).not.toBe("BUTTON");
  // The arrow keys skip it and land on the first action.
  const menu = document.body.querySelector<HTMLElement>("[role=menu]") as HTMLElement;
  await act(() => { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.textContent?.trim()).not.toContain("Voted by");
  // Pressing it does nothing and keeps the menu open.
  await act(() => { row?.click(); });
  expect(items()[0]?.textContent?.trim()).toBe("Voted by Asha, Ben and Cy");
});

it("adds nothing to the menu when nobody voted", async () => {
  await open();
  await act(() => { more("Customer day").click(); });
  expect(items().map(i => i.textContent?.trim())).toEqual(["Edit", "CopyCtrl+C", "SelectX", "Label", "Move to Shortlist", "Move to Decided", "Make an app from this", "Send to…", "Delete"]);
});

it("tells screen readers who voted on the vote button, and keeps the hover title", async () => {
  await open();
  const voted = card("Hack week").querySelector<HTMLElement>("button.vote") as HTMLElement;
  expect(voted.getAttribute("aria-description")).toBe("Voted by Asha, Ben and Cy");
  expect(voted.getAttribute("title")).toBe("Voted by Asha, Ben, Cy");
  const none = card("Customer day").querySelector<HTMLElement>("button.vote") as HTMLElement;
  expect(none.hasAttribute("aria-description")).toBe(false);
  expect(none.getAttribute("title")).toBe("Vote for this card");
});
