// @vitest-environment happy-dom
// A change made without a connection that the team did not take later: all of what was written can be copied, not only its first line.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, press, root, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const copied: string[] = [];
beforeEach(() => {
  setUp(new Date(2024, 1, 6, 8).getTime()); copied.length = 0;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
});
afterEach(tearDown);

it("keeps the notice and gives back the whole text, also of two that were refused one after the other", async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(lab.shared.heard.has("refused")).toBe(true));
  const notes = `Bring the drawings. ${"And the long list of what is still open. ".repeat(12)}`.trim();
  const say = (words: string) => act(async () => { lab.shared.say("refused", { writes: [], words, message: "A change you made offline could not be saved: someone changed it first. It said “Site visit”." }); });
  await say(`Site visit\n${notes}`);
  expect(root.querySelector(".notice")?.textContent).toContain("could not be saved");
  await press("Copy what you wrote");
  expect(copied).toEqual([`Site visit\n${notes}`]);
  await say("Lunch");
  await press("Copy what you wrote");
  expect(copied[1]).toBe(`Site visit\n${notes}\n\nLunch`);
  await click(root.querySelector<HTMLElement>('.notice [aria-label="Dismiss"]') ?? button("Dismiss"), "dismiss");
  expect(root.querySelector(".notice")).toBeNull();
});
