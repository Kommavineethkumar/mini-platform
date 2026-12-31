// @vitest-environment happy-dom
// Repeating invoices as a person meets them, on the real worker and a stand-in host.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: null as null | ((action: string, input: unknown) => Promise<unknown>), params: {} as Record<string, unknown>, ask: null as null | ((p: Record<string, unknown>) => void) }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      app: { id: "dev.mini.invoices" }, context: { workspace: "local:dev" }, call, typed: () => ({ call }), ui: { setTitle: () => {} }, activeInterval: () => () => {}, on: () => () => {},
      shared: { linkable: () => {}, onOpen: () => () => {} }, intents: { send: () => Promise.resolve({ ok: true }) },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { shell.ask = f; f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (ms = 20): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T = { invoice: { id: string } }>(action: string, input: object): Promise<T> => host.run(worker, action as keyof typeof worker, input as never) as Promise<T>;
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp): HTMLElement {
  const front = all("[aria-modal=true],.mini-menu").pop() ?? document.body;
  const [first] = [...front.querySelectorAll<HTMLElement>("button,input:not([type=file]),textarea,select")].filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all("button,input,textarea,select").map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp): Promise<void> => { const b = control(name); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<void> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.setSelectionRange?.(text.length, text.length); f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
}
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const undo = async (): Promise<void> => { await act(async () => { all(".mini-toast button").find((b) => b.textContent === "Undo")?.click(); }); await settle(); };
const RENT = { client: "Tern Films", lines: [{ what: "Rent for {month} {year}", price: 900 }], first: "2027-01-01" };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

it("repeats an invoice from its page, with the month in its words kept up to date", async () => {
  const { invoice } = await run("invoices.create.v1", { client: "Tern Films", date: "2026-12-01", lines: [{ what: "Rent December 2026", price: 900 }] });
  await open({ invoice: invoice.id });
  expect(page()).not.toContain("Repeating");
  await press("More for 2026-001"); await press("Repeat this invoice…");
  expect(page()).toContain("Monthly on the 1st: 1 Jan 2027, 1 Feb 2027, 1 Mar 2027 and so on.");
  expect(page()).toContain("The next one says “Rent January 2027”.");
  await press("Repeat invoice");
  expect(told()).toContain("The invoice for Tern Films repeats now");
  await press("Show it");
  expect(page()).toContain("What the one of 1 Jan 2027 says"); expect(page()).toContain("Rent January 2027"); expect(page()).toContain("The first draft is made on 1 January 2027");
  await press("Repeating invoices");
  expect(all("[role=tab]").map((t) => `${t.textContent} ${t.getAttribute("aria-selected")}`)).toContain("Repeating true");
  expect(all(".card > li").map(nameOf)[0]).toContain("Tern Films");
  // A tab leads to its list, not to the invoice that was open before.
  await press("Invoices");
  expect(control("New invoice")).toBeTruthy();
});

it("is written in one go, with a button for the month and what the next one says under the line", async () => {
  await open({ place: "repeating" });
  expect(page()).toContain("Nothing repeats yet");
  await press("New repeating invoice");
  await type("Client", "Lindgren");
  await type("Line 1, description", "Lessons in"); await type("Line 1, price of one in euros", "250");
  await press("Month: December"); await press("Year: 2026");
  expect((control("Line 1, description") as HTMLInputElement).value).toBe("Lessons in {month} {year}");
  expect(page()).toContain("Next: “Lessons in December 2026”");
  await type("Which time they name", "before");
  expect(page()).toContain("Next: “Lessons in November 2026”");
  expect(page()).toContain("20 Feb 2027 and so on. The first draft is made now.");
  await press("Save and repeat");
  expect(told()).toContain("Made 2026-001 as a draft. The next one is 20 Jan 2027.");
  expect(page()).toContain("Monthly on the 20th");
  await undo();
  expect(page()).toContain("Nothing repeats yet");
  expect(await run("invoices.list.v1", {})).toMatchObject({ count: 0 });
});

it("keeps the end of the next month of who bills that way, also where it is 60 days away", async () => {
  await run("invoices.setup.save.v1", { dueEndOfNextMonth: true });
  const { invoice } = await run("invoices.create.v1", { client: "Tern Films", date: "2026-12-02", lines: [{ what: "Rent", price: 900 }] });
  await open({ invoice: invoice.id });
  await press("More for 2026-001"); await press("Repeat this invoice…"); await press("Repeat invoice");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ dueEndOfNextMonth: true }] });
});

it("keeps an amount as it was typed when the currency changes", async () => {
  await open({ place: "repeating" });
  await press("New repeating invoice");
  await type("Client", "Lindgren"); await type("Line 1, description", "Rent"); await type("Line 1, price of one in euros", "1.250");
  await press(/^Tax, discount and currency/); await type("Currency", "KWD");
  expect((control(/^Line 1, price of one/) as HTMLInputElement).value).toBe("1250");
});

it("has another rate on one line of every one that follows", async () => {
  await run("invoices.repeat.save.v1", { ...RENT, taxes: [{ name: "VAT", rate: 20 }], lines: [...RENT.lines, { what: "Heating", price: 100 }] });
  await open({ place: "repeating" }); await press(/^Tern Films/); await press("Edit");
  expect(document.querySelector(".line-rates")).toBeNull();
  await press(/^Tax, discount and currency/); await press("Some lines have another rate");
  await type("Line 2, VAT in percent", "x"); await press("Save changes");
  expect(page()).toContain("Type a percentage, like 19 or 7.5.");
  await type("Line 2, VAT in percent", "5"); await press("Save changes");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ total: 1185, usualTaxes: [{ name: "VAT", rate: 20 }], lines: [{ price: 900 }, { price: 100, taxes: [{ name: "VAT", rate: 5 }] }] }] });
  await press("Edit");
  expect((control("Line 2, VAT in percent") as HTMLInputElement).value).toBe("5");
  await press("Remove line 2"); await press("Save changes");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ total: 1080, taxes: [{ rate: 20, amount: 180 }] }] });
});

it("makes what was missed as the app opens, once, and says that it waits to be checked", async () => {
  await run("invoices.repeat.save.v1", RENT);
  host.clock.set(new Date(2027, 1, 2, 9));
  await open();
  expect(told()).toContain("Made 2 drafts from repeating invoices");
  expect(page()).toContain("2 drafts from repeating invoices are waiting to be checked.");
  await act(async () => { render(null, root); }); await open();
  expect(await run("invoices.list.v1", {})).toMatchObject({ count: 2 });
  await press("Check the first");
  expect(page()).toContain("From a repeating invoice, for 1 January 2027.");
  await press("repeating invoice");
  expect(page()).toContain("Invoices it made");
  await press(/^2027-001/);
  expect(page()).toContain("Draft, not sent yet");
});

it("offers an edited draft for the ones that follow", async () => {
  await run("invoices.repeat.save.v1", RENT);
  host.clock.set(new Date(2027, 0, 1, 9));
  await open(); await press("Check it"); await press("Edit");
  await type("Line 1, price of one in euros", "950");
  await press("Save changes");
  await press("Use these for the ones that follow");
  expect(told()).toContain("Saved the repeating invoice for Tern Films");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ total: 950, says: ["Rent for February 2027"], count: 1 }] });
});

it("pauses, resumes, skips, ends and deletes, each with Undo, and asks about many missed dates", async () => {
  await run("invoices.create.v1", { client: "A", lines: [{ what: "x", price: 1 }] });
  await run("invoices.repeat.save.v1", { ...RENT, unit: "week", first: "2027-01-04" });
  await open({ place: "repeating" });
  await press(/^Tern Films/);
  await press("Pause"); expect(page()).toContain("· Paused"); await undo(); expect(page()).toContain("Next 4 Jan 2027");
  await press("More for Tern Films"); await press("Skip 4 Jan 2027"); expect(page()).toContain("Next 11 Jan 2027"); await undo();
  await press("More for Tern Films"); await press("End it"); expect(page()).toContain("· Ended"); await press("Start again"); expect(page()).toContain("Next 4 Jan 2027");
  await press("More for Tern Films"); await press("Delete"); expect(page()).toContain("Nothing repeats yet"); await undo(); expect(page()).toContain("1 invoice repeats");
  await act(async () => { render(null, root); });
  host.clock.set(new Date(2027, 2, 30, 9));
  await open();
  expect(page()).toContain("13 dates went by for Tern Films. Choose which drafts to make.");
  await press("Choose"); await press("Make the latest");
  expect(told()).toContain("Made 2027-001 for Tern Films as a draft"); expect(told()).toContain("Left out 12 dates before it.");
  expect(page()).not.toContain("went by while");
});

it("changes what follows and keeps an open form when it is opened from elsewhere", async () => {
  await run("invoices.repeat.save.v1", RENT);
  await open({ place: "repeating" });
  await press(/^Tern Films/); await press("Edit");
  await type("Line 1, price of one in euros", "1000");
  await act(async () => { shell.ask?.({ place: "invoices" }); }); await settle();
  expect(control("Line 1, price of one in euros")).toHaveProperty("value", "1000");
  await press("Save changes");
  expect(told()).toContain("Saved the repeating invoice for Tern Films");
  expect(page()).toContain("€1,000");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ total: 1000, next: "2027-01-01", when: "Monthly on the 1st" }] });
});

it("keeps what was changed elsewhere while its form was open", async () => {
  const { repeat } = await run<{ repeat: { id: string } }>("invoices.repeat.save.v1", RENT);
  await open({ place: "repeating", repeat: repeat.id }); await press("Edit");
  await run("invoices.repeat.save.v1", { id: repeat.id, dueDays: 30, every: 2, lines: [{ what: "Rent for {month} {year}", price: 950 }] });
  await type(/^Note/, "Thank you"); await press("Save changes");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ note: "Thank you", total: 950, dueDays: 30, every: 2, next: "2027-01-01" }] });
});

it("says the note as it will stand on the next one, and promises no first draft on a day that went by", async () => {
  const { repeat } = await run<{ repeat: { id: string } }>("invoices.repeat.save.v1", { ...RENT, note: "Order for {month}" });
  await open({ place: "repeating", repeat: repeat.id });
  expect(page()).toContain("Order for January"); expect(page()).not.toContain("{month}");
  expect(page()).toContain("The first draft is made on 1 January 2027");
  await act(async () => { render(null, root); });
  host.clock.set(new Date(2028, 0, 20, 9));
  await open({ place: "repeating", repeat: repeat.id });
  expect(page()).toContain("13 dates went by while Invoices was closed."); expect(page()).not.toContain("The first draft is made on");
});

it("shows the dates that will really come when weeks become months, and when one that ended starts again", async () => {
  const { repeat } = await run<{ repeat: { id: string } }>("invoices.repeat.save.v1", { ...RENT, first: "2026-12-14", unit: "week" });
  await open({ place: "repeating", repeat: repeat.id }); await press("Edit");
  await type("Weeks, months, quarters or years", "month");
  expect(page()).toContain("Monthly on the 21st: 21 Dec, 21 Jan 2027, 21 Feb 2027 and so on.");
  await press("Save changes");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ when: "Monthly on the 21st", coming: ["2026-12-21", "2027-01-21", "2027-02-21"] }] });
  await run("invoices.repeat.step.v1", { id: repeat.id, do: "end" });
  await act(async () => { render(null, root); });
  host.clock.set(new Date(2027, 0, 5, 9));
  await open({ place: "repeating", repeat: repeat.id }); await press("Edit");
  await type("Weeks, months, quarters or years", "quarter");
  expect(page()).toContain("Every quarter on the 21st: 21 Jan, 21 Apr, 21 Jul and so on.");
  await press("Save changes");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ state: "active", coming: ["2027-01-21", "2027-04-21", "2027-07-21"] }] });
});

it("keeps the year in the words of a yearly invoice up to date", async () => {
  const { invoice } = await run("invoices.create.v1", { client: "Tern Films", date: "2026-12-01", lines: [{ what: "Hosting 2026", price: 120 }] });
  await open({ invoice: invoice.id });
  await press("More for 2026-001"); await press("Repeat this invoice…");
  expect(page()).not.toContain("in the text up to date");
  await type("Weeks, months, quarters or years", "year");
  expect(page()).toContain("Keep the year in the text up to dateThe next one says “Hosting 2027”.");
  await press("Repeat invoice");
  expect(await run("invoices.repeat.list.v1", {})).toMatchObject({ repeats: [{ next: "2027-12-01", says: ["Hosting 2027"], lines: [{ what: "Hosting {year}" }] }] });
});
