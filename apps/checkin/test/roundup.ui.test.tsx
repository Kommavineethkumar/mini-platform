// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, cap, click, local, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsRoundUp: true }, asha = { id: "u1", name: "Asha" }, sam = { id: "u2", name: "Sam" };
const list = [
  post("3", local(2026, 12, 9), body("- Demo", "- Release", ""), asha, "at_risk"), post("2", local(2026, 12, 8), body("- Demo", "", "- Keys"), sam),
  post("free", local(2026, 12, 7), "Out on Friday <b>x</b>", sam), post("1", local(2026, 12, 2), body("- Last week's thing", "", ""), sam),
];
const dialog = () => root.querySelector('[role="dialog"]') ?? document.querySelector('[role="dialog"]');
const inDialog = async (name: string) => { await act(async () => { must([...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === name), name).click(); }); await settle(); };
const text = () => dialog()?.textContent ?? "";
const write = vi.fn(async (_text: string) => {});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: local(2026, 12, 10, 16) });
  Object.assign(state, { context: SHARED, updates: list });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  write.mockReset();
});
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: no trace of it, and on it reads nothing more", async () => {
  await mount(App);
  expect(button("Round-up")).toBeUndefined();
  const calls = [cap.mock.calls.length, request.mock.calls.length];
  await reset();
  Object.assign(state, { context: SHARED, updates: list });
  await mount(App, ON);
  await click("Round-up");
  expect([cap.mock.calls.length, request.mock.calls.length]).toEqual(calls);
});

it("gathers the week by person, by section, and last week, and posts nothing", async () => {
  await mount(App, ON);
  await click("Round-up");
  expect(text()).toContain("2 check-ins and 1 other update, from 2 people. 2 completed, 1 up next, 1 blocker.");
  expect([...(dialog()?.querySelectorAll("h3") ?? [])].map(h => h.textContent)).toEqual(["Asha", "Sam", "Other updates"]);
  expect(text()).toContain("Out on Friday <b>x</b>");
  expect(text()).not.toContain("Last week's thing");
  await inDialog("By section");
  expect([...(dialog()?.querySelectorAll("h3") ?? [])].map(h => h.textContent)).toEqual(["Health", "Completed", "Up next", "Blockers", "Other updates"]);
  expect(text()).toContain("Demo (Asha, Sam)");
  await inDialog("Last week");
  expect(text()).toContain("Last week's thing");
  expect(text()).not.toContain("By section");
  await inDialog("Made from 1 post");
  expect(request.mock.calls.filter(c => c[1] === "POST" && !String(c[2]).endsWith("/seen"))).toEqual([]);
});

it("copies as text and as Markdown, and says when it could not", async () => {
  await mount(App, ON);
  await click("Round-up");
  await inDialog("Copy as text");
  expect(write.mock.calls[0]?.[0]).toMatch(/^Weekly round-up, /);
  expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Copied as text.");
  await inDialog("Copy as Markdown");
  expect(write.mock.calls[1]?.[0]).toContain("## Asha\n\nAt risk");
  write.mockRejectedValueOnce(new Error("no"));
  await inDialog("Copy as text");
  expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Could not copy the round-up.");
});

it("opens from the keyboard, keeps / for the page behind it, closes with Escape and gives focus back", async () => {
  await mount(App, ON);
  const opener = must(button("Round-up"), "Round-up");
  opener.focus();
  await click("Round-up");
  const inside = must(document.activeElement, "focus");
  expect(dialog()?.contains(inside)).toBe(true);
  await act(() => { inside.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  await act(() => { inside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it("goes at once when turned off or in another project", async () => {
  await mount(App, ON);
  await click("Round-up");
  await send("settings", {});
  expect(dialog()).toBeNull();
  expect(button("Round-up")).toBeUndefined();
  await send("settings", ON);
  expect(dialog()).toBeNull();
  await click("Round-up");
  await send("context", { ...SHARED, project: "p2" });
  expect(dialog()).toBeNull();
});

it("starts on last week when this week has none, and stays away when neither has any", async () => {
  state.updates = [list[3]];
  await mount(App, ON);
  await click("Round-up");
  expect(text()).toContain("Last week's thing");
  await inDialog("This week");
  expect(text()).toContain("No check-ins this week yet.");
  expect(text()).not.toContain("Copy as text");
  await reset();
  saveLocal([post("old", local(2026, 11, 2), body("- Old", "", ""))]);
  await mount(App, ON);
  expect(button("Round-up")).toBeUndefined();
  await reset();
  Object.assign(state, { context: SHARED, updates: "broken" });
  await mount(App, ON);
  expect(button("Round-up")).toBeUndefined();
});

it("works in a personal list, with no names", async () => {
  await reset();
  saveLocal([post("1", local(2026, 12, 9), body("- Mine", "", ""))]);
  await mount(App, ON);
  await click("Round-up");
  expect(text()).toContain("1 check-in. 1 completed, 0 up next, 0 blockers.");
  expect(text()).not.toContain("You");
});
