// @vitest-environment happy-dom
// "Remind me" about an item: a time is chosen, the reminder is asked of Mini with the item it opens, and a refusal is said in the dialog.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RemindMeDialog, remindSaid } from "./remindMe";

let root: HTMLElement;
const about = { app: "dev.mini.invoices", params: { invoice: "i1" } };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

it("sets the reminder for the time that was chosen, kept until done when ticked, and says so", async () => {
  const invoke = vi.fn(async (_a: string, input: unknown) => ({ status: "ok", output: { id: "r1", nextAt: Date.parse((input as { at: string }).at) } })), onSet = vi.fn(), onClose = vi.fn();
  act(() => { render(h(RemindMeDialog, { what: { text: "Look at invoice 7", about }, invoke, onSet, onClose }), root); });
  expect([...document.querySelectorAll('[role="radio"]')].map((r) => r.querySelector(".mini-remind-label")?.textContent).at(-1)).toBe("Another time");
  act(() => { button("Tomorrow morning").click(); });
  expect(button("Tomorrow morning").getAttribute("aria-checked")).toBe("true");
  act(() => { (document.querySelector('.mini-remind input[type="checkbox"]') as HTMLInputElement).click(); });
  act(() => { button("Set reminder").click(); });
  await settle();
  const due = new Date(); due.setDate(due.getDate() + 1); due.setHours(9, 0, 0, 0);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0]![0]).toBe("platform.reminder.set.v1");
  expect(invoke.mock.calls[0]![1]).toMatchObject({ text: "Look at invoice 7", about, keep: true });
  expect(Date.parse((invoke.mock.calls[0]![1] as { at: string }).at)).toBe(due.getTime());
  expect(onSet.mock.calls[0]![0]).toMatch(/^Reminder set for tomorrow at /);
  expect(onClose).toHaveBeenCalled();
});

it("takes a day and time of one's own, and says in the dialog when Mini did not take it", async () => {
  const invoke = vi.fn(async () => ({ status: "pending" })), onClose = vi.fn();
  act(() => { render(h(RemindMeDialog, { what: { text: "Dune", about }, invoke, onClose }), root); });
  act(() => { button("Another time").click(); });
  expect(document.querySelector('.mini-remind-own input[type="date"]')).not.toBeNull();
  act(() => { button("Set reminder").click(); });
  await settle();
  expect(document.body.textContent).toContain("It waits for your answer in Requests.");
  expect(onClose).not.toHaveBeenCalled();
});

it("Enter on a time sets the reminder for it, and the arrows move between times", async () => {
  const invoke = vi.fn(async () => ({ status: "ok", output: { id: "r1", nextAt: Date.now() + 3_600_000 } })), onClose = vi.fn();
  act(() => { render(h(RemindMeDialog, { what: { text: "Look at invoice 7", about }, invoke, onClose }), root); });
  const group = document.querySelector('[role="radiogroup"]') as HTMLElement;
  act(() => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.querySelector('[role="radio"][aria-checked="true"] .mini-remind-label')?.textContent).toBe(document.querySelectorAll('[role="radio"] .mini-remind-label')[1]?.textContent);
  act(() => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
  expect([invoke.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
});

it("a day that has passed is said at its own boxes, until one of them is another", async () => {
  const invoke = vi.fn(async () => ({ status: "ok", output: { id: "r1", nextAt: 0 } }));
  act(() => { render(h(RemindMeDialog, { what: { text: "Dune", about }, invoke, onClose: vi.fn() }), root); });
  act(() => { button("Another time").click(); });
  const day = document.querySelector('.mini-remind-own [aria-label="Day"]') as HTMLInputElement, time = document.querySelector('[aria-label="Time"]') as HTMLInputElement;
  const put = (value: string) => act(() => { day.value = value; day.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(day.hasAttribute("aria-invalid")).toBe(false);
  put("2001-01-01");
  act(() => { button("Set reminder").click(); });
  await settle();
  expect(invoke).not.toHaveBeenCalled();
  for (const box of [day, time]) {
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Choose a day and a time that are still ahead.");
  }
  put("2101-01-01");
  expect(day.hasAttribute("aria-invalid")).toBe(false);
});

it("says the right day late in the evening before the clocks go forward", () => {
  const prior = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    // Sunday 29 March 2026 has 23 hours, so 24 hours after half past eleven on Saturday it is Monday.
    const now = new Date(2026, 2, 28, 23, 30).getTime();
    expect(remindSaid(new Date(2026, 2, 29, 9).getTime(), now)).toMatch(/^tomorrow at /);
    expect(remindSaid(new Date(2026, 2, 30, 9).getTime(), now)).not.toMatch(/tomorrow/);
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});
