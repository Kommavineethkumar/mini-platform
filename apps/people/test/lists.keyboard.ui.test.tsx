// @vitest-environment happy-dom
// The lists beside the people themselves, with the keyboard alone: one Tab stop each, and the keyboard stays when a row goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini, isMiniError: (e: unknown) => !!e && typeof e === "object" && "code" in e }));
import { App } from "../src/ui/App";
import { TODAY, button, flush, key, mount, named, person, press, reset, root, store, tell, type } from "./uiHarness";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: TODAY }); vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(async () => { await reset(); vi.useRealTimers(); vi.restoreAllMocks(); });
const at = () => named(document.activeElement);

it("the days that come up are one stop for Tab, with the arrows, Home and End between them", async () => {
  await mount(App, ["Asha Rao", "Dev Rao", "Zoe Park"].map((n, i) => person(n, { birthday: { month: 12, day: 25 + i, year: 1986 } })));
  const rows = () => [...root.querySelectorAll<HTMLElement>(".pp-soon-list button")];
  expect(rows()).toHaveLength(3);
  expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[0]]);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  await key("End");
  expect(document.activeElement).toBe(rows()[2]);
  expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[2]]);
  await key("Home");
  expect(document.activeElement).toBe(rows()[0]);
});

it("the search and a tag say how many are left, in a line that was there before it had words", async () => {
  await mount(App, [person("Asha Rao", { tags: ["family"] }), person("Dev Rao"), person("Zoe Park")]);
  const said = root.querySelector('.pp-side > [role="status"]');
  expect(said?.textContent).toBe("");
  await type("Search people", "rao"); await flush(40);
  expect(said?.textContent).toBe("2 people");
  await type("Search people", ""); await flush(40);
  await press("family");
  expect(said?.textContent).toBe("1 person");
});

it("a line over the list that goes with its button hands the keyboard to the list", async () => {
  await mount(App, [person("Asha Rao"), person("Dev Rao")]);
  store.fail.set("people.list.v1", { message: "The disk did not answer." });
  await tell("visibility", false); await tell("visibility", true); await flush(40);
  store.fail.clear();
  await press("Try again"); await flush(40);
  expect(root.querySelector(".pp-note")).toBeNull();
  expect(document.activeElement?.classList).toContain("pp-row");
});

it("a save refused from “Save what you changed?” leaves the keyboard on Save", async () => {
  const a = person("Asha Rao");
  await mount(App, [a], { left: { person: a.id, top: 0 } });
  await press("Edit"); await type("Name", "Asha R"); await press("Cancel");
  store.fail.set("people.save.v1", { message: "The disk is full." });
  await press("Save"); await flush(40);
  expect(root.querySelector('.pp-edit [role="alert"]')?.textContent).toContain("The disk is full.");
  expect(at()).toBe("Save");
});

it("Recent changes is one stop for Tab, and an Undo hands the keyboard to the one that took its place, then to Close", async () => {
  await mount(App, [person("Asha Rao")]);
  store.log = ["Third", "Second", "First"].map((label, i) => ({ id: `ch${i}`, at: Date.now(), label, count: 1, before: store.people }));
  await press("More"); await press("Recent changes…");
  const undos = () => [...document.querySelectorAll<HTMLElement>(".pp-changes button")];
  expect(undos().filter((b) => b.tabIndex === 0)).toEqual([undos()[0]]);
  undos()[0]?.focus();
  await key("ArrowDown");
  expect(at()).toBe("Undo: Second");
  await press("Undo: Second"); await flush();
  expect(at()).toBe("Undo: First");
  await press("Undo: First"); await flush();
  expect(at()).toBe("Undo: Third");
  await press("Undo: Third"); await flush();
  expect(document.activeElement).toBe(button("Close"));
});
