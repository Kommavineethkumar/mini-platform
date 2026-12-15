// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { DependencyPicker } from "../src/Blocked";
import type { Task } from "../src/core";
import { MAX_DEPENDENCIES } from "../src/plan";
import { boardApi, type BoardApi } from "../src/portal";

const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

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

it.each([false, true])("keeps the blocker search unless the intended blocker is confirmed: %s", async confirmed => {
  const task: Task = {
    id: "task", title: "Original", boardId: "board", workspaceId: "workspace", projectId: "project",
    column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
    labels: [], fields: {}, createdBy: { id: "person", name: "Teammate" }, via: null,
    createdAt: 1, updatedAt: 1, commentCount: 0,
  };
  const candidate = { ...task, id: "qa", title: "QA check" };
  const reply = { ...task, updatedAt: 2, blockedBy: confirmed ? [{ id: candidate.id, title: candidate.title }] : [] };
  const add = vi.fn<BoardApi["addDependency"]>().mockResolvedValue(reply);
  const api = { addDependency: add, removeDependency: vi.fn<BoardApi["removeDependency"]>() };
  const onChanged = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<DependencyPicker task={task} tasks={[task, candidate]} api={api} canEdit onChanged={onChanged} />, root));
    const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "search box");
    await act(() => { search.value = "QA"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    const pick = must(root.querySelector<HTMLButtonElement>(".dep-opt"), "dependency option");
    await act(async () => { pick.click(); pick.click(); });
    expect(add).toHaveBeenCalledExactlyOnceWith("task", "qa");
    if (confirmed) {
      expect(search.value).toBe("");
      expect(onChanged).toHaveBeenCalledExactlyOnceWith(reply);
    } else {
      expect(root.textContent).toContain("Check the task before trying again.");
      expect(search.value).toBe("QA");
      expect(onChanged).not.toHaveBeenCalled();
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["removed", "retained"] as const)("keeps the latest blocker result when a newer teammate edit has %s it", async outcome => {
  const task: Task = {
    id: "task", title: "Ship the release", boardId: "board", workspaceId: "workspace", projectId: "project",
    column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
    labels: [], fields: {}, createdBy: { id: "person", name: "Teammate" }, via: null,
    createdAt: 1, updatedAt: 1, commentCount: 0, blockedBy: [],
  };
  const candidate = { ...task, id: "qa", title: "QA check" };
  const blocker = { id: "qa", title: "QA check" };
  const neighbour = { id: "qa-neighbour", title: blocker.title };
  const reply = { ...task, updatedAt: 2, blockedBy: [blocker] };
  const latest = { ...task, title: "Teammate’s release update", updatedAt: 3,
    blockedBy: outcome === "removed" ? [neighbour] : [neighbour, blocker] };
  let release: (value: Task) => void = () => {};
  const held = new Promise<Task>(resolve => { release = resolve; });
  const add = vi.fn<BoardApi["addDependency"]>().mockReturnValueOnce(held);
  const api = { addDependency: add, removeDependency: vi.fn<BoardApi["removeDependency"]>() };
  const onChanged = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (current: Task) => act(() => render(<DependencyPicker task={current} tasks={[current, candidate]}
    api={api} canEdit onChanged={onChanged} />, root));
  try {
    await show(task);
    const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "search box");
    await act(() => { search.value = "QA"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => must(root.querySelector<HTMLButtonElement>(".dep-opt"), "dependency option").click());
    expect(add).toHaveBeenCalledExactlyOnceWith(task.id, candidate.id);
    await show(latest);
    await act(async () => { release(reply); await held; });
    expect(onChanged).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(1);
    if (outcome === "removed") {
      expect(search.value).toBe("QA");
      expect(root.textContent).toContain("The latest board does not show this blocker.");
      expect(root.querySelector<HTMLButtonElement>(".dep-opt")?.disabled).toBe(false);
    } else {
      expect(search.value).toBe("");
      expect(root.textContent).not.toContain("The latest board does not show this blocker.");
    }
  } finally {
    release(reply);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["restored exact blocker", "kept only the same-title neighbour"] as const)(
  "distinguishes a confirmed blocker removal from a newer Board update that %s", async outcome => {
    const removed = { id: "first", title: "Release checklist" }, neighbour = { ...removed, id: "second" };
    const task: Task = {
      id: "task", title: "Ship the release", boardId: "board", workspaceId: "workspace", projectId: "project",
      column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
      labels: [], fields: {}, createdBy: { id: "person", name: "Teammate" }, via: null,
      createdAt: 1, updatedAt: 1, commentCount: 0, blocked: true, blockedBy: [removed, neighbour],
    };
    const reply = { ...task, updatedAt: 2, blockedBy: [neighbour] };
    const restored = outcome === "restored exact blocker";
    const current = { ...task, title: "Teammate’s release update", updatedAt: 3, blockedBy: restored ? [removed, neighbour] : [neighbour] };
    let resolve: (value: { task: Task }) => void = () => {};
    const held = new Promise<{ task: Task }>(result => { resolve = result; });
    const request = vi.fn().mockReturnValueOnce(held);
    const api = boardApi({ request }, { account: "account", workspace: "workspace", project: "project" });
    const onChanged = vi.fn();
    const root = document.body.appendChild(document.createElement("div"));
    const show = (row: Task) => act(() => render(<DependencyPicker task={row} tasks={[row]} api={api} canEdit onChanged={onChanged} />, root));
    const removeButtons = () => root.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove blocker Release checklist"]');
    const message = "The removal was confirmed, but the latest board still shows this blocker.";
    try {
      await show(task);
      const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "the search");
      await act(() => { search.value = "Waiting on QA"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      const remove = must(removeButtons()[0], "the first blocker");
      await act(() => { remove.click(); remove.click(); });
      expect(request.mock.calls).toEqual([["DELETE", "/tasks/task/dependencies/first"]]);
      await show(current);
      expect(root.textContent).not.toContain(message);
      await act(async () => { resolve({ task: reply }); await held; });
      expect(removeButtons()).toHaveLength(restored ? 2 : 1);
      expect(search.value).toBe("Waiting on QA");
      if (restored) expect.soft(root.querySelector('[role="status"]')?.textContent).toBe(message);
      else expect(root.textContent).not.toContain(message);
      expect(onChanged).not.toHaveBeenCalled();
      await show({ ...current, updatedAt: 4, blockedBy: [neighbour] });
      expect(root.textContent).not.toContain(message);
      expect(request.mock.calls).toEqual([["DELETE", "/tasks/task/dependencies/first"]]);
      expect(onChanged).not.toHaveBeenCalled();
    } finally {
      resolve({ task: reply });
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each(["target still present", "missing list", "missing task", "exact remaining", "exact empty"] as const)(
  "requires an exact blocker removal acknowledgment (%s)", async outcome => {
    const first = { id: "first", title: "Release checklist" };
    const second = { id: "second", title: "Release checklist" };
    const task: Task = {
      id: "task", title: "Ship the release", boardId: "board", workspaceId: "workspace", projectId: "project",
      column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
      labels: [], fields: {}, createdBy: { id: "person", name: "Teammate" }, via: null,
      createdAt: 1, updatedAt: 1, commentCount: 0, blocked: true, blockedBy: outcome === "exact empty" ? [first] : [first, second],
    };
    const reply = { ...task, updatedAt: 2,
      blockedBy: outcome === "missing list" ? undefined : outcome === "target still present" ? [first]
        : outcome === "exact empty" ? [] : [second],
      blocked: outcome !== "exact empty",
    };
    const request = vi.fn(async () => outcome === "missing task" ? {} : { task: reply });
    const api = boardApi({ request } as Parameters<typeof boardApi>[0], { account: "account", workspace: "workspace", project: "project" });
    const onChanged = vi.fn();
    const root = document.body.appendChild(document.createElement("div"));
    const candidate = { ...task, id: "new", title: "Smoke test" };
    const renderTask = (current: Task) => act(() => render(<DependencyPicker task={current} tasks={[current, candidate]} api={api} canEdit
      onChanged={onChanged} />, root));
    const removeButtons = () => root.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove blocker Release checklist"]');
    try {
      await renderTask(task);
      const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "search box");
      await act(() => { search.value = "Smoke"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      const button = must(removeButtons()[0], "remove button");
      await act(async () => { button.click(); button.click(); });
      await vi.waitFor(() => expect(button.disabled).toBe(false));
      expect(request.mock.calls).toEqual([["DELETE", "/tasks/task/dependencies/first"]]);
      expect(search.value).toBe("Smoke");
      if (outcome === "exact remaining" || outcome === "exact empty") {
        expect(onChanged).toHaveBeenCalledExactlyOnceWith(reply);
        await renderTask(reply);
        expect(removeButtons()).toHaveLength(outcome === "exact empty" ? 0 : 1);
        expect(root.textContent).not.toContain("could not confirm removing this blocker");
      } else {
        expect(onChanged).not.toHaveBeenCalled();
        expect(removeButtons()).toHaveLength(2);
        expect(button.disabled).toBe(false);
        expect(root.textContent).toContain("could not confirm removing this blocker");
      }
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each(["composition starts", "partial input rendered"] as const)(
  "cannot add a teammate blocker from unfinished search text when %s", async moment => {
    const task: Task = {
      id: "task", title: "Prepare launch", boardId: "board", workspaceId: "workspace", projectId: "project",
      column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
      labels: [], fields: {}, createdBy: { id: "peer", name: "Teammate" }, via: null,
      createdAt: 1, updatedAt: 1, commentCount: 0,
    };
    const prior = { ...task, id: "qa", title: "QA check" };
    const exact = { ...task, id: "design", title: "設計レビュー" };
    const confirmed = { ...task, updatedAt: 2, blockedBy: [{ id: exact.id, title: exact.title }] };
    const add = vi.fn<BoardApi["addDependency"]>().mockResolvedValue(confirmed);
    const api = { addDependency: add, removeDependency: vi.fn<BoardApi["removeDependency"]>() };
    const onChanged = vi.fn();
    const root = document.body.appendChild(document.createElement("div"));
    try {
      await act(() => render(<DependencyPicker task={task} tasks={[task, prior, exact]} api={api} canEdit onChanged={onChanged} />, root));
      const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
      const input = (value: string) => {
        search.value = value;
        search.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const results = () => root.querySelector<HTMLButtonElement>(".dep-opt");
      await act(() => input("QA"));
      const old = results()!;
      expect(old.textContent).toContain(prior.title);
      await act(async () => {
        search.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        if (moment === "composition starts") old.click();
        else input("設");
      });
      if (moment === "partial input rendered") await act(async () => results()?.click());
      expect(add).not.toHaveBeenCalled();
      expect(results()).toBeNull();
      expect(root.textContent).not.toContain("No other task matches.");

      await act(() => {
        search.value = "設計レビュー";
        search.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      expect(search.value).toBe("設計レビュー");
      expect(results()?.textContent).toContain(exact.title);
      await act(async () => { const pick = results()!; pick.click(); pick.click(); });
      expect(add).toHaveBeenCalledExactlyOnceWith(task.id, exact.id);
      expect(onChanged).toHaveBeenCalledExactlyOnceWith(confirmed);
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each([true, false])("keeps the last finished blocker search after a teammate fills the last slot (composing: %s)", async composing => {
  const task: Task = {
    id: "task", title: "Prepare launch", boardId: "board", workspaceId: "workspace", projectId: "project",
    column: "todo", order: 0, notes: "", assignee: null, assigneeLabel: null, due: null,
    labels: [], fields: {}, createdBy: { id: "peer", name: "Teammate" }, via: null,
    createdAt: 1, updatedAt: 1, commentCount: 0,
    blockedBy: Array.from({ length: MAX_DEPENDENCIES - 1 }, (_, index) => ({ id: "existing-" + index, title: "Existing blocker" })),
  };
  const qa = { ...task, id: "qa", title: "QA check", blockedBy: [] };
  const design = { ...qa, id: "design", title: "設計レビュー" };
  const temporaryFull = { ...task, updatedAt: 2,
    blockedBy: [...task.blockedBy!, { id: "teammate-extra", title: "Teammate's added blocker" }] };
  const minimumRoom = { ...task, updatedAt: 3 };
  const reply = { ...minimumRoom, updatedAt: 4, blockedBy: [...task.blockedBy!, { id: design.id, title: design.title }] };
  const add = vi.fn<BoardApi["addDependency"]>().mockResolvedValue(reply);
  const api = { addDependency: add, removeDependency: vi.fn<BoardApi["removeDependency"]>() };
  const changed = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (t: Task) => act(() => render(<DependencyPicker task={t} tasks={[t, qa, design]} api={api} canEdit onChanged={changed} />, root));
  const field = () => root.querySelector<HTMLInputElement>('input[type="search"]');
  const result = () => root.querySelector<HTMLButtonElement>(".dep-opt");
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await show(task);
    const previous = must(field());
    await act(() => type(previous, "QA"));
    const oldOption = must(result());
    if (composing) {
      await act(() => {
        previous.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        type(previous, "設");
      });
      expect(result()).toBeNull();
    }
    await show(temporaryFull);
    expect(field()).toBeNull();
    expect(result()).toBeNull();
    await show(minimumRoom);
    const current = must(field());
    expect(current).not.toBe(previous);
    expect(current.value).toBe("QA");
    expect(result()?.textContent).toContain(qa.title);

    await act(() => {
      previous.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type(previous, "discarded text");
      previous.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      oldOption.click();
    });
    expect(current.value).toBe("QA");
    expect(result()?.textContent).toContain(qa.title);
    expect(add).not.toHaveBeenCalled();

    await act(() => type(current, design.title));
    expect(result()?.textContent).toContain(design.title);
    await act(async () => { const picked = must(result()); picked.click(); picked.click(); });
    expect(add).toHaveBeenCalledExactlyOnceWith(task.id, design.id);
    expect(api.removeDependency).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledExactlyOnceWith(reply);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
