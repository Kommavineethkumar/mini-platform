// @vitest-environment happy-dom
// Team board timeline at 700px (tint light): the Today tag sat over its own week's label, which read "De" under it, and
// the sideways-scrolling schedule gave no sign of the days past its right edge.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Task } from "../src/core";
import { TimelineView, weeksClearOfToday } from "../src/TimelineView";
import { MAX_TIMELINE_DAYS } from "../src/plan";

describe("timeline header", () => {
  const weeks = [{ offset: 0, label: "Nov 30" }, { offset: 7, label: "Dec 7" }, { offset: 14, label: "Dec 14" }];
  it("drops the week label the Today tag would cover, keeping the others", () => {
    expect(weeksClearOfToday(weeks, 9).map((w) => w.label)).toEqual(["Nov 30", "Dec 14"]);
    expect(weeksClearOfToday(weeks, 6).map((w) => w.label)).toEqual(["Nov 30", "Dec 14"]);
    expect(weeksClearOfToday(weeks, 11).map((w) => w.label)).toEqual(["Nov 30", "Dec 7", "Dec 14"]);
  });
  it("keeps every label when today is outside the range", () => {
    expect(weeksClearOfToday(weeks, -1)).toHaveLength(3);
  });
  it("fades the edge of the schedule that hides more days", () => {
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).toMatch(/\.tl-scroll\[data-more-end\] \{[^}]*mask-image/);
    const src = readFileSync("src/TimelineView.tsx", "utf8");
    expect(src).toContain('toggleAttribute("data-more-end"');
  });
});

it("does not draw Today on a past date when an older teammate task caps the grid", async () => {
  const today = "2026-12-09";
  const task: Task = {
    id: "team-release", title: "Teammate release task", due: "2025-12-08", boardId: "fixture",
    workspaceId: "fixture", projectId: "project", column: "todo", notes: "", order: 0,
    assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "teammate", name: "Teammate" },
    via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  };
  const onOpen = vi.fn(), onOpenMilestone = vi.fn(), onReschedule = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (current: Task, narrow = false) => act(() => render(h(TimelineView, {
    today, narrow, tasks: [current], selected: null, milestones: [], columns: [{ id: "todo", name: "To Do" }],
    onOpen, onOpenMilestone, onReschedule,
  }), root));
  try {
    await show(task);
    const grid = root.querySelector<HTMLElement>(".tl-grid");
    expect(grid?.style.getPropertyValue("--days")).toBe(String(MAX_TIMELINE_DAYS));
    expect(root.querySelector('[data-task="team-release"]')?.textContent).toBe(task.title);
    expect.soft(root.querySelector(".tl-today-tag")).toBeNull();
    expect.soft(root.querySelector(".tl-today")).toBeNull();
    expect.soft(root.textContent).toContain("Today is outside the displayed dates.");
    expect(root.querySelectorAll(".tl-wk")).toHaveLength(MAX_TIMELINE_DAYS / 7);

    await show(task, true);
    expect(root.querySelector(".tl-grid")).toBeNull();
    expect(root.querySelector('[data-agenda-task="team-release"]')).not.toBeNull();
    expect(root.textContent).not.toContain("Today is outside the displayed dates.");

    await show({ ...task, due: today, updatedAt: 2 });
    expect(root.querySelector(".tl-today-tag")?.textContent).toBe("Today");
    expect(root.querySelector(".tl-today")).not.toBeNull();
    expect(root.textContent).not.toContain("Today is outside the displayed dates.");
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenMilestone).not.toHaveBeenCalled();
    expect(onReschedule).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("never moves another task when a second pointer releases during a timeline drag", async () => {
  const today = "2026-12-09";
  const task = (id: string, due: string): Task => ({
    id, title: id, due, boardId: "fixture", workspaceId: "fixture", projectId: null, column: "todo", notes: "",
    order: 0, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "fixture", name: "Fixture" },
    via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  });
  const first = task("first", today), second = task("second", "2026-12-10");
  const onReschedule = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const fire = (target: Element, type: string, pointerId: number, clientX: number) => {
    target.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX, bubbles: true }));
  };
  try {
    await act(() => render(h(TimelineView, { today, tasks: [first, second], selected: null, narrow: false,
      milestones: [], columns: [{ id: "todo", name: "To Do" }], onReschedule, onOpen() {}, onOpenMilestone() {} }), root));
    const left = root.querySelector('[data-task="first"]');
    const right = root.querySelector('[data-task="second"]');
    if (!left?.parentElement || !right) throw new Error("Expected both timeline tasks");
    const units = Number((root.querySelector(".tl-grid") as HTMLElement).style.getPropertyValue("--days"));
    left.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, units * 20, 100);
    await act(() => fire(left, "pointerdown", 11, 0));
    await act(() => fire(left, "pointermove", 11, 20));
    expect(left.classList.contains("dragging")).toBe(true);
    await act(() => fire(right, "pointerup", 12, 20));
    expect(onReschedule).not.toHaveBeenCalled();
    await act(() => {
      fire(left, "pointerup", 11, 20);
      fire(left, "pointerup", 11, 20);
    });
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith(first, "2026-12-10");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("discards a timeline drag after losing its owning pointer capture", async () => {
  const today = "2026-12-09";
  const task: Task = {
    id: "first", title: "First", due: today, boardId: "fixture", workspaceId: "fixture", projectId: null,
    column: "todo", notes: "", order: 0, assignee: null, assigneeLabel: null, labels: [], fields: {},
    createdBy: { id: "fixture", name: "Fixture" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  };
  const onReschedule = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(h(TimelineView, { today, tasks: [task], selected: null, narrow: false,
      milestones: [], columns: [{ id: "todo", name: "To Do" }], onReschedule, onOpen() {}, onOpenMilestone() {} }), root));
    const pill = root.querySelector('[data-task="first"]');
    const grid = root.querySelector<HTMLElement>(".tl-grid");
    if (!pill?.parentElement || !grid) throw new Error("Expected the timeline task");
    pill.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
    const fire = (type: string, pointerId: number, clientX: number) =>
      pill.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX, bubbles: true }));
    await act(() => { fire("pointerdown", 1, 0); fire("pointermove", 1, 20); });
    expect(pill.classList.contains("dragging")).toBe(true);
    await act(() => { fire("lostpointercapture", 2, 20); });
    expect(pill.classList.contains("dragging")).toBe(true);
    await act(() => { fire("lostpointercapture", 1, 20); });
    expect(pill.classList.contains("dragging")).toBe(false);
    await act(() => { fire("pointerup", 1, 20); });
    expect(onReschedule).not.toHaveBeenCalled();
    await act(() => { fire("pointerdown", 3, 0); fire("pointermove", 3, 20); fire("pointerup", 3, 20); });
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith(task, "2026-12-10");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("allows a fresh Timeline drag after a teammate clears the active task's due date", async () => {
  const today = "2026-12-09";
  const first: Task = {
    id: "first", title: "Release", due: today, boardId: "fixture", workspaceId: "fixture", projectId: null,
    column: "todo", notes: "", order: 0, assignee: null, assigneeLabel: null, labels: [], fields: {},
    createdBy: { id: "fixture", name: "Fixture" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  };
  const second = { ...first, id: "second", title: "Review", due: "2026-12-10" };
  const onReschedule = vi.fn(), onOpen = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (tasks: Task[]) => act(() => render(h(TimelineView, { today, tasks, selected: null, narrow: false,
    milestones: [], columns: [{ id: "todo", name: "To Do" }], onReschedule, onOpen, onOpenMilestone() {} }), root));
  const pill = (id: string) => {
    const target = root.querySelector<HTMLButtonElement>(`.tl-grid [data-task="${id}"]`);
    const grid = root.querySelector<HTMLElement>(".tl-grid");
    if (!target?.parentElement || !grid) throw new Error("Expected the dated task in Timeline");
    target.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
    return target;
  };
  const fire = (target: Element, type: string, pointerId: number, clientX: number) =>
    target.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX, bubbles: true }));
  try {
    await show([first, second]);
    const owner = pill(first.id);
    await act(() => { fire(owner, "pointerdown", 1, 0); fire(owner, "pointermove", 1, 20); });
    expect(owner.classList.contains("dragging")).toBe(true);

    await show([{ ...first, due: null, updatedAt: 2 }, second]);
    expect(owner.isConnected).toBe(false);
    expect(root.querySelector('[data-unscheduled="first"]')?.textContent).toBe(first.title);
    expect(onReschedule).not.toHaveBeenCalled();

    const next = pill(second.id);
    await act(() => { fire(next, "pointerdown", 2, 0); fire(next, "pointermove", 2, 20); });
    expect(next.classList.contains("dragging")).toBe(true);
    await act(() => {
      fire(owner, "pointerup", 1, 20);
      fire(next, "pointerup", 2, 20);
      fire(next, "pointerup", 2, 40);
    });
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith(second, "2026-12-11");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not shift a teammate's new due date using a drag begun from the prior date", async () => {
  const today = "2026-12-09";
  const old: Task = { id: "task", title: "Launch", due: today, boardId: "fixture", workspaceId: "fixture", projectId: null,
    column: "todo", notes: "", order: 0, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "fixture", name: "Fixture" },
    via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
  const latest = { ...old, due: "2026-12-13", updatedAt: 2 };
  const onReschedule = vi.fn(), onOpen = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  const show = (task: Task) => act(() => render(h(TimelineView, { today, tasks: [task], selected: null, narrow: false,
    milestones: [], columns: [{ id: "todo", name: "To Do" }], onReschedule, onOpen, onOpenMilestone() {} }), root));
  const drag = (name: string, x: number, click = false) => act(() => {
    const target = root.querySelector<HTMLButtonElement>('[data-task="task"]');
    if (!target?.parentElement) throw new Error("Missing timeline task");
    const days = Number(root.querySelector<HTMLElement>(".tl-grid")?.style.getPropertyValue("--days"));
    target.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, days * 20, 100);
    target.dispatchEvent(new PointerEvent(name, { pointerId: 1, button: 0, clientX: x, bubbles: true }));
    if (click) target.click();
  });
  try {
    await show(old);
    await drag("pointerdown", 0);
    await drag("pointermove", 20);
    await show(latest);
    await drag("pointerup", 20, true);
    expect(onReschedule).not.toHaveBeenCalled();
    await drag("pointerdown", 0);
    await drag("pointermove", 20);
    await drag("pointerup", 20);
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith(latest, "2026-12-14");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("uses the release coordinate when the final timeline drag move has not been delivered", async () => {
  const today = "2026-12-09";
  const task: Task = { id: "task", title: "Launch", due: today, boardId: "fixture", workspaceId: "fixture", projectId: null,
    column: "todo", notes: "", order: 0, assignee: null, assigneeLabel: null, labels: [], fields: {},
    createdBy: { id: "fixture", name: "Fixture" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
  const onReschedule = vi.fn(), onOpen = vi.fn();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(h(TimelineView, { today, tasks: [task], selected: null, narrow: false,
      milestones: [], columns: [{ id: "todo", name: "To Do" }], onReschedule, onOpen, onOpenMilestone() {} }), root));
    const pill = root.querySelector<HTMLButtonElement>('[data-task="task"]');
    const grid = root.querySelector<HTMLElement>(".tl-grid");
    if (!pill?.parentElement || !grid) throw new Error("Expected the timeline task");
    pill.parentElement.getBoundingClientRect = () => new DOMRect(0, 0, Number(grid.style.getPropertyValue("--days")) * 20, 100);
    const fire = (type: string, clientX: number) =>
      pill.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, bubbles: true }));
    await act(() => {
      fire("pointerdown", 0); fire("pointermove", 20); fire("pointerup", 40);
      pill.click();
    });
    expect(onReschedule).toHaveBeenCalledExactlyOnceWith(task, "2026-12-11");
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => { fire("pointerdown", 40); fire("pointerup", 41); pill.click(); });
    expect(onReschedule).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(task);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
