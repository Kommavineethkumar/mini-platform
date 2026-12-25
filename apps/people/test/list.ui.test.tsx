// @vitest-environment happy-dom
// The list, finding and opening someone, the keyboard, one column, and what a link into People opens.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, field, flush, key, maybe, mount, named, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const asha = () => person("Asha Rao", { nickname: "Ash", role: "Editor", company: "Northlight", phones: [{ value: "+91 98400 12345", label: "mobile" }], starred: true, tags: ["work"] });
const some = () => [person("Zoe Park"), person("Björn Åkesson", { tags: ["choir"] }), asha(), person("Ben Okafor", { company: "Harbour Clinic" })];
const letters = () => [...root.querySelectorAll(".pp-letter")].map((h) => h.textContent);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("shows starred people first and the rest by letter, and opens the one that is pressed", async () => {
  await mount(App, some());
  expect(letters()).toEqual(["Starred", "B", "Z"]);
  expect(rows()).toEqual(["Asha RaoAsh", "Ben Okafor", "Björn Åkesson", "Zoe Park"]);
  await press(/^BOBen/);
  expect(root.querySelector("main h1")?.textContent).toBe("Ben Okafor");
  expect(root.querySelector('[aria-current="true"]')?.textContent).toContain("Ben Okafor");
  await flush(520);
  expect(store.kv.get("view")).toEqual({ person: store.people[3]?.id, top: 0 });
});

it("opens the person who was open last, unless a link names another", async () => {
  const people = some();
  await mount(App, people, { left: { person: people[0]?.id, top: 0 } });
  expect(root.querySelector("main h1")?.textContent).toBe("Zoe Park");
  await tell("command", { name: "view.params", args: { person: people[3]?.id } });
  expect(root.querySelector("main h1")?.textContent).toBe("Ben Okafor");
  await tell("command", { name: "view.params", args: { person: "c_gone" } });
  expect(says()).toContain("That person is not in People any more.");
});

it("opens Add from a launch with add", async () => {
  await mount(App, some(), { params: { add: true } });
  expect(document.activeElement).toBe(field("Type what you know, or paste an email signature"));
});

it("finds by any word, opens the first with Enter, and says so when there is no one", async () => {
  await mount(App, some());
  await key("/", {}, document.body);
  expect(document.activeElement).toBe(field("Search people"));
  await type("Search people", "harbour");
  expect(rows()).toEqual(["Ben Okafor"]);
  expect(letters()).toEqual([]);
  await key("Enter");
  expect(root.querySelector("main h1")?.textContent).toBe("Ben Okafor");
  await type("Search people", "nobody at all");
  expect(says()).toContain("No one found for “nobody at all”");
  await key("Escape", {}, field("Search people"));
  expect(rows()).toHaveLength(4);
});

it("begins a card with the name that was looked for and not found", async () => {
  await mount(App, some());
  await type("Search people", "Nadia Haddad");
  await press("Add “Nadia Haddad”");
  expect(root.querySelector("main h1")?.textContent).toBe("Add someone");
  expect(field("Type what you know, or paste an email signature").value).toBe("Nadia Haddad");
  expect(rows()).toHaveLength(4);
});

it("moves with the arrows, Home, End and a typed name, with one Tab stop", async () => {
  await mount(App, some());
  await key("f", { ctrlKey: true }, document.body);
  await key("ArrowDown");
  const at = () => document.activeElement?.querySelector(".pp-row-name")?.textContent;
  expect(at()).toBe("Asha RaoAsh");
  await key("ArrowDown"); expect(at()).toBe("Ben Okafor");
  await key("End"); expect(at()).toBe("Zoe Park");
  await key("Home"); expect(at()).toBe("Asha RaoAsh");
  await key("b"); expect(at()).toBe("Ben Okafor");
  await key("j"); expect(at()).toBe("Björn Åkesson");
  expect(root.querySelectorAll('.pp-row[tabindex="0"]')).toHaveLength(1);
});

it("adds with N, but types an N in a text box", async () => {
  await mount(App, some());
  await key("n", {}, field("Search people"));
  expect(says()).not.toContain("paste an email signature");
  await key("n", {}, document.body);
  expect(says()).toContain("paste an email signature");
  await key("Escape", {}, document.body);
  expect(says()).not.toContain("paste an email signature");
});

it("draws only the rows near the window, however many people there are", async () => {
  await mount(App, Array.from({ length: 2000 }, (_, i) => person(`Person ${i}`)));
  expect(rows().length).toBeLessThan(40);
  expect(root.querySelector("li[aria-setsize]")?.getAttribute("aria-setsize")).toBe("2000");
  await key("/", {}, document.body);
  await key("ArrowDown");
  await key("End");
  expect(document.activeElement?.textContent).toContain("Person 1999");
  expect(rows().length).toBeLessThan(40);
});

it("shows tags only once there are some, and one of them at a time", async () => {
  await mount(App, some());
  await press("choir");
  expect(rows()).toEqual(["Björn Åkesson"]);
  await press("choir");
  expect(rows()).toHaveLength(4);
  await reset();
  await mount(App, [person("Zoe Park")]);
  expect(root.querySelector(".pp-filter")).toBeNull();
});

it("takes turns in a narrow pane, and gives focus back to the row", async () => {
  await mount(App, some(), { slot: "sidebar-panel" });
  await press(/^ZPZoe/);
  expect(root.querySelector(".pp-side")).toBeNull();
  expect(named(document.activeElement)).toBe("Back to the list");
  await press("Back to the list");
  expect(root.querySelector("main")).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
  await press(/^ZPZoe/);
  await key("Escape", {}, document.body);
  expect(root.querySelector(".pp-side")).not.toBeNull();
});

it("tells what comes up when no one is open", async () => {
  await mount(App, [person("Asha Rao", { birthday: { month: 12, day: 25, year: 1986 } }), person("Zoe Park", { birthday: { month: 6, day: 1 } })]);
  expect(root.querySelector(".pp-line")?.textContent).toContain("Asha Rao: turns 40 tomorrow");
  expect(root.querySelector("main h1")?.textContent).toBe("Coming up");
  await press(/^ARAsha RaoTurns 40/);
  expect(root.querySelector("main h1")?.textContent).toBe("Asha Rao");
});

it("starts with a plain empty page, and says when the contacts cannot be opened", async () => {
  await mount(App, []);
  expect(says()).toContain("They stay on this device, and the Agent looks someone up only when you ask.");
  expect(button("Import a contacts file")).toBeTruthy();
  expect(maybe("More")).toBeUndefined();
  await reset();
  store.fail.set("people.list.v1", { message: "The store did not answer." });
  await mount(App, [person("Zoe Park")]);
  expect(says()).toContain("The store did not answer.");
  store.fail.clear();
  const lay = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  await press("Try again");
  // The button went with the message: the keyboard goes on in what came in its place.
  expect(document.activeElement).not.toBe(document.body);
  lay.mockRestore();
  expect(rows()).toEqual(["Zoe Park"]);
});

it("goes back to where the list was when a search is cleared, or to the person opened from it", async () => {
  await mount(App, Array.from({ length: 300 }, (_, i) => person(`Person ${String(i).padStart(3, "0")}`)));
  const list = () => root.querySelector<HTMLElement>(".pp-list") as HTMLElement;
  const scroll = async (top: number) => { list().scrollTop = top; list().dispatchEvent(new Event("scroll")); await flush(); };
  await scroll(6000);
  await type("Search people", "person 01");
  expect(list().scrollTop).toBe(0);
  await key("Escape", {}, field("Search people"));
  expect(list().scrollTop).toBe(6000);
  await type("Search people", "person 299");
  await key("Enter");
  await key("Escape", {}, field("Search people"));
  expect(list().scrollTop).toBeGreaterThan(12_000);
  expect(rows()).toContain("Person 299");
});
