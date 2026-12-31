// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  handled: {} as Record<string, (input: unknown) => unknown>,
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as { id: string; enabled?: boolean }[],
  linkable: [] as unknown[], shown: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    handle: (name: string, fn: (input: unknown) => unknown) => { shell.handled[name] = fn; return () => { delete shell.handled[name]; }; }, app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle, selectionFrom: () => () => {} },
    shared: { show: (i: unknown) => { shell.shown.push(i); }, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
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
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
const run = (action: string, input: unknown) => host.run<{ bill: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => root.textContent ?? "";
/** Presses the main button of the open dialog. */
const confirm = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".df .btn.primary")?.click(); }); await settle(); };
const add = (name: string, amount: number, x: Record<string, unknown> = {}) => run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-27", ...x });
const stored = async () => (await host.run<{ bills: Record<string, unknown>[] }>(worker, "bills.list.v1", {})).bills;
const group = (title: string) => [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title)?.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(async () => {
  spending = spendingBeside(); schedule = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: schedule.caps, actions: spending.actions });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.settings = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args); shell.apps = [];
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "INR" });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("being told ahead", () => {
  it("is a week for a yearly bill until something else is chosen, and offers the reminder it comes with", async () => {
    await mount();
    await press("Add bill"); await type("Name", "Insurance"); await type("Amount (₹)", "900"); await press("More details");
    const tell = () => [...document.querySelectorAll("select")].find((x) => [...(x.labels ?? [])].some((l) => l.textContent === "Tell me before it is paid")) as HTMLSelectElement;
    const pick = async (el: HTMLSelectElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
    expect(tell().value).toBe("0");
    const often = [...document.querySelectorAll("select")].find((x) => [...(x.labels ?? [])].some((l) => l.textContent === "How often")) as HTMLSelectElement;
    await pick(often, "1 year"); await type("Next payment", "2027-03-01");
    expect(tell().value).toBe("7");
    expect(dialog()?.textContent).toContain("which is off. Turn it on");
    await press("Turn it on");
    expect(dialog()?.textContent).toContain("Once for each payment, in the morning reminder.");
    expect(schedule.entries.size).toBe(1);
    const amount = await type("Amount (₹)", "900");
    await act(async () => { amount.form?.requestSubmit(); }); await settle();
    expect(await stored()).toMatchObject([{ name: "Insurance", toldAhead: 7 }]);
    expect((await stored())[0]).not.toHaveProperty("tellAhead");
  });
});

describe("first run", () => {
  it("offers one thing to do, and adds a bill with Enter", async () => {
    await mount();
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    expect(text()).toContain("Amounts are in Indian rupees.");
    await press("Add bill");
    await type("Name", "Music");
    await type("Next payment", "2026-12-27");
    const amount = await type("Amount (₹)", "1,119");
    await act(async () => { amount.form?.requestSubmit(); }); await settle(); // what Enter does in a browser
    expect(dialog()).toBeNull();
    expect(group("Next 7 days")).toContain("MusicIn 3 days, 27 Dec · every month ₹1,119");
    expect(text()).toContain("₹1,119 still to come in December");
    expect(text()).toContain("Added: Music");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Bills", "1 bill this week");
    expect(await stored()).toMatchObject([{ kind: "Subscription", payMyself: false }]);
    await press("Undo");
    expect(text()).toContain("See your bills before they are due");
  });
  /** Types a line on the empty screen, or over the list, and presses Enter. */
  const line = async (words: string) => { const el = await type("A bill in one line", words); await act(async () => { el.form?.requestSubmit(); }); await settle(); return el; };
  it("keeps the next bill that is typed while the one before is still being saved", async () => {
    await mount();
    await line("Rent 900");
    const call = shell.call; let go = () => {}; const gate = new Promise<void>((r) => { go = r; });
    shell.call = async (action, input) => { if (action === "bills.add.v1") await gate; return call(action, input); };
    await line("Water 40");
    const el = await type("A bill in one line", "Water 40Music 5");
    go(); await settle(); await settle();
    expect((await stored()).map((b) => b.name).sort()).toEqual(["Rent", "Water"]);
    expect(el.value).toBe("Music 5");
  });
  it("makes the first bills from one line each, with the reading in sight", async () => {
    await mount();
    await type("A bill in one line", "Netflix 649 monthly on the 5th");
    expect(root.querySelector("#bi-line-says")?.textContent).toBe("Netflix, ₹649 every month, next on 5 January 2027");
    await line("Netflix 649 monthly on the 5th");
    expect(group("Next month and after")).toContain("NetflixIn 12 days, 5 Jan · every month ₹649");
    expect(text()).toContain("On average ₹649 a month, ₹7,788 a year");
    // The line stays for the next one until it is put away, and is not there another time.
    await line("Rent 12,000 on the 1st");
    expect(await stored()).toMatchObject([{ name: "Rent", kind: "Home" }, { name: "Netflix", kind: "Subscription" }]);
    await press("Close the line");
    expect(root.querySelector(".bi-line")).toBeNull();
  });
  it("says what a line lacks, and keeps it", async () => {
    await mount();
    const el = await line("Rent");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Add the amount, like Music 119 monthly on the 5th.");
    expect(el.value).toBe("Rent"); expect(await stored()).toEqual([]);
  });
  it("starts from a common bill, with the amount left to type", async () => {
    await mount();
    await press("Electricity");
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    const el = document.activeElement as HTMLInputElement;
    expect([el.value, el.selectionStart]).toEqual(["Electricity about  monthly on the 15th", 18]);
    await line("Electricity about 800 monthly on the 15th");
    expect(await stored()).toMatchObject([{ name: "Electricity", changesEachTime: true, amount: 800, next: "2027-01-15" }]);
  });
  it("has the line ready when Mini asks for the first step, and leaves a list with bills alone", async () => {
    shell.view.params = { startWith: "first" };
    await mount();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("A bill in one line");
    (document.activeElement as HTMLElement).blur();
    await act(async () => { send("params", { startWith: "first" }); }); await settle();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("A bill in one line");
    await add("Music", 119); await act(async () => { send("events.lagged", null); }); await settle(100);
    const was = root.innerHTML;
    await act(async () => { send("params", { startWith: "first" }); }); await settle();
    expect(root.innerHTML).toBe(was); expect(root.querySelector(".bi-line")).toBeNull();
  });
  it("takes a bill that comes once, which the person marks themselves", async () => {
    await mount();
    await press("Add bill");
    await type("Name", "School fee"); await type("Amount (₹)", "20,000");
    const often = [...document.querySelectorAll("select")].find((s) => s.labels?.[0]?.textContent === "How often");
    if (!often) throw new Error("No “How often”");
    await act(async () => { often.value = "once"; often.dispatchEvent(new Event("change", { bubbles: true })); often.dispatchEvent(new Event("input", { bubbles: true })); });
    await confirm();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Choose the day it is due.");
    await type("Due on", "2026-12-26"); await confirm();
    expect(group("Next 7 days")).toContain("School feeIn 2 days, 26 Dec · once");
    expect(text()).toContain("Added: School feeDue in 2 days, 26 Dec");
    await press("Mark School fee as paid"); await press("Dismiss"); await settle(500);
    await press("Ended (1)");
    expect(text()).toContain("Paid 24 Dec · once");
    expect(text()).not.toContain("a yearIt was");
    await press("School fee, ₹20,000, paid 24 December, once"); await press("Edit");
    expect([...document.querySelectorAll("select")].some((s) => s.value === "once")).toBe(true);
  });
  it("says beside each field what is missing, and keeps what was typed", async () => {
    await mount();
    await press("Add bill"); await confirm();
    const alert = () => dialog()?.querySelector('[role="alert"]')?.textContent;
    expect(alert()).toContain("Give the bill a name");
    await type("Name", "Gym"); await confirm();
    expect(alert()).toBe("Type the amount.");
    await type("Amount (₹)", "free"); await confirm();
    expect(alert()).toContain("as a number");
    await type("Amount (₹)", "20"); await confirm();
    expect(alert()).toBe("Choose the day of the next payment.");
    await type("Next payment", "2027-01-05"); await press("More details");
    await type("How it is paid", "4242 4242 4242 4242"); await confirm();
    expect(alert()).toContain("looks like a whole card number");
    await type("How it is paid", "Visa card"); await confirm();
    expect(await stored()).toMatchObject([{ name: "Gym", paidWith: "Visa card", next: "2027-01-05" }]);
  });
  it("asks about the last day of a short month only when it can mean two things", async () => {
    await mount();
    await press("Add bill");
    await type("Name", "Rent"); await type("Amount (₹)", "5");
    await type("Next payment", "2027-01-31");
    expect(dialog()?.textContent).not.toContain("Always on the last day");
    await type("Next payment", "2027-02-28");
    await act(async () => { [...(dialog()?.querySelectorAll<HTMLLabelElement>("label.mini-check") ?? [])].find((l) => l.textContent?.startsWith("Always on"))?.querySelector("input")?.click(); });
    await confirm();
    expect(await stored()).toMatchObject([{ lastDayOfMonth: true }]);
  });
});

describe("the list", () => {
  beforeEach(async () => {
    await add("Rent", 25_000, { next: "2026-12-20", payMyself: true });
    await add("Music", 119);
    await add("Newspaper", 1499, { howOften: "1 year", next: "2027-01-05", cancelDaysBefore: 3 });
    await add("Electricity", 1800, { next: "2026-12-12", changesEachTime: true, payMyself: true });
  });

  it("groups by when, with what waits and what to decide first", async () => {
    await mount();
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Decide soon", "To pay", "Next 7 days", "Next month and after"]);
    expect(group("Decide soon")).toContain("Cancel Newspaper by 2 Jan to avoid ₹1,499");
    expect(group("To pay")).toContain("RentWas due 20 Dec · every month");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Bills", "2 to pay");
  });
  it("finds a bill by typing once there are many, by its name or how it is paid", async () => {
    for (let i = 0; i < 7; i++) await add(`Bill ${i}`, 100 + i);
    await mount();
    expect(root.querySelector('input[type="search"]')).toBeNull();
    await add("बिजली का बिल", 900, { paidWith: "UPI, salary account" });
    await act(async () => { render(null, root); }); await mount();
    for (const words of ["बिजली", "salary"]) {
      await type("Search your bills", words); await settle();
      expect([...root.querySelectorAll(".mini-lr-title")].map((t) => t.textContent)).toEqual(["बिजली का बिल"]);
    }
    await type("Search your bills", "zzz"); await settle();
    await press("Show all bills");
    expect(root.querySelectorAll("li[data-id]")).toHaveLength(12);
  });
  it("marks as paid where it stands, once, keeps the keyboard there, and undoes it", async () => {
    await mount();
    await press("Mark Rent as paid");
    expect(nameOf(document.activeElement ?? root)).toBe("Rent, marked as paid");
    expect(group("To pay")).toContain("Rent"); // in its place while Undo is on screen
    await press("Rent, marked as paid");
    expect((await stored()).find((b) => b.name === "Rent")).toMatchObject({ next: "2027-01-20", waiting: 0 });
    await press("Undo");
    expect((await stored()).find((b) => b.name === "Rent")).toMatchObject({ next: "2026-12-20", waiting: 1 });
    expect(has("Mark Rent as paid")).toBe(true);
  });
  it("offers Paid only for what is due or near; a later one is marked from the bill itself", async () => {
    await add("Gas", 900, { next: "2027-02-10", payMyself: true });
    await mount();
    expect([has("Mark Rent as paid"), has("Mark Gas as paid")]).toEqual([true, false]);
    await press("Gas, ");
    expect(has("Paid already")).toBe(true);
  });
  it("asks what it came to when the amount changes each time", async () => {
    await mount();
    await press("Mark Electricity as paid");
    expect(dialog()?.textContent).toContain("Paid: Electricity");
    await key(await type("What it came to (₹)", "2140"), "Enter");
    expect(dialog()).toBeNull();
    expect(group("Next month and after")).toContain("about ₹2,140");
    await press("Electricity");
    expect(dialog()?.textContent).toContain("12 December 2026Paid 24 Dec₹2,140");
  });
  it("keeps or cancels before the last day, each with a way back", async () => {
    await mount();
    await press("Keep Newspaper");
    expect(group("Decide soon")).toBe("");
    expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    await press("I cancelled Newspaper");
    expect(text()).toContain("The company is not told.");
    await press("Cancelled (1)");
    expect(root.querySelector(".bi-over")?.textContent).toContain("You no longer pay ₹1,499 a year");
    await press("Newspaper"); await press("Use it again");
    expect(group("Decide soon")).toContain("Newspaper");
  });
  it("keeps the old price when it changed, and forgets a mistake", async () => {
    await mount();
    await press("Music"); await press("Edit");
    expect(dialog()?.textContent).not.toContain("The price changed");
    await type("Amount (₹)", "149");
    await press("Save changes");
    expect((await host.run<{ prices: unknown[] }>(worker, "bills.bill.v1", { name: "Music" })).prices).toEqual([{ amount: 119, from: "2026-12-24" }, { amount: 149, from: "2026-12-27" }]);
    await press("Edit"); await type("Amount (₹)", "159");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Fix a mistake")?.click(); });
    await press("Save changes");
    expect((await host.run<{ prices: { amount: number }[] }>(worker, "bills.bill.v1", { name: "Music" })).prices.map((p) => p.amount)).toEqual([119, 159]);
  });
  it("sends only what was changed, so a payment that waits is not touched by a note", async () => {
    await mount();
    await press("Rent"); await press("Edit"); await press("More details");
    await type("Note", "Ask Sam");
    await press("Save changes");
    expect((await stored()).find((b) => b.name === "Rent")).toMatchObject({ note: "Ask Sam", waiting: 1, next: "2026-12-20" });
    await press("Edit"); await press("Save changes");
    expect(dialog()?.getAttribute("aria-label") ?? dialog()?.textContent).toContain("Rent"); // nothing changed: only the form goes
  });
  it("corrects a past payment", async () => {
    await mount();
    await press("Rent"); await press("Change the payment of 20 December 2026");
    await act(async () => { document.querySelector<HTMLElement>('[role="switch"][aria-label="Paid"]')?.click(); });
    await type("What it came to (₹)", "24000");
    await press("Save");
    expect((await host.run<{ payments: unknown[] }>(worker, "bills.bill.v1", { name: "Rent" })).payments[0]).toEqual({ date: "2026-12-20", amount: 24_000, estimated: false, paid: true, paidOn: "2026-12-24" });
  });
  it("takes the day a payment was really paid, never one to come", async () => {
    await mount();
    await press("Rent"); await press("Change the payment of 20 December 2026");
    expect(document.querySelector('[aria-label="Paid on"]') ?? [...document.querySelectorAll("label")].find((l) => l.textContent === "Paid on")).toBeFalsy();
    await act(async () => { document.querySelector<HTMLElement>('[role="switch"][aria-label="Paid"]')?.click(); });
    await type("Paid on", "2026-12-28"); await press("Save");
    expect(document.body.textContent).toContain("This day is still to come.");
    await type("Paid on", "2026-12-21"); await press("Save");
    expect((await host.run<{ payments: unknown[] }>(worker, "bills.bill.v1", { name: "Rent" })).payments[0]).toMatchObject({ date: "2026-12-20", paid: true, paidOn: "2026-12-21" });
    expect(document.body.textContent).toContain("Paid 21 Dec");
  });
  it("deletes with a way back", async () => {
    await mount();
    await press("Music"); await press("More for Music"); await press("Delete");
    expect(group("Next 7 days")).toBe("");
    await press("Undo");
    expect(group("Next 7 days")).toContain("Music");
  });
  it("moves between rows with the arrow keys, past rows without that button", async () => {
    await mount();
    for (const li of root.querySelectorAll("li")) li.getClientRects = () => [{}] as unknown as DOMRectList;
    const from = button("Mark Electricity as paid");
    from.focus();
    await key(from, "ArrowDown");
    expect(nameOf(document.activeElement ?? root)).toBe("Mark Rent as paid");
    await key(button("Rent, ₹25,000"), "ArrowDown");
    expect(nameOf(document.activeElement ?? root)).toContain("Music, ₹119");
  });
  it("shows the expensive month and opens it", async () => {
    await mount();
    await press("By month");
    expect(text()).toContain("January 2027 costs the most, about ₹28,418, because of Newspaper.");
    await press("January 2027");
    expect(root.querySelector('[aria-label="Bills in January 2027"]')?.textContent).toContain("Rent20 Jan₹25,000");
    await press("Newspaper5 Jan");
    expect(dialog()?.textContent).toContain("Next payment in 12 days, 5 Jan");
  });
  it("tries again when the months, or a bill's past, could not be read", async () => {
    await mount();
    const works = shell.call;
    const broken = (name: string) => { shell.call = (action, input) => (action === name ? Promise.reject(new Error("Mini is locked.")) : works(action, input)); };
    broken("bills.year.v1");
    await press("By month");
    expect(text()).toContain("The months could not be read");
    expect(text()).toContain("Mini is locked.");
    shell.call = works;
    await press("Try again");
    expect(text()).toContain("January 2027 costs the most");
    await press("Coming up");
    broken("bills.bill.v1");
    await press("Rent, ₹25,000");
    expect(dialog()?.textContent).toContain("Prices and past payments could not be read");
    shell.call = works;
    await press("Try again");
    expect(dialog()?.textContent).not.toContain("could not be read");
    expect(dialog()?.textContent).toContain("So far this year");
  });
  it("shows what each bill and each kind costs in a year", async () => {
    await mount();
    await press("Costs");
    expect([...root.querySelectorAll('[aria-labelledby="bi-each"] .bi-bar-name')].map((n) => n.textContent)).toEqual(["Rent", "Electricity", "Newspaper", "Music"]);
    expect(root.querySelector('[aria-labelledby="bi-kinds"]')?.textContent).toContain("Home 2 billsabout ₹3,21,600");
  });
  it("copies the list, and changes the currency with a way back", async () => {
    const copied = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText: copied }, configurable: true });
    await mount();
    await press("More"); await press("Copy as text");
    expect(copied).toHaveBeenCalledWith(expect.stringContaining("Rent: ₹25,000, was due 20 Dec, every month"));
    await press("More"); await press("Currency");
    const pick = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
    await act(async () => { if (pick) { pick.value = "EUR"; pick.dispatchEvent(new Event("change", { bubbles: true })); } });
    await press("Save");
    expect(group("Next 7 days")).toContain("€119");
    await press("Undo");
    expect(group("Next 7 days")).toContain("₹119");
  });
  it("opens beside the list where there is room, and Escape puts it away", async () => {
    wide = true;
    await mount();
    await press("Music");
    expect(root.querySelector("aside")?.getAttribute("aria-label")).toBe("Music");
    await key(button("Close"), "Escape");
    expect(root.querySelector("aside")).toBeNull();
  });
  it("follows a change made elsewhere, a bill asked for, and the turn of the day", async () => {
    await mount();
    const { bill } = await run("bills.paid.v1", { name: "Rent" });
    send("storage.changed", { appId: "dev.mini.bills", workspace: "local:ws_1", key: "bill:x" });
    await settle(80);
    expect(group("To pay")).not.toContain("Rent");
    await act(async () => send("params", { bill: bill.id })); await settle();
    expect(dialog()?.textContent).toContain("Rent");
    host.clock.set(new Date(2026, 11, 28, 0, 0, 5));
    await act(async () => { for (const tick of shell.ticks) tick(); }); await settle();
    expect(group("Next month and after")).toContain("Music27 Jan");
  });
  it("shows the host's words when the list cannot be read, and when a change fails", async () => {
    const real = shell.call;
    shell.call = () => Promise.reject(new Error("Bills has not been allowed to use storage.kv."));
    await mount();
    expect(text()).toContain("has not been allowed");
    shell.call = real;
    await press("Try again");
    shell.call = (a, i) => (a === "bills.paid.v1" ? Promise.reject(new Error("Try again in a moment.")) : real(a, i));
    await press("Mark Rent as paid");
    expect(text()).toContain("Try again in a moment.");
    expect(has("Mark Rent as paid")).toBe(true);
  });
});

describe("bringing in a file", () => {
  const choose = async (name: string, content: string) => {
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([content], name)] });
    await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(20);
  };
  const words = () => dialog()?.textContent ?? "";
  it("shows a file brought in from Mini in the same window, adds nothing by itself, and is turned away while a window is open", async () => {
    await mount();
    const bring = async (id: string): Promise<unknown> => { let said: unknown; await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File(["name,amount,due\nRent,800,2027-02-03\n"], "list.csv") }); }); await settle(20); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    const shown = (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
    expect(shown).toContain("1 bill to add.");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Bills first." });
  });
  it("starts on the empty screen, shows what it would add, adds it and takes it back from the window later", async () => {
    await mount();
    await press("Import it");
    await choose("list.csv", "name,amount,due\nRent,800,03/02/2027\nGift,x,\n");
    expect(words()).toContain("1 bill to add.");
    expect(words()).toContain("1 left out1 row has an amount that was not understood.");
    expect(words()).toContain("03/02/2027 is read as");
    await confirm();
    expect(text()).toContain("Rent");
    expect(document.body.textContent).toContain("Added 1 bill from list.csv.");
    await press("Undo");
    expect(document.body.textContent).toContain("Took back 1 bill from list.csv.");
    await press("Import it"); await choose("list.csv", "name,amount,due\nRent,800,03/02/2027\n"); await confirm();
    await press("More"); await press("Import bills");
    expect(words()).toContain("Last import: 1 bill from list.csv, 24 Dec.");
    await press("Take them back");
    // The message of the import is gone with it: its Undo would find nothing.
    expect([...document.querySelectorAll(".mini-toast button")].map((b) => b.textContent)).not.toContain("Undo");
    expect(await stored()).toEqual([]);
  });
  it("says why a file cannot be read, and asks for a column it did not find", async () => {
    await mount();
    await press("Import it");
    await choose("a.png", "\u0000\u0001");
    expect(words()).toContain("This is not a text file.");
    await choose("list.csv", "Wer,Zahl\nRent,8\n");
    expect(words()).toContain("Choose which columns hold the name and the amount.");
    expect(dialog()?.querySelectorAll("select, [role=combobox]").length).toBeGreaterThanOrEqual(4);
  });
});

describe("with Spending beside it", () => {
  beforeEach(async () => { shell.apps = [{ id: "dev.mini.spending", enabled: true }]; await add("Rent", 25_000, { next: "2026-12-20", payMyself: true }); await add("Music", 119, { next: "2026-12-24" }); });
  const flip = async (name: string) => { await act(async () => { document.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`)?.click(); }); await settle(); };
  const toast = () => document.querySelector(".mini-toast")?.textContent ?? "";

  it("offers a payment just marked, and one Undo takes back both", async () => {
    await mount();
    await press("Mark Rent as paid");
    await press("Add to Spending");
    expect(toast()).toContain("Marked as paid: RentIt is in Spending now.");
    expect(has("Add to Spending")).toBe(false);
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
    await press("Undo");
    expect(toast()).toContain("UndoneIt is taken out of Spending too.");
    expect(await spending.rows()).toEqual([]);
    expect(has("Mark Rent as paid")).toBe(true);
  });
  it.each([
    ["is not installed", () => { shell.apps = []; }],
    ["is turned off", () => { shell.apps = [{ id: "dev.mini.spending", enabled: false }]; }],
    ["is an older one that takes nothing from here", () => { spending.app.on = false; }],
    ["keeps another currency", async () => { await spending.run("spending.currency.set.v1", { currency: "EUR" }); }],
  ])("offers nothing when it %s", async (_why, make) => {
    await make();
    await mount();
    await press("Mark Rent as paid");
    expect(toast()).toContain("Marked as paid: Rent");
    expect(has("Add to Spending")).toBe(false);
    if (!shell.apps.length) expect(host.invoked).toEqual([]);
  });
  it("puts a past payment there, or takes it out, from the payment itself", async () => {
    await mount();
    await press("Music"); await press("Edit"); await type("Next payment", "2026-12-20"); await press("Save changes");
    await press("Change the payment of 20 December 2026");
    await flip("In Spending"); await press("Save");
    expect(toast()).toContain("Added to Spending: Music, the payment of 20 Dec.");
    expect(dialog()?.textContent).toContain("20 December 2026In Spending₹119");
    // Deleted there: the payment says how it is now, once the person is back here.
    await spending.run("spending.delete.v1", { id: (await spending.entries())[0]?.id });
    await act(async () => send("visibility", true)); await settle(80);
    expect(dialog()?.textContent).not.toContain("In Spending");
    await press("Change the payment of 20 December 2026");
    expect(document.querySelector('[role="switch"][aria-label="In Spending"]')?.getAttribute("aria-checked")).toBe("false");
    await flip("In Spending"); await press("Save");
    await press("Change the payment of 20 December 2026"); await flip("In Spending"); await press("Save");
    expect(await spending.rows()).toEqual([]);
  });
  it("writes each payment of a bill that pays itself once its switch is on, and says so", async () => {
    await mount();
    await press("Music"); await press("Edit"); await press("More details");
    expect(document.body.textContent).toContain("From today, on the day it is paid.");
    await flip("Write each payment into Spending");
    await press("Save changes");
    expect(text() + (dialog()?.textContent ?? "")).toContain("Written into Spending: Music, ₹119");
    expect(dialog()?.textContent).toContain("Each payment since 24 Dec");
    expect(await spending.rows()).toEqual(["2026-12-24 Music 119 Bills"]);
    // The next one, once the day turns while Bills is open.
    host.clock.set(new Date(2027, 0, 24, 0, 0, 5));
    await act(async () => { for (const tick of shell.ticks) tick(); }); await settle();
    expect(await spending.rows()).toHaveLength(2);
  });
  it("says why it cannot be switched on, and offers no switch for a bill paid by hand", async () => {
    await spending.run("spending.currency.set.v1", { currency: "EUR" });
    await mount();
    await press("Music"); await press("Edit"); await press("More details");
    expect(document.body.textContent).toContain("Spending is in euros and Bills is in Indian rupees, so nothing can be written there.");
    expect(document.querySelector('[aria-label="Write each payment into Spending"]')).toBeNull();
    await press("Cancel"); await press("Close");
    await press("Rent"); await press("Edit"); await press("More details");
    expect(document.body.textContent).toContain("Last day to cancel");
    expect(document.body.textContent).not.toContain("Spending");
  });
});

describe("the morning reminder", () => {
  it("is turned on with a time from More, and off again", async () => {
    await add("Music", 119);
    await mount();
    await press("More"); await press("Remind me in the morning"); // on already: Save is all that is left
    await confirm();
    expect(text()).toContain("Reminder on, at");
    expect(shell.settings).toEqual({ remind: true, remindAt: "09:00" });
    expect(schedule.entries.get("morning")).toMatchObject({ action: "bills.remind.v1", spec: { at: "09:00" } });
    await press("More"); await press("Remind me in the morning");
    await act(async () => { document.querySelector<HTMLElement>('[role="switch"][aria-label="Morning reminder"]')?.click(); });
    await confirm();
    expect(schedule.entries.size).toBe(0);
  });
});

describe("motion", () => {
  const rows = () => [...root.querySelectorAll<HTMLElement>("li[data-flip-key]")].map((r) => r.dataset.flipKey ?? "");
  it("a bill keeps its key when it goes to its next date, and is another row once it is over", async () => {
    const { bill } = await add("Rent", 900, { payMyself: true });
    await add("Music", 11);
    await mount();
    expect(new Set(rows()).size).toBe(2);
    await press("Mark Rent as paid");
    await press("Dismiss"); await settle(400);
    expect(group("Next month and after")).toContain("Rent");
    expect(rows()).toContain(bill.id);
    await run("bills.cancel.v1", { id: bill.id });
    send("storage.changed", { appId: "dev.mini.bills", workspace: "local:ws_1", key: "bill:x" });
    await settle(80);
    expect(rows()).toContain(`over ${bill.id}`);
  });
  it("a total that a press changed is right at once, and one plain text again after its roll", async () => {
    await add("Rent", 900, { payMyself: true });
    await add("Music", 11);
    await mount();
    await press("Mark Rent as paid");
    const sum = root.querySelector(".bi-to-come");
    expect(sum?.textContent).toBe("₹11 still to come in December");
    await settle(800);
    expect(sum?.querySelectorAll(".figure > span")).toHaveLength(0);
    expect(sum?.textContent).toBe("₹11 still to come in December");
  });
});

describe("to a screen reader (a11y)", () => {
  const statuses = () => [...document.querySelectorAll('.sr-only[role="status"]')].map((n) => n.textContent).filter(Boolean);
  const kept = () => [...root.querySelectorAll("ul")].every((l) => l.getAttribute("role") === "list");
  it("reads a bill with its amount, its dates in full and that it is free until then, in lists that keep their role", async () => {
    await add("Music", 119, { freeTrial: true, cancelDaysBefore: 2 });
    await mount();
    expect(has("Music, ₹119, in 3 days, 27 December, every month, free until then")).toBe(true);
    expect(has("Cancel Music by 25 December to avoid ₹119. The free trial ends 27 December, then it is paid every month")).toBe(true);
    expect(kept()).toBe(true);
    for (const tab of ["By month", "Costs"]) { await press(tab); expect(root.querySelector("ul")).not.toBeNull(); expect(kept()).toBe(true); }
  });
  it("says that a bill has opened beside the list, and nothing where it opens as a dialog", async () => {
    await add("Rent", 800, { next: "2026-12-20", payMyself: true });
    await mount();
    await press("Rent, ₹800");
    expect(statuses()).toEqual([]);
    await press("Close");
    wide = true;
    await act(async () => { render(null, root); }); await mount();
    await press("Rent, ₹800");
    expect(statuses()).toEqual(["Rent is open beside the list"]);
    expect(kept()).toBe(true);
  });
  it("ties a missing number of days, weeks or months to its field and goes there", async () => {
    await mount();
    await press("Add bill");
    await type("Name", "Water"); await type("Amount (₹)", "50"); await type("Next payment", "2026-12-27");
    const often = [...document.querySelectorAll("select")].find((s) => s.labels?.[0]?.textContent === "How often");
    if (!often) throw new Error("No choice of how often");
    await act(async () => { often.value = "other"; often.dispatchEvent(new Event("change", { bubbles: true })); });
    await type("Every how many", "");
    await confirm(); await settle(30);
    const field = document.activeElement;
    expect(field?.getAttribute("aria-label")).toBe("Every how many");
    expect(field?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field?.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Say how often/);
  });
});

describe("linked to something in another app", () => {
  it("opens a bill from its link, tells Mini that it can be linked, and tells the team nothing", async () => {
    shell.linkable.length = 0; shell.shown.length = 0;
    const { bill } = await add("Rent", 25000);
    wide = true;
    await mount();
    expect(shell.linkable).toEqual([null]);
    await act(async () => { shell.open?.(`mine:${bill.id}`); }); await settle();
    expect(document.querySelector("aside h2")?.textContent).toBe("Rent");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${bill.id}`, title: "Rent" });
    expect(shell.shown.filter(Boolean)).toEqual([]);
    await press("Close");
    expect(shell.linkable.at(-1)).toBeNull();
  });
  it("says so when the bill is gone", async () => {
    await add("Rent", 25000);
    await mount();
    await act(async () => { shell.open?.("mine:nope"); }); await settle();
    expect(document.body.textContent).toContain("That bill is not there any more.");
  });
});

describe("a next payment with an amount of its own", () => {
  it("shows the usual price with the rhythm, and what the next payment comes to", async () => {
    const { bill: { id } } = await add("Internet", 1000, { payMyself: true });
    await run("bills.paid.v1", { id, date: "2026-12-27", amount: 750, paid: false });
    await mount();
    await press("Internet");
    const top = document.querySelector(".bi-top")?.textContent?.replace(/\u00a0/g, " ");
    expect(top).toMatch(/^\D*1,000 every month/);
    expect(top).toMatch(/27 Dec, \D*750 this time$/);
  });
});

describe("a bill that counts as paid by itself", () => {
  it("says so on its page, and is the person's to pay from one press, with a way back", async () => {
    await add("Music", 119, { next: "2026-12-24" });
    await mount();
    await press("Music");
    expect(text()).toContain("Counts as paidBy itself, on its day.");
    expect(has("Paid")).toBe(false);
    await press("I pay it myself");
    expect(document.body.textContent).toContain("You pay it yourself: Music");
    expect(text()).not.toContain("Counts as paid");
    expect((await stored())[0]).toMatchObject({ payMyself: true });
    expect(buttons().some((b) => nameOf(b).startsWith("Paid"))).toBe(true);
    await press("Undo");
    expect((await stored())[0]).toMatchObject({ payMyself: false });
  });
  it("offers no press on one that also goes into Spending, where the form says what changes", async () => {
    await add("Rent", 900, { intoSpending: true });
    await mount();
    await press("Rent");
    expect(text()).toContain("Counts as paidBy itself, on its day.");
    expect(has("I pay it myself")).toBe(false);
  });
});

describe("sums and names that spare a question", () => {
  it("opens a kind to show its bills, each the way to its page", async () => {
    for (const [name, amount] of [["Music", 11.5], ["Films", 20.25], ["Rent", 900]] as const) await add(name, amount, { kind: name === "Rent" ? "Home" : "Subscription" });
    await mount();
    await press("Costs");
    const kind = button("Subscription");
    expect([kind.getAttribute("aria-expanded"), kind.textContent]).toEqual(["false", "Subscription 2 bills₹381"]);
    await press("Subscription");
    expect([...root.querySelectorAll(".bi-inside li")].map((li) => li.textContent)).toEqual(["Films₹243", "Music₹138"]);
    await act(async () => { root.querySelector<HTMLElement>(".bi-inside button")?.click(); }); await settle();
    expect(dialog()?.textContent).toContain("Films");
  });
  it("adds up what waits to be paid, once more than one does, and leaves out the one just marked", async () => {
    await add("Rent", 900.1, { payMyself: true, next: "2026-12-20" }); await add("Water", 0.2, { payMyself: true, next: "2026-12-21" }); await add("Gas", 50, { payMyself: true, next: "2026-12-22" });
    await mount();
    expect(root.querySelector(".bi-group-sum")?.textContent).toBe("₹950.30 together");
    await press("Mark Gas as paid");
    expect(root.querySelector(".bi-group-sum")?.textContent).toContain("₹900.30 together");
    await press("Mark Water as paid");
    expect(root.querySelector(".bi-group-sum")).toBeNull();
  });
  it("says what the found bills come to in a year", async () => {
    for (let i = 0; i < 12; i++) await add(`Bill ${i + 1}`, 10.1);
    const gone = await add("Bill old", 5); await run("bills.cancel.v1", { id: gone.bill.id });
    await mount();
    const says = () => root.querySelector(".bi-found")?.textContent;
    expect(says()).toBe("");
    await type("Search your bills", "bill 1");
    expect(says()).toBe("4 bills, ₹484.80 a year");
    await type("Search your bills", "old");
    expect(says()).toBe("1 cancelled");
  });
  it("says that a bill is there already while it is typed, and opens it", async () => {
    await add("Rent", 900);
    await mount();
    await press("Add bill");
    await type("Name", "ren"); expect(dialog()?.textContent).not.toContain("You already have");
    await type("Name", " rent"); expect(dialog()?.textContent).toContain("You already have Rent: ₹900 every month.");
    await press("Open it");
    expect(dialog()?.textContent).toContain("Next payment");
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });
  it("says so under the line for the first bills too", async () => {
    await mount();
    await type("A bill in one line", "Rent 900"); await press("Add");
    await type("A bill in one line", "Rent 950");
    expect(root.querySelector("#bi-line-says")?.textContent).toMatch(/You already have Rent\.$/);
  });
});
