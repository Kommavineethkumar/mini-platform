// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { DependencyPicker } from "../src/Blocked";
import type { Task } from "../src/core";
import type { BoardApi } from "../src/portal";

it("keeps a teammate's newer task when an older blocker change is confirmed late", async () => {
  const blockedBy = [{ id: "first", title: "First blocker" }, { id: "second", title: "Second blocker" }];
  const task: Task = {
    id: "task", title: "Original", boardId: "board", workspaceId: "workspace", projectId: "project",
    column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
    labels: [], fields: {}, createdBy: { id: "person", name: "Teammate" }, via: null,
    createdAt: 1, updatedAt: 1, commentCount: 0, blocked: true, blockedBy,
  };
  const oldReply: Task = { ...task, updatedAt: 2, blockedBy: blockedBy.slice(1) };
  const latest = { ...oldReply, title: "Teammate's edit", updatedAt: 3 };
  const confirmed = { ...latest, updatedAt: 4, blocked: false, blockedBy: [] };
  let finish: (value: Task) => void = () => { throw new Error("Fixture request not started"); };
  const held = new Promise<Task>(resolve => { finish = resolve; });
  const remove = vi.fn<BoardApi["removeDependency"]>().mockReturnValueOnce(held).mockResolvedValueOnce(confirmed);
  const api = { removeDependency: remove, addDependency: vi.fn<BoardApi["addDependency"]>() };
  const onChanged = vi.fn();
  const root = document.createElement("div");
  document.body.append(root);
  const show = (item: Task) => act(() => render(
    <DependencyPicker task={item} tasks={[item]} api={api} canEdit onChanged={onChanged} />, root,
  ));
  const removeBlocker = (title: string) => {
    const button = root.querySelector<HTMLButtonElement>(`button[aria-label="Remove blocker ${title}"]`);
    if (!button) throw new Error(`Missing blocker: ${title}`);
    return act(() => button.click());
  };
  try {
    await show(task);
    await removeBlocker("First blocker");
    expect(remove).toHaveBeenCalledExactlyOnceWith("task", "first");
    await show(latest);
    await act(async () => finish(oldReply));
    expect(onChanged).not.toHaveBeenCalled();
    await removeBlocker("Second blocker");
    expect(remove).toHaveBeenNthCalledWith(2, "task", "second");
    expect(onChanged).toHaveBeenCalledExactlyOnceWith(confirmed);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
