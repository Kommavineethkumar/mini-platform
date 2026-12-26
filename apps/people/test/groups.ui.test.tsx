// @vitest-environment happy-dom
// A saved group from start to end: making one, seeing who is in it, finding it again, using it, changing it and deleting it.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import type { SavedGroup } from "../src/types";
import { button, field, flush, key, maybe, mount, named, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const some = () => [
  person("Asha Rao", { tags: ["choir"], emails: [{ value: "asha@example.com" }], addresses: [{ value: "12 Mill Lane, York" }], company: "Northlight" }),
  person("Ben Okafor", { tags: ["choir"], emails: [{ value: "ben@example.com" }], addresses: [{ value: "3 High Street, Leeds" }] }),
  person("Mei Chen", { tags: ["work"], birthday: { month: 12, day: 2 } }), person("Zoe Park"),
];
const choir: SavedGroup = { id: "g_0000000000000001", name: "Singers", rules: [{ kind: "tag", value: "choir" }], createdAt: 1, updatedAt: 1 };
const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
const item = async (name: string) => { const m = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name); if (!m) throw new Error(`No ${name} in ${menu().join(" · ")}`); await act(async () => m.click()); await flush(20); };
const title = () => root.querySelector("main:not([hidden]) h1")?.textContent;
const now = () => root.querySelector(".pp-edit-foot [role=status]")?.textContent;
const who = () => root.querySelector(".pp-group-who")?.textContent;
/** A chip of the page, not the one over the list. */
const chip = async (name: string) => { const c = [...root.querySelectorAll<HTMLElement>(".pp-group-form .mini-chip")].find((x) => named(x) === name); if (!c) throw new Error(`No chip ${name}`); await act(async () => { c.focus(); c.click(); }); await flush(); };
const startNew = async () => { await press("More"); await item("New group…"); };
const more = async (name = "Singers") => { await press(`More for the group ${name}`); };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("shows who is in it while rules are chosen, saves it, and shows it in one press after", async () => {
  await mount(App, some());
  await startNew();
  expect([title(), named(document.activeElement), now()]).toEqual(["New group", "choir", ""]);
  await chip("choir");
  expect([now(), who()]).toEqual(["2 people in it now", expect.stringContaining("Asha Rao and Ben Okafor")]);
  await type("City or place", "York");
  expect(now()).toBe("1 person in it now");
  await press("Fits any of these");
  expect(now()).toBe("2 people in it now");
  await press("Fits all of these");
  expect(field("Name of the group").placeholder).toBe("choir, York");
  await type("Name of the group", "York singers");
  await press("Save group");
  expect(store.groups).toMatchObject([{ name: "York singers", rules: [{ kind: "tag", value: "choir" }, { kind: "place", value: "York" }] }]);
  expect(JSON.stringify(store.groups)).not.toContain("Asha");
  expect([rows(), named(document.activeElement)]).toEqual([["Asha Rao"], "York singers"]);
  expect(root.querySelector(".pp-group-line")?.textContent).toContain("1 person Tagged choir and address in York");
  await press("York singers");
  expect(rows()).toHaveLength(4);
  await press("York singers");
  expect(rows()).toEqual(["Asha Rao"]);
  // A tag takes its place, and a card that changes joins by itself.
  await press("choir");
  expect([rows(), root.querySelector(".pp-group-line")]).toEqual([["Asha Rao", "Ben Okafor"], null]);
  await press("York singers");
  Object.assign(store.people[1] as object, { addresses: [{ value: "9 Station Road, York" }] });
  await tell("visibility", true);
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor"]);
});

it("does something for all of them: copies addresses, saves a file, selects everyone", async () => {
  store.groups = [choir];
  await mount(App, some());
  await press("Singers");
  await more();
  expect(menu()).toEqual(["Copy email addresses", "Save as a contacts file…", "Select everyone in it", "Edit group…", "Delete group"]);
  const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await item("Copy email addresses");
  expect(copied).toHaveBeenCalledWith("asha@example.com, ben@example.com");
  expect(says()).toContain("Copied 2 email addresses");
  const file = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await more(); await item("Save as a contacts file…");
  expect(file).toHaveBeenCalledTimes(1);
  expect(says()).toContain("Singers.vcf");
  for (let i = 0; i < 2; i++) { await more(); await item("Select everyone in it"); expect(title()).toBe("2 people selected"); }
});

it("changes and renames one, deletes one, and Undo takes each back", async () => {
  store.groups = [choir];
  await mount(App, some());
  await press("Singers");
  await more(); await item("Edit group…");
  expect([title(), field("Name of the group").value]).toEqual(["Edit group", "Singers"]);
  await type("Name of the group", "December");
  await chip("choir"); await chip("Birthday this month");
  await press("Save group");
  expect(rows()).toEqual(["Mei Chen"]);
  await press("Undo");
  expect([rows(), maybe("December")]).toEqual([["Asha Rao", "Ben Okafor"], undefined]);
  await more(); await item("Delete group");
  expect([store.groups, rows().length, maybe("Singers")]).toEqual([[], 4, undefined]);
  expect(document.activeElement).not.toBe(document.body);
  await press("Undo");
  expect([store.groups.length, rows()]).toEqual([1, ["Asha Rao", "Ben Okafor"]]);
});

it("does not save without a rule or under a name that is taken, and keeps what was chosen when it is left", async () => {
  store.groups = [choir];
  await mount(App, some());
  await startNew();
  await press("Save group");
  expect(says()).toContain("Choose who is in the group first.");
  await chip("No phone number");
  await type("Name of the group", "singers");
  await key("Enter");
  expect(says()).toContain("There is a group called “singers” already.");
  expect([field("Name of the group").getAttribute("aria-invalid"), store.groups.length]).toEqual(["true", 1]);
  await key("Escape");
  expect(title()).not.toBe("New group");
  await press("Go on with it");
  expect([title(), field("Name of the group").value, now()]).toEqual(["New group", "singers", "4 people in it now"]);
  // Left again without another change, it is still not lost; Cancel is meant.
  await key("Escape");
  await press("Go on with it");
  await press("Cancel");
  expect(maybe("Go on with it")).toBeUndefined();
});

it("says when nobody is in it, and how to change that", async () => {
  store.groups = [{ ...choir, rules: [{ kind: "tag", value: "tennis" }] }];
  await mount(App, some());
  await press("Singers");
  expect(says()).toContain("No one is in “Singers” now");
  await press("Edit group");
  await chip("tennis");
  expect(now()).toBe("");
});

it("takes turns with the list in one column, and is not offered before there are people", async () => {
  await mount(App, some(), { slot: "sidebar-panel" });
  await startNew();
  expect(root.querySelector(".pp-side")).toBeNull();
  await chip("choir"); await press("Save group");
  expect([rows(), root.querySelector("main")]).toEqual([["Asha Rao", "Ben Okafor"], null]);
  await reset();
  await mount(App, []);
  expect(says()).not.toContain("group");
  await reset();
  await mount(App, [person("Zoe Park")]);
  await press("More");
  expect(menu()).not.toContain("New group…");
  expect(button("Add someone")).toBeTruthy();
});
