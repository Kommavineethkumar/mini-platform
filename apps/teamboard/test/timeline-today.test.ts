// @vitest-environment happy-dom
// Team board timeline at 700px (tint light): the Today tag sat over its own week's label, which read "De" under it, and
// the sideways-scrolling schedule gave no sign of the days past its right edge.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Task } from "../src/core";
import { TimelineView, weeksClearOfToday } from "../src/TimelineView";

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
