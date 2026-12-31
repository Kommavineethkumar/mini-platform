// @vitest-environment happy-dom
// Quotes as a person sees them, on the real worker and a stand-in host: writing one, the answer, and the invoice it becomes.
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
const quote = async (client: string, more: object = {}, status = "sent"): Promise<string> => { const r = await run<{ quote: { id: string } }>("invoices.quote.create.v1", { client, lines: [{ what: "Work", price: 100 }], until: "2027-01-19", ...more }); if (status !== "draft") await run("invoices.quote.status.v1", { id: r.quote.id, status }); return r.quote.id; };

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


const QUOTES = { place: "quotes" };
const tabs = (): string[] => all("[role=tab]").map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? "*" : ""}`);

describe("the place of the quotes", () => {
  it("has no tabs while there is nothing, and is a press away all the same", async () => {
    await open();
    expect(tabs()).toEqual([]);
    await press("Write a quote");
    expect(document.querySelector("h2")?.textContent).toBe("New quote");
    await key("Escape");
    expect(page()).toContain("Agree on a price first");
    expect(at()).toBe("New quote");
    expect(tabs()).toEqual(["Invoices", "Quotes*"]);
  });
  it("stands beside the invoices once there is one, and the keyboard goes along with the tab", async () => {
    await run("invoices.create.v1", { client: "Tern", lines: [{ what: "a", price: 1 }] });
    await open();
    expect(tabs()).toEqual(["Invoices*", "Quotes"]);
    await press("Quotes");
    expect([tabs(), at()]).toEqual([["Invoices", "Quotes*"], "Quotes"]);
    await press("Invoices");
    expect(rows()).toHaveLength(1);
  });
  it("opens first for somebody who has only quotes, and by what Mini asks for", async () => {
    const id = await quote("Tern");
    await open();
    expect(tabs()).toEqual(["Invoices", "Quotes*"]);
    act(() => render(null, root)); await open({ place: "quotes", quote: id });
    expect(document.querySelector("h2")?.textContent).toBe("Q-0001 Tern");
    act(() => render(null, root)); await open({ place: "quotes", new: true });
    expect(at()).toBe("Client");
  });
});

describe("writing a quote", () => {
  it("uses the form of an invoice, and the paper asks for no money", async () => {
    await run("invoices.setup.save.v1", { name: "Rowan", howToPay: "IBAN 12" });
    await open({ place: "quotes", new: true });
    expect((control("Number") as HTMLInputElement).value).toBe("Q-0001");
    expect((control("Holds until") as HTMLInputElement).value).toBe("2027-01-19");
    await type("Client", "Lindgren"); await type("Line 1, description", "Logo"); await type("Line 1, price of one in euros", "850");
    await press("14 days");
    await press(/^Opening line and terms/); await type("Opening line", "Thank you for asking"); await type("Terms", "Half first");
    await press("Save quote");
    expect(told()).toContain("Saved Q-0001 for Lindgren as a draft");
    expect(paper()).toContain("QuoteNumberQ-0001Date20 December 2026Holds until3 January 2027");
    expect(paper()).toContain("Thank you for asking"); expect(paper()).toContain("TermsHalf first");
    expect(paper()).not.toMatch(/Due|IBAN|pay/);
    await press("All quotes"); await press("New quote");
    expect((control("Holds until") as HTMLInputElement).value).toBe("2027-01-03");
    expect((control("Terms") as HTMLTextAreaElement).value).toBe("Half first");
    expect((control("Opening line") as HTMLTextAreaElement).value).toBe("");
  });
  it("changes only what was changed here, and asks before one that was sent is changed", async () => {
    const id = await quote("Lindgren", {}, "draft");
    await open({ place: "quotes", quote: id });
    await press("Edit");
    await run("invoices.quote.update.v1", { id, set: { terms: "From elsewhere" } });
    await type(/^Note/, "Thank you"); await press("Save changes");
    expect(await run("invoices.quote.get.v1", { id })).toMatchObject({ note: "Thank you", terms: "From elsewhere", until: "2027-01-19" });
    await press("Mark as sent"); await press("More for Q-0001"); await press("Edit…");
    expect(page()).toContain("Q-0001 was sent on 20 Dec");
    await press("Make a corrected copy");
    expect(page()).toContain("Edit Q-0002");
    await press("Cancel");
    expect(page()).toContain("It takes the place of Q-0001 once you mark it as sent.");
  });
  it("prints through the same print window, and then offers to mark it as sent", async () => {
    let printed = "";
    window.print = () => { window.dispatchEvent(new Event("beforeprint")); printed = `${document.title}|${document.querySelector(".invoice-print")?.shadowRoot?.textContent}`; window.dispatchEvent(new Event("afterprint")); };
    const id = await quote("Tern", {}, "draft");
    await open({ place: "quotes", quote: id });
    await key("p", { ctrlKey: true });
    expect(printed).toMatch(/^Q-0001 Tern\|/); expect(printed).toContain("Holds until");
    expect(host.kv.get(`quote:${id}`)).toMatchObject({ out: true });
    await act(async () => { all(".mini-toast button").find((b) => b.textContent === "Mark as sent")?.click(); }); await settle();
    expect(page()).toContain("Holds until 19 Jan 2027 · €100.00 · sent 20 Dec");
  });
});

describe("the list of quotes", () => {
  it("leads with what waits for an answer, soonest to expire first, and what to do next", async () => {
    await quote("Later"); await quote("Soon", { until: "2026-12-22" }); await quote("Old", { date: "2026-11-01", until: "2026-12-10" }); await quote("Yes", {}, "accepted"); await quote("Half", {}, "draft");
    await open(QUOTES);
    expect(document.querySelector(".head")?.textContent).toContain("€200 in 2 quotes waiting for an answer1 expires within a week, 1 accepted without an invoice");
    expect(all(".group").map((h) => h.textContent)).toEqual(["Waiting for an answer", "Accepted, no invoice yet", "Drafts", "Expired without an answer"]);
    expect(rows().slice(0, 3)).toEqual(["SoonQ-0002 · Holds until 22 DecAnswer€100", "LaterQ-0001 · Holds until 19 Jan 2027Answer€100", "YesQ-0004 · Accepted 20 DecInvoice€100"]);
    expect(all(".mini-chip")).toHaveLength(0);
  });
  it("shows one state alone once there are many, and finds by words", async () => {
    for (let i = 0; i < 5; i++) await quote(`Client ${i}`); await quote("Tern Films", {}, "declined");
    await open(QUOTES);
    control(/^Client 0/).focus(); await key("ArrowDown");
    expect(at()).toMatch(/^Client 1/);
    await press(/^Declined/);
    expect(rows().join()).toContain("Tern Films"); expect(rows()).toHaveLength(1);
    await press(/^Declined/);
    expect(rows()).toHaveLength(6);
    await type("Find by client or number", "tern"); await settle(220);
    expect(rows()).toHaveLength(1);
    expect(document.querySelector("p[role=status]")?.textContent).toBe("1 quote");
    await type("Find by client or number", "zzz"); await settle(220);
    await press("Show all"); await settle(60);
    expect([rows().length, at()]).toEqual([6, "Find by client or number"]);
  });
});

describe("the answer and the invoice", () => {
  it("writes down a late yes with a day, and makes one invoice with links both ways", async () => {
    await quote("Lindgren", { date: "2026-12-01", until: "2026-12-10" });
    await open(QUOTES);
    await press(/^Lindgren/); await press("Mark as accepted");
    expect(page()).toContain("It held until 10 December 2026. You can still accept it.");
    await press("Mark as accepted");
    expect(told()).toContain("this came 10 days late");
    const make = control("Make an invoice");
    await act(async () => { make.click(); make.click(); }); await settle();
    expect(await run("invoices.list.v1", {})).toMatchObject({ count: 1 });
    expect(document.querySelector("h2")?.textContent).toBe("2026-001 Lindgren");
    expect(page()).toContain("From quote Q-0001");
    await press("Q-0001");
    expect(page()).toContain("Became invoice 2026-001");
    await press("2026-001"); await press("More for 2026-001"); await press("Delete");
    await press("Quotes"); await press(/^Lindgren/);
    expect(page()).toContain("Invoice 2026-001, which was made from it, was deleted. You can make another.");
    expect(control("Make an invoice")).toBeTruthy();
  });
  it("takes the invoice away with Undo, and the quote is free again", async () => {
    await quote("Lindgren", {}, "accepted");
    await open(QUOTES);
    await press("Make an invoice from Q-0001");
    expect(told()).toContain("Made invoice 2026-001 from Q-0001");
    await undo();
    expect(await run("invoices.list.v1", {})).toMatchObject({ count: 0 });
    await press("Quotes");
    expect(rows()[0]).toBe("LindgrenQ-0001 · Accepted 20 DecInvoice€100");
  });
  it("says on the quote and in the list that its invoice was cancelled", async () => {
    const id = await quote("Lindgren", {}, "accepted"), { invoice } = await run<{ invoice: { id: string } }>("invoices.quote.invoice.v1", { id });
    await run("invoices.sent.v1", { id: invoice.id }); await run("invoices.cancel.v1", { id: invoice.id });
    await open(QUOTES);
    expect(rows()[0]).toContain("invoice 2026-001 was cancelled");
    await act(async () => { render(null, root); }); await open({ place: "quotes", quote: id });
    expect(page()).toContain("Became invoice 2026-001, which was cancelled.");
  });
  it("notes a no with its reason, copies it for next time, and deletes with a way back", async () => {
    const id = await quote("Lindgren");
    await open({ place: "quotes", quote: id });
    await press("Mark as declined"); await type("Why, if they said", "Too expensive"); await submit();
    expect(page()).toContain("They said: Too expensive");
    await press("More for Q-0001"); await press("Use for a new quote");
    expect(page()).toContain("Edit Q-0002");
    await press("Cancel"); await press("More for Q-0002"); await press("Delete");
    expect(rows()).toHaveLength(1);
    await undo();
    expect(rows()).toHaveLength(2);
  });
});
