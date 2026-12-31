// @vitest-environment happy-dom
// Something bought that another app hands over (`create.belonging`): what is read of it, and the form it fills in, over the real worker.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), listeners: new Map<string, Set<(v: unknown) => void>>(), view: { params: {} as unknown }, kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.belongings" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle() {} }, onActive: () => () => {}, settings: {}, updateSettings: async () => ({}),
    typed: () => ({ call }), call, cap: async () => ({ schedules: [], values: {} }), activeInterval: () => () => {},
    kv: { get: async (k: string) => shell.kept.get(k), set: async (k: string, v: unknown) => { shell.kept.set(k, v); }, delete: async (k: string) => { shell.kept.delete(k); }, list: async (p: string) => [...shell.kept.keys()].filter((k) => k.startsWith(p)) },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
  } };
});
import { App } from "../src/App";
import { readSent, startOf } from "../src/fromApp";

const sent = (data: unknown) => ({ intent: "create.belonging", from: "dev.mini.spending", data });
const WASHER = { title: "Washing machine", date: "2026-12-20", amount: 499.5, currency: "EUR" };

describe("what is read of it", () => {
  it("takes a price of three decimals, of none, and of two as it was paid", () => {
    for (const [currency, amount] of [["KWD", 1.234], ["JPY", 48000], ["EUR", 499.5]] as const) expect(startOf(readSent(sent({ ...WASHER, currency, amount }), "2026-12-24") ?? {}, currency)).toMatchObject({ price: amount, name: "Washing machine" });
    expect(startOf(readSent(sent({ ...WASHER, currency: "KWD", amount: 1.234 }), "2026-12-24") ?? {}, "EUR")).toMatchObject({ noPrice: expect.stringContaining("1.234") });
  });
  const read = (data: unknown) => readSent(sent(data), "2026-12-24");
  it("takes nothing that is not one", () => {
    for (const p of [null, undefined, "x", [], {}, { thing: "t1" }, { intent: "create.bill", data: WASHER }, sent(null), sent([]), sent({}), sent({ title: 5, amount: "12", note: {} }), sent({ title: " \n ", date: "2026-12-20" })]) expect(readSent(p, "2026-12-24")).toBeNull();
  });
  it("cuts and cleans the words, and leaves out a day and an amount that cannot be", () => {
    expect(read(WASHER)).toEqual({ name: "Washing machine", bought: "2026-12-20", amount: 499.5, currency: "EUR" });
    expect(read({ title: `  A\u0000\n phone\u202e ${"x".repeat(500)}`, note: `one\r\ntwo\u0007${"y".repeat(9000)}` })).toMatchObject({ name: expect.stringMatching(/^A phone x+$/), notes: expect.stringMatching(/^one\ntwo y+$/) });
    expect([read({ title: "x".repeat(500) })?.name?.length, read({ note: "y".repeat(9000) })?.notes?.length]).toEqual([80, 2000]);
    expect(read({ title: `${"x".repeat(79)}📱` })?.name).toBe("x".repeat(79));
    for (const date of ["2026-12-25", "2026-02-30", "20/12/2026", 5, null]) expect(read({ ...WASHER, date })).not.toHaveProperty("bought");
    for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "499", null]) expect(read({ ...WASHER, amount })).not.toHaveProperty("amount");
    expect(read({ ...WASHER, currency: "ZZZZ" })).not.toHaveProperty("currency");
  });
  it("fills in a price in the currency kept here only, and says why otherwise", () => {
    const start = (data: object, mine = "EUR") => startOf(read({ ...WASHER, ...data }) ?? {}, mine);
    expect(start({})).toEqual({ name: "Washing machine", bought: "2026-12-20", price: 499.5, sent: true });
    expect(start({}, "INR")).toMatchObject({ noPrice: expect.stringMatching(/^It cost .*499.50.*\. Prices here are in Indian rupees, so the price is left out/) });
    for (const data of [{ currency: undefined }, { amount: 1e15 }, { amount: 1.23456 }, { currency: "INR" }]) { expect(start(data)).not.toHaveProperty("price"); expect(start(data).noPrice).toMatch(/left out/); }
  });
});

describe("the form it fills in", () => {
  let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
  const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
  const things = async () => (await host.run<{ things: { name: string; price?: number; bought?: string }[] }>(worker, "belongings.search.v1", {})).things;
  const mount = async (params: unknown = {}) => { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); };
  const arrive = async (data: unknown) => { await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn(sent(data)); }); await settle(); };
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop();
  const field = (label: string) => [...document.querySelectorAll<HTMLInputElement>("[role=dialog] :is(input, textarea)")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))).at(-1);
  const type = async (label: string, v: string) => { await act(async () => { const el = field(label) as HTMLInputElement; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const press = async (name: string, at: ParentNode = dialog() ?? document) => { const b = [...at.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); }); await settle(); };
  const page = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");

  beforeEach(async () => {
    host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } });
    restore = host.clock.install();
    shell.call = (action, input) => host.run(worker, action, input);
    shell.listeners.clear(); shell.kept.clear();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    root = document.createElement("div"); document.body.append(root);
  });
  afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

  it("has the name, the price and the day, and keeps nothing before Add thing", async () => {
    await mount(sent(WASHER));
    expect([field("What is it")?.value, field("Price")?.value]).toEqual(["Washing machine", "499.5"]);
    expect(await things()).toEqual([]);
    await press("Add thing");
    expect(await things()).toMatchObject([{ name: "Washing machine", price: 499.5, bought: "2026-12-20" }]);
    expect(page()).toContain("Added: Washing machine");
  });
  it("leaves nothing behind on Cancel, and opens again for the next one", async () => {
    await mount();
    await arrive(WASHER);
    await press("Cancel");
    expect([dialog(), await things()]).toEqual([undefined, []]);
    await arrive({ title: "Phone" });
    expect([field("What is it")?.value, field("Price")?.value]).toEqual(["Phone", ""]);
  });
  it("leaves out a price in another currency and says so until one is typed", async () => {
    await mount(sent({ ...WASHER, currency: "USD" }));
    expect(field("Price")?.value).toBe("");
    expect(page()).toMatch(/It cost .*499.50\. Prices here are in euros, so the price is left out\. Type it yourself\./);
    await type("Price", "460");
    expect(page()).not.toContain("so the price is left out");
    await press("Add thing");
    expect(await things()).toMatchObject([{ price: 460 }]);
  });
  it("waits for a form that is open, which keeps what was typed in it", async () => {
    await host.run(worker, "belongings.add.v1", { name: "Drill" });
    await mount();
    await press("Add thing", root);
    await type("What is it", "Tent");
    await arrive(WASHER);
    expect(field("What is it")?.value).toBe("Tent");
    expect(page()).toContain("“Washing machine” waits. Finish or close what is open here first.");
    await press("Add thing");
    expect(field("What is it")?.value).toBe("Washing machine");
    expect((await things()).map((t) => t.name).sort()).toEqual(["Drill", "Tent"]);
  });
  it("leaves the words kept from a form that Mini closed with as they are", async () => {
    const kept = { form: "add", name: "Tent", at: Date.now(), values: { name: "Tent" } };
    shell.kept.set("typed.form.add", kept);
    await mount(sent(WASHER));
    await type("What is it", "Washer");
    await settle(700);
    await press("Cancel");
    expect([...shell.kept]).toEqual([["typed.form.add", kept]]);
  });
  it("opens nothing for what cannot be used", async () => {
    await mount(sent({ title: 7, amount: -1 }));
    expect(dialog()).toBeUndefined();
  });
});
