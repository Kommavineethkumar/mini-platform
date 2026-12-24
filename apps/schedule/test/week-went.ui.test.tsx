// @vitest-environment happy-dom
// "Where the week went" (Labs) from the header's More menu in the Week view, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const written = vi.fn(async (_text: string) => {});
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const menuRow = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Where the week went"));
const lines = () => [...document.querySelectorAll(".went-lines li")].map((l) => l.textContent?.trim());
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const openPanel = async () => {
  await press("More");
  await click(menuRow(), "Where the week went");
};

beforeEach(() => {
  setUp(on(7, 12));
  written.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: written } });
  lab.settings = { labsWeekWent: true };
  lab.shared.rows = [
    row("a", { title: "Planning", start: on(6, 9), end: on(6, 11) }),
    row("b", { title: "Asha alone", host: asha, start: on(6, 13), end: on(6, 16) }),
    row("c", { title: "Not for me", host: asha, attendees: [me], start: on(6, 16), end: on(6, 17) }),
  ];
  lab.mine.rows = [row("p", { title: "Gym", start: on(5, 18), end: on(5, 19) })];
  lab.replies.write([{ op: "set", id: "c~2024-02-06~u1", value: { answer: "no", start: on(6, 16), of: on(6, 16), name: "Rico" } }], "u1");
});
afterEach(tearDown);

it("with the lab off there is no row, and it is only in the Week view", async () => {
  lab.settings = {};
  await start();
  await press("More");
  expect(menuRow()).toBeUndefined();
  await press("More");
  await setLabs({ labsWeekWent: true });
  await press("Day");
  await press("More");
  expect(menuRow()).toBeUndefined();
});

it("says where the hours of the week shown went so far, without what others do or what was declined", async () => {
  await start();
  await openPanel();
  expect(panel()?.textContent).toContain("3 hr in events so far, up to Wednesday");
  expect(lines()).toEqual(["Planning 2 hr", "Gym 1 hr"]);
  expect(panel()?.textContent).not.toMatch(/Asha alone|Not for me/);
  await press("Copy as text");
  const text = written.mock.calls[0]?.[0] ?? "";
  expect(text).toContain("- Planning: 2 hr\n- Gym: 1 hr");
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe("Copied.");
  expect(panel()?.textContent).toContain("The copied text names your Only me events too.");
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("follows the week shown", async () => {
  await start();
  await press("Next week");
  await openPanel();
  expect(panel()?.textContent).toContain("No time planned in events.");
  expect(lines()).toEqual([]);
});

it("says when answers or Only me events could not be read, and when copying is not allowed", async () => {
  lab.repliesError = new Error("locked");
  lab.privateError = new Error("locked");
  written.mockRejectedValue(new Error("denied"));
  Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
  await start();
  await openPanel();
  expect(panel()?.textContent).toContain("Your answers could not be read");
  expect(panel()?.textContent).toContain("Only me events could not be opened");
  await press("Copy as text");
  expect(panel()?.querySelector('[role="status"]')?.textContent).toBe("Mini could not copy it here.");
});

it("closes with Escape back to More, and at once when switched off", async () => {
  await start();
  await openPanel();
  const close = need(button("Copy as text", panel() ?? document), "a button");
  await act(async () => { close.focus(); close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(panel()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  await openPanel();
  await setLabs({});
  expect(panel()).toBeNull();
  await setLabs({ labsWeekWent: true });
  expect(panel()).toBeNull();
});

it("sits beside Repeat a week when both are on", async () => {
  lab.settings = { labsWeekWent: true, labsRepeatWeek: true };
  await start();
  await press("More");
  expect(menuRow()).toBeTruthy();
  expect([...document.querySelectorAll('[role^="menuitem"]')].some((b) => b.textContent?.includes("Repeat a week"))).toBe(true);
});
