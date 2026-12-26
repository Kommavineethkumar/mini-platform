// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was changed, and asks first once any one of its boxes and choices was.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({});
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {} } };
});
import { CostForm } from "../src/CostForm";
import { BudgetDialog } from "../src/BudgetDialog";
import { DayDialog, EditGroupDialog, NewGroupDialog } from "../src/GroupDialogs";
import { PaymentForm } from "../src/PaymentForm";
import { AskDialog } from "../src/Questions";
import type { Desk, EntryOut, GroupFull } from "../src/shared";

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

const done = async () => {};
const desk = { today: "2026-12-24", say: (n: number, code: string) => `${n} ${code}`, tell() {}, fail() {}, refresh: done, spending: {} } as unknown as Desk;
const people = ["Me", "Ana", "Ben"].map((name, i) => ({ id: `p${i}`, name, me: i === 0, balance: 0, state: "", entries: 1 }));
const group = { id: "g", name: "Goa", currency: "INR", people, payments: [{ from: "Ana", to: "Me", amount: 40 }], entries: [], more: 0, lastPayer: null } as unknown as GroupFull;
const cost = { id: "e", kind: "cost", what: "Taxi", date: "2026-12-20", amount: 90, value: 90, currency: "EUR", rate: 90, split: "amounts", paid: [{ person: "Ana", amount: 50 }, { person: "Me", amount: 40 }], shares: people.map((p) => ({ person: p.name, value: 30, amount: 30 })), note: "Late" } as unknown as EntryOut;

const bill = { ...cost, items: [{ what: "Pizza", amount: 60, for: ["Me", "Ana"] }, { what: "Wine", amount: 30, for: ["Ben"] }] } as unknown as EntryOut;

/** `sets`: how many boxes and choices there are to change, so that a form that was not drawn whole does not pass. */
const FORMS: [name: string, sets: number, form: Form][] = [
  ["Add cost", 17, (onClose) => <CostForm desk={desk} group={group} onSave={done} onClose={onClose} />],
  ["Edit cost", 21, (onClose) => <CostForm desk={desk} group={group} entry={cost} onSave={done} onClose={onClose} />],
  ["A bill by who had what", 28, (onClose) => <CostForm desk={desk} group={group} entry={bill} onSave={done} onClose={onClose} />],
  ["Record a payment", 5, (onClose) => <PaymentForm desk={desk} group={group} onSave={done} onClose={onClose} />],
  ["Add group", 3, (onClose) => <NewGroupDialog currency="INR" onSave={done} onClose={onClose} />],
  ["Split what this trip costs", 4, (onClose) => <NewGroupDialog name="Tuscany" currency="EUR" trip={{ people: ["Ana"], groups: [{ id: "g", name: "Goa" }], onUse: done }} onSave={done} onClose={onClose} />],
  ["Name and currency", 2, (onClose) => <EditGroupDialog group={group} onSave={done} onClose={onClose} />],
  ["Budget", 5, (onClose) => <BudgetDialog desk={desk} group={group} onSave={done} onClose={onClose} />],
  ["Settle up by", 1, (onClose) => <DayDialog desk={desk} group={group} onSave={done} onClose={onClose} />],
  ["Ask about this cost", 4, (onClose) => <AskDialog desk={desk} group={group} entry={cost} onAsk={done} onClose={onClose} />],
];

/** Each box draws the whole form afresh: about a second for the longest form alone, and several times that while other suites have the processor. */
const EVERY_BOX_MS = 30_000;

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
  }, EVERY_BOX_MS);
});

describe("saving sends only what was changed, so what was changed elsewhere meanwhile stays", () => {
  /** What saving sends after one box, found by how its name starts, was changed. */
  async function sent(form: (onSave: (f: object) => Promise<void>) => Form, name: string, last = false): Promise<object> {
    const onSave = vi.fn(async (_: object) => {});
    await show(form(onSave));
    const named = controls().filter((e) => nameOf(e).startsWith(name));
    await change((last ? named.pop() : named[0]) as HTMLInputElement);
    await press(all("button").find((b) => b.textContent === "Save") as HTMLElement);
    return JSON.parse(JSON.stringify(onSave.mock.calls[0]?.[0] ?? null));
  }
  const equal = { ...cost, currency: "INR", rate: undefined, split: "equally", amount: 90, paid: [{ person: "Ana", amount: 90 }], shares: people.map((p) => ({ person: p.name, value: 1 })) } as unknown as EntryOut;
  const paid = { id: "p", kind: "payment", from: "Ana", to: "Me", amount: 40, date: "2026-12-20", currency: "INR" } as unknown as EntryOut;
  const editCost = (entry: EntryOut) => (onSave: (f: object) => Promise<void>): Form => (onClose) => <CostForm desk={desk} group={group} entry={entry} onSave={onSave} onClose={onClose} />;
  it("a cost: its words, its amount, who paid and who it is for go apart", async () => {
    expect(await sent(editCost(equal), "What for")).toEqual({ what: "Taxi7" });
    expect(await sent(editCost(equal), "Amount")).toEqual({ amount: "907" });
    expect(await sent(editCost(equal), "Me")).toEqual({ paidBy: "p0" });
    expect(await sent(editCost(equal), "Ben", true)).toEqual({ split: "equally", for: ["p0", "p1"] });
  });
  it("another currency goes with every amount", async () => {
    const onSave = vi.fn(async (_: object) => {});
    await show(editCost({ ...equal, currency: "EUR", rate: 90 } as unknown as EntryOut)(onSave));
    const box = controls().find((e) => nameOf(e).startsWith("Currency")) as HTMLInputElement;
    await act(async () => { box.value = "INR"; box.dispatchEvent(new Event("change", { bubbles: true })); });
    await press(all("button").find((b) => b.textContent === "Save") as HTMLElement);
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ what: "Taxi", amount: "90", currency: "INR", paidBy: "p1", split: "equally", for: ["p0", "p1", "p2"] });
  });
  it("a payment", async () => {
    const form = (onSave: (f: object) => Promise<void>): Form => (onClose) => <PaymentForm desk={desk} group={group} entry={paid} onSave={onSave} onClose={onClose} />;
    expect(await sent(form, "Note")).toEqual({ note: "7" });
    expect(await sent(form, "Amount")).toEqual({ amount: "407" });
  });
});
