// @vitest-environment happy-dom
// “Add to money in” beside a payment, on the real workers of Invoices and Spending: what a person sees, with Spending there, away and in another currency.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";

const shell = vi.hoisted(() => ({ linkable: [] as unknown[], intents: [] as unknown[], answer: { ok: true } as object, open: undefined as ((key: string) => void) | undefined, call: null as null | ((action: string, input: unknown) => Promise<unknown>), heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, ask: null as null | ((p: Record<string, unknown>) => void), title: [] as unknown[], apps: [] as object[], place: { workspace: "local:dev" } as Record<string, string> }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      app: { id: "dev.mini.invoices" }, get context() { return shell.place; }, call, typed: () => ({ call }), request: () => Promise.resolve(shell.apps), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } }, activeInterval: () => () => {},
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      intents: { send: (i: unknown) => { shell.intents.push(i); return Promise.resolve(shell.answer); } },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { shell.ask = f; f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let there: ReturnType<typeof spendingBeside>, host: TestHost, restore: () => void, root: HTMLElement;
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
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const undo = async (): Promise<void> => { await act(async () => { all(".mini-toast button").find((b) => b.textContent === "Undo")?.click(); }); await settle(); };
/** One of 100 that was sent, with 40 paid on it on the 5th. */
async function paid(): Promise<string> {
  const { invoice: { id } } = await run("invoices.create.v1", { client: "Acorn", date: "2026-12-01", lines: [{ what: "Work", price: 100 }] });
  await run("invoices.sent.v1", { id, date: "2026-12-01" });
  await run("invoices.paid.v1", { id, amount: 40, date: "2026-12-05" });
  return id;
}
const payments = (): string[] => all(".payments .card > li").map((r) => (r.textContent ?? "").trim());
const ADD = "Add to money in: €40.00 of 5 December 2026";

function start(currency?: string): void {
  there = spendingBeside(currency);
  shell.apps = [{ id: "dev.mini.spending", enabled: true }];
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } }, actions: there.actions });
  restore = host.clock.install();
}
beforeEach(() => {
  start();
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear(); shell.linkable.length = 0; shell.intents.length = 0; shell.answer = { ok: true };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

it("adds a payment with one press, says that it is in Spending, and takes it back with Undo", async () => {
  const invoice = await paid();
  await open({ invoice });
  expect(payments()).toEqual(["5 December 2026Add to money in€40.00"]);
  await press(ADD);
  expect(told()).toContain("Added €40 to money in");
  expect(payments()).toEqual(["5 December 2026In Spending€40.00"]);
  expect(await there.rows()).toEqual(["2026-12-05 Acorn, invoice 2026-001 40"]);
  await undo();
  expect(told()).toContain("Took €40 on 2026-001 out of Spending");
  expect(payments()).toEqual(["5 December 2026Add to money in€40.00"]);
  expect(await there.rows()).toEqual([]);
});
it("takes it out of Spending with the payment, and brings both back with Undo", async () => {
  const invoice = await paid();
  await open({ invoice });
  await press(ADD);
  await press(/^Remove €40.00/);
  expect(told()).toContain("It is taken out of Spending too.");
  expect(payments()).toEqual([]);
  expect(await there.rows()).toEqual([]);
  await undo();
  expect(told()).toContain("It is in Spending again too");
  expect(payments()).toEqual(["5 December 2026In Spending€40.00"]);
});
it("says that Spending still has it when Spending was turned off since", async () => {
  const invoice = await paid();
  await open({ invoice });
  await press(ADD);
  there.app.on = false;
  await press(/^Remove €40.00/);
  expect(told()).toContain("Spending still has it. Spending is not installed here, or it is turned off.");
});
it("shows nothing of it without Spending, or with Spending turned off", async () => {
  const invoice = await paid();
  for (const apps of [[], [{ id: "dev.mini.spending", enabled: false }]]) {
    shell.apps = apps;
    await open({ invoice });
    expect(payments()).toEqual(["5 December 2026€40.00"]);
    await act(async () => { render(null, root); });
  }
  expect(there.app.asked).toEqual([]);
});
it("says why where Spending keeps another currency, and offers nothing", async () => {
  restore(); start("INR");
  const invoice = await paid();
  await open({ invoice });
  expect(payments()).toEqual(["5 December 2026€40.00"]);
  expect(page()).toContain("Spending is in Indian rupees and this invoice is in euros, so its payments cannot be added there.");
});
it("offers nothing for what was given back, nor on an invoice that no longer counts", async () => {
  const invoice = await paid();
  await run("invoices.credit.v1", { id: invoice });
  await run("invoices.refunded.v1", { id: invoice });
  await open({ invoice });
  expect(payments().filter((t) => t.includes("€40"))).toEqual(["5 December 2026Add to money in€40.00", expect.stringMatching(/^Given back, .*2026-€40.00$/)]);
  await act(async () => { render(null, root); });
  const other = await paid();
  await run("invoices.cancel.v1", { id: other });
  await open({ invoice: other });
  expect(payments()).toEqual(["5 December 2026€40.00"]);
});
