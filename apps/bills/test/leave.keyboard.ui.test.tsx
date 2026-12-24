// @vitest-environment happy-dom
// Escape in each form: it closes at once while nothing was changed, and asks before what was typed is lost.
import { type JSX, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { app: { id: "dev.mini.bills" }, context: {}, settings: {}, ui: { selectionFrom: () => () => {} }, typed: () => ({ call: async () => ({}) }), call: async () => ({}), on: () => () => {} } }));
import { BillForm } from "../src/BillForm";
import type { BillOut, PastPayment } from "../src/outlook";
import { PaymentDialog } from "../src/PaymentDialog";
import { StepBackDialog } from "../src/StepBackDialog";
import { TeamDialog } from "../src/TeamDialog";
import { rowsOf } from "../src/teamSubs";
import type { Spending } from "../src/useSpending";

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

const today = "2026-12-24", spending = { there: false } as unknown as Spending, save = async () => {};
const bill = { id: "b", name: "Rent", kind: "Home", amount: 900, every: 1, unit: "month", howOften: "1 month", next: "2027-01-01", payMyself: true, changesEachTime: false, lastDayOfMonth: false, freeTrial: false, note: "Flat 4" } as unknown as BillOut;
const payment: PastPayment = { date: "2026-12-01", amount: 900, estimated: false, paid: false };
const asha = { id: "u1", name: "Asha" }, looked = rowsOf(["Hosting", "Mailbox"].map((name, i) => ({ id: `s:${i}`, seq: i + 1, by: "u1", at: 0, value: { kind: "sub" as const, name, amount: 100, currency: "EUR", every: 1, unit: "month" as const, start: "2027-01-01", owner: asha } })), today);
type Form = [name: string, form: () => JSX.Element, /** A field, and what is put into it. `true` presses it. */ label: string, value: string | true];
const FORMS: Form[] = [
  ["Add bill, the name", () => <BillForm spending={spending} onSave={save} onClose={closed} />, "Name", "Music"],
  ["Add bill, a tick", () => <BillForm spending={spending} onSave={save} onClose={closed} />, "I pay this myself", true],
  ["Edit bill, the amount", () => <BillForm bill={bill} spending={spending} onSave={save} onClose={closed} />, "Amount", "950"],
  ["Edit bill, the note", () => <BillForm bill={bill} spending={spending} onSave={save} onClose={closed} />, "Note", "Flat 4, second floor"],
  ["A payment, what it came to", () => <PaymentDialog bill={bill} payment={payment} today={today} spending={spending} onSave={save} onClose={closed} />, "What it came to", "912"],
  ["Paid", () => <PaymentDialog paying bill={bill} payment={payment} today={today} spending={spending} onSave={save} onClose={closed} />, "What it came to", "912"],
  ["Add a subscription", () => <TeamDialog team="Team" currency="EUR" today={today} onSave={save} onClose={closed} />, "Name", "Design tool"],
  ["Add a subscription, the seats", () => <TeamDialog team="Team" currency="EUR" today={today} onSave={save} onClose={closed} />, "Seats paid for", "10"],
  ["Add a subscription, a free trial", () => <TeamDialog team="Team" currency="EUR" today={today} onSave={save} onClose={closed} />, "It is a free trial", true],
  ["Find someone to look after them", () => <StepBackDialog team="Team" rows={looked} me={{ ...asha, manages: false }} onSave={save} onClose={closed} />, "Mailbox", true],
  ["Share a bill with the team", () => <TeamDialog team="Team" bill={bill} currency="EUR" today={today} onSave={save} onClose={closed} />, "Good to know", "Ask Asha to cancel"],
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
