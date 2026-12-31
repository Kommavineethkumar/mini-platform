// @vitest-environment happy-dom
// The view on the real worker and a stand-in host: what a person sees and does, from the first invoice to the year's file.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ linkable: [] as unknown[], intents: [] as unknown[], answer: { ok: true } as object, open: undefined as ((key: string) => void) | undefined, call: null as null | ((action: string, input: unknown) => Promise<unknown>), heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, ask: null as null | ((p: Record<string, unknown>) => void), title: [] as unknown[], place: { workspace: "local:dev" } as Record<string, string> }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      app: { id: "dev.mini.invoices" }, get context() { return shell.place; }, call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } }, activeInterval: () => () => {},
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      intents: { send: (i: unknown) => { shell.intents.push(i); return Promise.resolve(shell.answer); } },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { shell.ask = f; f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (ms = 20): Promise<void> => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T = { invoice: { id: string } }>(action: string, input: object): Promise<T> => host.run(worker, action as keyof typeof worker, input as never) as Promise<T>;
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp): HTMLElement {
  // A dialog in front is what a person can reach.
  const front = all("[aria-modal=true],.mini-menu").pop() ?? document.body, q = "button,input:not([type=file]),textarea,select";
  const [first] = [...front.querySelectorAll<HTMLElement>(q)].filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp): Promise<void> => { const b = control(name); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<void> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
}
const key = async (k: string, more: KeyboardEventInit = {}): Promise<void> => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const submit = async (): Promise<void> => { await act(async () => { (document.activeElement as HTMLInputElement).form?.requestSubmit(); }); await settle(); };
const at = (): string => nameOf(document.activeElement as HTMLElement);
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const paper = (): string => (document.querySelector(".paper-edge > div")?.shadowRoot?.querySelector("article")?.textContent ?? "").replace(/\s+/g, " ");
const rows = (): string[] => all(".card > li").map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim());
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const undo = async (): Promise<void> => { await act(async () => { all(".mini-toast button").find((b) => b.textContent === "Undo")?.click(); }); await settle(); };
const sent = async (client: string, date: string, price: number): Promise<string> => { const { invoice } = await run("invoices.create.v1", { client, date, lines: [{ what: "Work", price }] }); await run("invoices.sent.v1", { id: invoice.id, date }); return invoice.id; };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear(); shell.linkable.length = 0; shell.intents.length = 0; shell.answer = { ok: true };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

describe("the first invoice", () => {
  it("goes on with Enter from the client to the words and the price, and is not saved empty on the way", async () => {
    await open();
    await press("New invoice");
    await type("Client", "Blue Door"); await key("Enter");
    expect(at()).toBe("Line 1, description");
    await type("Line 1, description", "Menu"); await key("Enter");
    expect(at()).toBe("Line 1, price of one in euros");
    await type("Line 1, price of one in euros", "90"); await key("Enter");
    expect(at()).toBe("Line 2, description");
    expect(told()).not.toContain("Saved");
  });
  it("is written in one go, with the person's own details asked in place", async () => {
    await open();
    expect(page()).toContain("Write an invoice in a minute");
    await press("New invoice");
    expect(at()).toBe("Client");
    await type("Client", "Lindgren Studio");
    await type("Line 1, description", "Logo"); await type("Line 1, price of one in euros", "850");
    await key("Enter");
    expect(at()).toBe("Line 2, description");
    await type("Line 2, description", "Hours"); await type("Line 2, quantity", "1,5"); await type("Line 2, price of one in euros", "1.200,50");
    expect(document.querySelector(".total b")?.textContent).toBe("€2,650.75");
    await type("Your name or business", "Rowan & Reed"); await type("How to pay you", "Bank transfer");
    await submit();
    expect(told()).toContain("Saved 2026-001 for Lindgren Studio as a draft");
    expect(paper()).toContain("Rowan & Reed");
    expect(paper()).toContain("Total (EUR)€2,650.75");
    expect(document.activeElement?.tagName).toBe("H2");
    await press("All invoices"); await press("New invoice");
    expect(page()).toContain("From Rowan & Reed.");
    expect(page()).not.toContain("Your name or business");
  });
  it("says in a team's place that nobody else sees them, and not in a personal one", async () => {
    const said = () => document.body.textContent?.includes("Only you see these invoices, on this device.");
    await open(); expect(said()).toBe(false);
    act(() => render(null, root));
    shell.place = { account: "a", org: "o", workspace: "a/ws_1" };
    try {
      await open(); expect(said()).toBe(true);
      await run("invoices.create.v1", { client: "Northwind", lines: [{ description: "Launch page", price: "1200" }] });
      act(() => render(null, root)); await open();
      expect(document.body.textContent).toContain("Northwind"); expect(said()).toBe(true);
    } finally { shell.place = { workspace: "local:dev" }; }
  });
  it("counts an emptied quantity as one in the total, as it is saved", async () => {
    await open({ new: true });
    await type("Client", "A"); await type("Line 1, description", "Design"); await type("Line 1, price of one in euros", "500"); await type("Line 1, quantity", "");
    expect(document.querySelector(".total b")?.textContent).toBe("€500.00");
    await submit();
    expect(paper()).toContain("Total (EUR)€500.00");
  });
  it("can be saved with nothing about the person, and says what is missing where it matters", async () => {
    await open({ new: true });
    await type("Client", "A"); await type("Line 1, description", "x"); await type("Line 1, price of one in euros", "5");
    await submit();
    expect(page()).toContain("Your name is not on it yet.");
    await press("Add your details");
    await type("Your name or business", "Rowan"); await submit();
    expect(page()).toContain("It does not say how to pay you yet.");
    expect(paper()).toContain("Rowan");
  });
  it("opens the form when Mini asks for the first step", async () => { await open({ startWith: "first" }); expect(at()).toBe("Client"); });
  it("says so when the invoices cannot be read, and tries again", async () => {
    const works = shell.call;
    shell.call = () => Promise.reject(new Error("Mini is locked."));
    await open();
    expect(page()).toContain("Mini is locked.");
    shell.call = works;
    await press("Try again");
    expect(page()).toContain("Write an invoice in a minute");
  });
  it("keeps the keyboard in the list when Try again went with the list that came", async () => {
    await sent("Tern Films", "2026-12-10", 10);
    const works = shell.call;
    shell.call = () => Promise.reject(new Error("Mini is locked."));
    await open();
    shell.call = works;
    await press("Try again");
    expect(rows()).toHaveLength(1);
    expect(at()).toBe("New invoice");
  });
});

describe("the form", () => {
  it("points at what is wrong and keeps the rest", async () => {
    await open({ new: true });
    await submit();
    expect(page()).toContain("Say who the invoice is for, or add a line.");
    expect(at()).toBe("Client");
    await type("Client", "A"); await type("Line 1, description", "x"); await type("Line 1, price of one in euros", "lots");
    await submit();
    expect(page()).toContain("Type the amount as a number, like 12.50.");
    expect(at()).toBe("Line 1, price of one in euros");
    await type("Line 1, price of one in euros", "10");
    await type("Number", "");
    await submit();
    expect(page()).toContain("Give it a number, like 2026-001.");
  });
  it("brings a client's address, currency and taxes along", async () => {
    await run("invoices.create.v1", { client: "Tern Films", clientAddress: "1 Quay", currency: "USD", taxes: [{ name: "Tax", rate: 8.875 }], lines: [{ what: "a", price: 1 }] });
    await open({ new: true });
    await type("Client", "te"); await press("Tern Films");
    expect((control("Their address") as HTMLTextAreaElement).value).toBe("1 Quay");
    expect(at()).toBe("Line 1, description");
    expect(page()).toContain("Tax 8.875%, no discount, US dollars");
    await type("Line 1, description", "b"); await type("Line 1, price of one in US dollars", "100");
    expect(document.querySelector(".total")?.textContent).toBe("Total with $8.88 tax$108.88");
  });
  it("keeps the amounts as they were typed when the currency changes, however its numbers are written", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Gulf", currency: "KWD", lines: [{ what: "a", price: 12.5 }, { what: "b", price: 3 }], discountAmount: 1.25 });
    await open({ invoice: invoice.id });
    await press("Edit");
    expect((control("Line 1, price of one in Kuwaiti dinars") as HTMLInputElement).value).toBe("12.500");
    await press(/^Remove line 1/);
    await type("Currency", "EUR");
    await press(/^Put .*back/);
    expect((control("Line 1, price of one in euros") as HTMLInputElement).value).toBe("12.50");
    expect(document.querySelector(".total b")?.textContent).toBe("€14.25");
    await type("Currency", "KWD");
    expect(document.querySelector(".total b")?.textContent).toMatch(/14\.250/);
  });
  it("takes two taxes of the person's own names, and opens what is folded when one is missing", async () => {
    await open({ new: true });
    await type("Client", "A"); await type("Line 1, description", "x"); await type("Line 1, price of one in euros", "100");
    await press(/^Tax, discount and currency/);
    await type("Tax", "two"); await type("Name of tax 1", "CGST"); await type(/^Percent/, "9"); await type("Name of tax 2", "SGST");
    await press(/^Tax, discount and currency/);
    await submit();
    expect(page()).toContain("Type a percentage, like 19 or 7.5.");
    expect(control("Name of tax 1")).toBeTruthy();
    const second = document.activeElement as HTMLInputElement;
    await act(async () => { second.value = "9"; second.dispatchEvent(new Event("input", { bubbles: true })); });
    await submit();
    expect(paper()).toContain("CGST 9%€9.00SGST 9%€9.00Total (EUR)€118.00");
  });
  it("moves the due day with the date, and removes a line without losing the keyboard", async () => {
    await open({ new: true });
    await type("Date", "2026-12-28");
    expect((control("Due") as HTMLInputElement).value).toBe("2027-01-11");
    await type("Line 1, description", "a"); await press("Add line"); await press("Remove line 1");
    expect(all(".editor li")).toHaveLength(1);
    expect(document.activeElement).not.toBe(document.body);
  });
  it("shows the number an invoice of last year gets, and saves it with that one", async () => {
    host.kv.set("book", { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-041" });
    host.clock.set(new Date(2027, 0, 4, 9));
    await open({ new: true });
    const number = (): string => (control("Number") as HTMLInputElement).value;
    expect(number()).toBe("2027-001");
    await type("Date", "2026-12-31"); await settle();
    expect(number()).toBe("2026-041");
    await type("Client", "Lindgren"); await type("Line 1, description", "Work"); await type("Line 1, price of one in euros", "100");
    await submit();
    expect(paper()).toContain("Number2026-041");
    expect((await run<{ nextNumber: string }>("invoices.setup.v1", {})).nextNumber).toBe("2027-001");
  });
  it("puts a removed line back where it stood, with what was typed", async () => {
    await open({ new: true });
    const what = (): string[] => all<HTMLInputElement>('.editor [name="what"]').map((f) => f.value);
    await type("Line 1, description", "Logo"); await type("Line 1, price of one in euros", "850");
    await press("Remove line 1");
    expect(what()).toEqual([""]);
    await press("Put back “Logo”");
    expect(what()).toEqual(["Logo"]);
    expect(document.querySelector(".total b")?.textContent).toBe("€850.00");
    await press("Add line"); await type("Line 2, description", "Hours");
    await press("Remove line 1");
    expect(what()).toEqual(["Hours"]);
    await press("Put back “Logo”");
    await settle(40);
    expect(what()).toEqual(["Logo", "Hours"]);
    expect(at()).toBe("Line 1, description");
    expect(page()).not.toContain("Put back");
    await press("Add line"); await press("Remove line 3");
    expect(page()).not.toContain("back");
  });
  it("asks before it throws away what was typed, and not when nothing was", async () => {
    await open({ new: true });
    await key("Escape");
    expect(page()).toContain("Write an invoice in a minute");
    await press("New invoice"); await type("Client", "A"); await key("Escape");
    expect(page()).toContain("Leave without saving?");
    await press("Keep editing");
    expect((control("Client") as HTMLInputElement).value).toBe("A");
    await press("Cancel"); await press("Discard");
    expect(page()).toContain("Write an invoice in a minute");
  });
  it("is not taken away by the launcher or by a change from elsewhere", async () => {
    const id = await sent("B", "2026-12-20", 5);
    await open({ new: true });
    await type("Client", "Half typed");
    await act(async () => { shell.ask?.({ invoice: id }); for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.invoices", workspace: "local:dev" }); });
    await settle(120);
    expect((control("Client") as HTMLInputElement).value).toBe("Half typed");
  });
});

describe("a line that was billed before", () => {
  const value = (name: string): string => (control(name) as HTMLInputElement).value;
  const listed = (): string[] => all(".what-row").map((r) => (r.textContent ?? "").replace(/\s+/g, " "));
  const arrow = (): string | undefined => document.querySelector(".what-row[aria-selected=true]")?.textContent ?? undefined;
  const begin = async (): Promise<void> => {
    await run("invoices.create.v1", { client: "Ada", date: "2026-10-01", lines: [{ what: "Logo design", price: 800 }, { what: "Logo sheet", price: 120.5, taxes: [{ name: "VAT", rate: 7 }] }] });
    await run("invoices.quote.create.v1", { client: "Cy", date: "2026-11-01", lines: [{ what: "Logo animation", price: 400 }] });
    await open(); await press("New invoice"); await type("Client", "Somebody new");
  };
  it("is chosen with the arrow keys and Enter, and brings its price", async () => {
    await begin();
    await type("Line 1, description", "l"); await settle(); expect(listed()).toEqual([]);
    await type("Line 1, description", "lo"); await settle();
    expect(listed()).toEqual(["Logo animation€400.00", "Logo design€800.00", "Logo sheet€120.50"]);
    await key("ArrowDown"); await key("ArrowDown"); expect(arrow()).toBe("Logo design€800.00");
    await key("Enter");
    expect(value("Line 1, description")).toBe("Logo design"); expect(value("Line 1, price of one in euros")).toBe("800");
    expect(at()).toBe("Line 1, description"); expect(listed()).toEqual([]);
    // Enter now does what it always did: on to the next line.
    await key("Enter"); expect(at()).toBe("Line 2, description");
  });
  it("is never in the way of Enter or Escape", async () => {
    await begin();
    await type("Line 1, description", "logo"); await settle(); expect(listed()).toHaveLength(3); expect(arrow()).toBeUndefined();
    await key("Enter");
    expect(value("Line 1, description")).toBe("logo"); expect(at()).toBe("Line 1, price of one in euros"); expect(listed()).toEqual([]);
    await type("Line 1, description", "logo d"); await settle(); await key("Escape");
    expect(listed()).toEqual([]); expect(page()).not.toContain("Leave without saving?");
    await key("Escape"); expect(page()).toContain("Leave without saving?");
  });
  it("brings the tax it had of its own, by a press", async () => {
    await begin();
    await type("Line 1, description", "logo s"); await settle();
    await act(async () => { all(".what-row")[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); }); await settle();
    expect(value("Line 1, price of one in euros")).toBe("120.50"); expect(value("Line 1, VAT in percent")).toBe("7");
    expect(document.querySelector(".total b")?.textContent).toBe("€128.94");
    control("Client").focus(); await submit();
    const { invoices } = await run<{ invoices: { client: string; total: number }[] }>("invoices.list.v1", {});
    expect(invoices.find((i) => i.client === "Somebody new")?.total).toBe(128.94);
  });
  it("is offered in a repeating invoice too", async () => {
    await run("invoices.create.v1", { client: "Ada", date: "2026-10-01", lines: [{ what: "Studio rent", price: 900 }] });
    await open({ place: "repeating", new: true });
    await type("Line 1, description", "rent"); await settle(); await key("ArrowDown"); await key("Enter");
    expect(value("Line 1, description")).toBe("Studio rent"); expect(value("Line 1, price of one in euros")).toBe("900");
  });
});

describe("lines with another rate", () => {
  const VAT = [{ name: "VAT", rate: 20 }], value = (name: string): string => (control(name) as HTMLInputElement).value, total = (): string => document.querySelector(".total b")?.textContent ?? "";
  it("shows nothing of it until somebody asks, and then a box under each line", async () => {
    await run("invoices.create.v1", { client: "Before", taxes: VAT, lines: [{ what: "a", price: 1 }] });
    await open({ new: true });
    await type("Client", "Tern"); await type("Line 1, description", "Design"); await type("Line 1, price of one in euros", "1000");
    expect(document.querySelector(".line-rates")).toBeNull();
    await press(/^Tax, discount and currency/); await press("Some lines have another rate");
    expect(control("Line 1, VAT in percent")).toHaveProperty("placeholder", "20");
    control("Line 1, price of one in euros").focus(); await key("Enter");
    expect(at()).toBe("Line 2, description");
    await type("Line 2, description", "Books"); await type("Line 2, price of one in euros", "500"); await type("Line 2, VAT in percent", "5");
    expect(total()).toBe("€1,725.00");
    await key("Enter");
    expect(at()).toBe("Line 3, description");
    await submit();
    expect(paper()).toContain("DescriptionVATAmount (EUR) DesignVAT 20%1,000.00 BooksVAT 5%500.00 Subtotal€1,500.00VAT 20% on 1,000.00€200.00VAT 5% on 500.00€25.00Total (EUR)€1,725.00");
    await press("Edit");
    expect([value("Line 1, VAT in percent"), value("Line 2, VAT in percent")]).toEqual(["", "5"]);
    await press(/^Tax, discount and currency/);
    expect((control(/^Some lines/) as HTMLInputElement).checked).toBe(true);
    await press(/^Some lines/);
    expect(total()).toBe("€1,800.00");
    await press(/^Some lines/); await type("Line 2, VAT in percent", "0");
    expect(total()).toBe("€1,700.00");
    await type("Line 2, VAT in percent", "x"); await submit();
    expect(page()).toContain("Type a percentage, like 19 or 7.5.");
    expect(at()).toBe("Line 2, VAT in percent");
  });
  it("sends only what was changed, and lets a line that says nothing follow the usual rate", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", taxes: VAT, lines: [{ what: "Design", price: 100 }, { what: "Books", price: 100, taxes: [{ name: "VAT", rate: 5 }] }] });
    const calls: { action: string; input: { set?: object } }[] = [], call = shell.call;
    shell.call = (action, input) => { calls.push({ action, input: input as { set?: object } }); return call?.(action, input) ?? Promise.reject(new Error()); };
    await open({ invoice: invoice.id }); await press("Edit");
    await type(/^Note/, "Thanks"); await press("Save changes");
    expect(calls.find((c) => c.action === "invoices.update.v1")?.input.set).toEqual({ note: "Thanks" });
    await press("Edit"); await press(/^Tax, discount and currency/); await type("Percent", "10"); await press("Save changes");
    expect(await run("invoices.get.v1", { id: invoice.id })).toMatchObject({ total: 215, usualTaxes: [{ name: "VAT", rate: 10 }], taxes: [{ rate: 10, amount: 10, on: 100 }, { rate: 5, amount: 5, on: 100 }] });
    await press("Edit"); await press("Remove line 2"); await press("Put back “Books”"); await press(/^Tax, discount and currency/); await type("Currency", "USD");
    expect(value("Line 2, VAT in percent")).toBe("5");
    await press("Save changes");
    expect(await run("invoices.get.v1", { id: invoice.id })).toMatchObject({ currency: "USD", total: 215 });
  });
  it("keeps taxes of a line that it has no box for, says which they are, and takes what is typed instead", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", taxes: [], lines: [{ what: "Design", price: 100 }, { what: "Hotel", price: 100, taxes: [{ name: "GST", rate: 5 }, { name: "City", rate: 1 }] }, { what: "Tips", price: 10, taxes: [{ name: "Levy", rate: 3 }] }] });
    await open({ invoice: invoice.id }); await press("Edit");
    expect([value("Line 2, GST in percent"), value("Line 2, City in percent"), value("Line 3, GST in percent")]).toEqual(["5", "1", ""]);
    expect(page()).toContain("Levy 3%");
    expect(total()).toBe("€216.30");
    await type("Line 1, description", "Drawing"); await press("Save changes");
    const kept = await run<{ total: number; usualTaxes: unknown[]; lines: { taxes?: unknown }[] }>("invoices.get.v1", { id: invoice.id });
    expect(kept).toMatchObject({ total: 216.3, usualTaxes: [] });
    expect(kept.lines.map((l) => l.taxes)).toEqual([undefined, [{ name: "GST", rate: 5 }, { name: "City", rate: 1 }], [{ name: "Levy", rate: 3 }]]);
    await press("Edit"); await type("Line 3, GST in percent", "10");
    expect(page()).not.toContain("Levy 3%");
    expect(total()).toBe("€217.00");
  });
  it("comes along with the last lines of a client, and goes again with them", async () => {
    await run("invoices.create.v1", { client: "Tern", taxes: VAT, lines: [{ what: "Design", price: 100 }, { what: "Books", price: 100, taxes: [{ name: "VAT", rate: 5 }] }] });
    await run("invoices.create.v1", { client: "Other", taxes: [], lines: [{ what: "a", price: 1 }] });
    await open({ new: true }); await type("Client", "Tern"); await settle();
    await press(/^Same lines as 2026-001/);
    expect(total()).toBe("€225.00");
    expect(value("Line 2, VAT in percent")).toBe("5");
    await press("Take out the lines of 2026-001");
    expect(document.querySelector(".line-rates")).toBeNull();
    // Pasted lines have the usual rate.
    await press(/^Tax, discount and currency/); await type("Tax", "one"); await type("Name of the tax", "VAT"); await type("Percent", "20"); await press("Some lines have another rate");
    const box = control("Line 1, description"), paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => "Logo: 100\nHosting: 50" } });
    await act(async () => { box.dispatchEvent(paste); }); await settle();
    expect(value("Line 2, VAT in percent")).toBe("");
    expect(total()).toBe("€180.00");
  });
});

const elsewhere = async (): Promise<void> => { await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.invoices", workspace: "local:dev" }); }); await settle(120); };

describe("an invoice that is changed in two places", () => {
  it("gets the next free number when another one was written meanwhile, and keeps one that was typed", async () => {
    await run("invoices.create.v1", { client: "First" });
    await open(); await press("New invoice");
    expect(control("Number")).toHaveProperty("value", "2026-002");
    await run("invoices.create.v1", { client: "Agent" });
    await elsewhere();
    expect(control("Number")).toHaveProperty("value", "2026-003");
    await type("Client", "Tern"); await press("Save invoice");
    expect(page()).toContain("2026-003 Tern");
    await press("All invoices"); await press("New invoice");
    await type("Number", "2026-009"); await run("invoices.create.v1", { client: "Agent" });
    await elsewhere();
    expect(control("Number")).toHaveProperty("value", "2026-009");
  });
  it("saves only the details that were typed, not those that changed elsewhere while the window was open", async () => {
    await run("invoices.setup.save.v1", { name: "Rowan", howToPay: "Bank A" }); await run("invoices.create.v1", { client: "First" });
    await open(); await press("More"); await press("Your details");
    await run("invoices.setup.save.v1", { howToPay: "Bank B" }); await run("invoices.create.v1", { client: "Agent" });
    await elsewhere();
    await type("Address", "1 Quay"); await press("Save details");
    expect(document.querySelector("[aria-modal=true]")).toBeNull();
    expect(await run("invoices.setup.v1", {})).toMatchObject({ details: { name: "Rowan", address: "1 Quay", howToPay: "Bank B" }, nextNumber: "2026-003" });
  });
  it("keeps what was changed elsewhere while its form was open", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Blue Door", date: "2026-12-20", lines: [{ what: "Work", price: 90 }] });
    await open({ invoice: invoice.id });
    await press("Edit");
    await run("invoices.update.v1", { id: invoice.id, set: { lines: [{ what: "Work", price: 120 }] } });
    await type(/^Note/, "Thank you");
    await press("Save changes");
    expect(await run("invoices.get.v1", { id: invoice.id })).toMatchObject({ note: "Thank you", total: 120 });
    await press("Edit");
    await run("invoices.update.v1", { id: invoice.id, set: { note: "See you soon" } });
    await type("Line 1, price of one in euros", "130");
    await press("Save changes");
    expect(await run("invoices.get.v1", { id: invoice.id })).toMatchObject({ note: "See you soon", total: 130 });
  });
});

describe("a late invoice", () => {
  it("offers a reminder to paste, which one that is not due yet does not", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    await open({ invoice: await sent("Harbour Yoga", "2026-11-20", 1476) });
    await press("Copy a reminder");
    expect(copied[0]).toContain("Hello Harbour Yoga,");
    expect(copied[0]).toContain("€1,476.00");
    expect(told()).toContain("Copied a reminder");
  });
  it("offers none before it is late", async () => {
    await open({ invoice: await sent("Tern Films", "2026-12-15", 520) });
    expect(page()).toContain("Mark as paid");
    expect(page()).not.toContain("Copy a reminder");
  });
});

describe("the list", () => {
  it("writes another currency with the same sign by its code", async () => {
    await run("invoices.setup.save.v1", { currency: "AUD" });
    for (const [currency, price] of [["AUD", 300], ["USD", 700]] as const) { const { invoice } = await run("invoices.create.v1", { client: currency, currency, lines: [{ what: "Work", price }] }); await run("invoices.sent.v1", { id: invoice.id }); }
    await open();
    expect(document.querySelector(".waits")?.textContent?.replace(/\s/g, " ")).toBe("$300 and USD 700 to be paid");
    expect(rows().join(" ")).toContain("USD 700");
  });
  it("leads with what waits and what is late, and counts in the title without names", async () => {
    await sent("Harbour Yoga", "2026-11-20", 1476); await sent("Tern Films", "2026-12-15", 520); await run("invoices.create.v1", { client: "Café Aurora", lines: [{ what: "a", price: 60 }] });
    await open();
    expect(document.querySelector(".head")?.textContent).toContain("€1,996 to be paid€1,476 overdue, 2 invoices in all");
    expect(all(".group").map((h) => h.textContent)).toEqual(["Overdue", "Waiting to be paid", "Drafts"]);
    expect(rows()[0]).toBe("Harbour Yoga2026-001 · Overdue 2 weeksPaid€1,476");
    expect(shell.title).toEqual(["Invoices", "1 overdue"]);
  });
  it("marks one as paid with a day and an amount, and takes it back", async () => {
    await sent("Harbour Yoga", "2026-11-20", 100);
    await open();
    await press("Mark 2026-001 as paid");
    expect(at()).toBe("Amount (€)");
    await type("Amount (€)", "130"); await submit();
    expect(page()).toContain("Only €100 is left to pay on 2026-001.");
    await type("Amount (€)", "40");
    expect(page()).toContain("€60 is still to pay after this.");
    await type("Paid on", "2026-12-18"); await submit();
    expect(told()).toContain("Wrote down €40 paid on 2026-001");
    expect(rows()[0]).toContain("partly paid");
    await undo();
    expect(rows()[0]).toContain("€100");
    expect(rows()[0]).not.toContain("partly");
  });
  it("finds by client or number, and moves with the arrow keys", async () => {
    for (let i = 0; i < 7; i++) await sent(i === 3 ? "Tern Films" : `Client ${i}`, "2026-12-10", 10 + i);
    await open();
    control(/^Client 0/).focus();
    await key("ArrowDown");
    expect(at()).toMatch(/^Client 1/);
    await key("End");
    expect(at()).toMatch(/^Client 6/);
    const said = document.querySelector("p[role=status]");
    expect(said?.textContent).toBe("");
    await type("Find by client or number", "tern"); await settle(220);
    expect(rows()).toHaveLength(1);
    expect(said?.textContent).toBe("1 invoice, €13 to be paid");
    await type("Find by client or number", "zzz"); await settle(220);
    expect(said?.textContent).toBe("No invoice has those words");
    await press("Show all"); await settle(60);
    expect(at()).toBe("Find by client or number");
    expect(rows()).toHaveLength(7);
  });
  it("follows what is changed elsewhere", async () => {
    await open();
    await sent("New one", "2026-12-20", 5);
    await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.invoices", workspace: "local:dev" }); });
    await settle(120);
    expect(rows()[0]).toContain("New one");
  });
});

describe("one invoice", () => {
  it("deletes with a way back, says what happens to the number, and gives the keyboard a place", async () => {
    const id = await sent("Harbour Yoga", "2026-12-01", 100);
    await sent("Tern", "2026-12-02", 100);
    await open({ invoice: id });
    await press("More for 2026-001"); await press("Delete");
    expect(told()).toContain("Its number stays used. The next invoice is 2026-003.");
    expect(rows()).toHaveLength(1);
    expect(document.activeElement).not.toBe(document.body);
    await undo();
    expect(rows()).toHaveLength(2);
  });
  it("asks before a sent one is changed, and makes a corrected copy that takes its place", async () => {
    const id = await sent("Harbour Yoga", "2026-12-20", 100);
    await open({ invoice: id });
    await press("More for 2026-001"); await press("Edit…");
    expect(page()).toContain("2026-001 was sent on 20 Dec");
    await press("Make a corrected copy");
    expect(page()).toContain("Edit 2026-002");
    await type("Line 1, price of one in euros", "120"); await submit();
    expect(page()).toContain("It takes the place of 2026-001 once you mark it as sent.");
    await press("Mark as sent"); await press("All invoices");
    expect(rows().join()).toContain("Replaced by 2026-002");
    expect(document.querySelector(".waits")?.textContent).toBe("€120 to be paid");
  });
  it("prints the paper, notes that it went out, and offers to mark it as sent", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", lines: [{ what: "Poster", price: 5 }] });
    let printed = "";
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); printed = `${document.title}|${document.querySelector(".invoice-print")?.shadowRoot?.textContent}`; window.dispatchEvent(new Event("afterprint")); };
    await open({ invoice: invoice.id });
    await key("p", { ctrlKey: true });
    expect(printed).toMatch(/^2026-001 Tern\|/);
    expect(printed).toContain("Poster");
    expect(document.querySelector(".invoice-print")).toBeNull();
    expect((host.kv.get(`inv:${invoice.id}`) as { out?: boolean }).out).toBe(true);
    await press("Mark as sent");
    expect(page()).toContain("sent 20 Dec");
  });
  it("saves a web page where no print window opens", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", lines: [{ what: "Poster", price: 5 }] }), saved: string[] = [];
    window.print = () => {};
    URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await open({ invoice: invoice.id });
    await press("Print or save as PDF"); await settle(1600);
    expect(saved).toEqual(["2026-001 Tern.html"]);
    expect(told()).toContain("Open the file in a browser to print it or save a PDF.");
  });
  it("copies the text for an email", async () => {
    const id = await sent("Tern", "2026-12-20", 1500), copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    await open({ invoice: id });
    await press("More for 2026-001"); await press("Copy as text");
    expect(copied[0]).toContain("Invoice 2026-001\nDate: 20 December 2026");
    expect(copied[0]).toContain("Total: €1,500.00");
  });
  it("takes a payment off again, and goes back to its row with Escape", async () => {
    const id = await sent("Tern", "2026-12-20", 100);
    await run("invoices.paid.v1", { id });
    await open({ invoice: id });
    await press(/^Remove €100.00/);
    expect(page()).toContain("€100.00 to be paid");
    document.querySelector<HTMLElement>("h2")?.focus();
    await key("Escape"); await settle(30);
    expect(at()).toMatch(/^Tern, 2026-001/);
  });
});

describe("behind More", () => {
  it("adds up a year and saves it as a file", async () => {
    await sent("Tern", "2026-12-20", 100);
    const files: string[] = [];
    URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
    await open();
    await press("More"); await press("Total for a year");
    expect(document.querySelector(".year")?.textContent).toBe("1 invoice in eurosInvoiced€100.00");
    await press("Save as CSV");
    expect(files).toEqual(["invoices-2026.csv"]);
  });
  it("adds up a quarter, for who pays tax four times a year", async () => {
    await sent("Tern", "2026-08-20", 100); await sent("Tern", "2026-12-20", 40);
    const files: string[] = [];
    URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
    await open();
    await press("More"); await press("Total for a year");
    const choose = async (label: string): Promise<void> => { const s = control("Part of it") as HTMLSelectElement; await type("Part of it", [...s.options].find((o) => o.textContent === label)?.value ?? "?"); await settle(); };
    await choose("April to June");
    expect(document.querySelector(".year")?.textContent).toBe("No invoices are from April to June 2026.");
    await choose("July to September");
    expect(document.querySelector(".year")?.textContent).toBe("1 invoice in eurosInvoiced€100.00");
    await press("Save as CSV");
    expect(files).toEqual(["invoices-2026-q3.csv"]);
  });
  it("opens on the year that just ended while the new one is empty, and stays on a year that is chosen", async () => {
    await sent("Tern", "2026-12-20", 100);
    host.clock.set(new Date(2027, 0, 2, 10));
    await open();
    await press("More"); await press("Total for a year");
    expect((control("Year") as HTMLSelectElement).value).toBe("2026");
    expect(document.querySelector(".year")?.textContent).toBe("1 invoice in eurosInvoiced€100.00");
    await type("Year", "2027");
    await settle();
    expect(document.querySelector(".year")?.textContent).toBe("No invoices are from 2027.");
  });
  it("stays on this year when only the kind of sum or the part of the year has nothing in it", async () => {
    await sent("Tern", "2025-12-10", 70); await sent("Tern", "2026-08-20", 100);
    await open();
    await press("More"); await press("Total for a year");
    expect((control("Year") as HTMLSelectElement).value).toBe("2026");
    await press("By payment date"); await settle();
    expect((control("Year") as HTMLSelectElement).value).toBe("2026");
    expect(document.querySelector(".year")?.textContent).toBe("Nothing was paid in 2026.");
    await press("By invoice date"); await type("Part of it", "1"); await settle();
    expect((control("Year") as HTMLSelectElement).value).toBe("2026");
    expect(document.querySelector(".year")?.textContent).toBe("No invoices are from January to March 2026.");
  });
  it("says one day and more days right in the details", async () => {
    await sent("Tern", "2026-12-20", 100);
    await open();
    await press("More"); await press("Your details");
    expect(page()).toContain("due in 14 days, euro");
    await press(/^For new invoices/);
    await type(/^Due after/, "1");
    expect(page()).toContain("due in 1 day, euro");
  });
  it("shows the clients, removes one and brings it back", async () => {
    await sent("Tern", "2026-12-20", 100);
    await open();
    await press("More"); await press("Clients"); await press("Remove Tern");
    expect(page()).toContain("No clients are kept.");
    await press("Done"); await undo();
    await press("More"); await press("Clients");
    expect(document.querySelector(".person")?.textContent).toContain("Tern");
  });
});

describe("linked to something in another app", () => {
  it("opens an invoice from its link, tells Mini which one is on screen, and leaves alone what is being written", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", lines: [{ what: "Work", price: 90 }] }), key = `mine:${invoice.id}`;
    await open();
    const go = async (k: string): Promise<void> => { await act(async () => { shell.open?.(k); }); await settle(); };
    for (const k of ["mine:gone", invoice.id]) { await go(k); expect(told()).toContain("That invoice is not there any more."); }
    expect(shell.linkable.filter(Boolean)).toEqual([]);
    await go(key);
    expect(paper()).toContain("Tern");
    expect(shell.linkable.at(-1)).toEqual({ key, title: "2026-001" });
    await press("All invoices");
    expect(shell.linkable.at(-1)).toBeNull();
    await press("New invoice"); await type("Client", "Lindgren"); await go(key);
    expect(told()).toContain("Finish or close what is open in Invoices first.");
    expect((control("Client") as HTMLInputElement).value).toBe("Lindgren");
  });
});

describe("an invoice that went out without a name", () => {
  it("says so and takes the name when it is added, and keeps it from then on", async () => {
    const id = await sent("Tern", "2026-12-20", 100);
    await open({ invoice: id });
    expect(page()).toContain("It went out without your name.");
    await press("Add your details");
    await type("Your name or business", "Rowan"); await submit();
    expect(paper()).toContain("Rowan");
    expect(page()).not.toContain("without your name");
  });
});

describe("a print window that says nothing until Print is pressed, as on Linux", () => {
  const begin = async (computer = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15"): Promise<string[]> => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(computer);
    const { invoice } = await run("invoices.create.v1", { client: "Tern", lines: [{ what: "Poster", price: 5 }] }), saved: string[] = [];
    URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    window.print = () => { setTimeout(() => window.dispatchEvent(new Event("blur")), 20); };
    await open({ invoice: invoice.id });
    await press("Print or save as PDF"); await settle(1700);
    return saved;
  };
  it("keeps the paper ready for as long as the window is open, and saves no web page", async () => {
    expect(await begin()).toEqual([]);
    expect(told()).toContain("Did you send it?");
    expect(document.querySelector(".invoice-print")?.shadowRoot?.textContent).toContain("Poster");
    window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("beforeprint")); window.dispatchEvent(new Event("afterprint"));
    expect(document.querySelector(".invoice-print")).toBeNull();
  });
  it("goes only by what the print itself says on other computers", async () => {
    expect(await begin("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toHaveLength(1);
  });
  it("puts the paper away a while after the window was cancelled", async () => {
    await begin();
    window.dispatchEvent(new Event("focus"));
    expect(document.querySelector(".invoice-print")).not.toBeNull();
    await settle(5100);
    expect(document.querySelector(".invoice-print")).toBeNull();
  }, 15_000);
});

describe("sent from elsewhere while it is being changed", () => {
  it("says so in the person's words, keeps what was typed, and saves on a second press", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Blue Door", lines: [{ what: "Work", price: 100 }] });
    await run("invoices.setup.save.v1", { name: "Ada Studio" });
    await open();
    await act(async () => { all<HTMLButtonElement>(".card button").find((b) => nameOf(b).startsWith("Blue Door"))?.click(); }); await settle();
    await press("Edit");
    await type("Line 1, description", "Work and travel");
    await run("invoices.sent.v1", { id: invoice.id });
    await press("Save changes");
    expect(page()).toContain("2026-001 was marked as sent while you were changing it, so Blue Door may have it as it was. Press Save changes again to do it anyway.");
    expect(page()).not.toContain("changeSent");
    await press("Save changes");
    expect((await run<{ lines: { what: string }[] }>("invoices.get.v1", { id: invoice.id })).lines[0]?.what).toBe("Work and travel");
  });
});

describe("a freelancer's week", () => {
  const paste = async (text: string): Promise<void> => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { getData: () => text } });
    await act(async () => { document.activeElement?.dispatchEvent(e); });
    await settle();
  };
  const boxes = (): string[][] => all("li.line").map((li) => [...li.querySelectorAll<HTMLInputElement>("input")].map((i) => i.value));

  it("makes several lines of what is pasted at once, goes on to the price that is missing, and takes them out again", async () => {
    await open({ new: true });
    await type("Client", "Blue Door");
    control("Line 1, description").focus();
    await paste("- Logo design: 400\n- Flyers 3 x 80\n- Two rounds of changes");
    expect(boxes()).toEqual([["Logo design", "1", "400"], ["Flyers", "3", "80"], ["Two rounds of changes", "1", ""]]);
    expect(at()).toBe("Line 3, price of one in euros");
    expect(page()).toContain("€640.00");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("3 lines added");
    await press("Take out the 3 pasted lines");
    expect(boxes()).toEqual([["", "1", ""]]);
    expect(at()).toBe("Line 1, description");
  });

  it("puts pasted lines after a line that is written, and leaves one line of words to the box", async () => {
    await open({ new: true });
    await type("Line 1, description", "Menu"); await type("Line 1, price of one in euros", "90");
    control("Line 1, description").focus();
    await paste("Hosting for a year");
    expect(boxes()).toEqual([["Menu", "1", "90"]]);
    await paste("Hosting\t12\t5\t60\nDomain\t1\t11\t11");
    expect(boxes()).toEqual([["Menu", "1", "90"], ["Hosting", "12", "5"], ["Domain", "1", "11"]]);
    await press("Save invoice");
    expect(paper()).toContain("€161.00");
  });

  it("starts an invoice from words another app hands over, and never over one that is being written", async () => {
    await open({ intent: "share.text", data: { title: "Acme", text: "Agreed on Friday.\nLogo design: 400\nFlyers 3 x 80" } });
    expect(boxes()).toEqual([["Logo design", "1", "400"], ["Flyers", "3", "80"]]);
    expect(at()).toBe("Client");
    await act(async () => { shell.ask?.({ intent: "share.text", data: { text: "Something else" } }); });
    await settle();
    expect(told()).toContain("Finish or close what is open in Invoices first");
    expect(boxes()).toHaveLength(2);
    await press("Cancel");
    await act(async () => { shell.ask?.({ intent: "share.text", data: { title: "Workshop with Acme", text: "Tuesday, 2 to 4 PM" } }); });
    await settle();
    expect(boxes()).toEqual([["Workshop with Acme", "1", ""]]);
  });

  it("hands the due day to Schedule without the amount, and says so when Schedule is not here", async () => {
    const id = await sent("Blue Door", "2026-12-18", 400);
    await open({ invoice: id });
    await press(/^More for/); await press("Put the due day in Schedule");
    expect(shell.intents).toEqual([{ intent: "create.event", data: { title: "Invoice 2026-001 is due: Blue Door", start: "2027-01-01", back: { view: "main", params: { invoice: id } } } }]);
    shell.answer = { ok: false, status: "none" };
    await press(/^More for/); await press("Put the due day in Schedule");
    expect(told()).toContain("Schedule is not here.");
  });

  it("offers no due day for a draft, or one that has passed", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Blue Door", lines: [{ what: "Work", price: 4 }] }), late = await sent("Late Ltd", "2026-10-01", 50);
    for (const id of [invoice.id, late]) {
      await open({ invoice: id });
      await press(/^More for/);
      expect(all(".mini-menu button").map(nameOf)).not.toContain("Put the due day in Schedule");
      await act(async () => { render(null, root); });
    }
  });
});

describe("a list that could not be read again", () => {
  it("stays, says so and tries again at once", async () => {
    await sent("Tern Films", "2026-12-10", 10);
    await open();
    const { call } = shell, changed = async () => { await act(async () => { for (const f of shell.heard.get("storage.changed") ?? []) f({ appId: "dev.mini.invoices", workspace: "local:dev", key: "month:2026-12" }); await new Promise((r) => setTimeout(r, 120)); }); };
    shell.call = () => Promise.reject(new Error("Mini did not answer."));
    await changed();
    expect(page()).toContain("Mini did not answer.");
    expect(page()).toContain("Tern Films");
    shell.call = call;
    await press("Try again");
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(page()).not.toContain("Mini did not answer.");
    expect(page()).toContain("Tern Films");
    expect(document.activeElement).not.toBe(document.body);
  });
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const typedLast = () => { const box = document.createElement("input"); document.body.append(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove(); };
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  it("the list and one invoice settle in each other's place, and what was done to it is followed", async () => {
    await run("invoices.setup.save.v1", { name: "Vetri", howToPay: "UPI" });
    await run("invoices.create.v1", { client: "Tern Films", lines: [{ what: "Film", price: 250 }] });
    await open(); applyMotion("full"); const seen = watchMoves();
    await press(/^Tern Films/); expect(seen.filter((s) => s.startsWith("comes"))).toHaveLength(1);
    seen.length = 0; await press("Mark as sent"); expect(seen).toContain("goes Mark as sent"); expect(seen).toContain("comes Mark as paid"); expect(seen.some((s) => s.startsWith("goes Print"))).toBe(false);
    await press("Mark as paid"); await type(/^Amount/, "x"); await press("Mark as paid"); await settle(20);
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"); // from the button to the amount
    await type(/^Amount/, "100"); seen.length = 0; await press("Save part payment");
    expect(seen).toContain("comes Payments"); expect(seen.some((s) => s.startsWith("rolls"))).toBe(true);
    seen.length = 0; await press("All invoices"); expect(seen.filter((s) => s.startsWith("comes"))).toHaveLength(1);
    seen.length = 0; applyMotion("off"); await press(/^Tern Films/); await press("All invoices"); expect(seen).toEqual([]);
  });
  it("a line of the form comes and goes, and the total rolls for a press, not while a price is typed", async () => {
    await open(); applyMotion("full"); const seen = watchMoves();
    await press("New invoice"); await type("Line 1, description", "Poster"); typedLast(); seen.length = 0;
    await type(/^Line 1, price/, "80"); expect(seen).toEqual([]);
    await press("Add line"); expect(seen).toContainEqual(expect.stringMatching(/^slides Dates and number/)); expect(document.activeElement).toBe(control("Line 2, description"));
    seen.length = 0; await press("Remove line 1"); expect(seen).toContainEqual(expect.stringMatching(/^goes .*80/)); expect(seen.some((s) => s.startsWith("rolls"))).toBe(true);
  });
});

describe("the next invoice for the same client", () => {
  const first = async (): Promise<string> => {
    const { invoice } = await run("invoices.create.v1", { client: "Blue Door", clientAddress: "2 Quay Street", clientTaxNumber: "GB 1", date: "2026-11-20", currency: "GBP", taxes: [{ name: "VAT", rate: 20 }], lines: [{ what: "Menu design", quantity: 1.5, price: 80.25 }, { what: "Printing", price: 40 }] });
    await run("invoices.sent.v1", { id: invoice.id, date: "2026-11-20" });
    return invoice.id;
  };
  it("takes the client's details along when the name is typed in full, and leaves alone what was typed", async () => {
    await first(); await open();
    await press("New invoice");
    await type("Client", "blue door"); await type("Line 1, description", "");
    await settle();
    expect([(control("Client") as HTMLInputElement).value, (control("Their address") as HTMLInputElement).value]).toEqual(["Blue Door", "2 Quay Street"]);
    await press("All invoices"); await press("Discard");
    await press("New invoice");
    await type("Their address", "Somewhere new"); await type("Client", "Blue Door"); await type("Line 1, description", "");
    expect((control("Their address") as HTMLInputElement).value).toBe("Somewhere new");
  });
  it("puts in the lines of the last one with a press, to the penny, and takes them out again", async () => {
    await first(); await open();
    await press("New invoice"); await press("Blue Door");
    await press("Same lines as 2026-001, 20 Nov");
    expect(["Line 1, description", "Line 1, quantity", "Line 1, price of one in British pounds", "Line 2, price of one in British pounds"].map((n) => (control(n) as HTMLInputElement).value)).toEqual(["Menu design", "1.5", "80.25", "40"]);
    expect(all(".total b")[0]?.textContent).toBe("£192.46"); // 120.38 + 40, and 20% of it
    expect(page()).not.toContain("Same lines as");
    await press("Take out the lines of 2026-001");
    expect((control("Line 1, description") as HTMLInputElement).value).toBe("");
    expect(page()).toContain("Same lines as 2026-001");
  });
  it("chooses the days to pay in with a press", async () => {
    await open(); await press("New invoice");
    expect(all('[aria-label="Days to pay in"] button').map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["The same day", "false"], ["7 days", "false"], ["14 days", "true"], ["30 days", "false"], ["End of next month", "false"]]);
    await press("30 days");
    await type("Client", "Ana"); await type("Line 1, description", "Work"); await type("Line 1, price of one in euros", "10");
    await press("Save invoice");
    expect((await run<{ invoices: { due: string }[] }>("invoices.list.v1", {})).invoices[0]?.due).toBe("2027-01-19");
  });
});

it("is due at the end of the next month at a press, follows the date, and is the usual one from Your details", async () => {
  const pressed = (): string[] => all('[aria-label="Days to pay in"] [aria-pressed=true]').map((b) => b.textContent ?? "");
  await run("invoices.create.v1", { client: "Ada", date: "2026-12-01", due: "2027-01-31", lines: [{ what: "Work", price: 10 }] });
  await open(); await press("New invoice"); await press("End of next month");
  expect(pressed()).toEqual(["End of next month"]);
  await type("Client", "Ana"); await type("Line 1, description", "Work"); await type("Line 1, price of one in euros", "10");
  await press("Save invoice");
  const made = await run<{ due: string }>("invoices.get.v1", { number: "2026-002" }); expect(made.due).toBe("2027-01-31");
  await press("All invoices"); await press("More"); await press("Your details");
  await press(/^For new invoices/); await press("Due at the end of next month"); await press("Save details");
  await press("New invoice"); expect(pressed()).toEqual(["End of next month"]); expect(page()).toContain("End of next month");
  await press("7 days"); expect(pressed()).toEqual(["7 days"]);
});

it("says what a search found comes to, and Down goes on to the first of them", async () => {
  for (let i = 0; i < 6; i++) await sent(i < 2 ? "Ana" : `Client ${i}`, "2026-12-10", 10.1 + i);
  await open();
  await type("Find by client or number", "ana"); await settle(200);
  expect(document.querySelector(".found")?.textContent).toBe("2 invoices, €21.20 to be paid");
  control("Find by client or number").focus(); await key("ArrowDown");
  expect(at()).toMatch(/^Ana, /);
});

it("tries again when one invoice could not be read", async () => {
  await sent("Ana", "2026-12-10", 10);
  const { call } = shell; let down = true;
  shell.call = async (action, input) => { if (down && action === "invoices.get.v1") throw new Error("Mini did not answer."); return call?.(action, input); };
  await open(); await press(/^Ana, /);
  expect(page()).toContain("This invoice could not be read");
  down = false; await press("Try again");
  expect(paper()).toContain("Work");
});
