// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import worker from "../src/worker";
import { fakeHost } from "./fake-ctx";
import { maybe, mount, person, press, reset, says, store } from "./uiHarness";

afterEach(reset);
const ROW = /^Let the Agent look people up/;

it("turns looking people up off and on under More, and says how it stands", async () => {
  const h = fakeHost(worker), asha = person("Asha Rao");
  h.store.set(`p/${asha.id}`, asha);
  store.worker = (action, input) => h.run(action as "people.list.v1", input as never);
  await mount(App, [asha]);
  await press("More");
  expect(maybe(ROW)?.textContent).toContain("On, only when you ask it in a chat");
  expect(maybe(ROW)?.getAttribute("aria-current")).toBe("true");
  await press(ROW);
  expect(says()).toContain("The Agent no longer looks people up");
  expect(h.store.get("agent")).toEqual({ lookup: false });
  await press("More");
  expect(maybe(ROW)?.textContent).toMatch(/, Off$/);
  expect(maybe(ROW)?.getAttribute("aria-current")).toBeNull();
  await press(ROW);
  expect(h.store.has("agent")).toBe(false);
});

it("is not there while it cannot be read", async () => {
  await mount(App, [person("Asha Rao")]);
  await press("More");
  expect(maybe(ROW)).toBeUndefined();
});
