// @vitest-environment happy-dom
// The calendar over the real worker: what a month shows, a day opened with the keyboard, and a payment marked there and taken back.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as { id: string; enabled?: boolean }[],
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle, selectionFrom: () => () => {} },
    typed: () => ({ call }), call, request: () => Promise.resolve(shell.apps),
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; }, onActive: () => () => {},
  } };
});
import { App } from "../src/App";
import { spendingBeside } from "./neighbour";
import { fakeSchedule } from "./schedule";

let host: ReturnType<typeof createTestHost>, spending: ReturnType<typeof spendingBeside>, schedule: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: unknown) => host.run<{ bill: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const add = (name: string, amount: number, x: Record<string, unknown> = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-27", ...x });
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(async () => {
  spending = spendingBeside(); schedule = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: schedule.caps, actions: spending.actions });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.settings = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args); shell.apps = [];
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: (q.includes("860") || q.includes("1080")) && wide, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "INR" });
  boxes();
  vi.stubGlobal("miniHome", { country: "GB", dates: "en-GB", numbers: "en-GB", first: 1, off: [6, 7] });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const day = (d: string) => root.querySelector<HTMLElement>(`.bi-day[data-day="${d}"]`) as HTMLElement;
const here = () => (document.activeElement as HTMLElement | null)?.dataset.day;
/** Enter on a focused button: the page sees a click without a pointer. */
const enter = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(20); };
const text = (sel: string) => root.querySelector(sel)?.textContent ?? "";

describe("the calendar of bills", () => {
  let rent = "";
  beforeEach(async () => {
    rent = (await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" })).bill.id;
    await add("Music", 119, { next: "2026-12-28" }); await add("Phone", 299, { next: "2026-12-28", payMyself: true }); await add("Water", 80, { next: "2026-12-28", changesEachTime: true });
    await mount();
    await press("Calendar");
  });

  it("shows the month with its total, what is left, a total for each week and the bills on their days", async () => {
    expect([...root.querySelectorAll('[role="tab"]')].length).toBeLessThanOrEqual(5);
    expect(text("#bi-cal-month")).toBe("December");
    expect(text(".bi-cal-sum")).toContain("About ₹25,498 in all");
    expect(day("2026-12-20").getAttribute("aria-label")).toBe("Sunday 20 December, 1 bill, ₹25,000, 1 late");
    expect(day("2026-12-20").textContent).toContain("Late");
    expect(day("2026-12-28").getAttribute("aria-label")).toBe("Monday 28 December, 3 bills, about ₹498, 1 to pay");
    expect(day("2026-12-28").querySelector(".bi-day-more")?.textContent).toBe("1 more");
    expect(day("2026-12-24").getAttribute("aria-current")).toBe("date");
    expect([...root.querySelectorAll(".bi-week-sum:not([data-none])")].map((e) => e.textContent)).toEqual(["Week", "Week total ₹25,000", "Week total about ₹498"]);
    const names = () => [...root.querySelectorAll('[role="grid"] [role="columnheader"]')].map(nameOf);
    expect(names()).toHaveLength(8);
    expect(names()[0]).toBe("Monday");
    // Where the week begins on Sunday, so does the grid.
    vi.stubGlobal("miniHome", { country: "US", dates: "en-US", numbers: "en-US", first: 7, off: [6, 7] });
    await press("Next month");
    expect(names()[0]).toBe("Sunday");
  });

  it("is one Tab stop that the arrows move by day, week and month, also into the next month", async () => {
    const stops = () => [...root.querySelectorAll<HTMLElement>(".bi-day")].filter((b) => b.tabIndex === 0).map((b) => b.dataset.day);
    expect(stops()).toEqual(["2026-12-24"]);
    day("2026-12-24").focus();
    for (const [k, to] of [["ArrowRight", "2026-12-25"], ["ArrowDown", "2027-01-01"], ["ArrowUp", "2026-12-25"], ["Home", "2026-12-21"], ["End", "2026-12-27"], ["PageDown", "2027-01-27"], ["PageUp", "2026-12-27"]] as const) {
      await key(document.activeElement ?? root, k);
      expect(here()).toBe(to);
      expect(stops()).toEqual([to]);
    }
  });

  it("opens a day with Enter under the grid, marks a payment there and takes it back, and Escape goes back to the day", async () => {
    await enter(day("2026-12-20"));
    expect(document.activeElement?.className).toBe("bi-under");
    expect(text(".bi-day-sum")).toBe("₹25,000 for 1 bill. ₹25,000 not marked as paid.");
    await press("Mark Rent as paid");
    expect(day("2026-12-20").getAttribute("aria-label")).toBe("Sunday 20 December, 1 bill, ₹25,000, paid");
    expect(day("2026-12-20").querySelector(".bi-chip-state")?.textContent).toBe("Paid");
    expect(text(".bi-under .bi-state")).toBe("Paid 24 Dec");
    await press("Undo");
    expect(text(".bi-under .bi-state")).toBe("Late, not marked as paid");
    await press("Mark Rent as paid");
    await press("Mark Rent as not paid");
    expect(day("2026-12-20").getAttribute("aria-label")).toContain("1 late");
    await press("Undo");
    expect(text(".bi-under .bi-state")).toBe("Paid 24 Dec");
    await key(root.querySelector(".bi-under") ?? root, "Escape");
    expect(root.querySelector(".bi-under")).toBeNull();
    expect(here()).toBe("2026-12-20");
  });

  it("asks what a bill that changes came to, and offers no mark for one that pays itself", async () => {
    await run("bills.update.v1", { id: (await run("bills.bill.v1", { name: "Phone" })).bill.id, changesEachTime: true });
    await act(async () => { for (const fn of shell.listeners.get("visibility") ?? []) fn(true); });
    await settle(80);
    await enter(day("2026-12-28"));
    expect(buttons().filter((b) => b.closest(".bi-under") && /^Mark /.test(nameOf(b))).map(nameOf)).toEqual(["Mark Phone as paid"]);
    await press("Mark Phone as paid");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Payment of 28 December 2026");
  });

  it("opens the form with the day filled in, and has the new bill on it", async () => {
    await enter(day("2026-12-30"));
    expect(text(".bi-day-sum")).toBe("Nothing is due on this day.");
    await press("Add a bill on this day");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement, field = (label: string) => [...dialog.querySelectorAll("input")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))) as HTMLInputElement;
    for (const [label, v] of [["Name", "Gym"], ["Amount", "1500"]] as const) await act(async () => { const f = field(label); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { dialog.querySelector<HTMLElement>(".df .btn.primary")?.click(); });
    await settle();
    expect(day("2026-12-30").getAttribute("aria-label")).toBe("Wednesday 30 December, 1 bill, ₹1,500");
  });

  it("goes to other months and back, as far as something is known, and says when a month is empty", async () => {
    expect((button("Previous month") as HTMLButtonElement).disabled).toBe(true);
    await run("bills.add.v1", { name: "Course", amount: 70, howOften: "once", next: "2026-09-10" });
    await act(async () => { for (const fn of shell.listeners.get("visibility") ?? []) fn(true); });
    await settle(80);
    await press("Previous month");
    expect(text("#bi-cal-month")).toBe("November");
    expect(text(".bi-cal-sum")).toBe("Nothing is due in November");
    await press("This month");
    expect(text("#bi-cal-month")).toBe("December");
    expect(here()).toBe("2026-12-24");
    expect(buttons().some((b) => nameOf(b) === "This month")).toBe(false);
  });

  it("keeps its month and day while a bill is open beside it, and after", async () => {
    wide = true;
    await act(async () => { render(null, root); render(<App />, root); });
    await settle();
    await press("Calendar");
    await press("Next month");
    await enter(day("2027-01-20"));
    const aside = () => root.querySelector("aside");
    expect(aside()?.getAttribute("aria-label")).toBe("Wednesday 20 January 2027");
    expect(document.activeElement).toBe(aside());
    await act(async () => { aside()?.querySelector<HTMLElement>(`li[data-id="${rent}"] button`)?.click(); });
    await settle();
    expect(aside()?.getAttribute("aria-label")).toBe("Rent");
    await press("Close");
    await settle(30);
    expect(aside()?.getAttribute("aria-label")).toBe("Wednesday 20 January 2027");
    expect(document.activeElement?.closest("li")?.dataset.id).toBe(rent);
    await press("Costs");
    expect(aside()).toBeNull();
    await press("Calendar");
    expect(text("#bi-cal-month")).toBe("January 2027");
    await key(aside() ?? root, "Escape");
    await settle(30);
    expect(aside()).toBeNull();
    expect(here()).toBe("2027-01-20");
  });
});
