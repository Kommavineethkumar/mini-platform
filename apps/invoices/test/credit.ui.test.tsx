// @vitest-environment happy-dom
// Credit notes as a person sees them, on the real worker and a stand-in host: making one, what it does to the invoice, and money given back.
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
const submit = async (): Promise<void> => { await act(async () => { (document.activeElement as HTMLInputElement).form?.requestSubmit(); }); await settle(); };
const at = (): string => nameOf(document.activeElement as HTMLElement);
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const paper = (): string => (document.querySelector(".paper-edge > div")?.shadowRoot?.querySelector("article")?.textContent ?? "").replace(/\s+/g, " ");
const rows = (): string[] => all(".card > li").map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim());
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const undo = async (): Promise<void> => { await act(async () => { all(".mini-toast button").find((b) => b.textContent === "Undo")?.click(); }); await settle(); };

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

/** 1,000.00 at 20 % and 2 × 50.00 at 5 %: 1,305.00 with tax. */
async function sent(paid?: number): Promise<string> {
  const { invoice } = await run("invoices.create.v1", { client: "Lindgren", date: "2026-12-15", taxes: [{ name: "VAT", rate: 20 }], lines: [{ what: "Design", price: 1000 }, { what: "Books", quantity: 2, price: 50, taxes: [{ name: "VAT", rate: 5 }] }] });
  await run("invoices.sent.v1", { id: invoice.id, date: "2026-12-15" });
  if (paid) await run("invoices.paid.v1", { id: invoice.id, amount: paid });
  return invoice.id;
}
const asks = async (): Promise<void> => { await press("More for 2026-001"); await press("Credit note…"); };
const comesTo = (): string => (document.querySelector(".credit-sum")?.textContent ?? "").replace(/\s+/g, " ");

describe("a credit note", () => {
  it("is not spoken of before an invoice was sent", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "A", lines: [{ what: "a", price: 1 }] });
    await open({ invoice: invoice.id }); await press("More for 2026-001");
    expect(page()).not.toMatch(/credit/i);
    await key("Escape"); await press("All invoices"); await press("More"); await press("Your details");
    expect(page()).not.toMatch(/credit/i);
  });
  it("takes back everything unless something else is typed, says what it comes to, and is shown at once", async () => {
    await open({ invoice: await sent() }); await asks();
    expect([control("Design, how much of 1"), control("Books, how much of 2")].map((f) => (f as HTMLInputElement).value)).toEqual(["1", "2"]);
    expect(at()).toBe("Design, how much of 1");
    expect(comesTo()).toBe("Comes to, with its part of the tax€1,305.00Nothing is left to pay after this.");
    await press("Set all to 0"); await settle(150);
    expect(comesTo()).toContain("Comes to€0.00€1,305.00 is still to pay after this.");
    await press("Make credit note");
    expect(page()).toContain("Say how much of which line to take back.");
    await settle(20); expect(at()).toBe("Design, how much of 1"); // from the button to the box that is wrong
    await type("Books, how much of 2", "3"); await settle(150);
    expect(page()).toContain("Only 2 can be taken back.");
    await type("Books, how much of 2", "1"); await settle(150);
    expect(comesTo()).toBe("Comes to, with its part of the tax€52.50€1,252.50 is still to pay after this.");
    await type("Reason, if you like", "One came back damaged"); await submit();
    expect(told()).toContain("Made credit note CN-001 for 2026-001");
    expect(paper()).toContain("Credit noteNumberCN-001Date20 December 2026For invoice2026-001");
    expect(paper()).toContain("Total (EUR)€52.50 ReasonOne came back damaged");
    expect(paper()).not.toContain("Due");
    expect(document.activeElement?.tagName).toBe("H2");
    await press("Back to 2026-001");
    expect(page()).toContain("€1,252.50 to be paid");
    expect(page()).toContain("€52.50 credited");
    expect(paper()).toContain("Credit note CN-001, 20 December 2026-€52.50Still to pay (EUR)€1,252.50");
    await press("All invoices");
    expect(rows()[0]).toBe("Lindgren2026-001 · Due 29 Dec · €52.50 creditedPaid€1,252.50");
    expect(document.querySelector(".waits")?.textContent).toBe("€1,252.50 to be paid");
  });
  it("is taken back with Undo, and later from its own page, with a way back too", async () => {
    await open({ invoice: await sent() }); await asks(); await submit();
    expect(page()).toContain("CN-001 Lindgren");
    await undo();
    // Its page is gone with it: the invoice is there again.
    expect(page()).toContain("€1,305.00 to be paid");
    expect(page()).not.toContain("Credit notes");
    await asks(); await submit(); await press("Back to 2026-001");
    expect(page()).toContain("Credited 20 Dec");
    await press("More for 2026-001");
    expect(all(".mini-menu button").map(nameOf)).toEqual(["Copy as text", "Remind me about it…", "Use for a new invoice", "Repeat this invoice…", "Delete"]);
    await press("Delete");
    expect(told()).toContain("2026-001 has credit note CN-001, so it stays as it is. Delete that first.");
    await press("Credit note CN-001, 20 December 2026, €1,305.00");
    await press("More for CN-001"); await press("Delete credit note");
    expect(told()).toContain("€1,305 is to be paid on 2026-001 again.");
    expect(page()).toContain("€1,305.00 to be paid");
    await undo();
    expect(page()).toContain("Credited 20 Dec");
  });
  it("says how much to give back, and notes it with one press and a day", async () => {
    await open({ invoice: await sent(1305) }); await asks();
    await type("Design, how much of 1", "0"); await settle(150);
    expect(comesTo()).toContain("€105.00 is then to be given back to Lindgren.");
    await submit(); await press("2026-001");
    expect(page()).toContain("€105.00 is to be given back to Lindgren.");
    await press("Mark as given back");
    expect(page()).toContain("Mini moves no money itself.");
    expect(at()).toBe("Amount (€)");
    await type("Amount (€)", "x"); await press("Mark as given back"); await settle(20);
    expect(at()).toBe("Amount (€)");
    await type("Amount (€)", "200"); await submit();
    expect(page()).toContain("Only €105 is to be given back on 2026-001.");
    await type("Amount (€)", "105"); await submit();
    expect(told()).toContain("Wrote down €105 given back on 2026-001");
    expect(page()).not.toContain("is to be given back");
    expect(page()).toContain("Given back, 20 December 2026-€105.00");
    await press("Remove €105.00 given back on 20 December 2026");
    expect(page()).toContain("€105.00 is to be given back to Lindgren.");
    await press("All invoices");
    expect(rows()[0]).toBe("Lindgren2026-001 · Paid 20 Dec · €105 credited, €105 to give back€1,200");
  });
  it("is printed and copied like an invoice, and its number is then never given again", async () => {
    const id = await sent(), copied: string[] = [];
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    let printed = "";
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); printed = `${document.title}|${document.querySelector(".invoice-print")?.shadowRoot?.textContent}`; window.dispatchEvent(new Event("afterprint")); };
    await open({ invoice: id }); await press(/^Credit note CN-001/);
    await key("p", { ctrlKey: true });
    expect(printed).toMatch(/^CN-001 Lindgren\|/); expect(printed).toContain("For invoice2026-001");
    await press("More for CN-001"); await press("Copy as text");
    expect(copied[0]).toContain("Credit note CN-001\nDate: 20 December 2026\nFor invoice: 2026-001");
    await press("More for CN-001"); await press("Delete credit note");
    expect(told()).toContain("Its number stays used. The next credit note is CN-002.");
  });
  it("has its next number in the details once there is one, and stands in the year", async () => {
    await run("invoices.credit.v1", { id: await sent(), lines: [{ line: 2 }] });
    await open(); await press("More"); await press("Your details"); await press(/^For new invoices/);
    await type("Next number of a credit note", "CR-10"); await press("Save details");
    expect(await run("invoices.setup.v1", {})).toMatchObject({ creditNotes: { nextNumber: "CR-10" }, nextNumber: "2026-002" });
    await press("More"); await press("Total for a year");
    expect(page()).toContain("1 invoice and 1 credit note in euros");
    expect(page()).toContain("Invoiced€1,200.00");
  });
});
