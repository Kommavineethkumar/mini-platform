// @vitest-environment happy-dom
// Customer accounts as a customer success team uses it: who needs attention, what renews, and what was agreed in a meeting.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { day, desk } from "./readyDesk";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 20));

async function team(run: (at: { text(): string; press(words: string): Promise<void>; list(): string[]; tick(name: string): Promise<void>; field(name: string): HTMLSelectElement; type(field: string, value: string): void; save(): Promise<void> }) => Promise<void>) {
  const { win, close } = await openApp((await makeReady("accounts")).html, {});
  const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
  const field = (name: string) => win.document.querySelector(`dialog form [name="${name}"]`) as unknown as HTMLSelectElement;
  try {
    await run({
      text: () => win.document.querySelector("main")?.textContent ?? "",
      press: async (words) => { const el = all("button, [role=tab]").find((b) => b.textContent?.trim().startsWith(words) && !b.closest("[hidden]")); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
      list: () => all("main li").filter((l) => !l.closest("[hidden]")).map((l) => l.textContent ?? ""),
      tick: async (name) => { (win.document.querySelector(`[aria-label="${name}"]`) as unknown as HTMLElement).click(); await drawn(); },
      field,
      type: (name, value) => { field(name).value = value; },
      save: async () => { (win.document.querySelector("dialog form") as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); await drawn(); },
    });
  } finally { await close(); }
}

it("puts the accounts at risk first, and counts what they are worth and what renews soon", () => team(async (p) => {
  expect(p.text()).toContain("4 accounts \u00b7 $38,600 a year \u00b7 1 at risk \u00b7 1 renewal in 30 days");
  expect(p.list()[0]).toContain("Birch Dental");
  expect(p.list()[1]).toContain("Cedar Bakery");
  // One nobody has spoken to since a meeting that is still to come.
  expect(p.list()[1]).toContain("not spoken yet");
}));

it("gives a follow-up added on a meeting the account of that meeting", () => team(async (p) => {
  await p.press("Meetings");
  await p.press("Look back at the quarter");
  await p.press("Add follow-up");
  const account = p.field("account");
  expect(account.options[account.selectedIndex]?.text).toBe("Harbour Hotels");
  p.type("what", "Send the list of hotels");
  await p.save();
  await p.press("Follow-ups");
  expect(p.list().find((l) => l.includes("Send the list of hotels"))).toContain("Harbour Hotels");
}));

it("adds next year's renewal once one is renewed, and keeps one the customer said no to until its day", () => team(async (p) => {
  await p.press("Renewals");
  await p.tick("Renewed: Cedar Bakery \u00b7 Starter plan");
  // It was the first to renew, on day 17, and is now the last.
  expect(p.list()).toHaveLength(4);
  expect(p.list()[3]).toMatch(/Cedar Bakery.*Not started/);
  await p.press("Northside School");
  p.type("status", "Not renewing");
  await p.save();
  expect(p.list().join("|")).toContain("Northside School");
}));

type Kept = { add(v: object): { id: string }; get(id: string): Record<string, unknown>; update(id: string, v: object): void };
/** The app with its tables, its hand-overs and another app's records within reach of the test. */
async function within(run: (at: { kept: Record<string, Kept>; give(table: string, id: string, to: string | null): void; found(rows: object[], info: object): Promise<void>; opened: unknown[]; looked(): number; page(): string; press(words: string): Promise<void> }) => Promise<void>) {
  const html = (await makeReady("accounts")).html.replace("const MAIN =", "window.kept = TABLES;\nconst MAIN =").replace("mini.handed?.(", "((fn) => { window.give = fn; })(")
    .replace('mini.records("request")', "({ watch(f) { window.found = f; }, choose() { window.looked = (window.looked || 0) + 1; }, open(v) { (window.opened ||= []).push(v); return Promise.resolve(''); } })");
  const { win, close } = await openApp(html, {});
  const w = win as unknown as { kept: Record<string, Kept>; give(table: string, id: string, to: string | null): void; found(rows: object[], info: object): void; opened?: unknown[]; looked?: number };
  try {
    await run({
      kept: w.kept, give: w.give, get opened() { return w.opened ?? []; }, looked: () => w.looked ?? 0,
      found: async (rows, info) => { w.found(rows, { says: "", more: false, sample: false, sources: [{ appName: "Support" }], ...info }); await drawn(); },
      page: () => win.document.querySelector("#record-lists")?.textContent ?? "",
      press: async (words) => { const el = [...win.document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(words) && !b.closest("[hidden]")); if (!el) throw new Error(`Nothing to press: ${words}`); (el as unknown as HTMLElement).click(); await drawn(); },
    });
  } finally { await close(); }
}
const asked = (id: string, title: string, from: string, state = "To answer", came = "2026-12-01T09:00") => ({ ref: `local.support/requests/${id}`, id, name: title, app: "local.support", appName: "Support", values: { title, from, state, came, topic: "How to", who: "Priya Nair" }, fields: [] });

it("shows on an account what that customer asked for in Support, and opens it there", () => within(async (p) => {
  const accounts = p.kept.accounts as Kept;
  accounts.add({ name: "Alder Books", owner: "Asha", contact: "Noor Haddad, 555 0100" });
  accounts.add({ name: "Alder", owner: "Ben" });
  await p.found([asked("1", "Cannot print", "Alder Books", "Done"), asked("2", "Add two people", "noor haddad"), asked("3", "The bill is wrong", "Ed at ALDER BOOKS"), asked("4", "Other firm", "Alder"), asked("5", "Nobody we know", "Noor")], { state: "ready" });
  await p.press("Alder Books");
  expect(p.page()).toContain("RequestsSupport");
  for (const words of ["Cannot print", "Add two people", "The bill is wrong"]) expect(p.page()).toContain(words);
  for (const words of ["Other firm", "Nobody we know"]) expect(p.page()).not.toContain(words);
  // What is done stands last.
  expect(p.page().indexOf("Cannot print")).toBeGreaterThan(p.page().indexOf("The bill is wrong"));
  await p.press("Add two people");
  expect(p.opened).toEqual([{ ref: "local.support/requests/2", name: "Add two people" }]);
}));

it("asks before it looks in the other app, takes a no, and says nothing when no app keeps requests", () => within(async (p) => {
  (p.kept.accounts as Kept).add({ name: "Alder Books" });
  await p.found([], { state: "none", sources: [] });
  await p.press("Alder Books");
  expect(p.page()).not.toMatch(/request|Support/i);
  await p.found([], { state: "asks" });
  expect(p.page()).toContain("Do your customers ask for help in Support?");
  await p.press("Look there");
  expect(p.looked()).toBe(1);
  await p.found([], { state: "ready" });
  expect(p.page()).toContain("They have not asked for anything.");
  await p.found([], { state: "asks" });
  await p.press("No, thanks");
  expect(p.page()).not.toContain("Support");
}));

it("gives an account handed over in Mini its new owner, whoever had it, and takes that back", () => within(async (p) => {
  const accounts = p.kept.accounts as Kept, { id } = accounts.add({ name: "Alder Books", owner: "Asha" }), owner = () => accounts.get(id).owner;
  p.give("accounts", id, "Priya Nair");
  expect(owner()).toBe("Priya Nair");
  p.give("accounts", id, null);
  expect(owner()).toBe("Asha");
  // Somebody else was written in meanwhile: that stays.
  p.give("accounts", id, "Priya Nair"); accounts.update(id, { owner: "Ben" }); p.give("accounts", id, null);
  expect(owner()).toBe("Ben");
  const todo = (p.kept.followups as Kept).add({ what: "Send the price", who: "Ben" });
  p.give("followups", todo.id, "Vic Lund");
  expect((p.kept.followups as Kept).get(todo.id).who).toBe("Vic Lund");
}));

it("says of one that does not renew that it ends, and counts and reminds of no renewal of an account that left", () => desk("accounts", async (by) => {
  const add = (name: string, health: string, status: string, n: number) => by.kept.renewals?.add({ plan: "Plan", account: by.kept.accounts?.add({ name, health }).id, renewsOn: day(n), status, yearlyValue: 10 });
  add("Sayer", "Watch", "Not renewing", 10);
  add("Goer", "Left", "Not started", 100);
  add("Stayer", "Good", "Not started", 100);
  await by.press("Accounts");
  expect(by.rows().find((x) => x.includes("Sayer"))).toMatch(/ends /);
  expect(by.rows().find((x) => x.includes("Stayer"))).toMatch(/renews /);
  expect(by.text("header")).not.toContain("in 30 days");
  await by.open("Sayer");
  expect(by.text("#record-figures")).toContain("Ends");
  const told = JSON.stringify(by.saved("reminders"));
  expect(told).toContain("Stayer");
  expect(told).not.toContain("Goer");
}));
