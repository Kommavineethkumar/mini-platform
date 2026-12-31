// @vitest-environment happy-dom
// Mini closed while an invoice or a quote was being written: what was typed is there again, and saves as it was typed.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: null as null | ((action: string, input: unknown) => Promise<unknown>), params: {} as Record<string, unknown>, kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return { ...await orig<typeof import("@mini/sdk")>(), mini: {
    app: { id: "dev.mini.invoices" }, context: { workspace: "w1" }, call, typed: () => ({ call }), ui: { setTitle: () => {} }, activeInterval: () => () => {}, on: () => () => {}, onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; },
    kv: { get: async (k: string) => shell.kept.get(k), set: async (k: string, v: unknown) => { shell.kept.set(k, structuredClone(v)); }, delete: async (k: string) => { shell.kept.delete(k); }, list: async () => [...shell.kept.keys()] },
  } };
});
import { KEEP_FORM_MS } from "@mini/kit/src/keptForm";
import { App } from "../src/App";

let host: TestHost;
const settle = async (ms = 20): Promise<void> => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T,>(action: string, input: object): Promise<T> => host.run(worker, action as keyof typeof worker, input as never) as Promise<T>;
/** Mini starts again: what was on the last page never got to tidy up. */
async function start(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; document.body.replaceChildren(); await act(async () => { render(<App />, document.body.appendChild(document.createElement("div"))); }); await settle(); }
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string): HTMLInputElement {
  const all = [...document.querySelectorAll<HTMLInputElement>("button,input,textarea,select")], found = all.find((e) => nameOf(e) === name);
  if (!found) throw new Error(`No control “${name}”. There are: ${all.map(nameOf).join(" | ")}`);
  return found;
}
const press = async (name: string): Promise<void> => { await act(async () => { control(name).click(); }); await settle(); };
const type = async (name: string, text: string): Promise<void> => { await act(async () => { const f = control(name); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); }); };
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const PRICE = "Line 1, price of one in euros";

beforeEach(() => {
  shell.kept.clear();
  host = createTestHost({ manifest, kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  shell.call = (action, input) => run(action, input as object);
});
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

it("offers a new invoice again after Mini closed, with every line, and saves it once", async () => {
  await start({ new: true });
  await type("Client", "Blue Door"); await type("Line 1, description", "Menu"); await type(PRICE, "90");
  await press("Add line");
  await type("Line 2, description", "Signs"); await type("Line 2, quantity", "3"); await type("Line 2, price of one in euros", "20,50");
  await settle(KEEP_FORM_MS + 50);
  await start();
  expect(page()).toContain("You were writing an invoice");
  await press("Go on");
  expect(page()).toContain("What you typed is back.");
  expect(["Client", "Line 1, description", PRICE, "Line 2, description", "Line 2, quantity", "Line 2, price of one in euros"].map((n) => control(n).value)).toEqual(["Blue Door", "Menu", "90", "Signs", "3", "20,50"]);
  await press("Save invoice");
  const { invoices } = await run<{ invoices: { client: string; total: number }[] }>("invoices.list.v1", {});
  expect(invoices).toMatchObject([{ client: "Blue Door", total: 151.5 }]);
  expect(shell.kept.size).toBe(0);
  await start();
  expect(page()).not.toContain("You were writing");
});

it("keeps a change to one invoice for that one, and sends only what was changed in it", async () => {
  const { invoice } = await run<{ invoice: { id: string } }>("invoices.create.v1", { client: "Blue Door", lines: [{ what: "Menu", price: 90 }], note: "Thanks" });
  await start({ invoice: invoice.id });
  await press("Edit");
  await type("Line 1, description", "Menu and signs");
  await settle(KEEP_FORM_MS + 50);
  // Changed elsewhere before the form is opened again.
  await run("invoices.update.v1", { id: invoice.id, set: { note: "Order 7", date: "2026-12-01", due: "2026-12-20" } });
  await start({ new: true });
  expect(control("Client").value).toBe("");
  await start();
  expect(page()).toContain("You were changing an invoice");
  await press("Go on");
  expect(control("Line 1, description").value).toBe("Menu and signs");
  await press("Save changes");
  expect(await run("invoices.get.v1", { id: invoice.id })).toMatchObject({ lines: [{ what: "Menu and signs" }], note: "Order 7", date: "2026-12-01", due: "2026-12-20" });
});

it("offers a quote again, and forgets a form that was left by choice", async () => {
  await start({ place: "quotes", new: true });
  await type("Client", "Lindgren Studio"); await type("Line 1, description", "Logo");
  await settle(KEEP_FORM_MS + 50);
  await start();
  expect(page()).toContain("You were writing a quote");
  await press("Go on");
  expect([control("Client").value, control("Line 1, description").value]).toEqual(["Lindgren Studio", "Logo"]);
  await press("Cancel"); await press("Discard");
  expect(shell.kept.size).toBe(0);
  expect(page()).not.toContain("You were writing");
});
