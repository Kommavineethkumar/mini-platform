// @vitest-environment happy-dom
// The field that finds a blocker keeps the keyboard, so a screen reader is told what it finds in a region that is there from the start.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { DependencyPicker } from "../src/Blocked";
import type { Column, Task } from "../src/core";

vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: vi.fn(), toastError: vi.fn() } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => render(null, root));
const task = (id: string, title: string): Task => ({
  id, title, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0,
});

it("tells how many tasks a search for a blocker finds, and that it finds none", async () => {
  const mine = task("a", "Print the signs"), tasks = [mine, task("b", "Order the paper"), task("c", "Order the ink")];
  const api = { addDependency: vi.fn(), removeDependency: vi.fn() }, columns: Column[] = [{ id: "todo", name: "To do" }];
  await act(async () => render(<DependencyPicker task={mine} tasks={tasks} api={api} canEdit onChanged={() => {}} confirmedColumns={columns} />, root));
  const field = root.querySelector<HTMLInputElement>('[aria-label="Find a task that blocks this one"]'), told = root.querySelector('.dep-add [role="status"]');
  if (!field) throw new Error("no field");
  const type = (v: string) => act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(told?.textContent).toBe("");
  await type("order"); expect(told?.textContent).toBe("2 tasks to choose from");
  await type("boats"); expect(told?.textContent).toBe("No other task matches");
});
