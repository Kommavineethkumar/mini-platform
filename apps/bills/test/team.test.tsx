// @vitest-environment happy-dom
// What the team pays for in the real view, over the real worker and a team room in memory.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { fakeSchedule } from "./schedule";
import { createTeam } from "./teamRoom";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), collab: undefined as unknown, listeners: new Map<string, Set<Listener>>(),
  cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), shown: [] as unknown[], linkable: [] as unknown[], did: [] as string[], open: undefined as ((key: string) => void) | undefined,
  toasts: [] as { text: string; view?: unknown }[], front: undefined as ((active: boolean) => void) | undefined, settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.bills" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle: () => {}, selectionFrom: () => () => {} }, typed: () => ({ call }), call, request: async () => [],
    onActive: (fn: (active: boolean) => void) => { shell.front = fn; fn(true); return () => {}; }, notify: { toast: async (t: { text: string }) => { shell.toasts.push(t); } },
    get settings() { return shell.settings; }, updateSettings: async () => ({}), cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: () => () => {}, get collab() { return shell.collab; },
    shared: { did: (words: string, item?: { key: string; title: string }) => { shell.did.push(item ? `${item.title}: ${words}` : words); }, gone: (key: string) => { shell.did.push(`gone: ${key}`); }, show: (s: unknown) => { shell.shown.push(s); }, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (fn: (key: string) => void) => { shell.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";
import { renewalFrom, type Sub } from "../src/teamSubs";

const team = createTeam();
let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const plain = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ").trim();
const nameOf = (e: Element) => plain(e.getAttribute("aria-label") ?? e.textContent);
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=tab]")];
function button(name: string): HTMLElement {
  const all = buttons(), hit = all.filter((b) => nameOf(b) === name).pop() ?? all.find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
const does = async (work: () => void) => { await act(async () => { work(); }); await settle(); };
const press = (name: string) => { const b = button(name); return does(() => { b.focus(); b.click(); }); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
}
const text = () => plain(document.body.textContent);
const group = (title: string) => plain([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title)?.textContent);
const values = () => team.values() as Record<string, Record<string, unknown>>;
async function mount(scope = team.scope()) { team.state.scope = scope; await act(async () => { render(<App />, root); }); await settle(); }

const asha = { id: "u1", name: "Asha" }, me = { id: "me", name: "Ben" };
const hosting = { kind: "sub", name: "Hosting", amount: 1800000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: me }, mail = { ...hosting, name: "Mailbox", amount: 49900, unit: "month", start: "2026-12-30", owner: asha };

beforeEach(async () => {
  const schedule = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: schedule.caps, actions: spendingBeside().actions });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  shell.collab = team.collab; shell.listeners.clear(); shell.shown.length = 0; shell.linkable.length = 0; shell.did.length = 0; shell.toasts.length = 0; shell.settings = {};
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await host.run(worker, "bills.currency.set.v1", { currency: "INR" });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); team.reset(); restore(); vi.unstubAllGlobals(); });

it("shows nothing of teams in a personal workspace", async () => {
  await mount(team.scope("owner", "personal"));
  expect(document.querySelector("[role=tab]")).toBeNull();
  expect(text()).toContain("See your bills before they are due");
});

describe("putting one on the team's list", () => {
  it("adds one that is nobody's own bill, also when the person has none", async () => {
    await mount();
    await press("Studio");
    expect(text()).toContain("What does Studio pay for?");
    await press("Add a subscription");
    await press("Add it");
    expect(text()).toContain("Give it a name");
    await type("Name", "Design tool");
    await type("Amount (₹)", "4,500");
    await type("Renews next", "2027-01-05");
    await press("Add it");
    expect(Object.values(values())).toEqual([{ kind: "sub", name: "Design tool", amount: 450000, currency: "INR", every: 1, unit: "month", start: "2027-01-05", owner: me }]);
    expect(group("Running")).toContain("Design tool");
    expect(text()).toContain("₹54,000 a year");
  });
  it.each([[29, "1 month", "2027-03-29"], [30, "1 month", "2027-03-30"], [31, "1 month", "2027-03-31"], [30, "3 month", "2027-05-30"]])("shares a bill of day %i in February, every %s, and the team has its own day again on %s", async (day, howOften, after) => {
    host.clock.set(new Date(2026, 10, 1, 10));
    await host.run(worker, "bills.add.v1", { name: "Figma", amount: 1200, howOften, next: `2026-11-${Math.min(day, 30)}`, ...(day === 31 ? { lastDayOfMonth: true } : {}) });
    host.clock.set(new Date(2027, 1, 10, 10));
    await mount();
    await press("Figma"); await press("More for Figma"); await press("Share with Studio…"); await press("Share it");
    const [value] = Object.values(values()) as unknown as Sub[];
    expect(value && [renewalFrom(value, "2027-02-10"), renewalFrom(value, "2027-03-01")]).toEqual(["2027-02-28", after]);
  });
  it("shares a bill of one's own with only what the form shows, and takes it back", async () => {
    await host.run(worker, "bills.add.v1", { name: "Figma", amount: 1200, howOften: "1 month", next: "2027-01-02", paidWith: "Visa 4242", note: "On my own card", cancelDaysBefore: 3 });
    await mount();
    await press("Figma");
    await press("More for Figma");
    await press("Share with Studio…");
    expect(text()).toContain("How you pay it, your past payments and your note stay with you.");
    await press("Share it");
    const [[key, value]] = Object.entries(values()) as [[string, object]];
    expect(value).toEqual({ kind: "sub", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", start: "2027-01-02", cancelDays: 3, owner: me });
    // A person's own bill is no item that others can open.
    expect(shell.shown.at(-1)).toBeNull();
    await press("Open");
    expect(shell.shown.at(-1)).toEqual({ key, title: "Figma" });
    await press("More for Figma");
    await press("Take it off Studio's list");
    expect(values()).toEqual({});
    expect(shell.shown.at(-1)).toBeNull();
    await press("Undo");
    expect(Object.keys(values())).toEqual([key]);
    expect(shell.did).toEqual(["Figma: shared it", `gone: ${key}`, "Figma: undid that"]);
  });
});

describe("before it renews", () => {
  it("asks the person who looks after it, and keeps it for this once", async () => {
    team.put("u1", "s:1", hosting); team.put("u1", "s:2", mail);
    await mount();
    expect(nameOf(button("Studio"))).toBe("Studio1 for you");
    await press("Studio");
    expect(group("Decide soon")).toContain("Keep or cancel Hosting");
    expect(group("Running")).toContain("Asha looks after it");
    // To a screen reader: dates in full, and lists that keep their role.
    expect(buttons().map(nameOf).find((n) => n.startsWith("Keep or cancel Hosting"))).toMatch(/\. Renews 10 January for /);
    expect([...root.querySelectorAll("ul")].map((l) => l.getAttribute("role"))).toEqual(["list", "list"]);
    await press("Keep Hosting");
    expect(values()["s:1"]?.plan).toEqual({ say: "keep", for: "2027-01-10", name: "Ben" });
    expect(group("Decide soon")).toBe("");
    expect(text()).toContain("Studio keeps Hosting");
    await press("Undo");
    expect(values()["s:1"]?.plan).toBeUndefined();
    expect(shell.did).toEqual(["Hosting: decided to keep it", "Hosting: undid that"]);
  });
  it("plans to cancel it, and says when that is done", async () => {
    team.put("me", "s:1", hosting);
    await mount();
    await press("Studio");
    await press("Plan to cancel Hosting");
    expect(group("To be cancelled")).toContain("Cancel Hosting by");
    expect(text()).toContain("Bills cancels nothing itself.");
    await press("Hosting is cancelled");
    expect(values()["s:1"]).toEqual({ ...hosting, over: "2026-12-24" });
    expect(text()).toContain("Cancelled (1)");
    expect(text()).toContain("Studio no longer pays ₹18,000 a year");
  });
  it("shows what is paid in each coming month, one currency at a time", async () => {
    team.put("me", "s:1", hosting); team.put("me", "s:2", mail); team.put("u1", "s:3", { ...hosting, name: "Fonts", amount: 1200, currency: "USD", unit: "month", owner: asha });
    await mount();
    await press("Studio");
    expect(text()).toContain("The next 12 monthsIn Indian rupees, January 2027 costs the most, ₹18,499, because of Hosting");
    await press("The next 12 months");
    expect(text()).toContain("December still to come");
    await press("January 2027");
    await press("Hosting10 Jan₹18,000");
    expect(text()).toContain("₹18,000 every year");
  });
  it("counts one that is to be cancelled only until it would renew, and one alone not at all", async () => {
    team.put("me", "s:1", { ...hosting, plan: { say: "cancel", for: "2027-01-10", name: "Ben" } });
    await mount();
    await press("Studio");
    expect(text()).not.toContain("The next 12 months");
    await act(async () => { team.put("me", "s:2", mail); }); await settle();
    expect(text()).toContain("No month costs much more than the others");
    await press("The next 12 months");
    expect(text()).toContain("What is to be cancelled counts until the day it would renew.");
  });
  it("goes out as a message and as a file, also for somebody who may only look", async () => {
    const copied = vi.fn(() => Promise.resolve()), made = vi.fn((_: Blob) => "blob:1");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: copied }, configurable: true });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => {} }));
    team.put("u1", "s:1", mail);
    await mount(team.scope("viewer"));
    await press("Studio");
    await press("More"); await press("Copy as text");
    expect(copied).toHaveBeenCalledWith(expect.stringContaining("Mailbox: ₹499 every month, renews in 6 days, 30 Dec, Asha looks after it"));
    await press("More"); await press("Export as CSV");
    expect(text()).toContain("Exported subscriptions-2026-12-24.csv");
    expect(await made.mock.calls[0]?.[0].text()).toContain("Mailbox,499,INR,every month");
  });
  it("takes a second decision while the first is still on its way", async () => {
    team.put("me", "s:1", hosting);
    await mount();
    await press("Studio");
    await act(async () => { button("Plan to cancel Hosting").click(); });
    await act(async () => { button("Hosting is cancelled").click(); });
    await settle();
    expect(text()).not.toContain("Someone changed this first.");
    expect(values()["s:1"]).toEqual({ ...hosting, over: "2026-12-24" });
  });
  it("keeps it after all, without asking about the same renewal again", async () => {
    team.put("me", "s:1", { ...hosting, plan: { say: "cancel", for: "2027-01-10", name: "Asha" } });
    await mount();
    await press("Studio");
    await press("Cancel Hosting by");
    await press("Keep it after all");
    expect(values()["s:1"]?.plan).toEqual({ say: "keep", for: "2027-01-10", name: "Ben" });
    expect(group("Running")).toContain("Hosting");
  });
  it("leaves the decision with the person who looks after it, who may be asked to hand it over", async () => {
    team.put("u1", "s:1", { ...hosting, owner: asha });
    await mount();
    await press("Studio");
    expect(has("Keep Hosting")).toBe(false);
    await press("Keep or cancel Hosting");
    expect(text()).toContain("Asha decides. Say below whether you use it.");
    await press("I use it");
    expect(values()["u:1~me"]).toEqual({ kind: "use", name: "Ben", uses: true });
    expect(button("I use it").getAttribute("aria-pressed")).toBe("true");
    await press("I use it");
    expect(values()["u:1~me"]).toBeUndefined();
    await press("More for Hosting");
    await press("Look after it myself");
    expect(values()["s:1"]?.owner).toEqual(me);
    expect(has("Keep it")).toBe(true);
  });
});

describe("when it cannot be changed", () => {
  it("lets a viewer read, and says why there is nothing to press", async () => {
    team.put("u1", "s:1", hosting);
    await mount(team.scope("viewer"));
    await press("Studio");
    expect(text()).toContain("Changing it needs edit access to the workspace.");
    expect(has("Add a subscription")).toBe(false);
    await press("Keep or cancel Hosting");
    for (const no of ["I use it", "Keep it", "More for Hosting"]) expect(has(no)).toBe(false);
    expect(text()).not.toContain("Say below whether you use it");
    // A viewer without bills of their own can still be reminded.
    await press("More"); await press("Remind me in the morning");
    expect(text()).toContain("also for a team subscription you look after");
  });
  it("offers a viewer of an empty list a way to ask, and nothing they may not do", async () => {
    const who = vi.fn(); Object.assign(team.collab, { who });
    await mount(team.scope("viewer"));
    await press("Studio");
    expect(text()).toContain("Nothing is listed yet.");
    expect(text()).not.toContain("can ask for a new one");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
  });
  it("shows the last list while offline", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await press("Studio");
    await does(() => team.setStatus("offline"));
    expect(text()).toContain("nothing can be changed just now");
    expect(has("Keep Hosting")).toBe(false);
    expect(group("Decide soon")).toContain("Hosting");
  });
  it("overwrites nothing that someone changed first", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await press("Studio");
    team.state.refuse = "collab_conflict";
    await press("Keep Hosting");
    expect(text()).toContain("Someone changed this first.");
    expect(values()["s:1"]).toEqual(hosting);
  });
  it("keeps what was typed when someone decided about it meanwhile", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await press("Studio");
    await press("Keep or cancel Hosting");
    await press("More for Hosting");
    await press("Change what Studio sees…");
    await type("Name", "Web hosting");
    await does(() => { team.put("u1", "s:1", { ...hosting, plan: { say: "keep", for: "2027-01-10", name: "Asha" } }); });
    await press("Save changes");
    expect(values()["s:1"]).toEqual({ ...hosting, name: "Web hosting", plan: { say: "keep", for: "2027-01-10", name: "Asha" } });
  });
});

describe("when the price changes", () => {
  it("says what it was, in the list and on its page, and Undo takes both back", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await press("Studio");
    await press("Keep or cancel Hosting");
    await press("More for Hosting");
    await press("Change what Studio sees…");
    expect(text()).not.toContain("The price changed");
    await type("Amount (₹)", "21,000");
    expect(text()).toContain("Studio sees that it was ₹18,000 until today.");
    await press("Save changes");
    expect(values()).toEqual({ "s:1": { ...hosting, amount: 2100000 }, "p:1": { kind: "prices", past: [{ amount: 1800000, currency: "INR", until: "2026-12-24" }] } });
    expect(text()).toContain("up from ₹18,000");
    expect([...document.querySelectorAll(".bi-prices li")].map((l) => l.textContent)).toEqual([expect.stringMatching(/^Since .*₹21,000$/), expect.stringMatching(/^Until .*₹18,000$/)]);
    await press("Undo");
    expect(values()).toEqual({ "s:1": hosting });
    expect(shell.did).toEqual(["Hosting: changed the price", "Hosting: undid that"]);
  });
  it("keeps the seats a teammate counted while the price was being typed", async () => {
    team.put("u1", "s:1", hosting); team.put("u1", "n:1", { kind: "seats", count: 4 });
    await mount();
    await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Change what Studio sees…");
    await type("Amount (₹)", "21,000");
    await does(() => { team.put("u1", "n:1", { kind: "seats", count: 6 }); });
    await press("Save changes");
    expect(values()).toMatchObject({ "s:1": { amount: 2100000 }, "n:1": { count: 6 } });
    // Both change the seats: the second one hears of it, and nothing is written over.
    await press("More for Hosting"); await press("Change what Studio sees…");
    await type("Seats paid for", "7");
    await does(() => { team.put("u1", "n:1", { kind: "seats", count: 8 }); });
    await press("Save changes");
    expect(text()).toContain("Someone changed this first."); expect(values()["n:1"]).toMatchObject({ count: 8 });
  });
  it("leaves no earlier price behind when somebody was quicker", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Change what Studio sees…");
    await type("Amount (₹)", "21,000");
    await does(() => { team.put("u1", "s:1", { ...hosting, amount: 1900000 }); });
    await press("Save changes");
    expect(text()).toContain("Someone changed this first."); expect(values()).toEqual({ "s:1": { ...hosting, amount: 1900000 } });
  });
  it("says it before the decision, and forgets a mistake", async () => {
    team.put("u1", "s:1", { ...hosting, amount: 2100000 }); team.put("u1", "p:1", { kind: "prices", past: [{ amount: 1800000, currency: "INR", until: "2026-09-01" }] });
    await mount();
    await press("Studio");
    expect(group("Decide soon")).toContain("for ₹21,000, up from ₹18,000");
    await press("Keep or cancel Hosting");
    await press("More for Hosting");
    await press("Change what Studio sees…");
    await type("Amount (₹)", "20,000");
    await press("Fix a mistake");
    await press("Save changes");
    expect(values()["s:1"]).toEqual({ ...hosting, amount: 2000000 });
    expect(values()["p:1"]).toMatchObject({ past: [{ amount: 1800000 }] });
  });
  it("goes and comes back with its subscription", async () => {
    team.put("u1", "s:1", hosting); team.put("u1", "p:1", { kind: "prices", past: [{ amount: 1500000, currency: "INR", until: "2026-09-01" }] });
    await mount();
    await press("Studio");
    await press("Keep or cancel Hosting");
    await press("More for Hosting");
    await press("Take it off Studio's list");
    expect(values()).toEqual({});
    await press("Undo");
    expect(Object.keys(values()).sort()).toEqual(["p:1", "s:1"]);
  });
});

describe("a free trial", () => {
  const free = "It is a free trial until then", tick = () => does(() => [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((i) => [...(i.labels ?? [])].some((l) => plain(l.textContent) === free))?.click());
  it("is told with a new one, asks before its first payment, and goes with Undo", async () => {
    await mount();
    await press("Studio");
    await press("Add a subscription");
    await type("Name", "Design tool"); await type("Amount (₹)", "999"); await tick();
    await press("Add it");
    expect(text()).toContain("Choose the day of the first payment.");
    await type("First payment", "2026-12-24"); await press("Add it");
    expect(text()).toContain("A free trial ends on a later day.");
    await type("First payment", "2026-12-30"); await press("Add it");
    const [key = ""] = Object.keys(values()).filter((k) => k.startsWith("t:"));
    expect(values()[key]).toEqual({ kind: "trial", until: "2026-12-30" });
    expect(group("Decide soon")).toContain("Keep or cancel Design tool by 29 DecFree until 30 Dec, then ₹999 every month");
    await press("Undo");
    expect(values()).toEqual({});
  });
  it("is kept for good with one press, as it is paid often after that", async () => {
    team.put("me", "s:1", { ...mail, name: "Design tool", owner: me, start: "2026-12-30" }); team.put("me", "t:1", { kind: "trial", until: "2026-12-30" });
    await mount();
    await press("Studio");
    await press("Keep Design tool");
    expect(group("Running")).toContain("Free until 30 Dec");
    expect(text()).not.toContain("Bills asks again");
    await press("Design tool");
    expect(text()).toContain("First payment");
  });
  it("can be put right, and taken back", async () => {
    team.put("me", "s:1", { ...mail, name: "Design tool", owner: me, start: "2026-12-30" }); team.put("me", "t:1", { kind: "trial", until: "2026-12-30" });
    await mount();
    await press("Studio");
    await press("Keep or cancel Design tool");
    await press("More for Design tool"); await press("Change what Studio sees…"); await type("First payment", "2027-01-20"); await press("Save changes");
    expect(values()).toMatchObject({ "s:1": { start: "2027-01-20" }, "t:1": { until: "2027-01-20" } });
    expect(shell.did).toEqual(["Design tool: changed what it says"]);
    await press("More for Design tool"); await press("Change what Studio sees…"); await tick(); await press("Save changes");
    expect(values()).not.toHaveProperty("t:1");
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(values()["t:1"]).toEqual({ kind: "trial", until: "2027-01-20" });
  });
});

describe("how many seats are paid for", () => {
  it("is typed once, stands beside who uses it, and goes and comes back with the subscription", async () => {
    team.put("u1", "s:1", { ...hosting, name: "Design tool" }); team.put("u1", "u:1~u1", { kind: "use", name: "Asha", uses: true });
    await mount();
    await press("Studio");
    await press("Keep or cancel Design tool");
    await press("More for Design tool");
    await press("Change what Studio sees…");
    await type("Seats paid for", "2.5");
    await press("Save changes");
    expect(text()).toContain("Type a whole number, 1 or more.");
    await type("Seats paid for", "10");
    expect(text()).toContain("The amount is for all 10.");
    await press("Save changes");
    expect(values()["n:1"]).toEqual({ kind: "seats", count: 10 });
    expect(group("Decide soon")).toContain("10 seats, 1 uses it");
    expect(text()).toContain("10, ₹1,800 a year each");
    expect(text()).toContain("As far as people have said, 9 of the 10 seats are not used.");
    expect(shell.did).toEqual(["Design tool: changed how many seats there are"]);
    await press("Undo");
    expect(values()["n:1"]).toBeUndefined();
    await does(() => { team.put("u1", "n:1", { kind: "seats", count: 4 }); });
    await press("More for Design tool");
    await press("Take it off Studio's list");
    expect(values()["n:1"]).toBeUndefined();
    await press("Undo");
    expect(values()["n:1"]).toEqual({ kind: "seats", count: 4 });
  });
  it("is told with a new one, and with one that was asked for", async () => {
    team.put("u1", "s:9", { kind: "wish", name: "Figma", amount: 1500, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20" });
    await mount();
    await press("Studio");
    await press("Figma");
    await press("We pay for it now");
    await type("Renews next", "2027-01-20");
    await type("Seats paid for", "5");
    await press("Add it");
    expect(values()["n:9"]).toEqual({ kind: "seats", count: 5 });
    expect(values()["s:9"]).toMatchObject({ kind: "sub", owner: me });
    await press("Undo");
    expect(Object.keys(values())).toEqual(["s:9"]);
    expect(values()["s:9"]).toMatchObject({ kind: "wish" });
  });
});

it("finds one in a long list, also among those that are over", async () => {
  for (let i = 1; i <= 7; i++) team.put("u1", `s:${i}`, { ...mail, name: `Tool ${i}` });
  await mount();
  await press("Studio");
  expect(document.querySelector("input[type=search]")).toBeNull();
  await does(() => { team.put("u1", "s:8", { ...hosting, name: "Old forum", over: "2026-11-01" }); });
  await type("Search what Studio pays for", "forum");
  await settle();
  expect(group("Cancelled")).toContain("Old forum");
  expect(group("Running")).toBe("");
  const told = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).filter((t) => t?.includes("found"));
  expect(told()).toEqual(["1 found"]);
  await type("Search what Studio pays for", "tool 9");
  await settle();
  expect(text()).toContain("Nothing fits");
  await press("Show all subscriptions");
  expect(group("Running")).toContain("Tool 7");
});

describe("a teammate's link", () => {
  it("opens the subscription, or says why not", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await does(() => shell.open?.("s:1"));
    expect(text()).toContain("Everyone in Studio sees this page.");
    await does(() => shell.open?.("s:9"));
    expect(text()).toContain("That subscription is no longer on the team's list.");
  });
  it("names the one on show for Linked items by that same key, and my own bill by mine", async () => {
    const { bill } = await host.run<{ bill: { id: string } }>(worker, "bills.add.v1", { name: "Hosting", amount: 1200, howOften: "1 month", next: "2027-01-02" }), key = `s:${bill.id}`;
    team.put("u1", key, hosting);
    await mount(team.scope("viewer"));
    await does(() => shell.open?.(key));
    expect(shell.linkable.at(-1)).toEqual({ key, title: hosting.name }); expect(shell.shown.at(-1)).toEqual({ key, title: hosting.name });
    await does(() => shell.open?.(`mine:${bill.id}`));
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${bill.id}`, title: "Hosting" }); expect(shell.shown.at(-1)).toBeNull();
    await does(() => shell.open?.(key));
    await does(() => team.drop(key));
    expect(shell.linkable.at(-1)).toBeNull();
  });
  it("opens one chosen in the launcher or the widget", async () => {
    team.put("u1", "s:1", hosting);
    await mount();
    await does(() => shell.listeners.get("params")?.forEach((fn) => { fn({ shared: "s:1" }); }));
    expect(text()).toContain("Everyone in Studio sees this page.");
  });
  it("says that it belongs to a team when there is none", async () => {
    await mount(team.scope("owner", "personal"));
    await does(() => shell.open?.("s:1"));
    expect(text()).toContain("Switch to that workspace");
  });
});

describe("the team's list with the keyboard alone", () => {
  it("is one stop for Tab, and the keyboard stays in it when a row goes", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    for (const [i, name] of ["Hosting", "Mailbox", "Phones", "Tickets"].entries()) team.put("u1", `s:${i}aaa`, { ...hosting, name, start: "2027-03-01" });
    await mount();
    await press("Studio");
    const rows = () => [...root.querySelectorAll<HTMLElement>(".bi-card button")], stops = () => rows().filter((b) => b.tabIndex === 0);
    expect(rows().length).toBe(4);
    expect(stops()).toHaveLength(1);
    rows()[0]?.focus();
    await does(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
    expect(nameOf(document.activeElement ?? root)).toMatch(/^Tickets/);
    expect(stops()).toEqual([document.activeElement]);
    await does(() => { team.drop("s:3aaa"); });
    expect(nameOf(document.activeElement ?? root)).toMatch(/^Phones/);
    vi.restoreAllMocks();
  });
});

describe("asking the team to pay for one", () => {
  const wish = { kind: "wish", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20" };
  it("asks before anyone pays, says who would use it, and takes it back", async () => {
    await mount();
    await press("Studio");
    await press("Add a subscription");
    await does(() => { [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((r) => nameOf(r) === "Ask for it first")?.click(); });
    expect(text()).not.toContain("Renews next");
    await type("Name", "Figma");
    await type("Amount (₹)", "1,200");
    await type("What it is for (optional)", "For the new site");
    await press("Ask Studio");
    const [key = ""] = Object.keys(values()).filter((k) => k.startsWith("s:"));
    expect(values()).toEqual({ [key]: { ...wish, by: me, on: "2026-12-24", about: "For the new site" }, [`u:${key.slice(2)}~me`]: { kind: "use", name: "Ben", uses: true } });
    expect(group("Asked for")).toContain("You asked for it today");
    expect(text()).toContain("No subscriptions are running now");
    expect(shell.did).toEqual(["Figma: asked for it"]);
    await press("Undo");
    expect(values()).toEqual({});
  });
  it("becomes the team's subscription, with who would use it", async () => {
    team.put("u1", "s:1", wish); team.put("u1", "u:1~u1", { kind: "use", name: "Asha", uses: true });
    await mount();
    await press("Studio");
    await press("I would use Figma");
    expect(group("Asked for")).toContain("2 would use it");
    await press("Figma, ");
    expect(shell.shown.at(-1)).toEqual({ key: "s:1", title: "Figma" });
    expect(has("Not now")).toBe(false);
    await press("We pay for it now");
    expect(text()).toContain("Studio pays for Figma");
    await press("Add it");
    expect(text()).toContain("Choose the day it renews next.");
    await type("Renews next", "2027-01-24");
    await press("Add it");
    expect(values()["s:1"]).toEqual({ kind: "sub", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", start: "2027-01-24", owner: me });
    expect(group("Running")).toContain("2 use it");
    expect(text()).toContain("Looked after byYou");
    await press("Undo");
    expect(values()["s:1"]).toEqual(wish);
  });
  it("is turned down by who looks after the workspace, and stays to be asked again", async () => {
    team.put("u1", "s:1", wish); team.put("me", "s:2", { ...wish, name: "Miro", by: me, no: { ...asha, on: "2026-12-22" } });
    await mount(team.scope("admin"));
    expect(nameOf(button("Studio"))).toBe("Studio1 for you");
    await press("Studio");
    await press("Figma, ");
    await press("Not now");
    expect(values()["s:1"]).toEqual({ ...wish, no: { ...me, on: "2026-12-24" } });
    expect(group("Asked for")).toContain("You said not now today");
    await press("Miro, ");
    await press("Ask again");
    expect(values()["s:2"]).toEqual({ ...wish, name: "Miro", by: me, on: "2026-12-24" });
    await press("More for Miro");
    await press("Change what I asked for");
    await type("Amount (₹)", "900");
    await press("Save changes");
    expect(values()["s:2"]).toMatchObject({ kind: "wish", amount: 90000 });
  });
});

describe("a limit for a year", () => {
  const limit = { kind: "limit", amount: 3000000, currency: "INR", by: me, on: "2026-12-24" };
  it("is set by who looks after the workspace, seen on the list and on what is asked for, and taken back", async () => {
    team.put("me", "s:1", hosting); team.put("u1", "s:2", mail); team.put("u1", "s:3", { kind: "wish", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20" });
    await mount(team.scope("admin")); await press("Studio");
    await press("More"); await press("Limit for a year");
    expect(text()).toContain("Studio pays ₹23,988 a year now.");
    await press("Set the limit");
    expect(text()).toContain("Type how much the team may pay in a year.");
    await type("Amount (₹)", "30000"); await press("Set the limit");
    expect(values()["l:year"]).toEqual(limit);
    expect(shell.did).toEqual(["set a limit for a year"]);
    expect(plain(root.querySelector("header")?.textContent)).toContain("₹6,012 left of the ₹30,000 for a year");
    await press("Figma, ");
    expect(text()).toContain("With it, ₹8,388 over the ₹30,000 for a year.");
    await press("Undo");
    expect(values()["l:year"]).toBeUndefined();
    expect(text()).not.toContain("for a year.");
  });
  it("is changed right after it was set, and taken away, each with a way back", async () => {
    team.put("me", "s:1", hosting); team.put("me", "l:year", limit);
    await mount(team.scope("owner")); await press("Studio");
    await press("More"); await press("Limit for a year"); await type("Amount (₹)", "15000"); await press("Save changes");
    expect(root.querySelector(".bi-over-limit")?.textContent?.replace(/\u00a0/g, " ")).toBe("₹3,000 over the ₹15,000 for a year");
    await press("More"); await press("Limit for a year"); await press("Remove the limit");
    expect(values()["l:year"]).toBeUndefined();
    await does(() => { buttons().find((b) => nameOf(b) === "Undo")?.click(); });
    expect(values()["l:year"]).toMatchObject({ amount: 1500000 });
  });
  it("is not written over when somebody else changed it meanwhile", async () => {
    team.put("me", "s:1", hosting); team.put("u1", "l:year", limit);
    await mount(team.scope("owner")); await press("Studio"); await press("More"); await press("Limit for a year");
    await type("Amount (₹)", "15000"); team.state.refuse = "collab_conflict"; await press("Save changes");
    expect(text()).toContain("Someone changed this first.");
    expect(values()["l:year"]).toEqual(limit);
  });
  it("is seen, and not set, by everyone else", async () => {
    team.put("me", "s:1", hosting); team.put("u1", "l:year", limit);
    await mount(team.scope("member")); await press("Studio");
    expect(text()).toContain("₹12,000 left of the ₹30,000 for a year");
    await press("More");
    expect(has("Limit for a year")).toBe(false);
  });
});

describe("told at once", () => {
  const WISH = { kind: "wish", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20" };
  const does = async (work: () => void) => { await act(async () => { work(); }); await settle(); };
  it("says what is for me while another app is in front, and opens it; nothing in front or when it is switched off", async () => {
    team.put("u1", "s:0", { ...WISH, name: "Miro" });
    await mount(team.scope("admin"));
    await does(() => { team.put("u1", "s:2", { ...WISH, name: "Slack" }); });
    await does(() => shell.front?.(false));
    expect(shell.toasts).toEqual([]);
    await does(() => { team.put("u1", "s:1", WISH); });
    expect(shell.toasts).toEqual([{ text: "Asha asks the team to pay for Figma", action: "Open", view: { viewId: "main", params: { shared: "s:1" } }, deliver: true }]);
    shell.settings = { tellAtOnce: false };
    await does(() => { team.put("u1", "s:3", { ...WISH, name: "Zoom" }); });
    expect(shell.toasts).toHaveLength(1);
  });
});
describe("asking everyone whether they use it", () => {
  it("asks from the page, says what came of it, and can be taken back", async () => {
    team.put("me", "s:1", hosting);
    await mount();
    await press("Studio"); await press("Keep or cancel Hosting");
    await press("Ask everyone if they use it");
    expect(values()["q:1"]).toEqual({ kind: "question", by: me, on: "2026-12-24" });
    expect(shell.did).toEqual(["Hosting: asked who uses it"]);
    expect(text()).toContain("You asked everyone today. Nobody has answered yet.");
    expect(has("Ask everyone if they use it")).toBe(false);
    await does(() => { team.put("u1", "u:1~u1", { kind: "use", name: "Asha", uses: true }); });
    expect(text()).toContain("You asked everyone today. 1 has answered.");
    await press("Undo");
    expect(values()["q:1"]).toBeUndefined();
    await press("Ask everyone if they use it");
    await press("Stop asking");
    expect(values()["q:1"]).toBeUndefined();
    const undo = buttons().find((b) => nameOf(b) === "Undo" && plain(b.closest("[role=status],[role=alert],li,.mini-toast")?.textContent).includes("No longer asked"));
    await does(() => undo?.click());
    expect(values()["q:1"]).toMatchObject({ by: me });
  });
  it("has an Undo that leaves the question a teammate asked since", async () => {
    team.put("me", "s:1", hosting);
    await mount(); await press("Studio"); await press("Keep or cancel Hosting"); await press("Ask everyone if they use it"); await press("Stop asking");
    await does(() => { team.put("u1", "q:1", { kind: "question", by: asha, on: "2026-12-24" }); });
    await does(() => buttons().find((b) => nameOf(b) === "Undo" && plain(b.closest("[role=status],[role=alert],li,.mini-toast")?.textContent).includes("No longer asked"))?.click());
    expect(values()["q:1"]).toMatchObject({ by: asha });
    expect(text()).toContain("Someone changed this first.");
  });
  it("stands on top for who is asked, and goes back to its place with the answer", async () => {
    team.put("u1", "s:2", mail); team.put("u1", "q:2", { kind: "question", by: asha, on: "2026-12-24" });
    await mount();
    expect(nameOf(button("Studio"))).toContain("1 for you");
    await press("Studio");
    expect(group("Do you use this?")).toContain("Asha asks");
    expect(group("Running")).toBe("");
    await press("I don't need Mailbox");
    expect(values()["u:2~me"]).toEqual({ kind: "use", name: "Ben", uses: false });
    expect(text()).not.toContain("Do you use this?");
    expect(group("Running")).toContain("1 does not need it");
  });
  it("asks nothing of who may only look", async () => {
    team.put("u1", "s:2", mail); team.put("u1", "q:2", { kind: "question", by: asha, on: "2026-12-24" });
    await mount(team.scope("viewer"));
    await press("Studio");
    expect([text().includes("Do you use this?"), has("I use Mailbox")]).toEqual([false, false]);
    expect(group("Running")).toContain("Mailbox");
  });
});

describe("finding somebody else to look after one", () => {
  const undoOf = (words: string) => buttons().find((b) => nameOf(b) === "Undo" && plain(b.closest("[role=status],[role=alert],li,.mini-toast")?.textContent).includes(words));
  const domain = { ...hosting, name: "Domain", start: "2027-08-01" }, offer = { kind: "offer", ...asha, on: "2026-12-24", of: "u1" };
  it("has an Undo that leaves alone what a teammate asked for since", async () => {
    team.put("me", "s:1", hosting);
    await mount(); await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Find someone to look after it");
    // Asha took it on, and is looking for somebody herself by now.
    await does(() => { team.put("u1", "s:1", { ...hosting, owner: asha }); team.put("u1", "o:1", offer); });
    await does(() => undoOf("someone")?.click());
    expect(values()["o:1"]).toEqual(offer);
  });
  it("comes back with Undo only where nobody has put it on the list again", async () => {
    team.put("me", "s:1", hosting);
    await mount(); await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Take it off Studio's list");
    const newer = { ...hosting, amount: 2100000, owner: asha };
    await does(() => { team.put("u1", "s:1", newer); }); await press("Undo");
    expect(values()["s:1"]).toEqual(newer);
    expect(text()).toContain("Someone changed this first.");
  });
  it("asks for one at once, says so on its page, and can be taken back", async () => {
    team.put("me", "s:1", hosting);
    await mount();
    await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Find someone to look after it");
    expect(values()["o:1"]).toEqual({ kind: "offer", id: "me", name: "Ben", on: "2026-12-24", of: "me" });
    expect(shell.did).toEqual(["Hosting: asked for someone else to look after it"]);
    expect(text()).toContain("You, until someone else does");
    expect(has("I'll look after it")).toBe(false);
    await press("Stop asking");
    expect(values()["o:1"]).toBeUndefined();
    await does(() => undoOf("No longer asked")?.click());
    expect(values()["o:1"]).toMatchObject({ id: "me" });
  });
  it("offers the others that the same person looks after, only one of them picked", async () => {
    team.put("me", "s:1", hosting); team.put("me", "s:3", domain); team.put("u1", "s:2", mail);
    await mount();
    await press("Studio"); await press("Keep or cancel Hosting"); await press("More for Hosting"); await press("Find someone to look after it");
    const ticks = () => [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input[type=checkbox]")].map((i) => i.checked);
    expect(ticks()).toEqual([true, false]);
    await press("Pick all 2");
    expect(ticks()).toEqual([true, true]);
    await press("Ask everyone");
    expect(Object.keys(values()).filter((k) => k.startsWith("o:")).sort()).toEqual(["o:1", "o:3"]);
    expect(shell.did).toEqual(["asked for someone else to look after 2 subscriptions"]);
    await does(() => undoOf("2 subscriptions need someone")?.click());
    expect(Object.keys(values()).filter((k) => k.startsWith("o:"))).toEqual([]);
  });
  it("is taken over from the list, and undone with the ask back in place", async () => {
    team.put("u1", "s:2", mail); team.put("u1", "o:2", offer);
    await mount();
    await press("Studio");
    expect(group("Needs someone to look after it")).toContain("Mailbox");
    expect(group("Running")).toBe("");
    await press("I'll look after Mailbox");
    expect(values()["s:2"]).toMatchObject({ owner: me });
    expect(values()["o:2"]).toBeUndefined();
    expect(shell.did).toEqual(["Mailbox: looks after it now"]);
    expect(text()).not.toContain("Needs someone to look after it");
    await does(() => undoOf("You look after Mailbox")?.click());
    expect(values()["s:2"]).toMatchObject({ owner: asha });
    expect(values()["o:2"]).toEqual(offer);
  });
  it("never writes over what a teammate changed since", async () => {
    team.put("u1", "s:2", mail); team.put("u1", "o:2", offer);
    await mount();
    await press("Studio"); await press("I'll look after Mailbox");
    await does(() => { team.put("u1", "s:2", { ...mail, owner: me, amount: 59900 }); });
    await does(() => undoOf("You look after Mailbox")?.click());
    expect(values()["s:2"]).toMatchObject({ owner: me, amount: 59900 });
  });
  it("offers nothing to who may only look", async () => {
    team.put("u1", "s:2", mail); team.put("u1", "o:2", offer);
    await mount(team.scope("viewer"));
    await press("Studio");
    expect([text().includes("Needs someone to look after it"), has("I'll look after Mailbox")]).toEqual([false, false]);
    expect(group("Running")).toContain("Mailbox");
  });
});
