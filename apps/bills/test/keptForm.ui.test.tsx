// @vitest-environment happy-dom
// Mini closed while a bill was being written: what was typed is there again, also what waits under "More details", and is saved.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    handle: () => () => {}, app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle: () => {}, selectionFrom: () => () => {} }, typed: () => ({ call }), call, request: () => Promise.resolve([]),
    settings: {}, updateSettings: async () => ({}), cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args), on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {},
    kv: { get: async (k: string) => shell.kept.get(k), set: async (k: string, v: unknown) => { shell.kept.set(k, structuredClone(v)); }, delete: async (k: string) => { shell.kept.delete(k); }, list: async () => [...shell.kept.keys()] },
  } };
});
import { KEEP_FORM_MS } from "@mini/kit/src/keptForm";
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const press = async (name: string) => {
  const all = [...document.querySelectorAll<HTMLElement>("button")], b = all.filter((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim() === name).at(-1);
  if (!b) throw new Error(`No “${name}” among ${all.map((x) => x.textContent).join(" | ")}`);
  await act(async () => { b.click(); }); await settle();
};
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].find((i) => i.getAttribute("aria-label") === label || [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label)));
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
const type = async (label: string, v: string) => { await act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** Mini starts again: what was on the last page never got to tidy up. */
async function start() { document.body.replaceChildren(); await act(async () => { render(<App />, document.body.appendChild(document.createElement("div"))); }); await settle(20); }
const bills = async () => (await host.run<{ bills: { id: string; name: string; amount: number; note?: string }[] }>(worker, "bills.list.v1", {})).bills;

beforeEach(async () => {
  shell.kept.clear();
  host = createTestHost({ manifest });
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await host.run(worker, "bills.currency.set.v1", { currency: "INR" });
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

it("offers a new bill again after Mini closed, and forgets it once it is left by choice", async () => {
  await start();
  await press("Add bill");
  await type("Name", "Broadband"); await type("Amount", "999"); await press("More details"); await type("Note", "Router is in the hall");
  await settle(KEEP_FORM_MS + 50);
  await start();
  expect(document.body.textContent).toContain("You were adding “Broadband”");
  await press("Go on");
  expect(document.body.textContent).toContain("What you typed is back.");
  expect([field("Name").value, field("Amount").value, field("Note").value]).toEqual(["Broadband", "999", "Router is in the hall"]);
  await press("Start over"); await settle(20);
  expect([field("Name").value, shell.kept.size]).toEqual(["", 0]);
});

it("keeps a change to one bill for that bill, and saves only what was changed", async () => {
  const { bill } = await host.run<{ bill: { id: string } }>(worker, "bills.add.v1", { name: "Rent", amount: 20000, howOften: "1 month", next: "2099-01-01" });
  await start();
  shell.kept.set(`typed.form.edit:${bill.id}`, { form: `edit:${bill.id}`, name: "Rent", at: Date.now(), values: { note: "Ask Ana for the receipt" } });
  await host.run(worker, "bills.update.v1", { id: bill.id, name: "Flat" });
  await start();
  expect(document.body.textContent).toContain("You were changing “Flat”");
  await press("Go on");
  await press("Save changes"); await settle(20);
  expect(await bills()).toMatchObject([{ name: "Flat", amount: 20000, note: "Ask Ana for the receipt" }]);
  expect(shell.kept.size).toBe(0);
});
