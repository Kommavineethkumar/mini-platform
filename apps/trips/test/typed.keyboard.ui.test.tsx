// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was changed, and asks first once any one of its boxes and choices was.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({ trips: [], lists: [] });
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {} } };
});
import { BookingForm, PasteBooking } from "../src/BookingForm";
import type { TripRow } from "../src/core";
import { SuggestDates } from "../src/DatesPart";
import { DuplicateForm, SaveList, TripForm } from "../src/dialogs";
import { BringForm } from "../src/ForEveryone";
import { ItemForm } from "../src/ItemForm";
import { PackForm, StartPacking } from "../src/PackingForms";
import type { Desk } from "../src/shared";
import { TodoForm } from "../src/TodoPart";
import type { BookingOut, TripOut } from "../src/worker";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
const end = () => { act(() => render(null, root)); document.querySelector("#mini-overlay-root")?.replaceChildren(); };
afterEach(() => { end(); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const all = <T extends HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement) => e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "";
const press = async (e: HTMLElement) => { await act(async () => { e.focus(); e.click(); }); await settle(); };
const pressEscape = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
const asks = () => all('[role="dialog"]').some((d) => d.textContent?.includes("Leave without saving?"));
type Form = (onClose: () => void) => VNode;
/** Draws the form afresh, with what waits under "More details" in sight. */
async function show(form: Form) {
  end();
  const onClose = vi.fn();
  await act(async () => { render(form(onClose), root); });
  await settle();
  for (const more of all('[role="dialog"] [aria-expanded="false"]:not([aria-haspopup])')) await press(more);
  return onClose;
}
/** What a person can set: boxes, lists, ticks and chips. A choice that is made already changes nothing. */
const controls = () => all<HTMLInputElement>('[role="dialog"] :is(input:not([type="file"],[type="search"]), textarea, select, [aria-pressed], [role="radio"])').filter((e) => !e.closest("[hidden]") && !e.disabled);
const OTHER: Record<string, string> = { date: "2026-12-11", time: "09:41", number: "4" };
/** False when it was set to that already. */
async function change(e: HTMLInputElement): Promise<boolean> {
  if (e.type === "radio" ? e.checked : e.getAttribute("role") === "radio" ? e.getAttribute("aria-checked") === "true" : false) return false;
  if (e.type === "checkbox" || e.type === "radio") { await press(e); return true; }
  if (e.tagName === "BUTTON") { const was = e.getAttribute("aria-pressed"); await press(e); return was === null || e.getAttribute("aria-pressed") !== was; }
  const to = e.tagName === "SELECT" ? [...(e as unknown as HTMLSelectElement).options].find((o) => o.value !== e.value)?.value : OTHER[e.type] ?? `${e.value}7`;
  if (to === undefined) return false;
  await act(async () => { e.focus(); e.value = to; e.dispatchEvent(new Event(e.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
  await settle();
  return true;
}

const done = async () => {}, desk = { tell() {}, fail() {}, reload: async () => null, fixed: false } as unknown as Desk;
const trip = { id: "t", name: "Tuscany", from: "2027-05-14", to: "2027-05-21", dates: "14 to 21 May", days: 8, places: "Pisa", when: "", note: "Warm" } as unknown as TripRow;
const shared = { ...trip, shared: { with: "Home", by: "Ana", mine: true, going: [], iGo: true } } as unknown as TripRow, people = [{ id: "me", name: "Me", you: true }, { id: "ana", name: "Ana" }] as never;
const booking = { id: "b", type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-16", code: "HX7", phone: "1", onlyYou: true, who: "me" } as unknown as BookingOut;
const data = { trip, bookings: [], packing: { groups: [] } } as unknown as TripOut;

/** `sets`: how many boxes and choices there are to change, so that a form that was not drawn whole does not pass. */
const FORMS: [name: string, sets: number, form: Form][] = [
  ["Add trip", 6, (onClose) => <TripForm onSave={done} onClose={onClose} />],
  ["Edit trip", 6, (onClose) => <TripForm trip={trip} planned={2} onSave={done} onClose={onClose} />],
  ["Duplicate trip", 2, (onClose) => <DuplicateForm trip={trip} today="2027-05-05" onSave={done} onClose={onClose} />],
  ["Save as my list", 1, (onClose) => <SaveList trip={trip} count={3} onSave={done} onClose={onClose} />],
  ["Add booking", 10, (onClose) => <BookingForm trip={trip} onSave={done} onClose={onClose} />],
  ["Edit booking on a shared trip", 14, (onClose) => <BookingForm booking={booking} trip={shared} people={people} onSave={done} onClose={onClose} />],
  ["Mark as booked", 14, (onClose) => <BookingForm booking={{ ...booking, open: true } as BookingOut} claim trip={shared} people={people} onSave={done} onClose={onClose} />],
  ["Paste a booking", 2, (onClose) => <PasteBooking trip={trip} trips={[trip, { ...trip, id: "u", name: "Goa" }]} onSave={done} onClose={onClose} />],
  ["Edit plan item", 4, (onClose) => <ItemForm entry={{ id: "p", text: "Uffizi", day: "2027-05-15" } as never} days={[{ day: "2027-05-15", title: "Saturday" }] as never} today="2027-05-05" onSave={done} onClose={onClose} />],
  ["Edit thing to pack", 8, (onClose) => <PackForm item={{ id: "k", name: "Socks", group: "Clothes", amount: 2, packed: false }} groups={["Clothes"]} onSave={done} onClose={onClose} />],
  ["Make a packing list", 8, (onClose) => <StartPacking data={data} desk={desk} onClose={onClose} />],
  ["Edit thing for everyone", 3, (onClose) => <BringForm item={{ id: "k", name: "Tent", amount: 1, packed: false }} people={people} onSave={done} onClose={onClose} />],
  ["Edit thing to do", 2, (onClose) => <TodoForm item={{ id: "j", text: "Get a visa", done: false }} people={[]} onSave={done} onClose={onClose} />],
  ["Edit thing to do on a shared trip", 3, (onClose) => <TodoForm item={{ id: "j", text: "Get a visa", day: "2027-05-10", done: false, everyone: { did: [], left: ["me"] } }} people={people} onSave={done} onClose={onClose} />],
  ["Suggest dates", 2, (onClose) => <SuggestDates onSave={done} onClose={onClose} />],
];

describe.each(FORMS)("%s", (_name, sets, form) => {
  it("closes at once on Escape while nothing was changed", async () => {
    const onClose = await show(form);
    await pressEscape();
    expect(asks()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks once any one thing in it was changed, and Keep editing goes back to it", async () => {
    await show(form);
    const count = controls().length, silent: string[] = [];
    let changed = 0;
    for (let i = 0; i < count; i++) {
      const onClose = await show(form), e = controls()[i] as HTMLInputElement, name = nameOf(e);
      if (!(await change(e))) continue;
      changed++;
      const now = e.value;
      await pressEscape();
      if (!asks()) { silent.push(name); continue; }
      expect(onClose).not.toHaveBeenCalled();
      await press(all("button").find((b) => b.textContent === "Keep editing") as HTMLElement);
      expect(asks()).toBe(false);
      expect(all('[role="dialog"]')).toHaveLength(1);
      if (e.isConnected) expect(e.value).toBe(now);
    }
    expect(silent).toEqual([]);
    expect(changed).toBe(sets);
  });
});

describe("a booking read from a mail", () => {
  const paste: Form = (onClose) => <PasteBooking trip={trip} onSave={done} onClose={onClose} />;
  const button = (name: string) => { const b = all("button").find((x) => nameOf(x) === name); if (!b) throw new Error(`No “${name}”`); return b; };
  it("counts as typed from the start", async () => {
    const onClose = await show(paste);
    await change(controls()[0] as HTMLInputElement);
    await press(button("Read the text"));
    expect(document.body.textContent).toContain("Check the booking");
    await pressEscape();
    expect(asks()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
  it("leaves its text counted when the person goes back to it", async () => {
    const onClose = await show(paste);
    await change(controls()[0] as HTMLInputElement);
    await press(button("Read the text"));
    await press(button("Back to the text"));
    expect(controls()[0]?.value).toBe("7");
    await pressEscape();
    expect(asks()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});
