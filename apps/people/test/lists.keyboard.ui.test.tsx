// @vitest-environment happy-dom
// The lists beside the people themselves, with the keyboard alone: one Tab stop each, and the keyboard stays when a row goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini, isMiniError: (e: unknown) => !!e && typeof e === "object" && "code" in e }));
import { App } from "../src/ui/App";
import { TODAY, button, flush, key, mount, named, person, press, reset, root, store } from "./uiHarness";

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
