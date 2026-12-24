// @vitest-environment happy-dom
// Escape in each form: it closes at once while nothing was changed, and asks before what was typed is lost.
import { type JSX, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { app: { id: "dev.mini.chores" }, context: {}, settings: {}, typed: () => ({ call: async () => ({}) }), call: async () => ({}), on: () => () => {} } }));
import { AwayDialog } from "../src/AwayDialog";
import { ChoreForm } from "../src/ChoreForm";
import type { ChoreRow } from "../src/core";
import { EntryDialog } from "../src/EntryDialog";
import { IdeasDialog } from "../src/IdeasDialog";
import { IDEAS } from "../src/ideas";
import { PutOffDialog } from "../src/PutOffDialog";

let root: HTMLElement;
const closed = vi.fn();
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (form: JSX.Element) => { await act(async () => { render(null, root); }); await act(async () => { render(form, root); }); await settle(); };
const boxOf = (label: string): HTMLInputElement => {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea,select")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label)) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  return el;
};
const held = (el: HTMLInputElement) => (el.type === "checkbox" || el.type === "radio" ? el.checked : el.value);
const set = async (label: string, value: string | true) => {
  const el = boxOf(label);
  await act(async () => { el.focus(); if (value === true) { el.click(); return; } el.value = value; for (const name of ["input", "change"]) el.dispatchEvent(new Event(name, { bubbles: true })); });
  await settle();
};
const leaveByKey = async () => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
const asks = () => (document.body.textContent ?? "").includes("Leave without saving?");
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === name)?.click(); }); await settle(); };

beforeEach(() => { closed.mockClear(); vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const today = "2026-12-24", save = async () => {}, row = { id: "c", name: "Descale the kettle", every: 1, unit: "month", notes: "Vinegar", due: "2026-12-28" } as ChoreRow, idea = IDEAS[0]?.ideas[0]?.name ?? "";
type Form = [name: string, form: () => JSX.Element, /** A field, and what is put into it. `true` presses it. */ label: string, value: string | true];
const FORMS: Form[] = [
  ["Add chore", () => <ChoreForm places={[]} today={today} onSave={save} onClose={closed} />, "What needs doing", "Wash the car"],
  ["Edit chore", () => <ChoreForm row={row} places={["Kitchen"]} today={today} onSave={save} onClose={closed} />, "Notes", "Vinegar, half a cup"],
  ["Done on another day", () => <EntryDialog name="Kettle" today={today} onSave={save} onClose={closed} />, "Note", "New filter"],
  ["Change this entry", () => <EntryDialog name="Kettle" entry={{ date: "2026-12-01", note: "Old" }} today={today} onSave={save} onClose={closed} />, "Day it was done", "2026-12-03"],
  ["Ideas", () => <IdeasDialog have={[]} onAdd={save} onClose={closed} />, idea, true],
  ["When you are away", () => <AwayDialog place="Home" today={today} onSave={save} onClear={save} onClose={closed} />, "Back on", "2027-01-08"],
  ["Put off until a day", () => <PutOffDialog row={row} today={today} onSave={save} onClose={closed} />, "Due again on", "2027-01-08"],
];

describe.each(FORMS)("%s", (_name, form, label, value) => {
  it("closes at once on Escape while nothing was changed", async () => {
    await show(form());
    await leaveByKey();
    expect([closed.mock.calls.length, asks()]).toEqual([1, false]);
  });

  it("asks on Escape once something was, and keeps it", async () => {
    await show(form());
    await set(label, value);
    const now = held(boxOf(label));
    boxOf(label).focus();
    await leaveByKey();
    expect([closed.mock.calls.length, asks()]).toEqual([0, true]);
    await press("Keep editing");
    expect([closed.mock.calls.length, asks(), held(boxOf(label))]).toEqual([0, false, now]);
    if (value !== true) expect(now).toBe(value);
  });
});
