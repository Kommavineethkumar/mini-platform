// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was changed, and asks first once any one of its boxes and choices was.
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({});
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {} } };
});
import type { PersonRow } from "../src/core";
import { GiftDialog, NoteDialog, PlanDialog, SaidDialog, TalkDialog } from "../src/FormDialog";
import { ImportDialog } from "../src/ImportDialog";
import { PersonForm } from "../src/PersonForm";
import type { PersonOut } from "../src/worker";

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

const done = async () => {}, TODAY = "2026-12-24";
const row = { id: "p", name: "Asha" } as PersonRow, common = { name: row.name, today: TODAY, onSave: done };
const person = { ...row, circles: ["Work"], how: "Climbing", birthday: "1990-02-03", every: "month", dates: [{ title: "Wedding", date: "2015-06-07", yearly: true }], contact: { phone: "1", email: "a@b.c", address: "Here" }, notes: [], gifts: [], talks: [], talksInAll: 0, has: [] } as unknown as PersonOut;
const form = { known: [], names: [], today: TODAY, onSave: done };

/** `sets`: how many boxes and choices there are to change, so that a form that was not drawn whole does not pass. */
const FORMS: [name: string, sets: number, form: Form][] = [
  ["Add person", 12, (onClose) => <PersonForm {...form} onClose={onClose} />],
  ["Edit person", 17, (onClose) => <PersonForm {...form} person={person} onClose={onClose} />],
  ["Talked on another day", 2, (onClose) => <TalkDialog {...common} onClose={onClose} />],
  ["What was said", 1, (onClose) => <SaidDialog {...common} onClose={onClose} />],
  ["Change this note", 1, (onClose) => <NoteDialog {...common} note={{ id: "n", text: "Moving", at: 0 } as never} onClose={onClose} />],
  ["Change this gift idea", 2, (onClose) => <GiftDialog {...common} gift={{ id: "g", idea: "A book" } as never} onClose={onClose} />],
  ["Plan a time to talk", 2, (onClose) => <PlanDialog {...common} onClose={onClose} />],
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

const button = (name: string) => { const b = all("button").find((x) => nameOf(x) === name); if (!b) throw new Error(`No “${name}”`); return b; };
it("counts a new circle that is half written, while Escape in its box is about that box alone", async () => {
  const onClose = await show((close) => <PersonForm {...form} onClose={close} />);
  await press(button("New circle"));
  const box = document.activeElement as HTMLInputElement;
  await change(box);
  await press(button("Close"));
  expect(asks()).toBe(true);
  await press(button("Keep editing"));
  box.focus();
  await pressEscape();
  expect(asks()).toBe(false);
  expect(box.isConnected).toBe(false);
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("does not count a row for another date that nothing was written in", async () => {
  const onClose = await show((close) => <PersonForm {...form} onClose={close} />);
  await press(button("Add a date"));
  await pressEscape();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("asks before the people read from a file go, and not before one is chosen", async () => {
  const file: Form = (onClose) => <ImportDialog names={new Set()} circles={[]} today={TODAY} onAdd={done} onClose={onClose} />;
  const before = await show(file);
  await pressEscape();
  expect(before).toHaveBeenCalledTimes(1);
  const onClose = await show(file), [box] = all<HTMLInputElement>('input[type="file"]');
  if (!box) throw new Error("No file box");
  Object.defineProperty(box, "files", { configurable: true, value: [new File(["name,birthday\nAsha,1990-02-03"], "people.csv")] });
  await act(async () => { box.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(document.body.textContent).toContain("1 of 1 ticked");
  await pressEscape();
  expect(asks()).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});
