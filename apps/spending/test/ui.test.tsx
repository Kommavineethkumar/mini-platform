// @vitest-environment happy-dom
// The view on the real worker and a stand-in host: what a person sees and does, from the first entry to an import.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, title: [] as unknown[],
  handled: {} as Record<string, (input: unknown) => unknown>,
  linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      handle: (name: string, f: (input: unknown) => unknown) => { shell.handled[name] = f; return () => { delete shell.handled[name]; }; },
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement;
const TODAY = new Date(2026, 11, 20, 10);

const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: keyof typeof worker, input: object): Promise<unknown> => host.run(worker, action, input as never);
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const found = all(q).filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  const [first] = found;
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<HTMLInputElement> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
  return f;
}
const key = async (k: string, on: Element | null = document.activeElement): Promise<void> => { await act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const LINE = "Amount and what it was for";
/** Types a line and sends the form, as Enter does. */
async function add(text: string): Promise<void> {
  const f = await type(LINE, text);
  await act(async () => { f.form?.requestSubmit(); });
  await settle();
}
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const rows = (): string[] => all(".days li").map((r) => (r.querySelector(".mini-lr-main")?.textContent ?? "").trim());
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";

beforeEach(() => {
  host = createTestHost({ manifest, now: TODAY, kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear(); shell.linkable.length = 0;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

describe("first run", () => {
  it("offers one thing to do, and starters that fill the line in", async () => {
    await open();
    expect(page()).toContain("Type an amount and what it was for, then press Enter.");
    expect(page()).toContain("Amounts are in Indian rupees.");
    expect(all(".btn.primary").map(nameOf)).toEqual(["Add"]);
    await press("200 coffee");
    expect((control(LINE) as HTMLInputElement).value).toBe("200 coffee");
    expect(document.activeElement).toBe(control(LINE));
    expect(document.querySelector(".entry-panel")?.textContent).toContain("₹200");
  });
  it("shows the month by category from a rough sum for each, and takes them back together", async () => {
    await open();
    await press("Add the month so far");
    expect(document.activeElement).toBe(control("Food"));
    await type("Food", "4,200"); await type("Home", "15000"); await type("Fun", "a lot");
    await press("Add", ".mini-dialog .btn.primary");
    expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toContain("as a number");
    expect([...host.kv.keys()]).toEqual(["book"]);
    await type("Fun", "800");
    await press("Add ₹20,000");
    expect(document.querySelector(".side")?.textContent).toContain("₹20,000 spent");
    expect(all(".bar-name").map((b) => b.textContent)).toEqual(["Home", "Food", "Fun"]);
    expect(rows()[0]).toContain("Roughly, up to this day");
    expect(told()).toContain("Added ₹20,000 for December so far.");
    await press("Undo");
    expect(page()).toContain("Write down what you spend");
  });
  it("keeps the rough sums it could not add, and adds only those the next time", async () => {
    await open();
    await press("Add the month so far");
    await type("Food", "4200"); await type("Home", "15000"); await type("Fun", "800");
    const call = shell.call;
    let adds = 0;
    shell.call = async (action, input) => { if (action === "spending.add.v1" && ++adds === 2) throw new Error("The entry could not be saved. Try again."); return call?.(action, input); };
    await press("Add ₹20,000");
    const says = document.querySelector("[role=dialog] [role=alert]")?.textContent;
    expect(says).toMatch(/^The entry could not be saved\. Try again\. Added already: \w+\. The rest is still here\.$/);
    expect(all("[role=dialog] input").map((i) => (i as HTMLInputElement).value).filter(Boolean)).toHaveLength(2);
    await press(/^Add ₹/, ".mini-dialog .btn.primary");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(document.querySelector(".side")?.textContent).toContain("₹20,000 spent");
    expect(rows()).toHaveLength(3);
    expect(told()).toContain("Added ₹20,000 for December so far.");
    await press("Undo");
    expect(page()).toContain("Write down what you spend");
  });
  it("has the entry line ready when Mini asks for the first step, and leaves a month alone", async () => {
    await open({ startWith: "first" });
    expect(document.activeElement).toBe(control(LINE));
    await act(async () => { render(null, root); });
    await run("spending.add.v1", { text: "40 bus" });
    await open({ startWith: "first" });
    expect(document.activeElement).toBe(document.body);
    expect(rows()).toEqual(["bus Transport₹40"]);
  });
  it("starts in the currency of the person's language, once", async () => {
    host.kv.clear();
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-AT"]);
    await open();
    expect(page()).toContain("Amounts are in euros.");
    await run("spending.currency.set.v1", { currency: "USD" });
    await act(async () => { render(null, root); });
    await open();
    expect(page()).toContain("Amounts are in US dollars.");
  });
  it("says so when the entries cannot be read, and tries again", async () => {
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
    expect(page()).toContain("Write down what you spend");
  });
});

describe("the entry line", () => {
  it("shows how the text is understood before Enter saves exactly that", async () => {
    await open();
    await type(LINE, "1,240.50 groceries yesterday");
    const panel = document.querySelector(".entry-panel");
    expect(panel?.querySelector(".entry-read")?.textContent).toBe("₹1,240.50 groceries yesterday");
    expect(control("Food").getAttribute("aria-pressed")).toBe("true");
    await add("1,240.50 groceries yesterday");
    expect(rows()).toEqual(["groceries Food₹1,240.50"]);
    expect(all("h3")[0]?.textContent).toContain("Yesterday");
    expect(told()).toContain("Added ₹1,240.50 for groceries to Food, yesterday.");
    expect((control(LINE) as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(control(LINE));
    expect(shell.title).toEqual(["Spending", "₹1,240.50 in December"]);
  });
  it("changes the category with one press, gives the keyboard back, and remembers it", async () => {
    await open();
    await type(LINE, "80 lunch");
    await press("Fun");
    expect(document.activeElement).toBe(control(LINE));
    await add("80 lunch");
    expect(rows()).toEqual(["lunch Fun₹80"]);
    await type(LINE, "90 lunch");
    expect(control("Fun").getAttribute("aria-pressed")).toBe("true");
  });
  it("says what to type instead of guessing, and saves nothing", async () => {
    await open();
    await add("lunch");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Start with the amount");
    expect((control(LINE) as HTMLInputElement).value).toBe("lunch");
    await add("");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Type an amount and what it was for");
    expect([...host.kv.keys()]).toEqual(["book"]);
  });
  it("can be taken back, and leads to another month when the entry went there", async () => {
    await open();
    await add("80 lunch 2026-11-03");
    expect(page()).toContain("Nothing written down in December");
    await press("Show November");
    expect(rows()).toEqual(["lunch Food₹80"]);
    await press("Undo");
    expect(host.kv.has("month:2026-11")).toBe(false);
    expect(page()).toContain("Write down what you spend");
  });
});

describe("the month", () => {
  beforeEach(async () => {
    for (const t of ["500 rent 2026-11-10", "300 groceries 2026-12-02", "40 bus", "60 tea", "20 milk"]) { await run("spending.add.v1", { text: t }); host.clock.advance(10); }
  });
  it("shows the total, the comparison and days with their totals", async () => {
    await open();
    expect(document.querySelector(".side")?.textContent).toContain("₹420 spent");
    expect(page()).toContain("₹80 less than by this day in November");
    expect(all("h3").map((h) => h.textContent)).toEqual(["Today₹120 in all", "Wednesday 2 December₹300 in all"]);
  });
  it("filters by a category's bar, and shows all again", async () => {
    await open();
    await press(/^Transport/, ".bar");
    expect(rows()).toEqual(["bus₹40"]);
    expect(page()).toContain("1 entry, ₹40");
    await press("Show all categories");
    expect(rows()).toHaveLength(4);
  });
  it("moves between months and back", async () => {
    await open();
    expect((control("Next month") as HTMLButtonElement).disabled).toBe(true);
    await press("Previous month");
    expect(document.querySelector("h2")?.textContent).toBe("November 2026");
    expect(rows()).toEqual(["rent Home₹500"]);
    expect((control("Previous month") as HTMLButtonElement).disabled).toBe(true);
    await press("This month");
    expect(rows()).toHaveLength(4);
  });
  it("opens at the entry or the category it was asked for", async () => {
    const [e] = (await run("spending.month.v1", { month: "2026-11" }) as { entries: { id: string }[] }).entries;
    await open({ month: "2026-11", entry: e?.id });
    expect((control("What it was for") as HTMLInputElement).value).toBe("rent");
    await act(async () => { render(null, root); });
    await open({ month: "2026-12", category: "Transport" });
    expect(rows()).toEqual(["bus₹40"]);
  });
  it("follows changes made elsewhere without losing what is being typed", async () => {
    await open();
    await type(LINE, "12 half a tho");
    await run("spending.add.v1", { text: "999 flight" });
    await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ key: "month:2026-12" }); });
    await settle(150);
    expect(rows()[0]).toContain("flight");
    expect((control(LINE) as HTMLInputElement).value).toBe("12 half a tho");
  });
  it("starts the new month at midnight while it is open", async () => {
    await open();
    host.clock.set(new Date(2027, 0, 1, 0, 0, 5));
    await act(async () => { for (const f of shell.heard.get("visibility") ?? []) f(true); });
    await settle(150);
    expect(document.querySelector("h2")?.textContent).toBe("January 2027");
    expect(page()).toContain("Nothing written down in January");
  });
});

describe("with the keyboard", () => {
  beforeEach(async () => { for (const t of ["40 bus", "60 tea", "20 milk"]) { await run("spending.add.v1", { text: t }); host.clock.advance(10); } });
  const main = (): HTMLButtonElement[] => all<HTMLButtonElement>(".days .mini-lr-main");

  it("steps through entries as one stop, and keeps its place after a delete", async () => {
    await open();
    expect(main().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    main()[0]?.focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(main()[1]);
    await key("Delete");
    expect(rows()).toEqual(["milk Food₹20", "bus Transport₹40"]);
    expect(told()).toContain("Deleted ₹60 for tea.");
    expect(document.activeElement).toBe(main()[1]);
    await key("Delete");
    expect(document.activeElement).toBe(main()[0]);
    await press("Undo");
    expect(rows()).toHaveLength(2);
  });
  it("edits an entry and comes back to it", async () => {
    await open();
    main()[2]?.focus();
    await act(async () => { main()[2]?.click(); });
    await settle();
    await type(/^Amount \(/, "x"); await press("Save"); await settle(20);
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"); // from the button to the amount
    await type(/^Amount \(/, "1.234");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("₹1,234");
    await type("What it was for", "bus pass");
    await press("More details");
    await press("Money back");
    await press("Save");
    expect(rows()[2]).toBe("bus pass Transport · money back-₹1,234");
    await press("Undo");
    expect(rows()[2]).toBe("bus Transport₹40");
  });
  it("keeps the form open with a sentence when the amount is not one", async () => {
    await open();
    await act(async () => { main()[0]?.click(); });
    await settle();
    await type(/^Amount \(/, "a lot");
    await press("Save");
    expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toBe("Type the amount as a number, like 600.");
    await press("Cancel");
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
  it("says which app wrote an entry, and what a change does", async () => {
    await host.run(worker, "spending.add.v1", { key: "b1:2026-12-20", amount: 499, what: "Internet", category: "Bills" }, { actor: { kind: "app", appId: "dev.mini.bills" } });
    await open();
    expect(rows()).toContain("Internet Bills · from Bills₹499");
    await press(/^Internet/);
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Written here by Bills. Once you change the amount, the day or the words, it is yours: Bills leaves it alone.");
  });
  it("adds the same again and deletes from an entry's menu", async () => {
    await open();
    await press("More for bus");
    await press("Add the same today", "[role=menuitem]");
    expect(rows()).toEqual(["bus Transport₹40", "milk Food₹20", "tea Food₹60", "bus Transport₹40"]);
    await press("More for tea");
    await press("Delete", "[role=menuitem]");
    expect(rows()).not.toContain("tea Food₹60");
  });
  it("adds the same again although its category was hidden since", async () => {
    await run("spending.category.save.v1", { category: "Transport", hidden: true });
    await open();
    await press("More for bus");
    await press("Add the same today", "[role=menuitem]");
    expect(told()).toContain("Added ₹40 for bus again, today.");
    expect(rows().filter((r) => r.startsWith("bus"))).toHaveLength(2);
  });
  it("shows money that came back as such while it is typed, and lets the person say it is none", async () => {
    await open();
    await type(LINE, "500 refund shoes");
    expect(document.querySelector(".entry-panel")?.textContent).toContain("₹500 back");
    await add("500 refund shoes");
    expect(told()).toContain("Added ₹500 back for refund shoes to Shopping.");
    await type(LINE, "40 refund fee");
    await press("Money back");
    expect(document.querySelector(".entry-panel")?.textContent).not.toContain("₹40 back");
    const line = control(LINE) as HTMLInputElement;
    await act(async () => { line.form?.requestSubmit(); });
    await settle();
    expect(told()).toContain("Added ₹40 for refund fee");
  });
  it("lets go of the word about an empty line once the person goes elsewhere", async () => {
    await open();
    await add("");
    expect(page()).toContain("Type an amount and what it was for, like 200 coffee.");
    await press("Search all months");
    expect(page()).not.toContain("Type an amount and what it was for, like 200 coffee.");
  });
  it("reaches the oldest of many that were found, and starts again from the newest for other words", async () => {
    const day = (i: number) => new Date(Date.UTC(2026, 11, 19) - i * 864e5).toISOString().slice(0, 10);
    await run("spending.import.v1", { name: "bank.csv", text: `Date,Description,Amount\n${Array.from({ length: 320 }, (_, i) => `${day(i)},Corner shop ${i},-5.00`).join("\n")}` });
    await open();
    await press("Search all months");
    await type("Search all months", "corner"); await settle(200);
    expect([page().includes("320 entries, ₹1,600 in all. Showing the newest 300"), rows().length]).toEqual([true, 300]);
    await press("Show 20 more"); await settle(200);
    expect(rows()).toHaveLength(320);
    expect(page()).not.toContain("Showing the newest");
    await type("Search all months", "shop"); await settle(200);
    expect(rows()).toHaveLength(300);
  });
  it("keeps a search to a time and a category, with the sum of what is there", async () => {
    for (const text of ["75 tea 2025-03-02", "20 tea 2026-11-30", "30 tea 2026-12-01", "500 flight 2026-12-01"]) await run("spending.add.v1", { text });
    await run("spending.add.v1", { amount: 40, what: "tea towel", category: "Home", date: "2026-12-02" });
    const choose = async (name: string, v: string): Promise<void> => { const s = control(name) as HTMLSelectElement; await act(async () => { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(200); };
    await open(); await press("Search all months");
    // Without words it is all of that time.
    await choose("Time to search in", "last-year"); expect(rows()).toEqual(["tea Food₹75"]); expect(page()).toContain("1 entry, ₹75 in all");
    await choose("Time to search in", "last-month"); expect(page()).toContain("1 entry, ₹20 in all");
    await type("Search all months", "tea"); await choose("Time to search in", "month");
    expect(rows().some((r) => r.startsWith("tea towel"))).toBe(true);
    await choose("Category to search in", "Home"); expect(rows()).toEqual(["tea towel Home₹40"]);
    await choose("Time to search in", "last-year"); expect(page()).toContain("Nothing found for “tea”");
    await press("Look at any time and in all categories"); await settle(200);
    expect([(control("Time to search in") as HTMLSelectElement).value, (control("Category to search in") as HTMLSelectElement).value]).toEqual(["any", ""]); expect(rows().length).toBeGreaterThan(3);
    await choose("Time to search in", "days"); expect(control("From")).toBeTruthy(); expect(control("To")).toBeTruthy();
    await key("Escape", control("Time to search in")); expect(document.querySelector("search")).toBeNull();
  });
  it("searches all months and gives the keyboard back to the button", async () => {
    await run("spending.add.v1", { text: "75 tea 2025-03-02" });
    await open();
    const before = rows();
    await press("Search all months");
    // What was on screen stays until there is something to find.
    expect(page()).toContain("Type a word, a category or an exact amount.");
    expect(before.length).toBeGreaterThan(0);
    expect(rows()).toEqual(before);
    await type("Search all months", "tea");
    await settle(200);
    expect(page()).not.toContain("Type a word, a category");
    expect(rows()).toEqual(["tea Food₹60", "tea Food₹75"]);
    expect(page()).toContain("2 entries, ₹135 in all");
    await type("Search all months", "zebra");
    await settle(200);
    expect(page()).toContain("Nothing found for “zebra”");
    await key("Escape", control("Search all months", "input"));
    expect(document.activeElement).toBe(control("Search all months", "button"));
  });
});

describe("behind More", () => {
  beforeEach(async () => { await run("spending.add.v1", { text: "400 groceries" }); });
  const more = async (item: string): Promise<void> => { await press("More"); await press(new RegExp(`^${item}`), "[role=menuitem]"); };

  it("sets the budget for the whole month, and is calm and plain when it is passed", async () => {
    await open();
    await more("Monthly budget");
    await type(/^Each month/, "1000");
    await press("Save");
    expect(told()).toContain("The whole month has a budget of ₹1,000.");
    expect(page()).toContain("₹600 leftof ₹1,000 for everything, about ₹50 a day");
    await press("Month", "[role=tab]");
    expect(page()).toContain("₹600 left of ₹1,000, about ₹50 a day");
    await add("800 shoes");
    expect(told()).toContain("The budget for December is now ₹200 over.");
    expect(document.querySelector(".limit")?.textContent).toBe("₹200 over ₹1,000");
    await more("Monthly budget");
    await press("Remove");
    expect(told()).toContain("Removed the budget for the whole month.");
    await press("Month", "[role=tab]");
    expect(document.querySelector(".limit")).toBeNull();
    await press("Undo");
    expect(document.querySelector(".limit")?.textContent).toBe("₹200 over ₹1,000");
  });
  it("adds, renames and hides categories", async () => {
    await open();
    await more("Categories");
    await type("New category", "Pets");
    await press("Add category");
    await type("Name of Food", "Eating");
    await key("Enter");
    await press("Hide Gifts");
    expect(control("Show Gifts")).toBeTruthy();
    await type("New category", "pets");
    await press("Add category");
    expect(page()).toContain("“Pets” is there already.");
    await press("Done");
    expect(rows()).toEqual(["groceries Eating₹400"]);
    await type(LINE, "5 x");
    const chips = all(".entry-panel button").map(nameOf);
    expect(chips).toContain("Pets");
    expect(chips).not.toContain("Gifts");
  });
  it("changes the currency, keeps the numbers, and can go back", async () => {
    await open();
    await more("Currency");
    expect(page()).toContain("Nothing is converted.");
    await type("All amounts are in", "JPY");
    await press("Save");
    expect(rows()).toEqual(["groceries Food¥400"]);
    await press("Undo");
    expect(rows()).toEqual(["groceries Food₹400"]);
  });
  it("saves a month and everything as files", async () => {
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await open();
    await more("Export December");
    expect(told()).toContain("Saved 1 entry as spending-2026-12.csv.");
    await more("Export everything");
    expect(saved).toEqual(["spending-2026-12.csv", "spending.csv"]);
  });
  it("puts everything together from its months where that is more than one answer holds", async () => {
    for (const [what, date] of [["bus", "2026-10-02"], ["tea", "2026-11-03"], ["net", "2026-11-20"]]) await host.run(worker, "spending.add.v1", { amount: 5, what, date } as never);
    const whole = (await host.run(worker, "spending.export.v1", {})) as { csv: string }, real = shell.call, files: Blob[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { files.push(b as Blob); return "blob:x"; });
    shell.call = async (action, input) => { if (action === "spending.export.v1" && !(input as { month?: string }).month) throw Object.assign(new Error("That is more than fits one file."), { code: "conflict" }); return real?.(action, input); };
    await open();
    await more("Export everything");
    expect(told()).toContain("Saved 4 entries as spending.csv.");
    expect(await files[0]?.text()).toBe(whole.csv);
  });
  it("shows what a file would add and why rows are left out, adds it, and takes it back", async () => {
    await open();
    await more("Import a file");
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    const file = new File([new Uint8Array([...new TextEncoder().encode("Date,Description,Amount\n03/11/2026,CAF"), 0xc9, ...new TextEncoder().encode(",-50\n04/11/2026,PAY,900\n05/11/2026,BUS,-20\n")])], "bank.csv");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(20);
    expect(page()).toContain("2 entries to add, from 3 November to 5 November, ₹70 in all.");
    expect(page()).toContain("CAFÉ");
    expect(page()).toContain("1 row is left out1 row is money coming in.");
    await press("Month first", "[role=radio],button");
    expect(page()).toContain("03/11/2026 is read as 11 March.");
    await press("Day first", "[role=radio],button");
    await press("Add 2 entries");
    expect(told()).toContain("Added 2 entries from bank.csv.");
    expect(host.kv.has("month:2026-11")).toBe(true);
    await more("Import a file");
    await press("Take them back");
    expect(told()).toContain("Took back 2 entries from bank.csv.");
    expect(host.kv.has("month:2026-11")).toBe(false);
  });
  it("reads the text file a spreadsheet saves as Unicode", async () => {
    await open();
    await more("Import a file");
    const input = document.querySelector<HTMLInputElement>("input[type=file]"), text = "\ufeffDate\tDescription\tAmount\r\n03/11/2026\tचाय\t50.00\r\n";
    const file = new File([new Uint8Array([...text].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]))], "bank.txt");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(20);
    expect(page()).toContain("1 entry to add");
    expect(page()).toContain("चाय");
  });
  it("shows a file brought in from Mini in the same window, and turns one away while an entry is open", async () => {
    await run("spending.add.v1", { text: "50 rent" });
    await open();
    const bring = async (id: string): Promise<unknown> => {
      let said: unknown;
      await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File(["Date,Description,Amount\n2026-11-03,CAFE,-50\n"], "bank.csv") }); });
      await settle(20);
      return said;
    };
    expect(await bring("1")).toEqual({ taken: true });
    expect(page()).toContain("1 entry to add");
    expect(host.kv.has("month:2026-11")).toBe(false);
    await press("Cancel");
    await press(/rent/, ".days li button, .days li [tabindex]");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Spending first." });
  });
});

describe("motion", () => {
  it("lets only the bars on screen take part in a narrow window", async () => {
    for (const t of ["50 rent", "40 bus", "30 milk", "20 cinema", "10 flight", "5 shoes"]) await run("spending.add.v1", { text: t });
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 639"), media: q, addEventListener() {}, removeEventListener() {} }));
    await open();
    expect(all(".bars > li").length).toBeGreaterThan(4);
    expect(all(".bars > [data-flip-key]")).toHaveLength(4);
    await press(/^All /);
    expect(all(".bars > [data-flip-key]")).toHaveLength(all(".bars > li").length);
    vi.unstubAllGlobals();
  });
  it("a total that a press changed is right at once, and one plain text again after its roll", async () => {
    await run("spending.add.v1", { text: "50 rent" });
    await open();
    await add("7 tea");
    expect(document.querySelector(".total")?.textContent).toBe("₹57 spent");
    await settle(800);
    expect(all(".total b span span")).toHaveLength(0);
    expect(document.querySelector(".total")?.textContent).toBe("₹57 spent");
  });
});

describe("to a screen reader (a11y)", () => {
  const statuses = (): string[] => all('.sr-only[role="status"]').map((n) => n.textContent ?? "").filter(Boolean);
  it("reads an entry as one sentence, and an amount below zero in words, in lists that keep their role", async () => {
    await run("spending.add.v1", { amount: 300, what: "Market", category: "Food", date: "2026-12-20", note: "for the week" });
    await run("spending.add.v1", { amount: 50, what: "Lamp", category: "Home", date: "2026-12-19", moneyBack: true });
    await open();
    expect(nameOf(control(/^Market/))).toBe("Market, ₹300, Food, for the week");
    expect(nameOf(control(/^Lamp/))).toBe("Lamp, ₹50 money back, Home");
    const spoken = (e?: Element): string => [...(e?.querySelectorAll("*") ?? [])].filter((n) => n.getAttribute("role") === "img" || (!n.children.length && !n.closest('[role="img"], [aria-hidden="true"]'))).map((n) => (n.getAttribute("aria-label") ?? n.textContent ?? "").trim()).join(" ");
    expect(spoken(all("h3")[1])).toBe("Yesterday minus ₹50 in all");
    expect(spoken(control(/^Home/))).toBe("Home minus ₹50");
    expect(all("ul").every((l) => l.getAttribute("role") === "list")).toBe(true);
    // The day is a heading already: a landmark for each would say it twice.
    expect(all(".days section[aria-label]")).toHaveLength(0);
  });
  it("says what a category holds when the list is narrowed to it, and has a heading over what a search finds", async () => {
    await run("spending.add.v1", { amount: 300, what: "Market", category: "Food", date: "2026-12-20" });
    await run("spending.add.v1", { amount: 50, what: "Lamp", category: "Home", date: "2026-12-19" });
    await open();
    await press(/^Food/);
    expect(statuses()).toEqual(["Food: 1 entry, ₹300"]);
    await press("Search all months");
    expect(all("h2").map((h) => h.textContent)).toEqual(["Search all months"]);
  });
  it("says that a budget was saved and what became of a category", async () => {
    await run("spending.add.v1", { amount: 300, what: "Market", category: "Food" });
    await open();
    await press("More"); await press("Monthly budget", "[role=menuitem]");
    await type("Each month (₹)", "9000"); await press("Save");
    expect(told()).toContain("The whole month has a budget of ₹9,000.");
    await press("More"); await press("Categories", "[role=menuitem]");
    await press("Hide Food");
    expect(statuses()).toEqual(["Food is hidden."]);
    await type("New category", "Pets"); await press("Add category");
    expect(statuses()).toEqual(["Added Pets."]);
  });
  it("ties the help under the entry line to the line, and says once what a file would add", async () => {
    await open();
    const line = await type(LINE, "coffee");
    expect(document.getElementById(line.getAttribute("aria-describedby") ?? "")?.textContent).toBeTruthy();
    await type(LINE, "");
    await press("Import a file");
    const region = document.querySelector('[role="dialog"] .sr-only[role="status"]');
    expect(region?.textContent).toBe("");
    const picker = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]');
    if (!picker) throw new Error("No file picker");
    Object.defineProperty(picker, "files", { configurable: true, value: [new File(["date,description,amount\n2026-12-01,Tea,20\nnot a day,Cake,30\n"], "bank.csv", { type: "text/csv" })] });
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(20);
    expect(region?.textContent).toMatch(/1 .*1 row is left out\.$/);
    expect(document.querySelector(".found [role=status], .found[role=status]")).toBeNull();
  });
});

describe("linked to something in another app", () => {
  it("opens an entry of any month from its link, tells Mini which one is open, and never loses what was typed", async () => {
    const make = async (what: string, date: string): Promise<string> => ((await run("spending.add.v1", { amount: 40, what, date })) as { entry: { id: string } }).entry.id;
    const shoes = await make("Shoes", "2025-03-04"), tea = await make("Tea", "2026-12-19"), words = (): string => (control("What it was for") as HTMLInputElement).value;
    await open();
    expect(shell.linkable).toEqual([null]);
    const go = async (key: string): Promise<void> => { await act(async () => { shell.open?.(key); }); await settle(); };
    await go(`mine:${tea}`); await go(`mine:${shoes}`);
    expect(words()).toBe("Shoes");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${shoes}`, title: "Shoes" });
    await type("What it was for", "New shoes"); await go(`mine:${tea}`);
    expect(told()).toContain("Finish or close what is open in Spending first.");
    expect(words()).toBe("New shoes");
    await press("Cancel");
    expect(shell.linkable.at(-1)).toBeNull();
    for (const key of ["mine:gone", tea]) { await go(key); expect(told()).toContain("That entry is not there any more."); }
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
  it("opens nothing over what was typed while the months were read", async () => {
    const make = async (what: string, date: string): Promise<string> => ((await run("spending.add.v1", { amount: 40, what, date })) as { entry: { id: string } }).entry.id;
    const shoes = await make("Shoes", "2025-03-04");
    await make("Tea", "2026-12-19");
    await open();
    const { call } = shell;
    let read = (): void => {};
    const held = new Promise<void>((done) => { read = done; });
    shell.call = async (action, input) => { if (action === "spending.month.v1") await held; return call?.(action, input); };
    await act(async () => { shell.open?.(`mine:${shoes}`); });
    const tea = all(".days li button")[0];
    await act(async () => { tea?.click(); }); await settle();
    await type("What it was for", "Green tea");
    read(); await settle();
    expect(told()).toContain("Finish or close what is open in Spending first.");
    expect((control("What it was for") as HTMLInputElement).value).toBe("Green tea");
  });
});

describe("a shop in the wrong category", () => {
  const statement = "Date,Description,Amount\n2026-12-01,PRET A MANGER 22,-4.00\n2026-12-02,Pret a Manger 9,-5.00\n2026-11-03,PRET A MANGER 22,-6.00\n2026-12-04,PRET A LUNCH,-7.00\n2026-12-05,ODD SHOP,-8.00\n";
  const cats = async (): Promise<string[]> => ((await run("spending.search.v1", { query: "pret" })) as { entries: { what: string; category: string }[] }).entries.map((e) => `${e.what}: ${e.category}`).sort();
  it("offers to move its other entries too once one is moved, and Undo puts those back", async () => {
    await run("spending.import.v1", { text: statement, name: "bank.csv" });
    await open();
    await press(/^PRET A MANGER 22/, "button");
    await type("Category", "Transport");
    await press("Save");
    expect(told()).toContain("Entry saved. 2 more like it are in Other.");
    await press("Move them to Transport");
    expect(told()).toContain("Moved 2 entries to Transport.");
    expect(await cats()).toEqual(["PRET A LUNCH: Food", "PRET A MANGER 22: Transport", "PRET A MANGER 22: Transport", "Pret a Manger 9: Transport"]);
    await press("Undo");
    expect(await cats()).toEqual(["PRET A LUNCH: Food", "PRET A MANGER 22: Other", "PRET A MANGER 22: Transport", "Pret a Manger 9: Other"]);
  });
  it("says no more than that it is saved when there are no others, or the category stayed", async () => {
    await run("spending.import.v1", { text: statement, name: "bank.csv" });
    await open();
    await press(/^ODD SHOP/, "button"); await type("Category", "Fun"); await press("Save");
    expect(told()).toContain("Entry saved."); expect(told()).not.toContain("more like it");
    await press(/^PRET A MANGER 22/, "button"); await type("Amount (₹)", "4.50"); await press("Save");
    expect(told()).not.toContain("more like it");
  });
});

describe("a list that could not be read again", () => {
  it("stays, says so and tries again at once", async () => {
    await run("spending.add.v1", { amount: 4, category: "Food", note: "Green tea" });
    await open();
    const { call } = shell, changed = async () => { await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.spending", workspace: "local:dev", key: "month:2026-12" }); await new Promise((r) => setTimeout(r, 120)); }); };
    shell.call = () => Promise.reject(new Error("Mini did not answer."));
    await changed();
    expect(page()).toContain("Mini did not answer.");
    expect(page()).toContain("Green tea");
    shell.call = call;
    await press("Try again");
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(page()).not.toContain("Mini did not answer.");
    expect(page()).toContain("Green tea");
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("from month to month", () => {
  beforeEach(async () => { for (const [d, w, a, c] of [["2026-12-02", "bus", 40, "Transport"], ["2026-12-03", "milk", 60, "Food"], ["2026-11-05", "taxi", 300, "Transport"], ["2026-10-05", "bread", 30, "Food"], ["2025-08-05", "train", 900.5, "Transport"]] as const) await run("spending.add.v1", { amount: a, what: w, date: d, category: c }); });
  it("keeps the chosen category, and says so where it has nothing", async () => {
    await open();
    await press(/^Transport/, ".bar");
    await press("Previous month");
    expect(rows()).toEqual(["taxi₹300"]);
    await press("Previous month");
    expect(rows()).toEqual([]);
    expect(page()).toContain("Nothing under Transport in October");
    await press("Show all categories");
    expect(rows()).toEqual(["bread Food₹30"]);
  });
  it("goes to a month far back from a list, with the category still chosen", async () => {
    await open();
    await press(/^Transport/, ".bar");
    await press("December 2026");
    expect(all("[role=menuitem]").map((m) => m.textContent)).toEqual(["December 2026", "November 2026", "October 2026", "August 2025"]);
    await press("August 2025", "[role=menuitem]");
    expect(document.querySelector("h2")?.textContent).toBe("August 2025");
    expect(rows()).toEqual(["train₹900.50"]);
  });
  it("shows everything again when a new entry leads to its month", async () => {
    await open();
    await press(/^Transport/, ".bar");
    await add("55 lunch 5 nov 2026");
    await press("Show November");
    expect(rows()).toHaveLength(2);
  });
});

describe("what was written down before", () => {
  it("is offered with its amount while only the words are typed, and is saved as it was", async () => {
    await run("spending.add.v1", { amount: 1234.5, what: "Rent share", date: "2026-11-01", category: "Home" }); host.clock.advance(10);
    await run("spending.add.v1", { amount: 99, what: "Current bun", date: "2026-11-02", category: "Food" });
    await run("spending.add.v1", { amount: 10, what: "Rent back", date: "2026-11-03", moneyBack: true });
    await open();
    await type(LINE, "ren"); await settle(200);
    expect(all('[aria-label="As before"] button').map((b) => b.textContent)).toEqual(["₹1,234.50 Rent share 1 November"]);
    await press(/^₹1,234.50 Rent share/);
    const line = control(LINE) as HTMLInputElement;
    expect([line.value, document.activeElement]).toEqual(["1234.50 Rent share", line]);
    await act(async () => { line.form?.requestSubmit(); }); await settle();
    expect(rows()).toEqual(["Rent share Home₹1,234.50"]);
  });
  it("is said when the same is there already, and can be written once more", async () => {
    await run("spending.add.v1", { amount: 120, what: "Coffee" });
    await open();
    await type(LINE, "120 coffe"); expect(page()).not.toContain("The same is written down");
    await type(LINE, "121 coffee"); expect(page()).not.toContain("The same is written down");
    await type(LINE, "120 coffee yesterday"); expect(page()).not.toContain("The same is written down");
    await type(LINE, "120 coffee"); expect(page()).toContain("The same is written down today already.");
    await add("120 coffee");
    expect(rows()).toHaveLength(2);
  });
});

it("goes from the search box to the first entry found with Down", async () => {
  await run("spending.add.v1", { amount: 90, what: "lunch" }); await run("spending.add.v1", { amount: 20, what: "tea" });
  await open();
  await press("Search all months");
  const box = await type("Search all months", "tea"); await settle(200);
  await key("ArrowDown", box);
  expect(nameOf(document.activeElement as HTMLElement)).toMatch(/^tea/);
});

describe("quicker than the computer", () => {
  /** Holds the next call of `action` until it is let go. */
  function hold(action: string): () => void {
    const call = shell.call;
    let go = (): void => {};
    const gate = new Promise<void>((r) => { go = r; });
    shell.call = async (a, input) => { if (a === action) await gate; return call?.(a, input); };
    return go;
  }
  const submit = async (f: HTMLInputElement): Promise<void> => { await act(async () => { f.form?.requestSubmit(); }); };

  it("keeps the next entry that is typed while the one before is still being saved", async () => {
    await open();
    const go = hold("spending.add.v1"), f = await type(LINE, "40 bus");
    await submit(f);
    await type(LINE, "40 bus30 tea");
    go();
    await settle();
    expect(rows()).toEqual(["bus Transport₹40"]);
    expect((control(LINE) as HTMLInputElement).value).toBe("30 tea");
    await submit(f);
    await settle();
    expect(rows()).toHaveLength(2);
    expect((control(LINE) as HTMLInputElement).value).toBe("");
  });
  it("saves an entry and a budget once when Enter is pressed twice, so Undo still puts them back", async () => {
    await run("spending.add.v1", { text: "40 bus" });
    await open();
    await press(/bus/, ".days li button, .days li [role=button], .days li a");
    let go = hold("spending.update.v1");
    const what = await type("What it was for", "metro");
    await submit(what); await submit(what);
    go();
    await settle();
    await press("Undo");
    expect(rows()).toEqual(["bus Transport₹40"]);
    await run("spending.limit.set.v1", { limit: 100 });
    await settle();
    await act(async () => { render(null, root); });
    await open();
    await press("More"); await press("Monthly budget", "button,[role=menuitem]");
    go = hold("spending.limit.set.v1");
    const each = await type("Each month (₹)", "900");
    await submit(each); await submit(each);
    go();
    await settle();
    expect(host.kv.get("book")).toMatchObject({ limit: 90_000 });
    await press("Undo");
    expect(host.kv.get("book")).toMatchObject({ limit: 10_000 });
  });
  it("says nothing is wrong when a new name of a category is saved with Enter and the field is left at once", async () => {
    await run("spending.add.v1", { text: "40 bus" });
    await open();
    await press("More"); await press("Categories", "button,[role=menuitem]");
    const go = hold("spending.category.save.v1"), f = await type("Name of Food", "Meals");
    await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await act(async () => { f.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    go();
    await settle();
    expect(all("[role=dialog] [role=alert]").map((e) => e.textContent).filter(Boolean)).toEqual([]);
    expect(control("Name of Meals")).toBeTruthy();
  });
});
