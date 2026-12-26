// @vitest-environment happy-dom
// Sizing the work on the board: two people choose on their own and see it together, the kept size stays on the card and in its lane, one
// person alone goes through the cards by keyboard, and someone who can only look follows along.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Card, Entry, Item, Person } from "../src/model";
import { newSizing, pickId, sizeId, SIZING_ID, type Sizing } from "../src/sizes";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u_ben", name: "Ben", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: () => {},
  }),
}));
const { Session } = await import("../src/Session");

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ANA, at: 10, ...o } });
const round = (...cards: string[]): Entry<Item> => ({ id: SIZING_ID, value: newSizing("points", cards, ANA, 100) });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(room: ReturnType<typeof sharedRoom>, o: { readOnly?: boolean; with?: { id: string; name: string; role?: string }[] } = {}) {
  const peers = (o.with ?? []).map((p) => ({ role: "member", hue: 2, ...p }));
  fx.room = Object.assign(room.as(BEN, o.readOnly), { presence: () => peers, freshPresence: () => peers });
  await act(async () => { render(<Session opening={{ session: "x1", title: "Plan", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle(20);
}
const must = <T,>(x: T | null | undefined, what: string): T => { if (x === null || x === undefined) throw new Error(`Missing ${what}`); return x; };
const stage = () => must(root.querySelector<HTMLElement>(".size-stage"), "the table");
const button = (words: string, within: ParentNode = document) => must([...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.textContent ?? "").trim() === words || b.getAttribute("aria-label") === words), words);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
const tile = (label: string) => must([...stage().querySelectorAll<HTMLButtonElement>(".size-tile")].find((b) => b.getAttribute("aria-label")?.startsWith(label)), `tile ${label}`);
const key = async (el: HTMLElement, k: string) => { await act(async () => { el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const now = (room: ReturnType<typeof sharedRoom>) => room.value(SIZING_ID) as Sizing | undefined;
const chooses = async (room: ReturnType<typeof sharedRoom>, who: Person, pick: string) => {
  await act(async () => { await room.as(who).update(pickId(who.id), { t: "sizepick", turn: now(room)?.turn ?? 0, pick, by: who, at: 200 }); });
  await settle();
};
const seats = () => [...stage().querySelectorAll(".size-seat > .sr-only")].map((x) => x.textContent);

it("starts from the session's menu with the cards that have no size yet", async () => {
  const room = sharedRoom([card("a"), card("b", { lane: "decided" }), card("c"), { id: sizeId("c"), value: { t: "size", card: "c", scale: "days", size: "2", people: 1, by: ANA, at: 5 } }]);
  await open(room);
  expect(root.querySelector(".size-stage")).toBeNull();
  await press(button("More"));
  let row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Size the work"));
  if (!row) { await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith("More")), "More")); row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Size the work")); }
  await press(must(row, "Size the work"));
  const box = must(document.querySelector<HTMLElement>(".size-setup"), "the window");
  expect([...box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((x) => x.checked)).toEqual([true, false, true]);
  expect(must(box.querySelector('.size-scale[aria-checked="true"]'), "scale").textContent).toContain("Days");
  await press(must([...box.querySelectorAll<HTMLElement>(".size-scale")].find((x) => x.textContent?.includes("Points")), "Points"));
  await press(button("Size 2 cards", box));
  expect(now(room)).toMatchObject({ scale: "points", cards: ["a", "b"], on: "a", shown: false, by: BEN });
  expect(stage().textContent).toContain("Card 1 of 2");
  expect(root.querySelector('[data-card="a"] .size-now')?.textContent).toBe("Being sized");
  expect(root.querySelector(".size-now")?.parentElement?.classList.contains("card")).toBe(true);
});

it("keeps each choice to itself until all are shown, names who differs, and keeps the agreed size", async () => {
  const room = sharedRoom([card("a"), card("b"), round("a", "b")]);
  await open(room, { with: [ANA] });
  expect(seats()).toEqual(["You: still choosing", "Ana: still choosing"]);
  expect((button("Show the sizes", stage()) as HTMLButtonElement).disabled).toBe(true);
  await chooses(room, ANA, "13");
  expect(seats()).toEqual(["You: still choosing", "Ana: chosen"]);
  expect(stage().querySelector(".size-seats")?.innerHTML).not.toContain("13");
  await press(tile("3 points"));
  expect(room.value(pickId(BEN.id))).toMatchObject({ pick: "3", turn: 100 });
  expect(stage().textContent).toContain("Everyone has chosen");
  await press(button("Show the sizes", stage()));
  expect(seats()).toEqual(["You: chose 3 points", "Ana: chose 13 points"]);
  expect(stage().querySelector(".size-says")?.textContent).toBe("You chose 3, Ana chose 13. Hear from both before you agree.");
  expect(tile("13 points").getAttribute("aria-label")).toBe("13 points, 1 person chose this");
  // Choosing again starts empty.
  await press(button("Choose again", stage()));
  expect(now(room)?.shown).toBe(false);
  expect(seats()).toEqual(["You: still choosing", "Ana: still choosing"]);
  await press(tile("5 points")); await chooses(room, ANA, "5");
  await press(button("Show the sizes", stage()));
  expect(stage().textContent).toContain("Both agree: 5 points.");
  await press(button("Keep 5 points and go on", stage()));
  expect(room.value(sizeId("a"))).toMatchObject({ t: "size", scale: "points", size: "5", people: 2, by: BEN });
  expect(now(room)).toMatchObject({ on: "b", shown: false });
  expect(root.querySelector('[data-card="a"] .size-mark')?.textContent).toBe("5 points");
  expect(root.querySelector(".lane-total")?.textContent).toBe("5 points, 1 not sized");
  // And back again.
  await press(button("Undo", stage()));
  expect(room.value(sizeId("a"))).toBeUndefined();
  expect(now(room)?.on).toBe("a");
});

it("goes card by card for one person alone, by keyboard", async () => {
  const room = sharedRoom([card("a"), card("b"), round("a", "b")]);
  await open(room);
  expect(stage().textContent).toContain("your choice shows at once");
  expect(stage().querySelector(".size-seats")).toBeNull();
  const first = must(stage().querySelector<HTMLElement>('.size-tile[tabindex="0"]'), "a tile to start at");
  await key(first, "ArrowRight");
  expect(room.value(pickId(BEN.id))).toMatchObject({ pick: "1" });
  await key(must(document.activeElement as HTMLElement, "focus"), "ArrowRight");
  await key(must(document.activeElement as HTMLElement, "focus"), "Enter");
  expect(room.value(sizeId("a"))).toMatchObject({ size: "2", people: 1 });
  expect(now(room)?.on).toBe("b");
  // The keyboard is on the next card's sizes already.
  expect((document.activeElement as HTMLElement).classList.contains("size-tile")).toBe(true);
  await press(tile("8 points"));
  await press(button("Keep 8 points", stage()));
  expect(now(room)?.on).toBe("");
  expect(stage().textContent).toContain("10 points");
  expect(stage().textContent).toContain("All 2 cards have a size");
  await press(button("Done", stage()));
  expect(room.ids().filter((id) => id === SIZING_ID || id.startsWith("sp:"))).toEqual([]);
  expect(root.querySelector(".size-stage")).toBeNull();
  expect(root.querySelector(".lane-total")?.textContent).toBe("10 points");
  expect(root.querySelector(".recap-toggle")?.textContent).toContain("2 cards · 10 points");
});

it("lets someone who can only look follow along, and waits for nobody who can only look", async () => {
  const room = sharedRoom([card("a"), round("a")]);
  await open(room, { readOnly: true, with: [ANA] });
  expect(stage().querySelector(".size-tile")).toBeNull();
  expect([...stage().querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Fold the table away", "Open its details"]);
  await chooses(room, ANA, "8");
  expect(seats()).toEqual(["Ana: chosen"]);
  await act(async () => { await room.as(ANA).update(SIZING_ID, { ...(now(room) as Sizing), shown: true }); });
  await settle();
  expect(seats()).toEqual(["Ana: chose 8 points"]);
  await act(() => render(null, root));
  const other = sharedRoom([card("a"), round("a")]);
  await open(other, { with: [{ ...ANA, role: "viewer" }] });
  expect(stage().textContent).toContain("Only you are here");
});

it("says so and keeps the card when the size cannot be stored", async () => {
  const room = sharedRoom([card("a"), card("b"), round("a", "b")]);
  await open(room);
  await press(tile("3 points"));
  room.gate.fail = new Error("no way through");
  await press(button("Keep 3 points and go on", stage()));
  expect(root.textContent).toContain("The size was not saved");
  expect(room.value(sizeId("a"))).toBeUndefined();
  expect(stage().textContent).toContain("Card 1 of 2");
});

it("sets, changes and takes off a size in the card's details, with Undo", async () => {
  const room = sharedRoom([card("a")]);
  await open(room);
  await key(must(root.querySelector<HTMLElement>('[data-card="a"]'), "card"), "d");
  const box = () => must(root.querySelector<HTMLElement>(".detail-dialog"), "details");
  await press(button("8 points", box()));
  expect(room.value(sizeId("a"))).toMatchObject({ size: "8", scale: "points" });
  await press(button("No size", box()));
  expect(room.value(sizeId("a"))).toBeUndefined();
  await press(button("Undo", box()));
  expect(room.value(sizeId("a"))).toMatchObject({ size: "8" });
});
