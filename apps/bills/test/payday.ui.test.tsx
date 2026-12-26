// @vitest-environment happy-dom
// Saying when one is paid, over the real worker: nothing before it, the dialog, the line on top of the list and what it opens, the mark
// in the calendar, and taking it away with a way back.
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
const text = (sel: string) => root.querySelector(sel)?.textContent ?? "";
const field = (label: string) => { const l = [...document.querySelectorAll<HTMLLabelElement>("label.lbl")].find((x) => x.textContent?.startsWith(label)); const el = l && document.getElementById(l.htmlFor); if (!el) throw new Error(`No field ${label}`); return el as HTMLInputElement; };
const choose = async (label: string, value: string) => { const el = field(label); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const type = async (label: string, value: string) => { const el = field(label); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";

describe("when you are paid", () => {
  beforeEach(async () => {
    await add("Rent", 25_000, { payMyself: true, next: "2026-12-20" }); await add("Music", 119); await add("Car insurance", 30_000, { next: "2027-03-12", howOften: "1 year" });
    await mount();
  });

  it("shows nothing until it is set from More, then one line that opens to the bills and the pay periods after", async () => {
    expect(root.textContent).not.toMatch(/paid on|payday/i);
    await press("More");
    expect(buttons().filter((b) => b.getAttribute("role") === "menuitem").length).toBeLessThanOrEqual(10);
    await press("When you are paid");
    expect(dialog()).toContain("Next on Friday 1 January, then on Monday 1 February.");
    await choose("Day of the month", "working");
    expect(dialog()).toContain("Next on Thursday 31 December, then on Friday 29 January.");
    expect(dialog()).not.toContain("On a weekend");
    await choose("Day of the month", "1");
    await press("More details");
    await type("What you set aside", "20,000");
    await press("Save");
    expect(text(".bi-pay .mini-disc-title")).toBe("₹25,119 in 2 bills before you are paid on Friday 1 January");
    expect(text(".bi-pay .mini-disc-sub")).toBe("₹25,000 of it is late. ₹5,119 short of the ₹20,000 you set aside.");
    await press("₹25,119 in 2 bills");
    expect([...root.querySelectorAll(".bi-pay ul[aria-label] li .bi-state")].map((e) => e.textContent)).toEqual(["20 Dec · Late, not marked as paid", "In 3 days, 27 Dec · Comes out by itself"]);
    expect(text(".bi-pay-after")).toBe("After that, ₹25,119 in 2 bills until you are paid again on Monday 1 February.Of the next six pay periods, 1 Mar to 31 Mar costs the most, ₹55,119, because of Car insurance.");
    const bars = [...root.querySelectorAll(".bi-pay .bi-bar-name")].map((e) => e.textContent);
    expect(bars).toHaveLength(6);
    expect(bars[2]).toBe("1 Mar to 31 Mar ₹35,119 short");
    expect(root.querySelectorAll(".bi-pay .bi-track[data-strong]")).toHaveLength(1);
    await press("Mark Rent as paid");
    expect(text(".bi-pay .mini-disc-title")).toBe("₹119 in 1 bill before you are paid on Friday 1 January");
    expect(root.querySelector(".bi-pay-late")?.textContent).not.toContain("late");
  });

  it("marks the day in the calendar, wide and narrow, and opens the dialog from there", async () => {
    await run("bills.payday.set.v1", { every: "2 weeks", from: "2027-01-08" });
    await mount(); await act(async () => { for (const f of shell.listeners.get("events.lagged") ?? []) f({}); }); await settle(100);
    await press("Calendar");
    expect(day("2026-12-25").getAttribute("aria-label")).toBe("Friday 25 December, payday");
    expect(day("2026-12-25").querySelector('[data-mark="payday"]')?.textContent).toBe("Payday");
    expect(day("2026-12-25").querySelector(".bi-day-paid")).not.toBeNull();
    expect(day("2026-12-27").querySelector('[data-mark="payday"]')).toBeNull();
    expect(text('.bi-agenda [data-mark="payday"]')).toContain("Payday");
    await press("Payday. Change when you are paid");
    expect(dialog()).toContain("Next on Friday 25 December, then on Friday 8 January.");
  });

  it("is taken away again, and Undo brings it back", async () => {
    await press("More"); await press("When you are paid"); await press("Save");
    await press("More"); await press("When you are paid");
    await press("Remove when you are paid");
    expect(root.querySelector(".bi-pay")).toBeNull();
    await press("Undo");
    expect(text(".bi-pay .mini-disc-title")).toContain("before you are paid on Friday 1 January");
  });

  it("asks for what is missing beside its field", async () => {
    await press("More"); await press("When you are paid");
    await choose("How often", "2 weeks"); await press("Save");
    expect(dialog()).toContain("Choose a day you are paid.");
    await choose("How often", "twice a month"); await choose("Second day", "1"); await press("Save");
    expect(dialog()).toContain("Choose two different days.");
    expect(host.kv.has("payday")).toBe(false);
  });
});
