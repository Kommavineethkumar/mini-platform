// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalApi } from "../src/personal";
import { TaskSheet } from "../src/TaskSheet";
import type { Task } from "../src/core";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  context: { workspace: "local:fixture" }, ui: {}, on: () => () => {},
  call: async () => ({}),
} }));

const root = document.createElement("div");
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")]
  .find(b => b.textContent?.trim() === label);
afterEach(() => { render(null, root); root.remove(); });

it.each(["success", "refusal"])("locks Task Sheet Save and Cancel until storage reports %s", async outcome => {
  const store = new Map<string, unknown>();
  const api = personalApi({
    get: async <T,>(key: string) => structuredClone(store.get(key)) as T | undefined,
    set: async (key, value) => { store.set(key, structuredClone(value)); },
  }, { workspace: "local:fixture" });
  const data = await api.board();
  const task = data.tasks[0]!;
  const closed = vi.fn();
  const saved = vi.fn();
  let finish!: () => void;
  const update = vi.fn<typeof api.updateTask>((id, patch) => new Promise<Task>((resolve, reject) => {
    finish = () => {
      if (outcome === "success") void api.updateTask(id, patch).then(resolve, reject);
      else reject(new Error("Fixture refused the task edit"));
    };
  }));
  document.body.append(root);
  await act(async () => {
    render(<TaskSheet task={task} data={data} api={{ ...api, updateTask: update }} today="2026-12-08" meId="me" agents={[]}
      onClose={closed} onSaved={saved} onCommented={() => {}} onDeleted={() => {}} />, root);
  });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!;
  await act(() => { input.value = "Exactly this reviewed title"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { const save = button("Save")!; save.click(); save.click(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(task.id, { title: "Exactly this reviewed title" });
  expect(button("Cancel")?.disabled).toBe(true);
  await act(() => {
    button("Cancel")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(button("Discard")).toBeUndefined();
  expect(closed).not.toHaveBeenCalled();
  await act(async () => finish());
  if (outcome === "success") {
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: task.id, title: "Exactly this reviewed title" }));
    const current = (await api.board()).tasks.find(t => t.id === task.id);
    expect(current?.title).toBe("Exactly this reviewed title");
  } else {
    await vi.waitFor(() => expect(document.querySelector(".mini-sheet")?.textContent).toContain("Fixture refused the task edit"));
    expect(saved).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(input.value).toBe("Exactly this reviewed title");
    expect(button("Save")?.disabled).toBe(false);
  }
});
