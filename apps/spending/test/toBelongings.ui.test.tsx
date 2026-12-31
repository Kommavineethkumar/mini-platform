// @vitest-environment happy-dom
// "Keep it in Belongings" on an entry: when it is offered, what is sent, and what is said when Belongings does not take it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (orig) => {
  const call = async () => ({});
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: { call, typed: () => ({ call }), cap: async () => ({}), settings: {}, on: () => () => {}, intents: { send } } };
});
import type { EntryOut } from "../src/answers";
import { EntryForm } from "../src/EntryForm";
import type { Desk } from "../src/shared";

let root: HTMLElement;
beforeEach(() => { send.mockReset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); document.body.replaceChildren(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(name) && !b.closest("[hidden]"));
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); }); await settle(); };
const KEEP = "Keep it in Belongings";
const desk = { today: "2026-12-24", setup: { currency: { code: "INR", symbol: "₹" }, categories: [{ id: "home", name: "Home", hidden: false, limit: null }], limit: null, months: [] }, money: { cash: { code: "INR", scale: 2 }, say: String }, tell() {}, fail() {}, refresh: async () => {} } as unknown as Desk;
const ENTRY: EntryOut = { id: "e", date: "2026-12-20", amount: 32999.5, currency: "INR", what: "Washing machine", category: "Home", moneyBack: false };
async function show(entry: Partial<EntryOut> = {}) {
  const onClose = vi.fn();
  await act(async () => { render(<EntryForm desk={desk} entry={{ ...ENTRY, ...entry }} onClose={onClose} />, root); });
  await settle();
  return onClose;
}

it("waits under More details, sends the name, the price and the day as they are saved, and closes", async () => {
  send.mockResolvedValue({ ok: true, status: "done" });
  const onClose = await show();
  expect(button(KEEP)).toBeUndefined();
  await press("More details");
  await press(KEEP);
  expect(send.mock.calls).toEqual([[{ intent: "create.belonging", data: { title: "Washing machine", date: "2026-12-20", amount: 32999.5, currency: "INR" } }]]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("sends no note, and no name when there is none", async () => {
  send.mockResolvedValue({ ok: true, status: "done" });
  await show({ what: "", note: "Paid with the joint card" });
  await press(KEEP);
  expect(send.mock.calls[0]?.[0].data).toEqual({ date: "2026-12-20", amount: 32999.5, currency: "INR" });
});

it("is not offered for money back, nor while something is unsaved", async () => {
  await show({ moneyBack: true });
  expect(document.body.textContent).toContain("A refund: it lowers the total");
  expect(button(KEEP)).toBeUndefined();
  act(() => render(null, root));
  await show({ note: "Bosch" });
  expect(button(KEEP)).toBeDefined();
  const what = [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.value === "Washing machine") as HTMLInputElement;
  const type = async (v: string) => { await act(async () => { what.value = v; what.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await type("Washing machine, new");
  expect(button(KEEP)).toBeUndefined();
  await type("Washing machine");
  expect(button(KEEP)).toBeDefined();
});

it("names the Library when Belongings is not there, says nothing when the person let it be, and why when it went wrong", async () => {
  const onClose = await show({ note: "Bosch" });
  send.mockResolvedValue({ ok: false, status: "none" });
  await press(KEEP);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Belongings is not here. Add it from the Library, then try again.");
  send.mockResolvedValue({ ok: false, status: "cancelled" });
  await press(KEEP);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  send.mockResolvedValue({ ok: false, status: "failed", error: { code: "internal", message: "The window is closing." } });
  await press(KEEP);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("The window is closing.");
  expect(onClose).not.toHaveBeenCalled();
});
