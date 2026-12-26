// @vitest-environment happy-dom
// People with nobody in it yet: the box is the page, and one line makes the first card.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { FIRST_LINE } from "../src/ui/First";
import { field, flush, maybe, mount, person, press, reset, root, rows, store, tell, type } from "./uiHarness";

const BOX = "Type what you know, or paste an email signature";
const title = () => root.querySelector("main h1")?.textContent;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("has the box open with the keyboard in it, and one line and one press make a card with something on it", async () => {
  await mount(App, []);
  expect(title()).toBe("Keep the people you know in one place");
  expect(document.activeElement).toBe(field(BOX));
  expect(maybe("Import a contacts file")).toBeTruthy();
  await type(BOX, FIRST_LINE);
  expect(maybe("Import a contacts file")).toBeUndefined();
  await press("Save");
  expect(title()).toBe("Maya");
  expect(store.people[0]).toMatchObject({ name: "Maya", birthday: { month: 5, day: 12 }, about: "met at the climbing gym" });
  await press("Undo");
  expect(field(BOX).value).toBe("");
});

it("takes text from another app into the box without a second page", async () => {
  await mount(App, []);
  await tell("intent", { intent: "share.text", data: { text: "Theo, theo@example.com" }, from: "dev.mini.browser" });
  expect(field(BOX).value).toBe("Theo, theo@example.com");
  expect(title()).toBe("Keep the people you know in one place");
});

it("is ready when it is asked to start, keeps what is typed, and leaves a list with people as it is", async () => {
  await mount(App, [], { params: { startWith: "first" } });
  await type(BOX, "Maya"); (document.activeElement as HTMLElement).blur();
  await tell("command", { name: "view.params", args: { startWith: "first" } }); await flush(30);
  expect(document.activeElement).toBe(field(BOX)); expect(field(BOX).value).toBe("Maya");
  await reset();
  await mount(App, [person("Zoe Park")], { params: { startWith: "first" } });
  expect(rows()).toEqual(["Zoe Park"]);
  expect(root.querySelector(".pp-typed")).toBeNull();
});
