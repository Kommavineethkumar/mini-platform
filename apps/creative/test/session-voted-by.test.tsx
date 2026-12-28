// @vitest-environment happy-dom
// Who voted, without hover: the card's More menu shows it as a line to read, and the vote button tells screen readers.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { votedBy } from "../src/model";
import { HOLD_PICK_MS } from "../src/holdPick";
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
  const change = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (event: string, fn: () => void) => {
      if (event !== "change") return () => {};
      change.add(fn);
      return () => { change.delete(fn); };
    },
    replace(next: { id: string; value: unknown }[]) {
      list.splice(0, list.length, ...next);
      for (const fn of change) fn();
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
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

const names = () => [...document.body.querySelectorAll<HTMLElement>('[role="dialog"][aria-label="Who voted"] li')].map((l) => l.querySelector(".who-voted-name")?.textContent);

it("shows who voted at the top of the card's menu, and opens their names with their pictures", async () => {
  await open();
  await act(() => { more("Hack week").click(); });
  const row = items()[0];
  expect(row?.textContent?.trim()).toBe("Voted by Asha, Ben and Cy");
  await act(() => { row?.click(); });
  expect(items()).toHaveLength(0);
  expect(names()).toEqual(["Asha", "Ben", "Cy"]);
  // A long list scrolls, and has nothing else in it for the keyboard to scroll it with.
  expect(document.body.querySelector<HTMLElement>('[role="list"][aria-label="Who voted"]')?.tabIndex).toBe(0);
  const list = document.body.querySelector('[role="dialog"][aria-label="Who voted"]');
  expect(list?.querySelector(".who-voted-n")?.textContent).toBe("3 votes");
  expect([...(list?.querySelectorAll(".who-voted-face") ?? [])].map((f) => [f.textContent, f.getAttribute("aria-hidden")])).toEqual([["A", "true"], ["B", "true"], ["C", "true"]]);
});

it("opens the names when the vote button is held, and letting go is not a vote; a short press still votes", async () => {
  await open();
  const button = card("Hack week").querySelector<HTMLElement>("button.vote") as HTMLElement;
  const send = (type: string, at = 5) => act(() => { button.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: at, clientY: 5 })); });
  await send("pointerdown");
  await vi.waitFor(() => expect(names()).toEqual(["Asha", "Ben", "Cy"]));
  await send("pointerup");
  await act(() => { button.click(); });
  const room = fx.room as unknown as ReturnType<typeof fakeRoom>;
  expect(room.update).not.toHaveBeenCalled();
  await send("pointerdown");
  await send("pointerup");
  await act(async () => { button.click(); });
  expect(room.update).toHaveBeenCalledTimes(1);
});

it("adds nothing to the menu when nobody voted", async () => {
  await open();
  await act(() => { more("Customer day").click(); });
  expect(items().map(i => i.textContent?.trim())).toEqual(["Edit", "DetailsD", "CopyCtrl+C", "SelectX", "Label", "Move to Shortlist", "Move to Decided", "Make an app from this", "Send to…", "Delete"]);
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

it("closes a voter list when the visible names leave and does not reopen it when names reappear", async () => {
  await open();
  const room = fx.room as unknown as ReturnType<typeof fakeRoom>;
  await act(() => { more("Hack week").click(); });
  await act(() => { items()[0]?.click(); });
  expect(names()).toEqual(["Asha", "Ben", "Cy"]);
  await act(() => { room.replace(entries().slice(0, 2)); });
  expect(names()).toEqual([]);
  await act(() => { room.replace(entries()); });
  expect(names()).toEqual([]);
  await act(() => { more("Hack week").click(); });
  await act(() => { items()[0]?.click(); });
  expect(names()).toEqual(["Asha", "Ben", "Cy"]);
  expect(room.update).not.toHaveBeenCalled();
});

it("does not open a replacement visible list from a former hold; its release is still not a vote", async () => {
  await open();
  const room = fx.room as unknown as ReturnType<typeof fakeRoom>;
  const button = card("Hack week").querySelector<HTMLElement>("button.vote") as HTMLElement;
  const send = (type: string) => act(() => { button.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: 5, clientY: 5 })); });
  vi.useFakeTimers();
  try {
    await send("pointerdown");
    await act(() => { room.replace(entries().slice(0, 2)); });
    await act(() => { room.replace(entries()); });
    expect(card("Hack week").querySelector("button.vote")).toBe(button);
    await act(() => { vi.advanceTimersByTime(HOLD_PICK_MS); });
    expect(names()).toEqual([]);
    await send("pointerup");
    await act(() => { button.click(); });
    expect(room.update).not.toHaveBeenCalled();
    // A fresh current hold still opens the names and consumes its own release.
    await send("pointerdown");
    await act(() => { vi.advanceTimersByTime(HOLD_PICK_MS); });
    expect(names()).toEqual(["Asha", "Ben", "Cy"]);
    await send("pointerup");
    await act(() => { button.click(); });
    expect(room.update).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
