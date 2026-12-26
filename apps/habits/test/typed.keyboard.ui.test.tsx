// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was changed, and asks first once any one of its boxes and choices was.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({});
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {} } };
});
import { AmountDialog } from "../src/AmountDialog";
import type { HabitView } from "../src/core";
import { dateText } from "../src/days";
import { HabitForm } from "../src/HabitForm";
import { PauseDialog } from "../src/PauseDialog";
import type { Group } from "../src/together";
import { AwayDialog, GoalDialog, SayDialog } from "../src/TogetherView";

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

const done = async () => {}, no = async () => false, TODAY = 20_000;
const habit = { id: "h", name: "Read", every: "days", days: ["mon", "fri"], times: 0, amount: 20, unit: "pages", from: "2026-12-01", ticksWith: { app: "focus", name: "Book" } } as unknown as HabitView;
const group = { id: "g", habit: { name: "Read", every: "day", days: [], times: 0 }, people: [{ id: "a", name: "Ana", me: true, done: new Set([dateText(TODAY)]) }, { id: "b", name: "Ben", done: new Set() }], cheers: [], words: new Map() } as unknown as Group;

/** `sets`: how many boxes and choices there are to change, so that a form that was not drawn whole does not pass. */
const FORMS: [name: string, sets: number, form: Form][] = [
  ["Add a habit", 6, (onClose) => <HabitForm today="2026-12-24" save={async () => ""} onClose={onClose} />],
  ["Edit habit", 15, (onClose) => <HabitForm habit={habit} today="2026-12-24" save={async () => ""} onClose={onClose} />],
  ["How much was done", 2, (onClose) => <AmountDialog habit={habit} was={5} day={TODAY} today={TODAY} onSave={done} onClose={onClose} />],
  ["Pause until a day", 1, (onClose) => <PauseDialog habits={[habit]} today={TODAY} onSave={done} onClose={onClose} />],
  ["How did it go", 1, (onClose) => <SayDialog group={group} place="Home" today={TODAY} onSave={no} onClose={onClose} />],
  ["Say you are away", 2, (onClose) => <AwayDialog place="Home" kept={["Read"]} paused={false} today={TODAY} onSave={no} onClose={onClose} />],
  ["A goal", 1, (onClose) => <GoalDialog group={group} onSave={no} onClose={onClose} />],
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
