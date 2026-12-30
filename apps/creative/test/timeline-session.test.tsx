// @vitest-environment happy-dom
// The timeline inside a session: P, a card's days on the board and going back to it, what stays off it, and the recap and its copy.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";
import type { Entry, Item } from "../src/model";
import { ROUND_ID } from "../src/round";
import { Session } from "../src/Session";
import { whenId } from "../src/timelineItems";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, copied: "" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
  get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
}, liveSession: () => ({
  snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Mia", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
  subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
}) }));

const me = { id: "me", name: "Mia" }, ben = { id: "ben", name: "Ben" };
const card = (id: string, text: string, o: object = {}): Entry<Item> => ({ id, value: { t: "card", text, lane: "actions", by: ben, at: Date.now() - 1000, ...o } as Item });
const when = (id: string, end: string | null): Entry<Item> => ({ id: whenId(id), value: { t: "when", card: id, start: "2027-01-04", end, who: ben, by: ben, at: 5 } });
let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div")); fx.copied = ""; fx.settings = {};
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied = t; } } });
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });
const flush = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(entries: Entry<Item>[], readOnly = false) {
  const s = sharedRoom(entries);
  fx.room = s.as(me, readOnly);
  await act(() => render(<Session opening={{ session: "s1", title: "Weekly sync", kind: "meeting" }} onBack={() => {}} />, root));
  await flush();
  return s;
}
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => { const n = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(); return typeof name === "string" ? n === name : name.test(n); });
const press = async (el: HTMLElement | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const p = async (at: Element = document.body) => { await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true })); }); await flush(); };

it("opens with P in place of the lanes, and P goes back", async () => {
  await open([card("c1", "Print the signs"), when("c1", "2027-01-08")]);
  await p();
  expect(root.querySelector(".tl-view")).toBeTruthy();
  expect(root.querySelector(".work")?.classList.contains("on-timeline")).toBe(true);
  await p();
  expect(root.querySelector(".tl-view")).toBeNull();
});

it("says a card's days on the board, opens the timeline at it, and goes back to that card", async () => {
  await open([card("c1", "Print the signs"), when("c1", "2027-01-08")]);
  const chip = root.querySelector<HTMLElement>("li.card .card-when");
  expect(chip?.textContent).toBe("Jan 4 to Jan 8");
  await press(chip);
  expect((document.activeElement as HTMLElement).dataset.when).toBe("c1");
  await press(button("Show in the lanes: Print the signs"));
  expect(root.querySelector(".tl-view")).toBeNull();
  expect((document.activeElement as HTMLElement).dataset.card).toBe("c1");
});

it("keeps a card that is face down off the timeline and out of its counts", async () => {
  const now = Date.now();
  fx.settings = { labsRound: true };
  await open([card("c1", "SECRET", { at: now - 1000 }), when("c1", "2027-01-08"), card("c2", "Mine", { by: me, at: now - 900 }), when("c2", "2027-01-09"),
    { id: ROUND_ID, value: { t: "round", starts: now - 60_000, ends: now + 600_000, by: ben, at: now - 60_000 } as Item }]);
  await p();
  const text = root.querySelector(".tl-view")?.textContent ?? "";
  expect(text).toContain("Mine");
  expect(text).not.toContain("SECRET");
  expect(text).toContain("1 card");
});

it("stands in the recap once somebody used it, and in the copied summary, for people who can only look too", async () => {
  await open([card("c1", "Print the signs"), when("c1", "2027-01-08"), card("c2", "Order paint")], true);
  await press(root.querySelector<HTMLElement>(".recap-toggle"));
  expect(root.querySelector(".tl-recap")?.textContent).toContain("Jan 4 to Jan 8");
  await press(button("Copy summary"));
  expect(fx.copied).toContain("## Timeline\n\n- Jan 4 to Jan 8: Print the signs (Ben)");
  await press(button("Open the timeline"));
  expect(root.querySelector(".tl-view")).toBeTruthy();
  expect(button("Choose cards")).toBeUndefined();
});

it("is one press away in What next, and offers a start", async () => {
  await open([card("c1", "Print the signs")]);
  await press(root.querySelector<HTMLElement>(".recap-toggle"));
  expect(root.querySelector(".tl-recap")).toBeNull();
  await press(button(/^What next/));
  await press(button("Plan on a timeline"));
  expect(root.querySelector(".tl-none")).toBeTruthy();
  expect(button("Choose cards")).toBeTruthy();
});

it("leaves P to pointing at a card while Everyone's pointers (Labs) is on, stays in More, and P still goes back from it", async () => {
  fx.settings = { labsPointers: true };
  await open([card("c1", "Print the signs"), when("c1", "2027-01-08")]);
  await p(root.querySelector("li.card") as Element);
  expect(root.querySelector(".tl-view")).toBeNull();
  await press(button("More"));
  const row = button("Timeline");
  expect(row?.textContent).toBe("Timeline");
  await press(row);
  expect(root.querySelector(".tl-view")).toBeTruthy();
  await p();
  expect(root.querySelector(".tl-view")).toBeNull();
});
