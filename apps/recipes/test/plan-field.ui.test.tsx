// @vitest-environment happy-dom
// The Task and Event fields: chosen from a list, shown by name, and plain text with a hint where the list can't be read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { InputType, Recipe } from "../src/core";
import { InputsForm } from "../src/ui/Detail";
import { ONLY_ME } from "../src/ui/PlanField";

let root: HTMLElement;
let answers: Record<string, (input: Record<string, string>) => unknown> = {};
const change = vi.fn();
beforeEach(() => {
  change.mockClear();
  vi.spyOn(mini, "call").mockImplementation((async (a: string, i: Record<string, string>) => { const f = answers[a]; if (!f) throw new Error(`No ${a}`); return f(i); }) as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (type: InputType, value = "", names?: Record<string, string>) => {
  const recipe = { inputs: [{ name: "it", label: "It", type, required: true }] } as unknown as Recipe;
  await act(() => render(<InputsForm recipe={recipe} values={{ it: value }} onChange={change} names={names} />, root));
  await settle();
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".tf-row")];
const open = async () => { await act(() => { root.querySelector<HTMLButtonElement>(".mini-listbox")?.click(); }); await settle(); };
const TASKS = { "teamboard.tasks.list.v1": () => ({ tasks: [{ id: "tsk_1", title: "Old", column: "To do", updatedAt: 1 }, { id: "tsk_2", title: "New", column: "Doing", updatedAt: 2 }] }) };

it("lists the Board's tasks, the last changed first, finds one by its words, and keeps its id", async () => {
  answers = TASKS;
  await show("task");
  expect(root.textContent).toContain("Choose a task");
  await open();
  expect(rows().map((r) => r.textContent)).toEqual(["NewDoing", "OldTo do"]);
  const search = document.querySelector<HTMLInputElement>("[aria-label='Search tasks']");
  if (!search) throw new Error("no search");
  await act(() => { search.value = "old"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rows()).toHaveLength(1);
  await act(() => rows()[0]?.click());
  expect(change).toHaveBeenCalledWith({ it: "tsk_1" });
  await show("task", "tsk_1");
  expect(root.querySelector(".mini-listbox")?.textContent).toBe("Old");
});
it("names one that is not in the list, and one that is gone, never by its id", async () => {
  answers = { ...TASKS, "teamboard.task.get.v1": ({ id }) => { if (id !== "tsk_7") throw new Error("gone"); return { title: "Far down" }; } };
  await show("task", "tsk_7");
  expect(root.querySelector(".mini-listbox")?.textContent).toBe("Far down");
  await show("task", "tsk_8");
  expect(root.querySelector(".mini-listbox")?.textContent).toBe("A task that is not here any more");
});
it("lists what is coming and then last week, one time of a series by its day, and says what it can't list", async () => {
  answers = { "schedule.events.list.v1": ({ to, from }) => (from && to && new Date(to).getTime() - new Date(from).getTime() > 10 * 86_400_000
    ? { events: [{ id: "w", title: "Weekly", day: "2026-12-28", start: "2026-12-28T09:00", repeats: "weekly" }, { title: "A private event", busy: true, day: "2026-12-28", start: "2026-12-28T10:00" }] }
    : { events: [{ id: "p", title: "Mine", day: "2026-12-20", start: "2026-12-20T09:00", private: true }] }) };
  await show("event");
  await open();
  expect(rows().map((r) => r.querySelector(".tf-t")?.textContent)).toEqual(["Weekly", "Mine"]);
  expect(document.querySelector(".tf-pop")?.textContent).toContain(ONLY_ME);
  await act(() => rows()[0]?.click());
  expect(change).toHaveBeenLastCalledWith({ it: "w@2026-12-28" });
  await open();
  await act(() => rows()[1]?.click());
  expect(change).toHaveBeenLastCalledWith({ it: "me:p" });
});
it("without the app it is a text field that says where else to go, but one handed over keeps its name", async () => {
  answers = {};
  await show("event");
  expect(root.querySelector("input")).not.toBeNull();
  expect(root.textContent).toContain("Open the event in Schedule");
  await act(() => render(null, root));
  await show("event", "e1", { e1: "Design review" });
  expect(root.querySelector(".mini-listbox")?.textContent).toBe("Design review");
});
it("writes a day to choose with a capital, and says optional once", async () => {
  const recipe = { inputs: [{ name: "day", label: "Activity from", type: "choice", options: ["yesterday", "today"], required: true }, { name: "focus", label: "Focus", type: "text", placeholder: "Optional" }] } as unknown as Recipe;
  await act(() => render(<InputsForm recipe={recipe} values={{ day: "yesterday" }} onChange={change} />, root));
  expect(root.querySelector("select")?.selectedOptions[0]?.textContent ?? root.textContent).toContain("Yesterday");
  expect(root.textContent).toContain("Focus (optional)");
  expect(root.querySelector("input")?.placeholder).toBe("");
});
