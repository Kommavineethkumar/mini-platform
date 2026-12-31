// @vitest-environment happy-dom
// Escape in each form: it closes at once while nothing was changed, and asks before what was typed is lost.
import { type JSX, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { app: { id: "dev.mini.belongings" }, context: {}, settings: {}, typed: () => ({ call: async () => ({}) }), call: async () => ({}), on: () => () => {} } }));
import { LendDialog } from "../src/dialogs";
import type { Item, Me, Row } from "../src/equipment";
import type { ThingRow } from "../src/rows";
import { AskDialog, BookDialog, BrokenDialog, CareDialog, DayDialog, GoesDialog, RecallDialog, TellDialog } from "../src/SharedDialogs";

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

const today = "2026-12-24", item: Item = { kind: "item", name: "Projector", place: "Shelf", owner: { id: "u1", name: "Asha" } }, me: Me = { id: "u2", name: "Ben", manages: false };
const row: Row = { key: "i:1", seq: 1, item, asks: [] }, save = async () => {}, cover = "data:image/jpeg;base64,AAAA";
const rope: Row = { ...row, key: "i:2", item: { ...item, name: "Rope" } };
type Form = [name: string, form: () => JSX.Element, /** A field, and what is put into it. `true` presses it. */ label: string, value: string | true];
const FORMS: Form[] = [
  ["Lend it, who", () => <LendDialog row={{ name: "Drill" } as ThingRow} today={today} onSave={save} onClose={closed} />, "Who has it", "Ana"],
  ["Lend it, a day", () => <LendDialog row={{ name: "Drill" } as ThingRow} today={today} onSave={save} onClose={closed} />, "Back by", "2026-12-30"],
  ["Add a shared thing", () => <TellDialog team="Team" onSave={save} onClose={closed} />, "What is it", "Projector"],
  ["Change what the team sees", () => <TellDialog team="Team" item={item} onSave={save} onClose={closed} />, "Good to know", "The cable is in the box"],
  ["Share with the team, its picture", () => <TellDialog team="Team" own cover={cover} start={{ name: "Drill" }} onSave={save} onClose={closed} />, "Show this picture", true],
  ["When is it back", () => <DayDialog item={item} today={today} onSave={save} onClose={closed} />, "Back by", "2026-12-30"],
  ["Book days", () => <BookDialog row={row} rows={[row]} me={me} today={today} onSave={save} onClose={closed} />, "Until", "2026-12-30"],
  ["Book days, with what goes with it", () => <BookDialog row={{ ...row, goes: { key: "g:1", of: ["i:1", "i:2"] } }} rows={[row, rope]} me={me} today={today} onSave={save} onClose={closed} />, "Book Rope too", true],
  ["What goes with it", () => <GoesDialog row={row} rows={[row, rope]} onSave={save} onClose={closed} />, "Rope", true],
  ["It does not work", () => <BrokenDialog row={row} me={me} team="Team" onSave={save} onClose={closed} />, "What is wrong", "The lamp does not come on"],
  ["Regular care", () => <CareDialog item={item} me={me} today={today} onSave={save} onEnd={closed} onClose={closed} />, "What it needs", "Clean the lens"],
  ["Regular care, the day", () => <CareDialog item={item} me={me} today={today} onSave={save} onEnd={closed} onClose={closed} />, "Last done", "2026-12-01"],
  ["Ask for it back, the day", () => <RecallDialog rows={[row]} today={today} onSave={save} onClose={closed} />, "Back by", "2026-12-26"],
  ["Ask for things back, another one", () => <RecallDialog rows={[row, rope]} today={today} onSave={save} onClose={closed} />, "Rope", true],
  ["Ask for it", () => <AskDialog row={row} onSave={save} onClose={closed} />, "When or what for", "Friday's demo"],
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

it("tells what a search among many shared things finds, while the keyboard stays in the field", async () => {
  await show(<GoesDialog row={row} rows={[row, ...Array.from({ length: 10 }, (_, i) => ({ ...rope, key: `r${i}`, item: { ...rope.item, name: `Rope ${i}` } }))]} onSave={save} onClose={closed} />);
  const told = () => [...document.querySelectorAll('[role="dialog"] .sr-only[role="status"]')].map((e) => e.textContent).filter(Boolean);
  expect(told()).toEqual([]);
  await set("Search what the team shares", "rope 7"); expect(told()).toEqual(["1 thing found"]);
  await set("Search what the team shares", "boat"); expect(told()).toEqual(["Nothing fits."]);
});
