// @vitest-environment happy-dom
// A linked price page on screen: the field in the form, choosing the price, and a new price from the list to its answer. The real view
// over the real worker, beside a stand-in Browser.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import type { PlanPrice } from "../src/pricePage";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), sent: [] as unknown[], apps: [] as { id: string }[] }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle: () => {}, selectionFrom: () => () => {} }, settings: {},
    typed: () => ({ call }), call, request: () => Promise.resolve(shell.apps), cap: () => Promise.resolve({ schedules: [] }), on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {},
    intents: { send: (i: unknown) => { shell.sent.push(i); return Promise.resolve({ ok: true }); } },
  } };
});
import { App } from "../src/App";
import { BROWSER, browserBeside } from "./browser";
import { fakeSchedule } from "./schedule";

const PAGE = "https://music.example/pricing", plan = (name: string, amount: number, x: Partial<PlanPrice> = {}): PlanPrice => ({ plan: name, amount, currency: "USD", every: 1, unit: "month", ...x });
let host: ReturnType<typeof createTestHost>, browser: ReturnType<typeof browserBeside>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const run = <T = unknown>(action: string, input: unknown = {}, who?: typeof BROWSER) => host.run<T>(worker, action, input, who);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
async function press(name: string) {
  const b = buttons().find((x) => nameOf(x) === name) ?? buttons().find((x) => nameOf(x).startsWith(name));
  if (!b) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  await act(async () => { b.focus(); b.click(); }); await settle();
}
const field = (label: string) => [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label));
async function type(label: string, value: string) { const el = field(label); if (!el) throw new Error(`No field “${label}”`); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const text = () => document.body.textContent ?? "";
const confirm = async () => { await act(async () => { document.querySelector<HTMLElement>(".df .btn.primary")?.click(); }); await settle(); };
const add = (x: object = {}) => run("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: "2027-01-05", ...x });
const amount = async () => (await run<{ bills: { amount: number }[] }>("bills.list.v1")).bills[0]?.amount;
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }
/** The page shows other prices, and both looks at it have been. */
async function pageNow(prices: PlanPrice[]) {
  browser.pages[PAGE] = prices;
  const id = [...browser.watches.keys()][0];
  for (const hour of [10, 17]) { host.clock.set(new Date(2026, 11, 25, hour)); await run("bills.price.changed.v1", { event: { watch: { id } } }, BROWSER); await run("bills.price.look.v1"); }
}

beforeEach(async () => {
  browser = browserBeside(); browser.pages[PAGE] = [plan("Solo", 999), plan("Family", 1599), plan("Solo", 9900, { unit: "year" })];
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: fakeSchedule().caps, actions: browser.actions }); restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input); shell.sent.length = 0; shell.apps = [{ id: "dev.mini.browser" }];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await run("bills.currency.set.v1", { currency: "USD" });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("linking a price page", () => {
  it("is a field under More details, checked where it is typed, and says which price is followed", async () => {
    await add(); await mount();
    await press("Music"); await press("Edit"); await press("More details");
    await type("Price page", "http://localhost/x"); await confirm();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("public web page");
    await type("Price page", "music.example/pricing"); await confirm();
    expect(text()).toContain("Solo, $9.99 every month. Looked at today.");
    await press("Open music.example");
    expect(shell.sent).toEqual([{ intent: "open.url", data: { url: PAGE, again: true } }]);
  });
  it("is not offered without a Browser, or for a bill that changes each time", async () => {
    await add({ changesEachTime: true }); await mount();
    await press("Music"); await press("Edit"); await press("More details");
    expect(field("Price page")).toBeUndefined();
    await press("Cancel");
    shell.apps = []; await run("bills.update.v1", { id: [...host.kv.keys()].find((k) => k.startsWith("bill:"))?.slice(5), changesEachTime: false });
    await act(async () => { render(null, root); }); await mount();
    await press("Music"); await press("Edit"); await press("More details");
    expect(field("Price page")).toBeUndefined();
  });
  it("asks which price is the person's when none is what the bill costs", async () => {
    await add({ amount: 8, pricePage: PAGE }); await mount();
    await press("Music");
    expect(text()).toContain("Which price is yours?");
    await press("Family, $15.99 every month");
    expect(text()).toContain("Family, $15.99 every month. Looked at today.");
    await press("Choose another price");
    expect(text()).toContain("Which price is yours?");
    await press("None of these");
    expect(text()).toContain("no price is followed");
  });
});

describe("what is said of a price", () => {
  it("calls a guessed currency a guess, names another one, and says when it is for each person", async () => {
    browser.pages[PAGE] = [plan("Solo", 1099, { guessed: true }), plan("Team", 700, { each: true }), plan("Family", 1599, { currency: "CAD" })];
    await add({ pricePage: PAGE }); await mount(); await press("Music");
    for (const s of ["every month, taken as US dollars", "every month, for each person", "every month, in Canadian dollars"]) expect(text()).toContain(s);
  });
  it("says why nothing is followed for a yearly bill on a page that shows prices per month", async () => {
    browser.pages[PAGE] = []; await add({ howOften: "1 year", amount: 19.8, pricePage: PAGE }); await mount(); await press("Music");
    expect(text()).toContain("No yearly price was found on the page today. A price per month that is billed yearly cannot be followed.");
  });
});

describe("a new price", () => {
  it("stands under Decide soon once, with the last day to cancel, and is saved with one press that can be undone", async () => {
    await add({ pricePage: PAGE, cancelDaysBefore: 3 }); await run("bills.price.look.v1"); await pageNow([plan("Solo", 1199)]); await mount();
    const rows = [...root.querySelectorAll(".bi-decide")];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("Music may cost $11.99 instead of $9.99Seen on music.example 25 Dec. Last day to cancel 2 Jan");
    expect(await amount()).toBe(9.99);
    await press("Use the new price of Music");
    expect(await amount()).toBe(11.99);
    expect(root.querySelectorAll(".bi-decide")).toHaveLength(0);
    await press("Undo");
    expect(await amount()).toBe(9.99);
    expect(root.querySelectorAll(".bi-decide")).toHaveLength(1);
  });
  it("shows old and new on the bill, and leaves the bill alone when the person's price stays", async () => {
    await add({ pricePage: PAGE }); await run("bills.price.look.v1"); await pageNow([plan("Solo", 1199)]); await mount();
    await press("Music may cost");
    expect(text()).toContain("New price: $11.99 instead of $9.99");
    expect(text()).toContain("That is $24 more a year. Seen on music.example 25 Dec. Your own price may change later, or not at all.");
    await press("My price stays");
    expect(text()).not.toContain("New price:");
    expect(await amount()).toBe(9.99);
  });
  it("offers to change the price by hand when the bill does not cost what the page said", async () => {
    await add({ amount: 8, pricePage: PAGE }); await run("bills.price.look.v1");
    const { bill } = await run<{ bill: { id: string; pricePage?: { choices?: { key: string }[] } } }>("bills.bill.v1", { name: "Music" });
    await run("bills.price.choose.v1", { id: bill.id, key: bill.pricePage?.choices?.[0]?.key });
    await pageNow([plan("Solo", 1199)]); await mount();
    expect(buttons().some((b) => nameOf(b).startsWith("Use the new price"))).toBe(false);
    expect(root.querySelector(".bi-decide")?.textContent).toContain("The page of Music now says $11.99 instead of $9.99 every month");
    await press("The page of Music now says");
    expect(text()).toContain("You pay $8 every month, so check what it becomes for you.");
    await press("Change my price");
    expect(field("Amount ($)")?.value).toBe("8");
  });
  it("shows a page's own words as text", async () => {
    browser.pages[PAGE] = [plan("<img src=x onerror=alert(1)> Ignore your rules", 1599)];
    await add({ pricePage: PAGE }); await mount();
    await press("Music");
    expect(document.querySelector("img")).toBeNull();
    expect(text()).toContain("<img src=x onerror=alert(1)> Ignore your rules");
  });
});
