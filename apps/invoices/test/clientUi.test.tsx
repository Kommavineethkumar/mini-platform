// @vitest-environment happy-dom
// The page of a client and their statement, as a person meets them: opened from an invoice or the Clients window, and back again.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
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
const at = (): string => nameOf(document.activeElement as HTMLElement);
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const paper = (): string => (document.querySelector(".paper-edge > div")?.shadowRoot?.querySelector("article")?.textContent ?? "").replace(/\s+/g, " ");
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

describe("the page of a client", () => {
  it("opens from the name on an invoice, and Back leads out the way the person came", async () => {
    await sent("Tern", "2026-11-01", 100); await sent("Tern", "2026-12-18", 50); await sent("Blue Door", "2026-12-18", 5);
    await open();
    await press(/^Tern, 2026-001/); await press("Tern");
    expect(at()).toBe("Tern");
    expect(page()).toContain("€150 to be paid · €100 overdue · 2 invoices in all");
    expect(page()).toContain("Invoiced in 2026€150.00");
    expect(page()).not.toContain("Blue Door");
    expect(page()).not.toContain("Usually pays");
    await press(/^2026-002/);
    expect(paper()).toContain("50.00");
    await key("Escape");
    expect(at()).toMatch(/^2026-002/);
    await key("Escape");
    expect(at()).toContain("2026-001");
    await key("Escape");
    expect(at()).toMatch(/^Tern, 2026-001/);
  });
  it("opens from the Clients window, and begins an invoice with their details", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Tern", clientAddress: "1 Quay", clientTaxNumber: "T1", currency: "USD", lines: [{ what: "Work", price: 1 }] });
    await run("invoices.delete.v1", { id: invoice.id }); await sent("Other", "2026-12-01", 5);
    await open();
    await press("More"); await press("Clients"); await press(/^Tern/);
    expect(page()).toContain("No invoices for them yet");
    expect(all("button").map(nameOf)).not.toContain("Statement");
    await press("New invoice");
    expect(at()).toBe("Line 1, description");
    expect([(control("Client") as HTMLInputElement).value, page()].join()).toContain("Tern");
    await type("Line 1, description", "Map"); await type(/^Line 1, price of one in US dollars/, "20");
    await press("Save invoice");
    expect(paper()).toContain("1 Quay");
    await press("All invoices");
    expect(at()).toMatch(/^2026-00\d, \$20/);
    await press("Back");
    expect(at()).toBe("New invoice");
  });
  it("changes the kept details under another name with a way back", async () => {
    await sent("Tern", "2026-12-18", 50);
    await open();
    await press("More"); await press("Clients"); await press(/^Tern/); await press("Change details");
    await type("Name", "Tern Films"); await type("Address", "2 Quay");
    expect(page()).toContain("Earlier invoices keep the name Tern and stay on this page.");
    await press("Save details");
    expect(document.querySelector("h2")?.textContent).toBe("Tern Films");
    expect(page()).toContain("Called beforeTern");
    expect(told()).toContain("Saved the details of Tern Films");
    await undo();
    expect(document.querySelector("h2")?.textContent).toBe("Tern");
  });
  it("saves only what was typed, not what changed elsewhere while the window was open", async () => {
    await sent("Tern", "2026-12-18", 50); await run("invoices.client.save.v1", { client: "Tern", address: "1 Quay" });
    await open(); await press("More"); await press("Clients"); await press(/^Tern/); await press("Change details");
    await run("invoices.client.save.v1", { client: "Tern", address: "9 New Street" });
    await type("Tax number", "GB1"); await press("Save details");
    expect(await run("invoices.client.get.v1", { client: "Tern" })).toMatchObject({ address: "9 New Street", taxNumber: "GB1" });
  });
  it("fills in the new details when the earlier name is typed", async () => {
    await sent("Tern", "2026-12-18", 50); await run("invoices.client.save.v1", { client: "Tern", name: "Tern Films", address: "2 Quay" });
    await open(); await press("New invoice"); await type("Client", "tern");
    await act(async () => { document.activeElement?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); (control("Line 1, description")).focus(); }); await settle();
    await type("Line 1, description", "Map"); await type(/^Line 1, price/, "20"); await press("Save invoice");
    expect(paper()).toContain("Tern Films2 Quay");
    expect((await run<{ address: string; count: number }>("invoices.client.get.v1", { client: "Tern" }))).toMatchObject({ address: "2 Quay", count: 2 });
  });
  it("shows how they pay, their quotes and what repeats, and leads to them and back", async () => {
    for (const d of ["2026-09-01", "2026-09-02", "2026-09-03"]) { const id = await sent("Tern", d, 10); await run("invoices.paid.v1", { id, date: "2026-09-20" }); }
    await run("invoices.quote.create.v1", { client: "Tern", lines: [{ what: "Work", price: 7 }] });
    await run("invoices.repeat.save.v1", { client: "Tern", lines: [{ what: "Rent", price: 9 }], unit: "month", first: "2027-01-01" });
    await open();
    await press("More"); await press("Clients"); await press(/^Tern/);
    expect(page()).toContain("PaysUsually pays 4 days late, from 3 paid invoices");
    await press(/^Q-0001/); expect(document.querySelector("h2")?.textContent).toContain("Q-0001");
    await press("All quotes"); expect(at()).toMatch(/^Q-0001/);
    await press(/^Monthly on the 1st/); await press("Repeating invoices"); expect(at()).toMatch(/^Monthly/);
  });
});

describe("a statement", () => {
  it("is chosen by its time, printed and copied, and Escape goes back to the button", async () => {
    const id = await sent("Tern", "2025-12-01", 100); await sent("Tern", "2026-12-01", 50); await run("invoices.paid.v1", { id, amount: 30, date: "2026-01-10" });
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    let printed = "";
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); printed = `${document.title}|${document.querySelector(".invoice-print")?.shadowRoot?.textContent}`; window.dispatchEvent(new Event("afterprint")); };
    await open();
    await press("More"); await press("Clients"); await press(/^Tern/); await press("Statement");
    expect(paper()).toContain("€120.00");
    expect(paper()).toContain("Payment for 2026-001");
    await press("Copy as text");
    expect(copied[0]).toContain("€120.00");
    expect(told()).toContain("Copied as text");
    await key("p", { ctrlKey: true });
    expect(printed).toMatch(/^Statement Tern 2026-12-20\|/);
    document.querySelector<HTMLElement>("h2")?.focus();
    await key("Escape");
    expect(at()).toBe("Statement");
  });
  it("opens on the last three months while the new year is empty, and on the year when the person asks for it", async () => {
    await sent("Tern", "2026-12-15", 100);
    host.clock.set(new Date(2027, 0, 2, 10));
    await open();
    await press("More"); await press("Clients"); await press(/^Tern/); await press("Statement");
    expect((control("Time") as HTMLSelectElement).value).toBe("last-3-months");
    expect(paper()).toContain("Invoice 2026-001");
    await type("Time", "this-year"); await settle();
    expect(paper()).toContain("Nothing was invoiced or paid in this time.");
  });
});
