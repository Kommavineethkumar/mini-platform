// @vitest-environment happy-dom
// "Add to Bills" from a web page: the form that opens, what is filled in and what is asked, and that only a press keeps it. The real view
// over the real worker.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), sent: [] as unknown[], view: { params: {} as unknown }, on: {} as Record<string, (v: unknown) => void> }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: () => {}, selectionFrom: () => () => {} }, settings: {},
    typed: () => ({ call }), call, request: () => Promise.resolve([{ id: "dev.mini.browser" }]), cap: () => Promise.resolve({ schedules: [] }), on: (name: string, fn: (v: unknown) => void) => { shell.on[name] = fn; return () => {}; }, activeInterval: () => () => {}, onActive: () => () => {},
    intents: { send: (i: unknown) => { shell.sent.push(i); return Promise.resolve({ ok: true }); } },
  } };
});
import { App } from "../src/App";
import { browserBeside } from "./browser";
import { fakeSchedule } from "./schedule";

const PAGE = "https://music.example/plans", price = (plan: string, amount: number, x: object = {}) => ({ plan, amount, currency: "INR", every: 1, unit: "month", ...x });
const sent = (data: object) => ({ intent: "create.bill", from: "dev.mini.browser", data: { title: "Music", url: PAGE, ...data } });
let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const run = <T = unknown>(action: string, input: unknown = {}) => host.run<T>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "";
async function press(name: string) {
  const all = [...document.querySelectorAll<HTMLElement>("button,[role=option]")], b = all.find((x) => nameOf(x) === name) ?? all.find((x) => nameOf(x).startsWith(name));
  if (!b) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  await act(async () => { b.focus(); b.click(); }); await settle();
}
const field = (label: string) => { const el = [...document.querySelectorAll<HTMLInputElement>("input,select")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label))); if (!el) throw new Error(`No field “${label}”`); return el; };
const has = (label: string) => { try { return !!field(label); } catch { return false; } };
const put = async (label: string, value: string, kind = "input") => { const el = field(label); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event(kind, { bubbles: true })); }); await settle(); };
const tick = async (label: string) => { await act(async () => { field(label).click(); }); await settle(); };
const text = () => document.body.textContent ?? "";
const save = async () => { await act(async () => { document.querySelector<HTMLElement>(".df .btn.primary")?.click(); }); await settle(); };
type Bill = { name: string; amount: number; howOften: string; next?: string; freeTrial: boolean; payMyself: boolean; fromPage?: { url: string }; pricePage?: { url: string } };
const bills = async () => (await run<{ bills: Bill[] }>("bills.list.v1")).bills;
async function open(data: object) { shell.view.params = sent(data); await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: fakeSchedule().caps, actions: browserBeside().actions }); restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input); shell.sent.length = 0; shell.view.params = {};
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "INR" });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("a page that says one price", () => {
  it("fills the form, keeps nothing by itself, and links back to the page", async () => {
    await open({ prices: [price("", 11900)], next: "2027-01-05" });
    expect(text()).toContain("Read from music.example on this device. Check it before you add it.");
    expect([field("Name").value, field("Amount").value, field("Next payment").value]).toEqual(["Music", "119", "2027-01-05"]);
    expect(await bills()).toEqual([]);
    await save();
    expect(await bills()).toMatchObject([{ name: "Music", amount: 119, howOften: "every month", next: "2027-01-05", fromPage: { url: PAGE } }]);
    await press("Music"); await press("Open music.example");
    expect(shell.sent).toEqual([{ intent: "open.url", data: { url: PAGE, again: true } }]);
    await press("Remove this link");
    expect((await bills())[0]?.fromPage).toBeUndefined();
  });
  it("asks for the day the page does not say, and shows one that can be read two ways", async () => {
    await open({ prices: [price("", 149900, { unit: "year" })], said: "5/1/2027" });
    expect(text()).toContain("The page says 5/1/2027. Choose the day it means.");
    await save();
    expect(text()).toContain("Choose the day of the next payment.");
    expect(await bills()).toEqual([]);
    await press("5 January 2027");
    expect(field("Next payment").value).toBe("2027-01-05"); expect(text()).not.toContain("Choose the day");
    await press("1 May 2027"); expect(field("Next payment").value).toBe("2027-05-01");
    await save();
    expect(await bills()).toMatchObject([{ amount: 1499, howOften: "every year", next: "2027-05-01" }]);
  });
  it("offers them for a bill that is due once as well", async () => {
    await open({ due: { amount: 230000, currency: "INR" }, said: "5/1/2027" });
    expect(text()).toContain("The page says 5/1/2027. Choose the day it means.");
    await press("5 January 2027"); expect(field("Due on").value).toBe("2027-01-05");
  });
  it("shows a price in another currency and does not take it for the person's own", async () => {
    await open({ prices: [price("", 1199, { currency: "USD" })] });
    expect(field("Amount").value).toBe("");
    expect(text()).toMatch(/The page says US\$11\.99|The page says \$11\.99/);
    expect(text()).toContain("Type what you pay in Indian rupees");
  });
  it("says when tax comes on top", async () => {
    await open({ prices: [price("", 65000, { tax: "without" })] });
    expect(text()).toContain("Tax comes on top of this.");
    await put("Amount", "767"); expect(text()).not.toContain("Tax comes on top");
  });
});

describe("a page with several plans", () => {
  it("chooses none, and fills in the one the person picks", async () => {
    await open({ prices: [price("Solo", 11900), price("Family", 17900), price("Solo", 118900, { unit: "year" })], open: true });
    expect(field("Amount").value).toBe("");
    const plan = document.querySelector("select");
    expect([...(plan?.options ?? [])].map((o) => o.textContent)).toEqual(["Choose the price you pay", "Solo, ₹119 every month", "Family, ₹179 every month", "Solo, ₹1,189 every year"]);
    await put("Your plan", "2", "change");
    expect([field("Amount").value, field("How often").value]).toEqual(["1189", "1 year"]);
    await put("Your plan", "1", "change"); await put("Next payment", "2027-01-05"); await save();
    expect(await bills()).toMatchObject([{ name: "Music", amount: 179, howOften: "every month" }]);
    expect((await bills())[0]?.pricePage).toBeUndefined();
  });
  it("follows the price only when the person ticks it", async () => {
    await open({ prices: [price("Solo", 11900), price("Family", 17900)], open: true });
    expect(has("Tell me when this price changes")).toBe(false);
    await put("Your plan", "0", "change");
    expect((field("Tell me when this price changes") as HTMLInputElement).checked).toBe(false);
    await tick("Tell me when this price changes"); await put("Next payment", "2027-01-05"); await save();
    expect(await bills()).toMatchObject([{ pricePage: { url: PAGE } }]);
  });
  it("does not offer to follow a page that is the person's own, such as an order", async () => {
    await open({ prices: [price("", 11900)] });
    expect(has("Tell me when this price changes")).toBe(false);
  });
});

describe("a free trial", () => {
  it("is offered, not taken for granted, and sets the first payment", async () => {
    await open({ prices: [price("", 11900)], trial: { days: 30 } });
    expect((field("I am on the free trial") as HTMLInputElement).checked).toBe(false);
    await tick("I am on the free trial");
    expect(field("First payment").value).toBe("2027-01-23");
    await save();
    expect(await bills()).toMatchObject([{ freeTrial: true, next: "2027-01-23" }]);
  });
  it("that the person is on already comes filled in", async () => {
    await open({ prices: [price("", 11900)], trial: { until: "2027-01-10" } });
    expect(field("First payment").value).toBe("2027-01-10"); await save();
    expect(await bills()).toMatchObject([{ freeTrial: true, next: "2027-01-10" }]);
  });
});

it("takes what an invoice asks for as a bill to pay once, by hand", async () => {
  await open({ title: "City Power", url: "https://power.example/bill", due: { amount: 124050, currency: "INR" }, next: "2027-01-10" });
  expect([field("Amount").value, field("How often").value, field("Due on").value]).toEqual(["1240.50", "once", "2027-01-10"]);
  await save();
  expect(await bills()).toMatchObject([{ name: "City Power", amount: 1240.5, howOften: "once", payMyself: true }]);
});

describe("what is there already", () => {
  it("says so and opens that bill instead", async () => {
    await run("bills.add.v1", { name: "music", amount: 99, howOften: "1 month", next: "2027-01-03" });
    await open({ prices: [price("", 11900)] });
    expect(text()).toContain("You already have music: ₹99 every month.");
    await press("Open it");
    expect(document.querySelector(".df")).toBeNull();
    expect(document.querySelector(".bi-price-now")?.textContent).toContain("₹99");
    expect(await bills()).toHaveLength(1);
  });
  it("leaves a form that is being filled in alone, and says what to do", async () => {
    await open({}); // the form is open with the name only
    await put("Name", "Rent");
    await act(async () => { shell.on.params?.(sent({ title: "Films", prices: [price("", 64900)] })); }); await settle();
    expect(field("Name").value).toBe("Rent");
    expect(text()).toContain("Finish or close what is open in Bills first");
  });
});
