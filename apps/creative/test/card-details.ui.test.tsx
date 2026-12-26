// @vitest-environment happy-dom
// A card's details on the board, with two people in the session: what each writes reaches the other, nobody's words are lost, and someone
// who can only look reads it all and is offered nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { coverId, notesId, stepId } from "../src/cardDetails";
import type { Card, Entry, Item, Person } from "../src/model";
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
const notes = (c: string, text: string): Entry<Item> => ({ id: notesId(c), value: { t: "detail", part: "notes", card: c, text, by: ANA, at: 20 } });
const step = (c: string, key: string, text: string, pos: number): Entry<Item> => ({ id: stepId(c, key), value: { t: "detail", part: "step", card: c, text, done: false, pos, by: ANA, at: 20 } });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(room: ReturnType<typeof sharedRoom>, me: Person, o: { readOnly?: boolean; unsent?: Map<string, string> } = {}) {
  fx.room = room.as(me, o.readOnly);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Plan", kind: "brainstorm" }} onBack={() => {}} unsent={o.unsent} />, root); });
  await settle(10);
}
const must = <T,>(x: T | null | undefined, what: string): T => { if (x === null || x === undefined) throw new Error(`Missing ${what}`); return x; };
const on = (id: string) => must(root.querySelector<HTMLElement>(`[data-card="${id}"]`), `card ${id}`);
const box = () => root.querySelector<HTMLElement>(".detail-dialog");
const field = () => must(root.querySelector<HTMLTextAreaElement>(".detail-notes"), "notes");
const key = async (el: HTMLElement, k: string) => { await act(async () => { el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(10); };
const type = (f: HTMLTextAreaElement | HTMLInputElement, text: string) => act(() => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
const said = (room: ReturnType<typeof sharedRoom>, id: string) => (room.value(id) as { text?: string } | undefined)?.text;

it("opens with D, and stores what is written for everyone", async () => {
  const room = sharedRoom([card("a")]);
  await open(room, BEN);
  expect(root.querySelector(".detail-marks")).toBeNull();
  await key(on("a"), "d");
  await type(field(), "Bring water");
  await settle(500);
  expect(room.value(notesId("a"))).toEqual({ t: "detail", part: "notes", card: "a", text: "Bring water", by: BEN, at: expect.any(Number) });
  expect(box()?.textContent).toContain("Saved for everyone");
  expect(on("a").querySelector(".detail-marks")?.textContent).toBe("Notes");
});

it("joins what someone else writes at the same moment, with the caret where it was", async () => {
  const room = sharedRoom([card("a"), notes("a", "Agenda")]);
  await open(room, BEN);
  await key(on("a"), "d");
  field().focus();
  await type(field(), "Agenda\nBen brings water");
  field().setSelectionRange(24, 24);
  await act(async () => { await room.as(ANA).update(notesId("a"), notes("a", "Agenda for Friday").value); });
  expect(field().value).toBe("Agenda for Friday\nBen brings water");
  expect(field().value.slice(0, field().selectionStart)).toMatch(/Ben brings water$/);
  await settle(500);
  expect(said(room, notesId("a"))).toBe("Agenda for Friday\nBen brings water");
});

it("keeps words that could not be stored, also for the next visit", async () => {
  const room = sharedRoom([card("a")]), unsent = new Map<string, string>();
  await open(room, BEN, { unsent });
  await key(on("a"), "d");
  room.gate.fail = new Error("no way through");
  await type(field(), "Do not lose me");
  await settle(500);
  expect(box()?.textContent).toContain("Your notes are not saved yet.");
  await act(() => render(null, root));
  expect(unsent.size).toBe(1);
  room.gate.fail = undefined;
  await open(room, BEN, { unsent });
  await settle(500);
  expect(said(room, notesId("a"))).toBe("Do not lose me");
  expect(unsent.size).toBe(0);
});

it("gives the words back when someone deletes the card first", async () => {
  const room = sharedRoom([card("a"), card("b")]);
  await open(room, BEN);
  await key(on("a"), "d");
  await type(field(), "Half a thought");
  await act(async () => { await room.as(ANA).remove("a"); });
  await settle(10);
  expect(box()).toBeNull();
  expect(root.textContent).toContain("The card you were writing notes on was deleted");
  expect([...root.querySelectorAll<HTMLInputElement>("textarea, input, .draft-text")].some((x) => (x.value ?? x.textContent) === "Half a thought") || root.innerHTML.includes("Half a thought")).toBe(true);
});

it("adds, ticks, moves and takes out steps, with Undo, and shows how far it is on the card", async () => {
  const room = sharedRoom([card("a"), step("a", "step001", "Pots", 1), step("a", "step002", "Bowls", 2)]);
  await open(room, BEN);
  await act(() => { on("a").querySelector<HTMLButtonElement>(".detail-marks")?.click(); });
  const rows = () => [...root.querySelectorAll<HTMLTextAreaElement>(".detail-step-text")].map((x) => x.value);
  const add = must(root.querySelector<HTMLInputElement>(".detail-add input"), "add field");
  await type(add, "Spoons");
  await act(async () => { add.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle(10);
  expect(rows()).toEqual(["Pots", "Bowls", "Spoons"]);
  await act(async () => { root.querySelector<HTMLInputElement>('.detail-step input[type="checkbox"]')?.click(); });
  await settle(10);
  expect(room.value(stepId("a", "step001"))).toMatchObject({ done: true, by: BEN });
  expect(on("a").querySelector(".detail-marks")?.getAttribute("aria-label")).toBe("Details of Card a: 1 of 3 done");
  await key(must(root.querySelectorAll<HTMLElement>(".detail-grip")[2], "handle"), "ArrowUp");
  expect(rows()).toEqual(["Pots", "Spoons", "Bowls"]);
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".detail-off button")][0]?.click(); });
  await settle(10);
  expect(rows()).toEqual(["Spoons", "Bowls"]);
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".detail-said button")].find((b) => b.textContent === "Undo")?.click(); });
  await settle(10);
  expect(rows()).toEqual(["Pots", "Spoons", "Bowls"]);
  // Someone renames the step while its words are being changed here: both stay.
  const first = must(root.querySelector<HTMLTextAreaElement>(".detail-step-text"), "step");
  await act(() => first.focus());
  await type(first, "Pots and lids");
  await act(async () => { await room.as(ANA).update(stepId("a", "step001"), { ...(room.value(stepId("a", "step001")) as Item), text: "Big Pots" } as Item); });
  await act(async () => { first.blur(); });
  await settle(10);
  expect(said(room, stepId("a", "step001"))).toBe("Big Pots and lids");
});

it("names nobody on a card without a name", async () => {
  const room = sharedRoom([{ id: "a", value: { t: "card", text: "A quiet worry", lane: "ideas", anon: true, at: 10 } as Item }]);
  await open(room, BEN);
  await key(on("a"), "d");
  await type(field(), "Because of last time");
  await act(async () => { root.querySelector<HTMLButtonElement>('.detail-dot-pick[data-cover="teal"]')?.click(); });
  await settle(500);
  expect(room.value(notesId("a"))).not.toHaveProperty("by");
  expect(room.value(coverId("a"))).not.toHaveProperty("by");
});

it("is there to read, and nothing more, for someone who can only look", async () => {
  const room = sharedRoom([card("a"), notes("a", "Read me: https://example.com/a"), step("a", "step001", "Pots", 1)]);
  await open(room, BEN, { readOnly: true });
  await key(on("a"), "d");
  const w = must(box(), "window");
  expect(w.textContent).toContain("Read me: example.com");
  expect(w.textContent).toContain("Pots");
  expect(w.textContent).toContain("You can look at this card, not change it");
  expect(w.querySelectorAll("textarea, .detail-add, .detail-grip, .detail-side, .detail-off")).toHaveLength(0);
  expect(w.querySelector<HTMLInputElement>('input[type="checkbox"]')?.disabled).toBe(true);
});
