// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was changed, and asks first once any one of its boxes and choices was.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({ adds: 2, message: "2 entries", sample: [], newCategories: [], alreadyHere: 0, leftOut: 0, leftReasons: [], leftRows: [], noRoom: [], hasTheirCategories: false, files: [] });
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {} } };
});
import type { EntryOut } from "../src/answers";
import { BudgetDialog, FillDialog } from "../src/BudgetDialogs";
import { EntryForm } from "../src/EntryForm";
import { ImportDialog } from "../src/ImportDialog";
import { SoFarDialog } from "../src/SoFarDialog";
import { type Desk, spending } from "../src/shared";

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

const categories = [{ id: "food", name: "Food", hidden: false, limit: 50 }, { id: "other", name: "Other", hidden: false, limit: null }];
const desk = { today: "2026-12-24", setup: { currency: { code: "INR", symbol: "₹" }, categories, limit: null, months: [] }, money: { cash: { code: "INR", scale: 2 }, say: String }, tell() {}, fail() {}, refresh: async () => {} } as unknown as Desk;
const entry = { id: "e", date: "2026-12-20", amount: 80, currency: "INR", what: "Lunch", category: "Food", moneyBack: false } as EntryOut;

/** `sets`: how many boxes and choices there are to change, so that a form that was not drawn whole does not pass. */
const FORMS: [name: string, sets: number, form: Form][] = [
  ["Edit entry", 5, (onClose) => <EntryForm desk={desk} entry={entry} onClose={onClose} />],
  ["The month so far", 2, (onClose) => <SoFarDialog desk={desk} onClose={onClose} />],
  ["A budget", 2, (onClose) => <BudgetDialog desk={desk} data={{ budgets: [], without: [], usual: null, usualFrom: 0 }} asked={{ category: "Food" }} onClose={onClose} />],
  ["Budgets from what I spend", 1, (onClose) => <FillDialog desk={desk} data={{ without: [{ category: "Other", spent: 0, count: 0, usual: 40 }], usualFrom: 3 }} onClose={onClose} />],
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

it("asks before a file that was read goes, and not before one is chosen", async () => {
  const form: Form = (onClose) => <ImportDialog desk={desk} onClose={onClose} />;
  const before = await show(form);
  await pressEscape();
  expect(before).toHaveBeenCalledTimes(1);
  const onClose = await show(form), [box] = all<HTMLInputElement>('input[type="file"]');
  if (!box) throw new Error("No file box");
  Object.defineProperty(box, "files", { configurable: true, value: [new File(["Date,Amount\n2026-12-01,80"], "bank.csv")] });
  await act(async () => { box.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(document.body.textContent).toContain("Add 2 entries");
  await pressEscape();
  expect(asks()).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});

it("sends only what was changed, so what was changed elsewhere meanwhile stays", async () => {
  const sent = vi.spyOn(spending, "call").mockResolvedValue({ entry, undo: null } as never), form: Form = (onClose) => <EntryForm desk={desk} entry={entry} onClose={onClose} />;
  const save = () => press(all("button").find((b) => b.textContent === "Save") as HTMLElement);
  await show(form);
  await change(controls().find((e) => nameOf(e).startsWith("Note")) as HTMLInputElement);
  await save();
  expect(sent).toHaveBeenLastCalledWith("spending.update.v1", { id: "e", note: "7" });
  await show(form);
  await change(controls().find((e) => nameOf(e).startsWith("Amount")) as HTMLInputElement);
  await save();
  expect(sent).toHaveBeenLastCalledWith("spending.update.v1", { id: "e", amount: 807 });
});
