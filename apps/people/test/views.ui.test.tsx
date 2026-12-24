// @vitest-environment happy-dom
// Looking through people: the orders under More, selecting in each, a company's heading and page, and cards to complete.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import type { Contact } from "../src/types";
import { button, field, flush, key, maybe, mount, named, person, press, reset, root, rows, says, store, type } from "./uiHarness";

const NOW = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000;
const some = () => [
  person("Asha Rao", { company: "Northlight", tags: ["work"], createdAt: NOW - 90 * DAY }),
  person("Ben Okafor", { company: "Harbour Clinic", createdAt: NOW - DAY }),
  person("Mei Chen", { company: "NORTHLIGHT Ltd", role: "Editor", starred: true, createdAt: NOW - 9 * DAY }),
  person("Omar de la Cruz", { company: "Northlight", createdAt: NOW - 2 * DAY }),
  person("Zoe Park", { tags: ["work"], createdAt: NOW }),
];
const heads = () => [...root.querySelectorAll(".pp-letter")].map((h) => h.querySelector("bdi")?.textContent ?? h.textContent);
const row = (name: string) => { const r = [...root.querySelectorAll<HTMLElement>(".pp-row")].find((x) => x.querySelector(".pp-row-name")?.textContent === name); if (!r) throw new Error(`No row ${name}`); return r; };
const click = async (name: string, o: MouseEventInit = {}) => { await act(async () => { row(name).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); }); await flush(); };
const picked = () => [...root.querySelectorAll('.pp-row[aria-checked="true"] .pp-row-name')].map((x) => x.textContent);
const at = () => document.activeElement?.querySelector(".pp-row-name")?.textContent;
const title = () => root.querySelector("main:not([hidden]) h1")?.textContent;
const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
const item = async (name: string | RegExp) => { const m = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => (typeof name === "string" ? x.textContent === name : name.test(x.textContent ?? ""))); if (!m) throw new Error(`No ${name} in ${menu().join(" · ")}`); await act(async () => m.click()); await flush(20); };
const order = async (name: string) => { await press("More"); await item(/^Order…/); await item(name); };
const lines = () => [...root.querySelectorAll(".pp-lack")].map((l) => l.textContent);
const chip = () => root.querySelector(".pp-only")?.textContent;
const complete = async () => { await press("More"); await item("Find cards to complete…"); };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("changes the order under More, says which one it is, and remembers it on this device", async () => {
  await mount(App, some());
  await press("More");
  expect(menu()).toContain("Order…, First name");
  await item(/^Order…/);
  expect(menu()).toEqual(["First name", "Last name", "Company", "Added last"]);
  expect(document.activeElement?.textContent).toBe("First name");
  await item("Last name");
  expect(document.querySelector(".mini-menu")).toBeNull();
  expect([heads(), rows()]).toEqual([["Starred", "D", "O", "P", "R"], ["Mei Chen", "Omar de la Cruz", "Ben Okafor", "Zoe Park", "Asha Rao"]]);
  await flush(520);
  expect(store.kv.get("view")).toEqual({ person: null, top: 0, order: "last" });
  await reset();
  await mount(App, some(), { left: { person: null, top: 0, order: "added" } });
  expect([heads(), rows()]).toEqual([["Starred", "Last 7 days", "Earlier"], ["Mei Chen", "Zoe Park", "Ben Okafor", "Omar de la Cruz", "Asha Rao"]]);
  await order("First name");
  await flush(520);
  expect(store.kv.get("view")).toEqual({ person: null, top: 0 });
  await reset();
  await mount(App, some(), { left: { person: 3, top: 0, order: "sideways" } });
  expect(heads()).toEqual(["Starred", "A", "B", "O", "Z"]);
});

it("offers the company order only when someone has a company", async () => {
  await mount(App, [person("Asha Rao"), person("Zoe Park")]);
  await press("More");
  await item(/^Order…/);
  expect(menu()).toEqual(["First name", "Last name", "Added last"]);
});

it.each([
  ["First name", ["Mei Chen", "Asha Rao", "Ben Okafor", "Omar de la Cruz", "Zoe Park"]],
  ["Last name", ["Mei Chen", "Omar de la Cruz", "Ben Okafor", "Zoe Park", "Asha Rao"]],
  ["Company", ["Mei Chen", "Ben Okafor", "Asha Rao", "Omar de la Cruz", "Zoe Park"]],
  ["Added last", ["Mei Chen", "Zoe Park", "Ben Okafor", "Omar de la Cruz", "Asha Rao"]],
])("selects ranges, moves, searches and shows a tag the same way by %s", async (name, all) => {
  await mount(App, some());
  await order(name);
  expect(rows()).toEqual(all);
  await click(all[1] as string);
  await click(all[3] as string, { shiftKey: true });
  expect(picked()).toEqual(all.slice(1, 4));
  await click(all[0] as string, { shiftKey: true });
  expect(picked()).toEqual(all.slice(0, 2));
  await key("Escape");
  await act(async () => row(all[2] as string).focus());
  await key("ArrowDown", { shiftKey: true });
  await key("ArrowDown", { shiftKey: true });
  expect(picked()).toEqual(all.slice(2, 5));
  await key("Home");
  expect(at()).toBe(all[0]);
  await key("a", { ctrlKey: true });
  expect(title()).toBe("5 people selected");
  await key("Escape");
  await press("work");
  expect(rows()).toEqual(all.filter((n) => n === "Asha Rao" || n === "Zoe Park"));
  await press("work");
  await type("Search people", "o");
  expect(heads()).toEqual([]);
  expect(rows()).toContain("Omar de la Cruz");
});

it("goes to a typed last name first in that order, and to a first name when no last name starts so", async () => {
  await mount(App, some());
  await order("Last name");
  await act(async () => row("Mei Chen").focus());
  await key("r"); expect(at()).toBe("Asha Rao");
  vi.setSystemTime(NOW + 1000);
  await key("m"); expect(at()).toBe("Mei Chen");
});

it("selects everyone from a company with its heading, by press and by keyboard, and lets them go again", async () => {
  await mount(App, some());
  await order("Company");
  expect(heads()).toEqual(["Starred", "Harbour Clinic", "Northlight", "No company"]);
  await press("Northlight, select 3 people");
  expect(picked()).toEqual(["Mei Chen", "Asha Rao", "Omar de la Cruz"]);
  expect(named(document.activeElement)).toBe("Northlight, unselect 3 people");
  await press("Harbour Clinic, select 1 person");
  expect(title()).toBe("4 people selected");
  await press("Northlight, unselect 3 people");
  expect(picked()).toEqual(["Ben Okafor"]);
  await key("Escape");
  // Two Tab stops: a row, and the heading of the group it is in.
  await act(async () => row("Omar de la Cruz").focus());
  await flush();
  const stops = () => [...root.querySelectorAll('.pp-list [tabindex="0"]')].map((x) => x.querySelector("bdi")?.textContent);
  expect(stops()).toEqual(["Northlight", "Omar de la Cruz"]);
  await act(async () => button("Northlight, select 3 people").focus());
  await key("ArrowDown"); expect(at()).toBe("Asha Rao");
  await act(async () => button("Northlight, select 3 people").focus());
  await key("ArrowUp"); expect(at()).toBe("Ben Okafor");
  expect(stops()).toEqual(["Harbour Clinic", "Ben Okafor"]);
  // Under a tag only those in the list are taken.
  await press("work");
  await press("Northlight, select 1 person");
  expect(title()).toBe("1 person selected");
});

it("shows everyone from the company on a person's page, with a chip to end it", async () => {
  await mount(App, some());
  await click("Ben Okafor");
  expect(root.querySelector("main .pp-at")).toBeNull();
  await click("Mei Chen");
  expect(root.querySelector(".pp-who p")?.textContent).toBe("Editor, NORTHLIGHT Ltd");
  await press("NORTHLIGHT Ltd. Show all 3 people from NORTHLIGHT Ltd");
  expect(rows()).toEqual(["Mei Chen", "Asha Rao", "Omar de la Cruz"]);
  expect(chip()).toBe("From Northlight3 people");
  expect(title()).toBe("Mei Chen");
  await type("Search people", "omar");
  expect([rows(), chip()]).toEqual([["Omar de la Cruz"], "From Northlight3 people"]);
  await press("Clear the search");
  await press("Show everyone again");
  expect([rows().length, chip(), at()]).toEqual([5, undefined, "Mei Chen"]);
});

it("goes to the list from a company in one column", async () => {
  await mount(App, some(), { slot: "sidebar-panel" });
  await click("Asha Rao");
  await press(/^Northlight\. Show all/);
  expect([rows(), at()]).toEqual([["Mei Chen", "Asha Rao", "Omar de la Cruz"], "Asha Rao"]);
});

const gaps = (): Contact[] => {
  const reach = { phones: [{ value: "+91 98400 12345" }], emails: [] }, birthday = { month: 6, day: 1 };
  return [person("Asha Rao", { ...reach }), person("Ben Okafor", { ...reach }), person("Mei Chen", { ...reach }), person("Zoe", { ...reach, birthday, phones: [{ value: "98400 12345" }, { value: "98400 12346" }] })];
};
const bornOn = async () => { await press("Edit"); await type("Day of the birthday", "4"); await act(async () => { const m = field("Month of the birthday"); m.value = "5"; m.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); await press("Save"); };

it("never offers cards to complete by itself, and counts only what is missing", async () => {
  await mount(App, gaps());
  expect(says()).not.toContain("without");
  await complete();
  expect(title()).toBe("Cards to complete");
  expect(lines()).toEqual(["3 without a birthday", "1 with only a first name", "2 phone numbers without a country code"]);
  expect(document.activeElement?.textContent).toBe("3 without a birthday");
  await key("Escape");
  expect(title()).toBe("Coming up");
  await reset();
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }], birthday: { month: 5, day: 4 } })]);
  await complete();
  expect(lines()).toEqual([]);
  expect(title()).toBe("Cards to complete");
  expect(says()).toContain("Every card has a phone or an email");
});

it("goes from one card to the next as they are completed, and says when that was the last", async () => {
  await mount(App, gaps());
  await complete();
  await press("3 without a birthday");
  expect([rows(), chip(), title()]).toEqual([["Asha Rao", "Ben Okafor", "Mei Chen"], "Without a birthday3 left", "Asha Rao"]);
  // Starting in the middle, and saving something else first.
  await click("Ben Okafor");
  await press("Star, to keep at the top");
  expect(title()).toBe("Ben Okafor");
  await press("Starred. Take the star off");
  await bornOn();
  expect([title(), chip(), named(document.activeElement)]).toEqual(["Mei Chen", "Without a birthday2 left", "Edit"]);
  await bornOn();
  expect([title(), chip()]).toEqual(["Asha Rao", "Without a birthday1 left"]);
  await bornOn();
  expect(rows()).toEqual([]);
  expect(title()).toBe("Asha Rao");
  expect(chip()).toBe("Without a birthdayNone left");
  expect(says()).toContain("That was the last one");
  expect(says()).toContain("Every card has a birthday now.");
  await press("Other cards to complete");
  expect(lines()).toEqual(["1 with only a first name", "2 phone numbers without a country code"]);
  expect(rows()).toHaveLength(4);
});

it("does the same in one column, where the message says how many are left", async () => {
  await mount(App, gaps(), { slot: "sidebar-panel" });
  await complete();
  await press("3 without a birthday");
  expect([rows().length, at()]).toEqual([3, "Asha Rao"]);
  await click("Asha Rao");
  await bornOn();
  expect(title()).toBe("Ben Okafor");
  expect(says()).toContain("2 left");
  await bornOn();
  await bornOn();
  expect(root.querySelector("main")).toBeNull();
  expect(named(document.activeElement)).toBe("Show everyone");
  await press("Show everyone");
  expect(rows()).toHaveLength(4);
});

it("keeps the way back when a tag leaves no one of them, and takes a card back into the list with Undo", async () => {
  const people = gaps();
  people[3] = { ...(people[3] as Contact), tags: ["choir"] };
  await mount(App, people);
  await complete();
  await press("3 without a birthday");
  await press("choir");
  expect(says()).toContain("No one here has the tag “choir”");
  expect(chip()).toBe("Without a birthday3 left");
  await press("Show all tags");
  await bornOn();
  expect(rows()).toEqual(["Ben Okafor", "Mei Chen"]);
  await press("Undo");
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Mei Chen"]);
  await press("Add someone");
  await type("Type what you know, or paste an email signature", "Ivo Marsh, 4 May");
  await press(/^Add Ivo|^Add to People|^Save/);
  expect(chip()).toBeUndefined();
});

it("draws only the headings and rows in sight when 5,000 people have a company each", async () => {
  await mount(App, Array.from({ length: 5000 }, (_, i) => person(`Person ${i}`, { company: `Company ${i}` })), { left: { person: null, top: 0, order: "company" } });
  expect(root.querySelectorAll(".pp-group").length).toBeLessThan(40);
  expect(rows().length).toBeLessThan(40);
  await act(async () => row("Person 0").focus());
  await key("End");
  expect(document.activeElement?.textContent).toContain("Person 4999");
  expect(root.querySelectorAll(".pp-group").length).toBeLessThan(40);
  // The room of what is not drawn is kept: 5,000 headings of 28 and rows of 52.
  const room = [...(root.querySelector(".pp-list")?.children ?? [])].reduce((n, el) => n + Number.parseFloat((el as HTMLElement).style.height || "0") + Number.parseFloat((el as HTMLElement).style.marginTop || "0"), 0);
  expect(room).toBe(5000 * 80);
  await key("Home");
  expect(at()).toBe("Person 0");
  expect(maybe("Company 0, select 1 person")?.tabIndex).toBe(0);
  const start = performance.now();
  await order("Last name");
  await complete();
  expect(performance.now() - start).toBeLessThan(6000);
});
