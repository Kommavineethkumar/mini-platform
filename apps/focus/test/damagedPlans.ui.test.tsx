// @vitest-environment happy-dom
// The goal for the week, today's plan and the pages kept for a day: what this Focus cannot read of them is still the person's.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { packPlan } from "../src/blockPlan";
import { packKept } from "../src/waitingSites";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const GOAL = "focus.weekGoal", PLAN = "focus.blockPlan";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const press = async (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim().startsWith(text) && !x.closest("[hidden]")); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const write = (sel: string, text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>(sel); if (!i) throw new Error(sel); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const HOURS = ".goal-form .mini-num input", INTENT = "label.intention input";

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 3, 10).getTime() }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("a goal that cannot be read is not written over, and the person is told", async () => {
  const newer = { v: 2, week: { hours: 12 } };
  host.state.settings = { labsFocusGoal: true };
  host.store().set(GOAL, newer);
  await mount();
  await press("Set a goal for the week"); await write(HOURS, "8"); await press("Save goal");
  expect(host.store().get(GOAL)).toEqual(newer);
  expect(root.querySelector(".week-goal")?.textContent).toContain("could not be read, so nothing was changed");
});

it("a thing of the goal that cannot be read stays when the hours change", async () => {
  const odd = { key: "project:mini", title: "Mini", minutes: 60 };
  host.state.settings = { labsFocusGoal: true };
  host.store().set(GOAL, { minutes: 480, things: [odd, { key: "title:spec", title: "Spec", minutes: 120 }] });
  await mount();
  await press("Your goal is 8 h"); await press("Edit goal"); await write(HOURS, "9"); await press("Save goal");
  expect(host.store().get(GOAL)).toEqual({ minutes: 540, things: [{ key: "title:spec", title: "Spec", minutes: 120 }, odd] });
});

it("today's plan: a block that cannot be read stays among the others", async () => {
  host.state.settings = { labsBlockPlan: true };
  const odd = { id: "n", title: "Long one", minutes: 240 };
  host.store().set(PLAN, { day: "2026-06-03", blocks: [{ id: "a", title: "Spec", minutes: 25 }, odd, { id: "b", title: "Mail", minutes: 25 }] });
  await mount();
  await write(INTENT, "Budget"); await press("Add to plan");
  expect((host.store().get(PLAN) as { blocks: { title: string }[] }).blocks.map((b) => b.title)).toEqual(["Spec", "Mail", "Budget", "Long one"]);
});

it("today's plan that cannot be read is not written over, and tomorrow it is in nobody's way", async () => {
  host.state.settings = { labsBlockPlan: true };
  const newer = { v: 2, days: { "2026-06-03": [{ id: "n", title: "Long one" }] } };
  host.store().set(PLAN, newer);
  await mount();
  await press("Plan a few blocks"); await write(INTENT, "Other"); await press("Add to plan");
  expect(host.store().get(PLAN)).toEqual(newer);
  expect(root.textContent).toContain("could not be read, so nothing was changed");
  expect(packPlan({ day: "2026-06-04", blocks: [] }, newer, "2026-06-04")).toBeUndefined();
});

it("a plan of yesterday still makes room for today's", async () => {
  host.state.settings = { labsBlockPlan: true };
  host.store().set(PLAN, { day: "2026-06-02", blocks: [{ id: "a", title: "Spec", minutes: 25 }, { id: "n", minutes: 240 }] });
  await mount();
  expect(host.store().get(PLAN)).toBeUndefined();
});

it("kept pages: one that cannot be read stays for its day, and no longer", () => {
  const now = Date.now(), page = { id: "a", url: "https://a.example/", title: "A", at: now }, odd = { id: "b", tabs: ["https://b.example/"], at: now - 1000 };
  expect(packKept([page], [odd, { ...odd, at: now - 90_000_000 }, null, "x"], now)).toEqual([odd, page]);
  expect(packKept([], [odd], now)).toEqual([odd]);
  expect(packKept([], [page], now)).toBeUndefined();
});
