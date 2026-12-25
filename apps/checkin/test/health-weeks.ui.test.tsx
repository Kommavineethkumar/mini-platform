// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, cap, click, local, LOCAL, mount, must, post, reset, root, saveLocal, send, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsHealthWeeks: true }, NOW = local(2026, 12, 16);
const you = { name: "You" };
const list = [
  post("4", local(2026, 12, 15), body("- Fourth", "", ""), you, "at_risk"), post("3", local(2026, 12, 14), body("- Third", "", ""), you, "on_track"),
  post("2", local(2026, 12, 8), body("- Second", "", "- Keys"), you, "on_track"), post("1", local(2026, 11, 24), body("- First", "", ""), you, "off_track"),
];
const weeks = () => [...root.querySelectorAll<HTMLButtonElement>(".week")];
const week = (i: number) => must(weeks()[i], `week ${i}`);
const entries = () => [...root.querySelectorAll(".entry")].map(e => /First|Second|Third|Fourth/.exec(e.textContent ?? "")?.[0]);
const press = (key: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const search = async (text: string) => { await act(() => { const el = must(root.querySelector<HTMLInputElement>('input[placeholder="Search check-ins"]'), "search"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); saveLocal(list); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: no trace of it, and on it reads nothing more", async () => {
  await mount(App);
  expect(root.querySelector(".lab-card, .week")).toBeNull();
  const calls = cap.mock.calls.length;
  await reset();
  saveLocal(list);
  await mount(App, ON);
  expect(weeks()).toHaveLength(8);
  expect(cap.mock.calls.length).toBe(calls);
});

it("draws each week with a word, a mark and a full label, and says it in one sentence", async () => {
  await mount(App, ON);
  expect(root.querySelector(".lab-card")?.textContent).toContain("At risk this week, after a week on track.");
  expect(weeks().map(w => w.querySelector(".week-word")?.textContent)).toEqual(["None", "None", "None", "None", "Off track", "None", "On track", "At risk"]);
  expect(week(7).getAttribute("aria-label")).toBe("This week: At risk, by the last of 2 check-ins, which differed");
  expect(week(7).querySelector(".week-differed")).not.toBeNull();
  expect(root.textContent).toContain("A week goes by its last check-in. A dot marks a week where they differed.");
  expect(week(5).getAttribute("aria-disabled")).toBe("true");
  expect(week(6).querySelector("svg")).not.toBeNull();
});

it("filters the feed to a week and back, with a search inside it", async () => {
  await mount(App, ON);
  await act(() => week(7).click());
  expect(entries()).toEqual(["Fourth", "Third"]);
  expect(week(7).getAttribute("aria-pressed")).toBe("true");
  expect(root.querySelector('.weeks-picked [role="status"]')?.textContent).toBe("Showing this week only.");
  await search("second");
  expect(root.textContent).toContain("Nothing in this week mentions “second”.");
  await search("");
  await click("Show all weeks");
  expect(entries()).toHaveLength(4);
  expect(document.activeElement).toBe(week(7));
  await act(() => week(6).click());
  expect(entries()).toEqual(["Second"]);
  await act(() => week(6).click());
  expect(entries()).toHaveLength(4);
  await act(() => week(5).click());
  expect(entries()).toHaveLength(4);
});

it("works from the keyboard: one tab stop, arrows, Home, End, and Escape to go back", async () => {
  await mount(App, ON);
  expect(weeks().map(w => w.tabIndex)).toEqual([-1, -1, -1, -1, -1, -1, -1, 0]);
  await act(() => week(7).focus());
  await press("ArrowRight");
  expect(document.activeElement).toBe(week(7));
  await press("ArrowLeft");
  expect(document.activeElement).toBe(week(6));
  expect(week(6).tabIndex).toBe(0);
  await act(() => (document.activeElement as HTMLButtonElement).click());
  expect(entries()).toEqual(["Second"]);
  await press("Home");
  expect(document.activeElement).toBe(week(0));
  await press("End");
  expect(document.activeElement).toBe(week(7));
  await press("Escape");
  expect(entries()).toHaveLength(4);
  expect(document.activeElement).toBe(week(6));
});

it("lets go of the week when it is turned off, when a check-in is posted, and in another project", async () => {
  await mount(App, ON);
  await act(() => week(6).click());
  await send("settings", {});
  expect(root.querySelector(".lab-card")).toBeNull();
  expect(entries()).toHaveLength(4);
  await send("settings", ON);
  expect(entries()).toHaveLength(4);
  await act(() => week(6).click());
  await type("Completed", "Sorted the shelf");
  await click("Post check-in");
  expect(root.querySelectorAll(".entry")).toHaveLength(5);
  await act(() => week(6).click());
  Object.assign(state, { context: SHARED, updates: list });
  await send("context", SHARED);
  expect(root.querySelector(".weeks-picked")).toBeNull();
  expect(entries()).toHaveLength(4);
  state.context = LOCAL;
});

it("goes to a blocker's check-in outside the picked week", async () => {
  await mount(App, { ...ON, labsBlockersStay: true });
  saveLocal([post("5", local(2026, 12, 16, 9), "Free text", you, "at_risk"), ...list.slice(2)]);
  await send("portal.invalidate", {});
  await act(() => week(7).click());
  expect(root.querySelectorAll(".entry")).toHaveLength(1);
  await act(() => must(root.querySelector<HTMLButtonElement>(".standing-row"), "blocker").click());
  expect(root.querySelector(".entry-marked")?.textContent).toContain("Second");
  expect(button("Show all weeks")).toBeUndefined();
});

it("moves on when a new week begins", async () => {
  await mount(App, ON);
  await act(() => week(7).click());
  vi.setSystemTime(local(2026, 12, 21, 9));
  await send("visibility", true);
  expect(week(6).getAttribute("aria-pressed")).toBe("true");
  expect(root.querySelector(".lab-card")?.textContent).toContain("No check-in yet this week.");
});

it("stays away with one week of check-ins, none, or a list that cannot be read", async () => {
  for (const set of [() => saveLocal(list.slice(0, 2)), () => saveLocal([]), () => Object.assign(state, { context: SHARED, updates: "broken" })]) {
    await reset();
    set();
    await mount(App, ON);
    expect(root.querySelector(".lab-card")).toBeNull();
  }
});
