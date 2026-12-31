// @vitest-environment happy-dom
// The view on the real worker and a stand-in host: what a person sees and does, from the first group to everyone being even.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHOOSE_CONTACT, watchContactPick } from "@mini/kit";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
  handled: {} as Record<string, (input: unknown) => unknown>,
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, title: [] as unknown[], opened: [] as unknown[], ticks: new Set<() => void>(), apps: [] as { id: string; enabled?: boolean }[],
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  const on = (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); };
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      shared: { show: () => {}, did: () => {}, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      handle: (name: string, fn: (input: unknown) => unknown) => { shell.handled[name] = fn; return () => { delete shell.handled[name]; }; }, call, typed: () => ({ call }), request: () => Promise.resolve(shell.apps), ui: { setTitle: (...t: unknown[]) => { shell.title = t; }, openView: (v: unknown) => { shell.opened.push(v); } }, app: { id: "dev.mini.sharedcosts" }, get view() { return { id: "main", slot: "pane", params: shell.params }; },
      on, onResync: (f: () => void) => on("resync", f), onActive: (f: (v: unknown) => void) => on("active", f), activeInterval: (f: () => void) => { shell.ticks.add(f); return () => shell.ticks.delete(f); },
    },
  };
});
import { App } from "../src/App";
import { DayDialog } from "../src/GroupDialogs";
import type { Desk, GroupFull } from "../src/shared";
import { spendingBeside } from "./neighbour";

let host: TestHost, spending: ReturnType<typeof spendingBeside>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: object): Promise<unknown> => host.run(worker, `sharedcosts.${action}.v1` as keyof typeof worker, input as never);
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? (e.querySelector(".t") ?? e).textContent ?? "").replace(/\s+/g, " ").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const [first] = all(q).filter((e) => !e.hidden && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
/** A dialog's own button first: the page behind it has one of the same name. */
const inDialog = (name: string | RegExp): HTMLElement | undefined => all(".mini-dialog button").find((b) => nameOf(b) === name);
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = inDialog(name) ?? control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
/** A press on a chip or button inside one part of the form. */
const pressIn = async (part: string, name: string): Promise<void> => { const b = all(`[data-at="${part}"] button`).find((x) => nameOf(x) === name); if (!b) throw new Error(`No “${name}” in ${part}`); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<void> {
  const f = control(name, "input,textarea,select") as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}
const enter = async (): Promise<void> => { await act(async () => { all<HTMLFormElement>(".mini-dialog form")[0]?.requestSubmit(); }); await settle(); };
const key = async (k: string): Promise<void> => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const page = (): string => (root.textContent ?? "").replace(/\s+/g, " ");
const said = (): string => document.querySelector(".sentence")?.textContent ?? "";
const rows = (): string[] => all(".days [data-entry]").map((r) => (r.querySelector(".mini-lr-main")?.textContent ?? "").trim());
const lines = (q: string): string[] => all(q).map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim());
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";

beforeEach(() => {
  spending = spendingBeside(); shell.apps = []; shell.opened = [];
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), actions: spending.actions });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear(); shell.linkable.length = 0;
  shell.ticks.clear();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const goa = async (people = ["Ana", "Ben", "Carla"], name = "Goa"): Promise<string> => ((await run("group.add", { name, people, currency: "INR" })) as { group: { id: string } }).group.id;

describe("first run", () => {
  /** Enter in the first cost. */
  const keep = async (): Promise<void> => { await act(async () => { all<HTMLFormElement>(".first-cost")[0]?.requestSubmit(); }); await settle(); };
  it("keeps the cost in its form when its group was made and the cost could not be saved", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-IN"]);
    await open();
    await type("Shared with", "Ana and Ben"); await type("What for", "Dinner"); await type("Amount (₹)", "840"); await press("Ana");
    const through = shell.call;
    shell.call = async (action, input) => { if (action === "sharedcosts.cost.add.v1") throw new Error("This device is full."); return through?.(action, input); };
    await keep();
    expect(document.querySelector("h1")?.textContent).toBe("Ana and Ben");
    expect(told()).toContain("This device is full.");
    const box = (name: string): string => (control(name) as HTMLInputElement).value;
    expect([box("What for"), box("Amount (₹)")]).toEqual(["Dinner", "840"]);
    expect(all('.mini-dialog [data-at="paid"] [aria-pressed="true"]').map(nameOf)).toEqual(["Ana"]);
    shell.call = through;
    await press("Add cost");
    expect(rows()).toEqual(["DinnerAna paid, for everyone₹840"]);
  });
  it("says who owes whom while the first cost is typed, and keeps it as a group", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-IN"]);
    await open();
    expect(page()).toContain("Who paid, and who owes whom?");
    expect(all(".btn.primary").map(nameOf)).toEqual(["Save this cost"]);
    await type("Shared with", "Ana and Ben"); await type("What for", "Dinner"); await type("Amount (₹)", "840");
    expect(lines(".first-says li")).toEqual(["Ana pays you ₹280", "Ben pays you ₹280"]);
    await press("Ana");
    expect(lines(".first-says li")).toEqual(["You pay Ana ₹280", "Ben pays Ana ₹280"]);
    await keep();
    expect(document.querySelector("h1")?.textContent).toBe("Ana and Ben");
    expect(rows()).toEqual(["DinnerAna paid, for everyone₹840"]);
    expect(lines(".pay-who").sort()).toEqual(["Ben pays Ana ₹280", "You pay Ana ₹280"]);
    await press("Undo");
    expect(page()).toContain("Who paid, and who owes whom?");
  });
  it("says beside the field what the first cost lacks, and needs no word for what it was", async () => {
    await open();
    await keep();
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Type at least one name.");
    await type("Shared with", "Ana, me"); await keep();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("You are in the group already.");
    await type("Shared with", "Ana"); await keep();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Type the amount");
    await type(/^Amount/, "50"); await keep();
    expect(rows()[0]).toContain("First cost");
  });
  it("has the first cost ready when Mini asks for it, and leaves groups alone", async () => {
    await open({ startWith: "first" });
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Shared with");
    await act(async () => { render(null, root); });
    await goa(); await open({ startWith: "first" });
    expect(page()).toContain("Goa"); expect(document.querySelector(".first-cost")).toBeNull();
  });
  it("makes a group without a cost, and goes on to its first one", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-IN"]);
    await open();
    await press("Add group");
    await type("Name", "Weekend away");
    expect((control("Currency") as HTMLSelectElement).value).toBe("INR");
    await type("Who else is in it", "Ana, Ben and Carla");
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("You, Ana, Ben and Carla: 4 people");
    await enter();
    expect(document.querySelector("h1")?.textContent).toBe("Weekend away");
    expect(page()).toContain("It is split between all 4 of you unless you say otherwise.");
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Add cost");
  });
  it("says what is missing and keeps what was typed", async () => {
    await open();
    await press("Add group");
    await type("Name", "Goa");
    await enter();
    expect(document.querySelector(".mini-dialog [role=alert]")?.textContent).toContain("Add at least one other person.");
    expect((control("Name") as HTMLInputElement).value).toBe("Goa");
  });
  it("says so when the groups cannot be read, and tries again", async () => {
    const works = shell.call;
    shell.call = () => Promise.reject(new Error("Mini is locked."));
    await open();
    expect(page()).toContain("Mini is locked.");
    shell.call = works;
    const lay = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    await press("Try again");
    // The button went with the message: the keyboard goes on in what came in its place.
    expect(document.activeElement === document.body ? "nothing" : document.activeElement?.closest("main")?.tagName).toBe("MAIN");
    lay.mockRestore();
    expect(page()).toContain("Who paid, and who owes whom?");
  });
});

describe("a cost", () => {
  it("says what it comes to while it is typed, and is kept as said", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Dinner");
    await type("Amount (₹)", "1,250");
    await pressIn("paid", "Ana");
    expect(said()).toBe("Each pays ₹312.50; Ana gets back ₹937.50.");
    await enter();
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(rows()).toEqual(["DinnerAna paid, for everyone₹1,250"]);
    expect(told()).toContain("Added Dinner, ₹1,250.");
    expect(lines(".pay-who")).toEqual(["You pay Ana ₹312.50", "Ben pays Ana ₹312.50", "Carla pays Ana ₹312.50"]);
    expect(lines(".balance-text")).toEqual(["You owe ₹312.50", "Ana gets back ₹937.50", "Ben owes ₹312.50", "Carla owes ₹312.50"]);
    expect(shell.title).toEqual(["Shared costs", "Goa: 3 payments to settle"]);
    await press("Add cost");
    expect(all('[data-at="paid"] [aria-pressed="true"]').map(nameOf)).toEqual(["Ana"]);
  });
  it("says how the amount is understood when it has separators, and what all of it comes to", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Hotel");
    await type("Amount (₹)", "12.345");
    expect(document.querySelector('[data-at="amount"]')?.textContent).toContain("₹12,345");
    await type("Amount (₹)", "1000");
    expect(document.querySelector('[data-at="amount"] .hint')).toBeNull();
    await enter();
    expect(page()).toContain("₹1,000 spent in all. Your share is ₹250.");
    await press("Add cost");
    await type("What for", "For Ana"); await type("Amount (₹)", "100");
    for (const name of ["Me", "Ben", "Carla"]) await pressIn("for", name);
    await enter();
    expect(page()).toContain("₹1,100 spent in all. Your share is ₹250.");
  });
  it("points at what is wrong, in one place", async () => {
    await goa();
    await open();
    await press("Add cost");
    expect(said()).toBe("");
    await enter();
    expect(said()).toBe("Type the amount as a number, like 600.");
    await settle(5);
    expect(document.activeElement).toBe(control("Amount (₹)"));
    expect(control("Amount (₹)").getAttribute("aria-invalid")).toBe("true");
    await type("Amount (₹)", "80");
    await enter();
    expect(said()).toBe("Write what it was for, like dinner.");
    for (const name of ["Me", "Ana", "Ben", "Carla"]) await pressIn("for", name);
    expect(said()).toBe("Choose at least one person it was for.");
    await pressIn("for", "Everyone");
    expect(said()).toBe("Each pays ₹20; you get back ₹60.");
  });
  it("is split by exact amounts, with the rest shared out, and by parts", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Lunch");
    await type("Amount (₹)", "100");
    await press("Amounts");
    await type("Ana, amount (₹)", "40");
    expect(said()).toBe("The amounts add up to ₹40. ₹60 of ₹100 is missing.");
    await press("Share the rest equally");
    expect(["Me", "Ana", "Ben", "Carla"].map((n) => (control(`${n}, amount (₹)`) as HTMLInputElement).value)).toEqual(["20", "40", "20", "20"]);
    expect(said()).toBe("You get back ₹80.");
    await press("Parts");
    control("Ana, parts").focus();
    await key("ArrowUp");
    expect(lines(".share .num")).toEqual(["₹20", "₹40", "₹20", "₹20"]);
    await enter();
    expect(rows()).toEqual(["LunchYou paid, for everyone, by parts₹100"]);
  });
  it("offers to split like the last one with that name", async () => {
    await goa();
    await open();
    const offer = (): string | undefined => [...document.querySelectorAll<HTMLElement>("[data-at='for'] button")].map((b) => b.textContent ?? "").find((x) => x.startsWith("Split it like"));
    await press("Add cost");
    await type("What for", "Rent");
    expect(offer()).toBeUndefined();
    await type("Amount (₹)", "100");
    await press("Parts");
    control("Ana, parts").focus();
    await key("ArrowUp");
    await enter();
    await press("Add cost");
    await type("What for", " rent");
    await type("Amount (₹)", "200");
    expect(offer()).toBe("Split it like “Rent” from today");
    await press("Split it like “Rent” from today");
    expect(offer()).toBeUndefined();
    expect(lines(".share .num")).toEqual(["₹40", "₹80", "₹40", "₹40"]);
    await press("Equally");
    expect(offer()).toBe("Split it like “Rent” from today");
    await press("Split it like “Rent” from today");
    await enter();
    expect(rows()).toEqual(["rentYou paid, for everyone, by parts₹200", "RentYou paid, for everyone, by parts₹100"]);
  });
  it("is split by who had what, with the tip on top shared by how much each had", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Dinner");
    await press("Items");
    await type("Item 1, what it was", "Pizza");
    await type("Item 1, price (₹)", "600");
    await pressIn("item.0", "Me");
    await pressIn("item.0", "Ana");
    await press("Add an item");
    expect(document.activeElement).toBe(control("Item 2, what it was"));
    await type("Item 2, what it was", "Wine");
    await type("Item 2, price (₹)", "400");
    await press("Set the amount to ₹1,000");
    await type("Amount (₹)", "1100");
    expect(said()).toBe("Choose who had Wine.");
    await pressIn("item.1", "Ben");
    expect(lines(".comes-to .facts > div")).toEqual(["Me₹330", "Ana₹330", "Ben₹440"]);
    expect(document.querySelector(".comes-to > p")?.textContent).toBe("The bill is ₹100 more than the items, like tax or a tip. That is shared by how much each had.");
    await enter();
    expect(rows()).toEqual(["DinnerYou paid, for you, Ana and Ben, by who had what₹1,100"]);
    await press(/^Dinner/);
    expect((control("Item 2, what it was") as HTMLInputElement).value).toBe("Wine");
    await press("Remove Pizza");
    expect(lines(".comes-to .facts > div")).toEqual(["Ben₹1,100"]);
    expect(document.activeElement?.closest("fieldset.item")).not.toBeNull();
  });
  it("goes to the item that is not complete when it is saved too early", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Dinner");
    await type("Amount (₹)", "100");
    await press("Items");
    await type("Item 1, what it was", "Soup");
    await enter();
    expect(said()).toBe("Type what Soup cost.");
    await new Promise((r) => setTimeout(r, 5));
    expect(document.activeElement).toBe(control("Item 1, what it was"));
  });
  it("is paid by several, in another currency at the rate the person types, with both numbers in the list", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type("What for", "Taxi");
    await type("Amount (₹)", "50");
    await press("More details");
    await type("Currency it was paid in", "EUR");
    expect(said()).toContain("Type the rate: how much INR is 1 EUR.");
    await type("1 EUR in INR", "90.5");
    expect(document.querySelector('[data-at="amount"]')?.textContent).toContain("That is ₹4,525");
    await press("Several people");
    await type("Ana paid (€)", "20");
    expect(said()).toBe("What was paid adds up to €20. €30 of €50 is missing.");
    await type("Me paid (€)", "30");
    await enter();
    expect(rows()).toEqual(["TaxiYou and Ana paid, for everyone, €50, 1 EUR = 90.5 INR₹4,525"]);
    await press(/^Taxi/);
    expect((control("1 EUR in INR") as HTMLInputElement).value).toBe("90.5");
    expect((control("Ana paid (€)") as HTMLInputElement).value).toBe("20");
  });
  it("is edited in the same form, and put back", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100 });
    await open();
    await press(/^Dinner/);
    await type("Amount (₹)", "80");
    await pressIn("for", "Carla");
    await press("Save");
    expect(rows()).toEqual(["DinnerYou paid, for you, Ana and Ben₹80"]);
    await press("Undo");
    expect(rows()).toEqual(["DinnerYou paid, for everyone₹100"]);
  });
  it("is deleted with the keyboard, which goes on to the next one, and comes back", async () => {
    await goa();
    for (const what of ["One", "Two", "Three"]) { await run("cost.add", { what, amount: 10 }); host.clock.advance(1000); }
    await open();
    expect(rows().map((r) => r.slice(0, 3))).toEqual(["Thr", "Two", "One"]);
    expect(all(".days .mini-lr-main").filter((r) => r.tabIndex === 0)).toHaveLength(1);
    control(/^Three/).focus();
    await key("ArrowDown");
    expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^Two/);
    await key("Delete");
    await settle(5);
    expect(rows()).toHaveLength(2);
    expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^(One|Three)/);
    await press("Undo");
    expect(rows()).toHaveLength(3);
  });
  it("is found by a word once there are many", async () => {
    await goa();
    for (let i = 0; i < 12; i++) await run("cost.add", { what: i % 4 ? `Tea ${i}` : `Café ${i}`, amount: 10 + i, paidBy: i % 2 ? "Ana" : "Me" });
    await open();
    await type("Search costs", "cafe");
    expect(rows()).toHaveLength(3);
    // 10, 14 and 18, split between four.
    expect(page()).toMatch(/3 costs found, \D*42\D* in all\. Your share is \D*10\.50\./);
    await type("Search costs", "zzz");
    expect(page()).toContain("Nothing found for “zzz”");
    await press("Show all");
    expect(rows()).toHaveLength(12);
  });
});

describe("a cost that comes every month", () => {
  it("says before and after it is added what becomes of somebody in it who has left", async () => {
    const group = await goa(["Ana", "Ben"], "Flat");
    await run("cost.add", { group, what: "Rent", amount: 900, date: "2026-11-20", monthly: true });
    await run("cost.add", { group, what: "Net", amount: 90, date: "2026-11-20", monthly: true, paidBy: "Ben" });
    await run("person.save", { group, person: "Ben", name: "Ben", hasLeft: true });
    await open();
    expect(lines(".who .pay-who").sort()).toEqual(["Net ₹90 for today, still with Ben, who has left", "Rent ₹900 for today, without Ben, who has left"]);
    await press("Add it: Net ₹90");
    expect(told()).toContain("Ben has left and is still in it: change it if that is not right.");
    await press("Add it: Rent ₹900");
    expect(told()).toContain("It is split without Ben, who has left.");
  });
  it("is offered again from its day on, one month at a time, and says when the next one comes", async () => {
    await goa(["Ana"], "Flat");
    await open();
    await press("Add cost");
    await type("What for", "Rent");
    await type("Amount (₹)", "900");
    await type("Day", "2026-10-20");
    await press("More details");
    await press(/^Comes every month/);
    await enter();
    expect(all("#again").map((h) => h.textContent)).toEqual(["Did this cost come again?"]);
    expect(lines(".who .pay-who")).toEqual(["Rent ₹900 for 20 November"]);
    await press("Add it: Rent ₹900");
    expect(told()).toContain("Added Rent, ₹900.");
    expect(lines(".who .pay-who")).toEqual(["Rent ₹900 for today"]);
    expect(rows()[0]).toBe("RentYou paid, for everyone. Every month, next on 20 December₹900");
    await press("Add it: Rent ₹900");
    expect(all("#again")).toEqual([]);
    expect(document.activeElement?.tagName).toBe("H1");
    expect(rows()).toEqual(["RentYou paid, for everyone. Every month, next on 20 January 2027₹900", "RentYou paid, for everyone₹900", "RentYou paid, for everyone₹900"]);
    await press("Undo");
    expect(lines(".who .pay-who")).toEqual(["Rent ₹900 for today"]);
    // The last one says that it stops.
    await press("Open: Rent ₹900");
    expect((control(/^Comes every month/) as HTMLInputElement).checked).toBe(true);
    await press(/^Comes every month/);
    await enter();
    expect(all("#again")).toEqual([]);
    expect(page()).not.toContain("Every month");
  });
});

describe("settling up", () => {
  it("writes a payment down with one press, until everyone is even, and takes it back", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    await press("Paid: You pay Ana ₹50");
    expect(page()).toContain("Everyone is even. Nobody has to pay.");
    expect(rows()[0]).toBe("You paid AnaPayment₹50");
    expect(told()).toContain("Wrote down: You paid Ana, ₹50.");
    await press("Undo");
    expect(lines(".pay-who")).toEqual(["You pay Ana ₹50"]);
  });
  it("writes down two payments pressed right after each other, and each of them once", async () => {
    const group = await goa();
    await run("cost.add", { group, what: "Dinner", amount: 400, paidBy: "me" });
    await open();
    const [ana, ben] = ["Ana", "Ben"].map((n) => control(`Paid: ${n} pays you ₹100`));
    await act(async () => { for (const b of [ana, ana, ben, ben]) b?.click(); });
    await settle();
    expect(rows().filter((r) => r.includes("paid you") || r.includes("₹100"))).toHaveLength(2);
    expect(page()).toContain("You get back ₹100");
  });
  it("writes a payment down once, however often it is pressed", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    const paid = control("Paid: You pay Ana ₹50");
    await act(async () => { paid.click(); paid.click(); });
    await settle();
    expect(rows()).toHaveLength(2);
  });
  it("records another payment, saying what is left after it", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    await press("More");
    await press("Record a payment", "[role=menuitem]");
    expect(said()).toBe("After this you are even; Ana is even.");
    await type("Amount (₹)", "20");
    expect(said()).toBe("After this you owe ₹30; Ana gets back ₹30.");
    await enter();
    await press(/^You paid Ana/);
    expect(said()).toBe("After this you owe ₹30; Ana gets back ₹30.");
  });
  it("goes to the box that is wrong when a payment cannot be written down", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    await press("More"); await press("Record a payment", "[role=menuitem]");
    await type("Amount (₹)", "");
    await press("Record payment");
    expect(document.activeElement).toBe(control("Amount (₹)"));
  });
  it("turns the two round when the other one is picked, and the amount follows them until one is typed", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    await press("More"); await press("Record a payment", "[role=menuitem]");
    const now = (): string[] => ["Who paid", "Who got it", "Amount (₹)"].map((n) => (control(n) as HTMLInputElement).value);
    await type("Who paid", "Ben");
    expect(now()).toEqual(["Ben", "Ana", "25"]);
    await type("Who got it", "Ben");
    expect(now()).toEqual(["Ana", "Ben", ""]); // Ana is to pay him nothing
    await type("Who got it", "Ana");
    expect(now()).toEqual(["Ben", "Ana", "25"]);
    await type("Amount (₹)", "10"); await type("Who paid", "Me");
    expect(now()[2]).toBe("10");
  });
  it("has a day to settle up by, set, changed and taken away in one dialog, until nobody owes anything", async () => {
    await goa(["Ana"]);
    await open();
    expect(all("button").map(nameOf)).not.toContain("Set a day to settle up by");
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await act(async () => { render(null, root); });
    await open();
    const state = (): string => document.querySelector(".head .sub, .head p")?.textContent ?? "";
    await press("Set a day to settle up by");
    expect((control("Day") as HTMLInputElement).value).toBe("2026-12-27");
    expect(all("button").map(nameOf)).not.toContain("No day");
    await type("Day", "2026-12-19");
    await enter();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Pick today or a day after it.");
    await type("Day", "2026-12-31");
    await enter();
    expect(told()).toContain("Settle up by 31 December.");
    expect(state()).toContain("Settle up by 31 December");
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Change the day to settle up by");
    await press("Undo");
    expect(state()).not.toContain("Settle up");
    await press("Set a day to settle up by");
    await enter();
    await press("Change the day to settle up by");
    expect((control("Day") as HTMLInputElement).value).toBe("2026-12-27");
    await press("No day");
    expect(told()).toContain("No day to settle up by any more.");
    await press("Undo");
    expect(state()).toContain("Settle up by 27 December");
    await press("Paid: You pay Ana ₹50");
    expect(state()).not.toContain("Settle up");
    expect(all("button").map(nameOf).filter((n) => n.includes("settle up by"))).toEqual([]);
  });
  it("shows the day someone else set meanwhile before it is replaced", async () => {
    const group = { id: "g", name: "Goa", settleBy: "2026-12-27", payments: [] } as unknown as GroupFull, kept: string[] = [];
    const show = async (settleBy: string | undefined): Promise<void> => { await act(async () => { render(<DayDialog desk={{ today: "2026-12-20" } as Desk} group={{ ...group, settleBy }} onSave={async (d) => { kept.push(d); }} onClose={() => {}} />, root); }); };
    await show("2026-12-27");
    await type("Day", "2026-12-29");
    await show("2026-12-31");
    await press("Set the day");
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Someone else just set another day: 31 December. Press again to go ahead with yours.");
    expect(kept).toEqual([]);
    await press("Set the day");
    expect(kept).toEqual(["2026-12-29"]);
  });
  it("sets a budget for all costs, shows how much is left, and says once that it is spent", async () => {
    const id = await goa(["Ana"]);
    await run("cost.add", { group: id, what: "Hotel", amount: 3200 });
    await open();
    await press("More");
    await press("Set a budget", "[role=menuitem]");
    await enter();
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Type the budget.");
    await type("Budget (₹)", "5,000");
    await enter();
    expect(told()).toContain("₹3,200 of the ₹5,000 budget spent, ₹1,800 left.");
    expect(document.querySelector(".all")?.textContent).toContain("₹3,200 of the ₹5,000 budget spent, ₹1,800 left.");
    expect(document.querySelector(".budget")?.getAttribute("aria-hidden")).toBe("true");
    expect((await run("cost.add", { group: id, what: "Taxi", amount: 2000 }) as { message: string }).message).toContain("That is ₹200 over the ₹5,000 budget.");
    expect((await run("cost.add", { group: id, what: "Tea", amount: 10 }) as { message: string }).message).not.toContain("budget");
    render(null, root); await open();
    await press("Change the budget");
    expect((control("Budget (₹)") as HTMLInputElement).value).toBe("5000");
    await press("No budget");
    expect(told()).toContain("No budget any more.");
    expect(document.querySelector(".budget")).toBeNull();
    await press("Undo");
    expect(document.querySelector(".all")?.textContent).toContain("₹210 over the ₹5,000 budget");
  });
  it("sets a budget for each person on the days of a trip from the insights, and shows there how it goes", async () => {
    const id = await goa(["Ana"]);
    await run("cost.add", { group: id, what: "Hotel", amount: 8000, date: "2026-12-01" });
    for (const date of ["2026-12-18", "2026-12-19"]) await run("cost.add", { group: id, what: "Dinner", amount: 1000, date });
    await open();
    await press("Insights");
    await press("Set a budget");
    await type("Budget (₹)", "10000");
    await act(async () => { (control(/^For each person/, "input") as HTMLInputElement).click(); });
    expect(page() + document.querySelector(".mini-dialog")?.textContent).toContain("2 people now, ₹20,000 together");
    await press("First and last day");
    await type("First day", "2026-12-18");
    await enter();
    expect(document.querySelector(".mini-dialog [role=alert]")?.textContent).toBe("Choose both the first and the last day, or leave both empty.");
    await type("Last day", "2026-12-23");
    await enter();
    expect(told()).toContain("₹10,000 of the ₹20,000 budget spent, ₹10,000 left, about ₹2,500 a day for the 4 days left.");
    const part = (): string => document.querySelector(".budget-part")?.textContent ?? "";
    for (const words of ["₹10,000 of the ₹20,000 budget spent, ₹10,000 left.", "Day 3 of 6, 18 to 23 December, the mark on the bar. About ₹2,500 a day for the 4 days left.", "Going on like this, it comes to about ₹14,000, inside the budget. ₹8,000 is counted once", "Your share is ₹5,000 of your ₹10,000. ₹10,000 for each of 2 people."]) expect(part()).toContain(words);
    expect(document.querySelector<HTMLElement>(".budget-today")?.style.getPropertyValue("--at")).toBe("0.5");
    expect(all("button").map(nameOf)).not.toContain("Set a budget");
    await press("Undo");
    expect(document.querySelector(".budget-part")).toBeNull();
    expect(all("button").map(nameOf)).toContain("Set a budget");
  });
  it("sets a budget for each month, and says after a cost that it is nearly used and then over", async () => {
    const id = await goa(["Ana"]);
    await run("cost.add", { group: id, what: "Rent", amount: 5000, date: "2026-11-02" });
    await run("cost.add", { group: id, what: "Rent", amount: 5000, date: "2026-12-02" });
    await open();
    await press("More"); await press("Set a budget", "[role=menuitem]");
    await type("Budget (₹)", "6000"); await press("Each month");
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("It counts from December on, and starts again each month.");
    await enter();
    expect(document.querySelector(".all")?.textContent).toBe("₹5,000 of the ₹6,000 budget for December spent, ₹1,000 left, about ₹83 a day for the 12 days left. Your share is ₹2,500.");
    const add = async (amount: string): Promise<void> => { await press("Add cost"); await type("What for", "Food"); await type("Amount (₹)", amount); await press("Add cost"); };
    await add("500");
    expect(told()).toContain("Only ₹500 of the ₹6,000 budget for December is left.");
    await add("600");
    expect(told()).toContain("That is ₹100 over the ₹6,000 budget for December.");
    expect(document.querySelector(".budget [data-over]")).not.toBeNull();
  });
  it("writes a budget the way the person's language writes amounts", async () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");
    const id = await goa(["Ana"]);
    await run("cost.add", { group: id, what: "Hotel", amount: 3200 });
    await run("group.update", { group: id, budget: 3000 });
    await open();
    expect(document.querySelector(".all")?.textContent).toMatch(/^200\s₹ over the 3\.000\s₹ budget\. Your share is 1\.600\s₹\.$/);
  });
  it("saves once when Enter is pressed twice", async () => {
    const id = await goa(["Ana"]);
    await open();
    await press("Add cost");
    await type("What for", "Tea");
    await type("Amount (₹)", "20");
    const form = document.querySelector<HTMLFormElement>("[role=dialog] form");
    await act(async () => { for (let i = 0; i < 2; i++) form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 30)); });
    expect(((await run("costs.list", { group: id })) as { entries: { what: string }[] }).entries.filter((e) => e.what === "Tea")).toHaveLength(1);
  });
  it("refuses a day that is over before the first cost", async () => {
    const id = await goa();
    await run("cost.add", { group: id, what: "Hotel", amount: 100, paidBy: "Ana", date: "2026-12-31" });
    await expect(run("group.update", { group: id, settleBy: "2026-12-25" })).rejects.toThrow("What is owed now is for costs after that day. Pick a later day.");
    await run("group.update", { group: id, settleBy: "2026-12-31" });
  });
  it("explains a balance, line by line", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana", date: "2026-12-18" });
    await run("payment.add", { from: "Ben", to: "Ana", amount: 25 });
    await open();
    await press(/^Ana gets back/);
    expect(lines(".explain tr")).toEqual(["Dinner18 December · Paid ₹100, share ₹25+₹75now +₹75", "Ben paid Ana20 December · Payment−₹25now +₹50", "Ana gets back ₹50+₹50"]);
    await press("Done");
    expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^Ana gets back/);
  });
  it("copies a summary under the person's name, and remembers the name", async () => {
    const copied: string[] = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => { copied.push(t); });
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100 });
    await open();
    await press("Copy summary");
    await type("Your name in the text", "Vin");
    await press("Copy");
    expect(copied).toEqual(["Goa\n\nAna pays Vin ₹50"]);
    expect(told()).toContain("Copied.");
    await press("Copy summary");
    expect((control("Your name in the text") as HTMLInputElement).value).toBe("Vin");
  });
  it("copies no summary before there is one, and drops the problem once it is read", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100 });
    await open();
    const works = shell.call;
    shell.call = (action, input) => (action === "sharedcosts.summary.v1" ? Promise.reject(new Error("Mini is locked.")) : works?.(action, input) ?? Promise.resolve());
    await press("Copy summary");
    const copy = (): HTMLButtonElement => inDialog("Copy") as HTMLButtonElement, problem = (): string => document.querySelector(".mini-dialog [role=alert]")?.textContent ?? "";
    expect(copy().disabled).toBe(true);
    expect(problem()).toContain("Mini is locked.");
    shell.call = works;
    await type("Your name in the text", "Vin");
    expect(copy().disabled).toBe(false);
    expect(problem()).toBe("");
  });
});

describe("groups and people", () => {
  it("shows each group's state in words, opens one, and goes back to its row", async () => {
    await goa(["Ana"], "Flat");
    await goa();
    await run("cost.add", { group: "Goa", what: "Dinner", amount: 100 });
    await open();
    expect(lines(".card-list li")).toEqual(["Goa3 payments to settle. You get back ₹75", "FlatNo costs yet"]);
    await press(/^Goa/);
    expect(document.activeElement?.textContent).toBe("Goa");
    await press("All groups");
    expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^Goa/);
  });
  it("opens the only group at once, and the one a widget asks for", async () => {
    const flat = await goa(["Ana"], "Flat");
    await open();
    expect(document.querySelector("h1")?.textContent).toBe("Flat");
    await act(async () => { render(null, root); });
    await goa();
    await open({ group: flat });
    expect(document.querySelector("h1")?.textContent).toBe("Flat");
  });
  it("folds an archived group away, and brings it back", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100 });
    await open();
    await press("More");
    await press("Archive group", "[role=menuitem]");
    expect(told()).toContain("Archived Goa. It is under Archived groups.");
    expect(page()).toContain("No groups in use");
    await press("Archived groups (1)");
    await press(/^Goa/);
    expect(page()).toContain("Archived. You get back ₹75");
    expect(all("button").map(nameOf)).not.toContain("Add cost");
    await press("Take out of archive");
    expect(control("Add cost")).toBeTruthy();
  });
  it("deletes a group and undoes it", async () => {
    await goa();
    await open();
    await press("More");
    await press("Delete group", "[role=menuitem]");
    expect(page()).toContain("Who paid, and who owes whom?");
    await press("Undo");
    expect(lines(".card-list li")).toEqual(["GoaNo costs yet"]);
  });
  it("adds, renames and removes people, and says who has to stay", async () => {
    await goa(["Ana", "Ben"]);
    await run("cost.add", { what: "Tea", amount: 10, for: ["Ana"] });
    await open();
    await press("More");
    await press("People", "[role=menuitem]");
    expect(lines(".person")).toEqual(["MeYou keep this group", "In 1 entryHas left", "Remove"]);
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Someone with costs or payments stays");
    await type("Add a person", "Dan");
    await press("Add");
    expect(document.querySelector("#person-says")?.textContent).toBe("Added Dan to Goa. Dan joins new costs, not the ones before.");
    await type("Name of Ana", "Anna");
    control("Name of Ana").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await settle();
    expect(control("Name of Anna")).toBeTruthy();
    // The press that leaves a name comes while the name is being saved.
    await type("Name of Anna", "Ann");
    await act(async () => { control("Name of Anna").dispatchEvent(new FocusEvent("focusout", { bubbles: true })); (control("Remove Ben") as HTMLElement).click(); });
    await settle();
    expect(control("Name of Ann")).toBeTruthy();
    expect(all('[aria-label="Remove Ben"]')).toHaveLength(0);
    await type("Add a person", "dan");
    await press("Add");
    expect(document.querySelector("#person-says")?.textContent).toContain("Dan is in the group already.");
    await press("Done");
    expect(lines(".balance-text")).toEqual(["You get back ₹10", "Ann owes ₹10", "Dan is even"]);
  });

  it("splits a new cost without somebody who has left, who can still be picked", async () => {
    await goa(["Ana", "Ben"]);
    await run("cost.add", { what: "Rent", amount: 90, paidBy: "Ben" });
    await open();
    await press("More");
    await press("People", "[role=menuitem]");
    await press("Ben has left");
    expect(document.querySelector("#person-says")?.textContent).toBe("Ben has left Goa. New costs are not split with Ben, and what is owed stays.");
    expect(lines(".person").at(-1)).toBe("Has leftIs back");
    await press("Done");
    expect(lines(".balance-text")).toEqual(["You owe ₹30", "Ana owes ₹30", "Ben gets back ₹60"]);
    await press("Add cost");
    const chips = (at: string): string[] => all(`[data-at="${at}"] [aria-pressed="true"]`).map(nameOf);
    // Ben paid last, and is gone.
    expect(chips("paid")).toEqual(["Me"]);
    expect(chips("for")).toEqual(["Me", "Ana"]);
    expect(all('[data-at="for"] button').map(nameOf)).toContain("Ben");
    expect(all('[data-at="for"] button').map(nameOf)).not.toContain("Everyone");
  });

  it("takes the contact picked in Mini's own list: into the names of a new group, and straight into one there is", async () => {
    const off = watchContactPick({ on: (_e, f) => { const set = shell.heard.get("command") ?? new Set(); shell.heard.set("command", set.add(f as (v: unknown) => void)); return () => { set.delete(f as (v: unknown) => void); }; } });
    const say = async (name: string, args: unknown): Promise<void> => { await act(async () => { for (const f of shell.heard.get("command") ?? []) f({ name, args }); }); await settle(); };
    const post = vi.fn(), real = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: post } });
    const pick = async (name: string): Promise<void> => { await press(CHOOSE_CONTACT); await say("contact.picked", { id: post.mock.calls.at(-1)?.[0].id, name }); };
    try {
      await goa(["Ana", "Ben"]);
      await open();
      await press("More");
      await press("People", "[role=menuitem]");
      expect(all(`[aria-label="${CHOOSE_CONTACT}"]`)).toHaveLength(0);
      await say("contact.pick.may", { on: true });
      await pick("Asha Rao");
      expect(document.querySelector("#person-says")?.textContent).toContain("Added Asha Rao to Goa.");
      expect((control("Add a person") as HTMLInputElement).value).toBe("");
      await pick("Ana");
      expect(document.querySelector("#person-says")?.textContent).toContain("Ana is in the group already.");
    } finally {
      await say("contact.pick.may", { on: false });
      if (real) Object.defineProperty(window, "parent", real);
      off();
    }
  });
});

describe("asked for a trip's costs", () => {
  const field = (name: string): string => (control(name, "input,select") as HTMLInputElement).value;
  const lisbon = { id: "trip1", name: "Lisbon", people: ["Ben", "Dana, the pilot"] };

  it("offers a group that is filled in, keeps nothing before it is saved, and goes on to the cost", async () => {
    await open({ forTrip: { ...lisbon, cost: { what: "Hotel Alma", paidBy: "ben" } } });
    expect(shell.opened).toEqual([{ view: "main", slot: "pane", params: {} }]);
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Split what this trip costs");
    expect([field("Name"), field("Who else is in it")]).toEqual(["Lisbon", "Ben, Dana the pilot"]);
    expect(((await run("groups.list", {})) as { groups: unknown[] }).groups).toEqual([]);
    await press("Add group");
    expect([field("What for"), field("Day")]).toEqual(["Hotel Alma", "2026-12-20"]);
    expect(all('[data-at="paid"] button[aria-pressed="true"]').map(nameOf)).toEqual(["Ben"]);
    await type(/^Amount/, "300");
    await press("Add cost");
    expect(rows()).toEqual([expect.stringContaining("Hotel Alma")]);
    expect(((await run("groups.list", {})) as { groups: { trip?: string }[] }).groups.map((g) => g.trip)).toEqual(["trip1"]);
  });

  it("opens the group there is, with the cost to add", async () => {
    await goa();
    await run("group.add", { name: "Lisbon", people: ["Ben"], currency: "EUR", trip: "trip1" });
    await open();
    await act(async () => { for (const f of shell.heard.get("params") ?? []) f({ forTrip: { ...lisbon, cost: { what: "Tram", date: "2026-12-18", paidBy: "Someone else" } } }); });
    await settle();
    expect([field("What for"), field("Day")]).toEqual(["Tram", "2026-12-18"]);
    expect(all('[data-at="paid"] button[aria-pressed="true"]').map(nameOf)).toEqual(["Me"]);
    await press("Cancel");
    expect(page()).toContain("Lisbon");
  });

  it("splits a cost between those it was for, or everyone when one of them is not in the group", async () => {
    await run("group.add", { name: "Lisbon", people: ["Ben", "Dana"], currency: "EUR", trip: "trip1" });
    await open();
    const between = async (splitBetween: unknown): Promise<string[]> => {
      await act(async () => { for (const f of shell.heard.get("params") ?? []) f({ forTrip: { ...lisbon, cost: { what: "Flight", splitBetween } } }); });
      await settle();
      const on = all('[data-at="for"] button[aria-pressed="true"]').map(nameOf);
      await press("Cancel");
      return on;
    };
    expect(await between(["me", "dana"])).toEqual(["Me", "Dana"]);
    expect(await between(["me", "Vic"])).toEqual(["Me", "Ben", "Dana"]);
    expect(await between("Ben")).toEqual(["Me", "Ben", "Dana"]);
  });

  it("can keep them in a group there is already, and take that back", async () => {
    const id = await goa();
    await open({ forTrip: lisbon });
    await type("Keep them in", id);
    expect(all("label").map((l) => l.textContent)).not.toContain("Name");
    await press("Use this group");
    expect(page()).toContain("Goa");
    expect(told()).toContain("Goa keeps this trip’s costs now.");
    expect(document.querySelector(".mini-dialog")).toBeNull();
    await press("Undo");
    expect(((await run("groups.list", {})) as { groups: { trip?: string }[] }).groups.map((g) => g.trip)).toEqual([undefined]);
  });

  it("takes nothing that does not look like a trip", async () => {
    await open({ forTrip: { id: "../x", name: "Bad" } });
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(shell.opened).toEqual([]);
  });
});

describe("text from another app", () => {
  const field = (name: string | RegExp): string => (control(name, "input,select") as HTMLInputElement).value;
  const hand = async (data: unknown, intent = "share.text"): Promise<void> => { await act(async () => { for (const f of shell.heard.get("intent") ?? []) f({ intent, data, from: "dev.mini.notes" }); }); await settle(); };
  const costsOf = async (group: string): Promise<{ what: string; amount: number; currency: string; date: string }[]> => ((await run("costs.list", { group })) as { entries: { what: string; amount: number; currency: string; date: string }[] }).entries;

  it("fills in the form of the only group, and is kept once the person adds it", async () => {
    const id = await goa();
    await open();
    await hand({ text: "Dinner at Luigi's 1,250 yesterday" });
    expect([field("What for"), field(/^Amount/), field("Day")]).toEqual(["Dinner at Luigi's", "1,250", "2026-12-19"]);
    expect(said()).toContain("Each pays ₹312.50");
    expect(all("label").map((l) => l.textContent)).not.toContain("Group");
    expect(document.activeElement?.closest(".mini-dialog")).not.toBeNull();
    // A pane that starts again does not get the text again.
    expect(shell.opened).toEqual([{ view: "main", slot: "pane", params: {} }]);
    expect(await costsOf(id)).toEqual([]);
    await press("Add cost");
    expect(told()).toContain("Added Dinner at Luigi's, ₹1,250.");
    expect(await costsOf(id)).toMatchObject([{ what: "Dinner at Luigi's", amount: 1250, date: "2026-12-19" }]);
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("goes to the group that is open, or to another the person picks, with what was typed", async () => {
    const id = await goa(), flat = ((await run("group.add", { name: "Flat", people: ["Dan"], currency: "USD" })) as { group: { id: string } }).group.id;
    await open({ group: id });
    await hand({ text: "Museum €40" });
    expect(field("Group")).toBe(id);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Amount (€)");
    expect(said()).toContain("Type the rate");
    await type("1 EUR in INR", "90");
    await type("What for", "Museum and coats");
    await type("Group", flat);
    expect([field("Group"), field("What for"), field(/^Amount/), field("1 EUR in USD")]).toEqual([flat, "Museum and coats", "40", ""]);
    expect(all('[data-at="paid"] button').map(nameOf)).toEqual(["Me", "Dan", "Several people"]);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Group");
    await type("1 EUR in USD", "1.1");
    await press("Add cost");
    expect(document.querySelector("h1")?.textContent).toBe("Flat");
    expect(await costsOf(flat)).toMatchObject([{ what: "Museum and coats", amount: 40, currency: "EUR" }]);
    expect(await costsOf(id)).toEqual([]);
  });

  it("keeps the group's own currency when another group is picked, and one the person chose", async () => {
    const id = await goa(), flat = ((await run("group.add", { name: "Flat", people: ["Dan"], currency: "USD" })) as { group: { id: string } }).group.id;
    await open({ group: id });
    await hand({ text: "Dinner 40" });
    expect(field("Currency it was paid in")).toBe("INR");
    await type("Group", flat);
    expect(field("Currency it was paid in")).toBe("USD");
    await type("Currency it was paid in", "EUR");
    await type("Group", id);
    expect(field("Currency it was paid in")).toBe("EUR");
  });

  it("keeps what is on a bill when another group is picked, and asks again who had it", async () => {
    const id = await goa(), flat = ((await run("group.add", { name: "Flat", people: ["Dan"], currency: "INR" })) as { group: { id: string } }).group.id;
    await open({ group: id });
    await hand({ text: "Dinner 40" });
    await press("Items");
    await type("Item 1, what it was", "Pizza");
    await type("Item 1, price (₹)", "40");
    await press("Everyone");
    await type("Group", flat);
    expect([field("Item 1, what it was"), field("Item 1, price (₹)")]).toEqual(["Pizza", "40"]);
    await press("Add cost");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Choose who had Pizza.");
  });

  it("waits until what is open is closed, one text after the other, and leaves that as it is", async () => {
    const id = await goa();
    await run("cost.add", { group: id, what: "Rent", amount: 900, date: "2026-12-01" });
    await open({ group: id });
    await act(async () => { document.querySelector<HTMLElement>("[data-entry] .mini-lr-main")?.click(); });
    await settle();
    await type("What for", "Rent and power");
    await hand({ text: "Museum 40" });
    await hand({ text: "Taxi 12" });
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Edit cost");
    expect([field("What for"), field(/^Amount/)]).toEqual(["Rent and power", "900"]);
    expect(told()).toContain("What you sent comes once this is closed.");
    await press("Save");
    expect([field("What for"), field(/^Amount/)]).toEqual(["Museum", "40"]);
    await press("Add cost");
    expect([field("What for"), field(/^Amount/)]).toEqual(["Taxi", "12"]);
    await press("Cancel");
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect((await costsOf(id)).map((c) => c.what).sort()).toEqual(["Museum", "Rent and power"]);
  });

  it("asks for a group first when there is none, and then goes on to the cost", async () => {
    await open();
    await hand({ text: "Total 44.00", title: "Lunch" });
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Make one, and the cost comes next.");
    await type("Name", "Flat");
    await type("Who else is in it", "Dan");
    await press("Add group");
    expect([field("What for"), field(/^Amount/)]).toEqual(["Lunch", "44.00"]);
    await press("Cancel");
    expect(document.querySelector("h1")?.textContent).toBe("Flat");
    expect(document.activeElement?.tagName).toBe("H1");
    expect(page()).toContain("It is split between");
  });

  it("leaves the amount to the person when it is not sure, and takes nothing that is not text", async () => {
    await goa();
    await open();
    for (const data of [null, {}, { text: 5 }, { text: "  " }]) await hand(data);
    await hand({ text: "Dinner 40", url: "https://example.com" }, "share.url");
    expect(document.querySelector(".mini-dialog")).toBeNull();
    await hand({ text: "Pizza 12, wine 20" });
    expect([field("What for"), field(/^Amount/)]).toEqual(["Pizza 12, wine 20", ""]);
  });
});

describe("with Spending beside it", () => {
  const menu = (): string[] => all("[role=menuitem]").map(nameOf);
  const flip = async (): Promise<void> => { await act(async () => { document.querySelector<HTMLElement>('[role="switch"]')?.click(); }); await settle(); };
  beforeEach(async () => {
    shell.apps = [{ id: "dev.mini.spending", enabled: true }];
    await goa(["Ana", "Ben"]);
    await run("cost.add", { what: "Dinner", amount: 900, paidBy: "Ana" });
    await run("cost.add", { what: "For Ana", amount: 100, for: ["Ana"] });
  });
  it("adds my share from a cost's menu, once, and Undo takes it out", async () => {
    await open();
    await press("More for For Ana");
    expect(menu()).toEqual(["Edit", "Delete"]);
    await key("Escape");
    await press("More for Dinner");
    expect(menu()).toEqual(["Edit", "Add my share to Spending", "Delete"]);
    await press("Add my share to Spending", "[role=menuitem]");
    expect(told()).toContain("Your share of Dinner is in Spending now.");
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 300"]);
    await press("More for Dinner");
    expect(menu()).toEqual(["Edit", "In Spending", "Delete"]);
    await key("Escape");
    // Deleted there: it can be added again.
    await spending.run("spending.delete.v1", { id: (await spending.entries())[0]?.id });
    await press("More for Dinner");
    expect(menu()).toContain("Add my share to Spending");
    await press("Add my share to Spending", "[role=menuitem]");
    await press("Undo");
    expect(await spending.rows()).toEqual([]);
  });
  it("writes all my shares once the group's switch is on, and says it at each cost", async () => {
    await open();
    await press("More"); await press("My shares in Spending", "[role=menuitem]");
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("For costs from today, whoever paid");
    await flip(); await press("Save");
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 300"]);
    await press("Add cost");
    await type("What for", "Boat"); await type("Amount (₹)", "300"); await enter();
    expect(told()).toContain("Added Boat, ₹300.Your share is in Spending too.");
    await press("More for Boat"); await press("Delete", "[role=menuitem]");
    expect(told()).toContain("Your share is taken out of Spending too.");
    await press("More");
    expect(menu()).toContain("My shares in Spending, on");
    await press("My shares in Spending, on", "[role=menuitem]");
    await flip(); await press("Save");
    expect(told()).toContain("Your shares no longer go into Spending. What is there stays.");
    expect(await spending.rows()).toHaveLength(1);
  });
  it("says so when Spending keeps another currency, and shows nothing without Spending", async () => {
    await spending.run("spending.currency.set.v1", { currency: "EUR" });
    await open();
    await press("More for Dinner");
    expect(menu()).toEqual(["Edit", "Delete"]);
    await key("Escape");
    await press("More"); await press("My shares in Spending", "[role=menuitem]");
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Spending is in euros and this group is in Indian rupees, so nothing can be written there.");
    expect(document.querySelector('[role="switch"]')).toBeNull();
    await press("Done");
    shell.apps = [];
    await act(async () => { for (const f of shell.heard.get("visibility") ?? []) f(true); }); await settle();
    host.invoked.length = 0;
    await press("More");
    expect(menu().join()).not.toContain("Spending");
    expect(host.invoked).toEqual([]);
  });
});

it("follows changes made elsewhere without losing what is being typed, and turns with the day", async () => {
  await goa();
  await run("cost.add", { what: "Dinner", amount: 100 });
  await open();
  expect(lines(".day")).toEqual(["Today"]);
  await press("Add cost");
  await type("What for", "Half typed");
  await run("cost.add", { what: "From the Agent", amount: 10 });
  for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.sharedcosts" });
  await settle(150);
  expect(rows()).toHaveLength(2);
  expect((control("What for") as HTMLInputElement).value).toBe("Half typed");
  host.clock.advance(20 * 3_600_000);
  await act(async () => { for (const f of shell.ticks) f(); });
  expect(lines(".day")).toEqual(["Yesterday"]);
});

describe("bringing in a file", () => {
  const FILE = "Date,Description,Category,Cost,Currency,Sam Lee,Ana,Ben\n\n2026-12-01,Dinner,Dining out,90.00,EUR,60.00,-30.00,-30.00\n2026-12-02,Own lunch,Dining out,9.00,EUR,0.00,0.00,0.00\n\n2026-12-20,Total balance, , ,EUR,60.00,-30.00,-30.00\n";
  const choose = async (content: string): Promise<void> => {
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([content], "lake-house_2026-12-20_export.csv")] });
    await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(20);
  };
  const dialog = (): string => (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
  it("shows a file brought in from Mini in the same window, adds nothing by itself, and is turned away while a window is open", async () => {
    await open();
    const bring = async (id: string): Promise<unknown> => { let said: unknown; await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File([FILE], "lake.csv") }); }); await settle(20); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    const shown = (document.querySelector('[role="dialog"]')?.textContent ?? "").replace(/\s+/g, " ");
    expect(shown).toContain("Choose which one is you.");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Shared costs first." });
  });
  it("asks who is who, makes the group, and takes it back", async () => {
    await open();
    await press("Import it");
    await choose("a,b\n1,2");
    expect(dialog()).toContain("This is not a file that Shared costs knows.");
    await choose(FILE);
    expect(dialog()).toContain("Choose which one is you.");
    expect(all(".mini-dialog .btn.primary, [role=dialog] .btn.primary")).toHaveLength(0);
    await type(/^Which one is you/, "0");
    expect(dialog()).toContain("1 cost to add, €90 in all.");
    expect(dialog()).toContain("1 left out");
    await press("Add 1 entry");
    expect(page()).toContain("Lake house");
    expect(told()).toContain("Added 1 cost to a new group, Lake house.");
    await press("Undo");
    expect(told()).toContain("Took back the group Lake house with 1 cost.");
    expect(page()).toContain("Who paid, and who owes whom?");
  });
  it("asks who is who of our own file too, since somebody else may have saved it", async () => {
    await run("group.add", { name: "Lake", people: ["Ana"], currency: "EUR" });
    await run("cost.add", { what: "Boat", amount: 10 });
    const file = (await run("export", {}) as { csv: string }).csv;
    await open();
    await press("More"); await press("Import costs", "[role=menuitem],button");
    await choose(file);
    expect((control(/^Which one is you/) as HTMLSelectElement).value).toBe("0");
    expect([...(control(/^Which one is you/) as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Me", "Ana"]);
  });
  it("opens from a group's menu with that group chosen", async () => {
    await run("group.add", { name: "Lake", people: ["Ana", "Ben"], currency: "EUR" });
    await open();
    await press("More"); await press("Import costs", "[role=menuitem],button");
    await choose(FILE);
    await type(/^Which one is you/, "0");
    expect((control(/^Add to/) as HTMLSelectElement).selectedOptions?.[0]?.textContent ?? dialog()).toContain("Lake");
    await press("Add 1 entry");
    expect(rows()).toHaveLength(1);
    expect(told()).toContain("Added 1 cost to Lake.");
    await press("More"); await press("Import costs", "[role=menuitem],button");
    await press("Take them back");
    expect(told()).toContain("Took back 1 cost from Lake.");
    expect([...document.querySelectorAll(".mini-toast button")].map((b) => b.textContent)).not.toContain("Undo");
  });
});

describe("motion", () => {
  it("says the new state once and whole, beside the figures that roll", async () => {
    await goa(["Ana"]);
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open();
    await press("Paid: You pay Ana ₹50");
    const live = document.querySelector(".head-text [aria-live]");
    expect(live?.childElementCount).toBe(0);
    expect(live?.textContent).toBe("Everyone is even");
    expect(live?.previousElementSibling?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("to a screen reader (a11y)", () => {
  const spoken = (role: "status" | "alert"): string[] => all(`.sr-only[role="${role}"]`).map((n) => n.textContent ?? "").filter(Boolean);
  it("says that a group was made", async () => {
    await open();
    await press("Add group");
    await type("Name", "Goa");
    await enter();
    const who = control("Who else is in it");
    expect(who.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(who.getAttribute("aria-describedby")?.split(" ").pop() ?? "")?.textContent).toContain("Add at least one other person.");
    expect(control("Name").getAttribute("aria-invalid")).toBeNull();
    await type("Who else is in it", "Ana");
    await enter();
    expect(spoken("status")).toEqual(["Made the group Goa."]);
  });
  it("reads an entry with what it was, its amount and who paid, under headings in order and in lists that keep their role", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 80, paidBy: "Ana", note: "Pasta place" });
    await run("payment.add", { from: "Ben", to: "Ana", amount: 20 });
    await open();
    expect(all(".days .mini-lr-main").map(nameOf)).toEqual(["Dinner, ₹80, Ana paid, for everyone, Pasta place", "Ben paid Ana, ₹20, Payment"]);
    expect(all("h1,h2,h3").map((h) => `${h.tagName} ${h.textContent}`)).toEqual(["H1 Goa", "H2 Costs", "H3 Today", "H2 Settle up", "H2 Balances"]);
    expect(all("ul").every((l) => l.getAttribute("role") === "list")).toBe(true);
    await press("More for Dinner");
    expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("More for Dinner");
  });
  it("says what a cost comes to once the typing rests, and a problem once", async () => {
    await goa();
    await open();
    await press("Add cost");
    await type(/^Amount/, "80");
    expect(said()).toBe("Each pays ₹20; you get back ₹60.");
    expect(spoken("status")).toEqual([]);
    await settle(750);
    expect(spoken("status")).toEqual(["Each pays ₹20; you get back ₹60."]);
    await press("Add cost");
    expect(spoken("alert")).toEqual(["Write what it was for, like dinner."]);
    expect(spoken("status")).toEqual([]);
    expect(all('.mini-dialog [role="alert"]').filter((n) => n.textContent)).toHaveLength(1);
  });
});

describe("linked to something in another app", () => {
  it("opens a group or a cost of one's own from its link, tells Mini which one is on screen, and never loses what was typed", async () => {
    const id = await goa(), home = await goa(["Dan"], "Home"), { entry } = await run("cost.add", { group: id, what: "Hotel", amount: 900 }) as { entry: { id: string } };
    await open();
    const go = async (key: string): Promise<void> => { await act(async () => { shell.open?.(key); }); await settle(); };
    for (const key of ["mine:g_gone", "mine:g_gone.x"]) { await go(key); expect(told()).toContain("That group is not there any more."); }
    await go(`mine:${id}.gone`); expect(told()).toContain("That cost is not there any more.");
    // A bare key is one of the team's: it never opens the person's own.
    await go(id);
    expect(shell.linkable.filter(Boolean)).toEqual([]);
    await go(`mine:${home}`);
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${home}`, title: "Home" });
    await go(`mine:${entry.id}`);
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Edit cost");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${entry.id}`, title: "Hotel" });
    await go(`mine:${home}`);
    expect(told()).toContain("Finish or close what is open in Shared costs first.");
    await press("Cancel");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${id}`, title: "Goa" });
  });
  it("opens nothing over what was begun while the cost was read", async () => {
    const id = await goa(), home = await goa(["Dan"], "Home"), { entry } = await run("cost.add", { group: id, what: "Hotel", amount: 900 }) as { entry: { id: string } };
    await open();
    await act(async () => { shell.open?.(`mine:${home}`); }); await settle();
    const { call } = shell;
    let read = (): void => {};
    const held = new Promise<void>((done) => { read = done; });
    shell.call = async (action, input) => { if (action === "sharedcosts.costs.list.v1") await held; return call?.(action, input); };
    await act(async () => { shell.open?.(`mine:${entry.id}`); });
    await press(/^Add (a |the first )?cost$/);
    await type(/What/, "Milk");
    read(); await settle();
    expect(told()).toContain("Finish or close what is open in Shared costs first.");
    expect((control(/What/, "input") as HTMLInputElement).value).toBe("Milk");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${home}`, title: "Home" });
  });
});

describe("a list that could not be read again", () => {
  it("stays, says so and tries again at once", async () => {
    await goa();
    await open();
    const { call } = shell, changed = async () => { await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.sharedcosts", workspace: "local:dev", key: "month:2026-12" }); await new Promise((r) => setTimeout(r, 120)); }); };
    shell.call = () => Promise.reject(new Error("Mini did not answer."));
    await changed();
    expect(page()).toContain("Mini did not answer.");
    expect(page()).toContain("Goa");
    shell.call = call;
    await press("Try again");
    expect(page()).not.toContain("Mini did not answer.");
    expect(page()).toContain("Goa");
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("in a group of many, and in many groups", () => {
  it("says what the person gets back and owes over all groups, each currency by itself", async () => {
    await goa(["Ana"], "Flat"); await goa(["Ana"], "Trip"); await goa(["Ana"], "Club"); await open(); await act(async () => { render(null, root); });
    await run("cost.add", { group: "Flat", what: "Rent", amount: 100.5 });
    await open();
    expect(page()).toContain("You get back ₹50.25");
    await act(async () => { render(null, root); });
    await run("cost.add", { group: "Trip", what: "Bus", amount: 30, paidBy: "Ana" }); await run("cost.add", { group: "Club", what: "Tea", amount: 10.1 });
    await open();
    expect(page()).toContain("You get back ₹55.30, and owe ₹15");
  });
  it("starts from nobody with one press, to pick the few it was for", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100 });
    await open(); await press("Add cost");
    await type("What for", "Taxi"); await type("Amount (₹)", "40");
    await press("Pick who");
    await pressIn("for", "Ana");
    await press("Add cost");
    expect(rows()[0]).toContain("Taxi");
    expect(((await run("costs.list", {})) as { entries: { what: string; shares: { person: string }[] }[] }).entries.find((e) => e.what === "Taxi")?.shares.map((s) => s.person)).toEqual(["Ana"]);
  });
  it("says that the same amount is there for that day already, and can still be added", async () => {
    await goa();
    await run("cost.add", { what: "Dinner", amount: 100, paidBy: "Ana" });
    await open(); await press("Add cost");
    await type("What for", "Food"); await type("Amount (₹)", "90"); expect(document.querySelector(".twin")).toBeNull();
    await type("Amount (₹)", "100");
    expect(document.querySelector(".twin")?.textContent).toBe("₹100 is written down for today already: Dinner, paid by Ana.");
    await press("Add cost");
    expect(rows()).toHaveLength(2);
    await press(/^Food/);
    expect(document.querySelector(".twin")).toBeNull();
  });
  it("goes from the search box to the first cost found with Down", async () => {
    await goa();
    for (let i = 0; i < 12; i++) await run("cost.add", { what: `Tea ${i}`, amount: 10 + i });
    await open(); await type("Search costs", "tea 7"); await key("ArrowDown");
    expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^Tea 7/);
  });
});

describe("the insights of a group", () => {
  const figs = (label: string): string[] => all(`[aria-label="${label}"] > li > .fig`).map(nameOf);
  const spent = async (): Promise<string> => {
    const id = await goa(["Ana", "Ben"]);
    await run("cost.add", { group: id, what: "Hotel", amount: 900, paidBy: "Ana", date: "2026-10-10" });
    await run("cost.add", { group: id, what: "Dinner", amount: 300, date: "2026-12-02" });
    await run("cost.add", { group: id, what: "Zuma", amount: 60, date: "2026-12-18" });
    await run("payment.add", { group: id, from: "Ben", to: "Ana", amount: 100, date: "2026-12-19" });
    return id;
  };
  it("open from the group, say what was spent, and lead from a bar to its costs and to the cost itself", async () => {
    await spent(); await open();
    await press("Insights");
    expect((document.activeElement as HTMLElement).textContent).toBe("Insights");
    expect(page()).toContain("Spent in all₹1,2603 costs · About ₹450 in a usual month · Your share is ₹420");
    expect(figs("Over time")).toEqual(["October: ₹900, 1 cost", "November: ₹0, No costs", "December, so far: ₹360, 2 costs"]);
    expect(figs("By kind")).toEqual(["Places to stay: ₹900, 1 cost, 71%", "Food and drinks: ₹300, 1 cost, 24%", "Other: ₹60, 1 cost, 5%"]);
    expect(figs("Who paid, and whose share")).toEqual(["Ana: paid ₹900, share ₹420. Paid ₹480 more than their share", "You: paid ₹360, share ₹420. Paid ₹60 less than your share", "Ben: paid ₹0, share ₹420. Paid ₹420 less than their share"]);
    expect(page()).toContain("1 payment between you, ₹100 in all, is not counted here.");
    // Nothing is behind a month without a cost.
    await press(/^November/);
    expect(all(".behind")).toHaveLength(0);
    await press(/^December, so far/);
    expect(control(/^December, so far/).getAttribute("aria-expanded")).toBe("true");
    expect(lines(".behind li .mini-lr-title")).toEqual(["Zuma", "Dinner"]);
    await key("ArrowDown");
    expect((document.activeElement as HTMLElement).textContent).toContain("Zuma");
    await act(async () => { (document.activeElement as HTMLElement).click(); }); await settle();
    expect(control("What for", "input")).toHaveProperty("value", "Zuma");
    // Its kind is chosen where it is changed, and the insights follow.
    await press("More details");
    await type("Kind of cost", "food");
    await press("Save");
    expect(figs("By kind")).toEqual(["Places to stay: ₹900, 1 cost, 71%", "Food and drinks: ₹360, 2 costs, 29%"]);
    await press("Undo");
    expect(figs("By kind")).toHaveLength(3);
    await press("Back to Goa");
    expect(rows()).toHaveLength(4);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Insights");
  });
  it("show one period, days chosen by hand too, and keep what is there while the days make no sense", async () => {
    await spent(); await open();
    await press("Insights");
    expect([...(control("Period", "select") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["All time", "This month", "Choose days"]);
    await type("Period", "this-month");
    expect(page()).toContain("Spent, December₹360");
    expect(figs("Over time")[0]).toMatch(/^1 to \d December: ₹300, 1 cost$/);
    await type("Period", "days");
    await type("From", "2026-10-01"); await type("To", "2026-10-31");
    expect(page()).toContain("Spent, 1 to 31 October₹900");
    await type("From", "2026-11-05");
    expect(page()).toContain("The first day is after the last one.");
    await type("To", "2026-11-06");
    expect(page()).toContain("No costs in this time");
    // What each balance is made of has no period.
    expect(figs("Balances")).toHaveLength(3);
  });
  it("show how a balance came about, down to the payment", async () => {
    await spent(); await open();
    await press("Insights");
    await press(/^Ben owes/);
    expect(document.querySelector(".explain-made")?.textContent).toBe("Share ₹420, gave ₹100.");
    expect(lines(".explain tr").at(-1)).toBe("Ben owes ₹320−₹320");
    expect(lines(".explain tr").at(-2)).toContain("now −₹320");
    await press(/^Ben paid Ana/);
    expect(page() + (document.querySelector(".mini-dialog")?.textContent ?? "")).toMatch(/payment/i);
  });
  it("open from a link with a period, and give a summary of it to copy", async () => {
    const id = await spent(); await open({ group: id, insights: "this-month" });
    expect(page()).toContain("Spent, December");
    await press("Copy summary");
    expect((control("Text", "textarea") as HTMLTextAreaElement).value).toContain("December: ₹360 for 2 costs.");
    expect((control("Text", "textarea") as HTMLTextAreaElement).value).toContain("Ben pays Ana ₹320");
    await press("What was spent, and who paid what", "input");
    expect((control("Text", "textarea") as HTMLTextAreaElement).value).not.toContain("December");
    await press("Cancel");
    await act(async () => { for (const f of shell.heard.get("params") ?? []) f({ group: id }); }); await settle();
    expect(rows()).toHaveLength(4);
  });
  it("are printed alone on their paper, and saved as a web page where the window cannot print", async () => {
    const id = await spent(); await open({ group: id, insights: true });
    let paper = "";
    window.print = () => { paper = document.querySelector(".insights-print")?.shadowRoot?.textContent ?? ""; window.dispatchEvent(new Event("beforeprint")); window.dispatchEvent(new Event("afterprint")); };
    await press("Print or save as PDF");
    expect(paper).toContain("GoaIn all");
    expect(paper).toContain("Ben pays Ana ₹320");
    expect(document.querySelector(".insights-print")).toBeNull();
    expect(told()).toBe("");
  });
  it("wait for the first cost, and stay calm with one cost and with twenty people", async () => {
    const id = await goa(["Ana"]); await open({ group: id, insights: true });
    expect(page()).toContain("Nothing to look back on yet");
    await press("Back to the group");
    expect(all(".to-insights")).toHaveLength(0);
    await act(async () => { render(null, root); });
    const long = "A person whose name takes all of the forty", many = await goa([long.slice(0, 40), ...Array.from({ length: 19 }, (_, i) => `P${i}`)], "Bus");
    await run("cost.add", { group: many, what: "Bus", amount: 210 });
    await open({ group: many, insights: true });
    expect(all('select')).toHaveLength(0);
    expect(all('[aria-label="Over time"]')).toHaveLength(0);
    expect(figs("Who paid, and whose share")).toHaveLength(10);
    await press("Show 11 more");
    expect(figs("Who paid, and whose share")).toHaveLength(21);
  });
});

it("starts a budget for each month again when the month turns while the group is open", async () => {
  const group = await goa();
  await run("group.update", { group, budget: 5000, budgetMonthly: true }); await run("cost.add", { group, what: "Rent", amount: 4000 });
  await open({ group });
  expect(page()).toContain("₹4,000");
  expect(page()).toContain("₹1,000 left");
  host.clock.set(new Date(2027, 0, 1, 0, 0, 5));
  await act(async () => { for (const f of shell.ticks) f(); }); await settle();
  expect(page()).toContain("The budget for January is ₹5,000");
  expect(page()).not.toContain("₹1,000 left");
});

it("keeps who paid whom in the form when somebody is called something else meanwhile", async () => {
  const group = await goa();
  await run("cost.add", { group, what: "Dinner", amount: 400, paidBy: "Ana" });
  await open({ group });
  await press("More"); await press("Record a payment", "[role=menuitem]");
  await run("person.save", { group, person: "Ana", name: "Anna" });
  await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.sharedcosts" }); }); await settle(150);
  await type("Note", "Cash"); await enter();
  expect(document.querySelector(".mini-dialog")).toBeNull();
  expect(told()).toContain("You paid Anna");
});
