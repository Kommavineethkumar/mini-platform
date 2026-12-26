// @vitest-environment happy-dom
// Mini's launcher opens Capital at one row: `{ backlogId }` or `{ taskId }` shows its section with that row in focus.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ view: { params: {} as unknown }, hours: [] as object[], handlers: {} as Record<string, (arg?: unknown) => void> }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    view: mocks.view,
    on: (name: string, cb: (arg?: unknown) => void) => { mocks.handlers[name] = cb; return () => {}; },
    ui: { setTitle: () => {} },
    call: async (name: string) => name.includes("backlog") ? { backlog: [
      { id: "b1", title: "Ship the deck", minutes: 30, energy: "Low", category: "Learning", status: "open" },
      { id: "b2", title: "Read the paper", minutes: 15, energy: "High", category: "Learning", status: "open" },
    ] } : name.includes("task") ? { tasks: [{ id: "t1", title: "Draft the plan", status: "queued" }, { id: "t2", title: "Sum it up", status: "completed" }] } : { hours: mocks.hours },
  },
}));
import { App } from "../src/App";

const host = document.body.appendChild(document.createElement("div"));
const mount = async () => { await act(async () => { render(<App />, host); }); await settle(); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const section = () => host.querySelector('nav [aria-current="page"]')?.textContent;
const inFocus = () => document.activeElement?.querySelector("strong")?.textContent;
const hand = async (args: unknown) => { await act(async () => { mocks.handlers.command?.({ name: "view.params", args }); }); await settle(); };

beforeEach(() => { mocks.view.params = {}; mocks.hours = []; });
afterEach(() => { render(null, host); });

it("opens at a backlog item, which has the focus", async () => {
  mocks.view.params = { backlogId: "b1" };
  await mount();
  expect(section()).toBe("Backlog");
  expect(inFocus()).toBe("Ship the deck");
});

it("goes to a task in the agent queue while it is open, a finished one too", async () => {
  await mount();
  await hand({ taskId: "t2" });
  expect(section()).toBe("Agent queue");
  expect(inFocus()).toBe("Sum it up");
});

it("drops a search that would hide the item, and leaves what is typed in the form", async () => {
  mocks.view.params = { backlogId: "b1" };
  await mount();
  const type = (el: HTMLInputElement | null, value: string) => act(async () => { if (!el) throw new Error("Expected a field"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await type(host.querySelector('input[type="search"]'), "deck");
  await type(host.querySelector("form input"), "Half written");
  expect(host.querySelectorAll("article")).toHaveLength(1);
  await hand({ backlogId: "b2" });
  expect(inFocus()).toBe("Read the paper");
  expect(host.querySelector<HTMLInputElement>("form input")?.value).toBe("Half written");
});

it("does not take the focus again when the person comes back to the section", async () => {
  mocks.view.params = { backlogId: "b1" };
  await mount();
  const go = (label: string) => act(async () => { const b = [...host.querySelectorAll<HTMLButtonElement>("nav button")].find((x) => x.textContent === label); b?.focus(); b?.click(); });
  await go("Today");
  await go("Backlog");
  expect(document.activeElement?.textContent).toBe("Backlog");
});

it("shows today for a goal that plans the day, whatever section is open", async () => {
  mocks.view.params = { backlogId: "b1" };
  await mount();
  await hand({ startWith: "day" });
  expect(section()).toBe("Today");
});
it("goes from a widget to the hour it names, or to its section, wherever Capital was left", async () => {
  const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  mocks.hours = ["09:00", "11:00"].map((startTime, i) => ({ id: `h${i}`, date, startTime, intention: `Hour ${i}`, category: "Learning", workMode: "human", status: "planned" }));
  await mount();
  await hand({ section: "7-day patterns" });
  expect(section()).toBe("7-day patterns");
  await hand({ hourId: "h1" });
  expect(section()).toBe("Today");
  expect(inFocus()).toContain("Hour 1");
  await hand({ section: "nowhere" });
  expect(section()).toBe("Today");
});
