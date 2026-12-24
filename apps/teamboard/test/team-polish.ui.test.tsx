/** @vitest-environment happy-dom */
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mini = vi.hoisted(() => ({ portal: { request: vi.fn() }, on: () => () => {}, ui: {}, context: {}, view: { id: "main" } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini }));

import { BoardMentions } from "../src/Collaboration";
import { followsOn } from "../src/Inbox";
import { MilestoneManager } from "../src/Milestones";
import { dayString } from "../src/core";
import type { Milestone } from "../src/core";
import { addDays } from "../src/plan";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("names the person a mention points at, never the raw id", async () => {
  mini.portal.request.mockResolvedValue({ notifications: [
    { id: "n1", kind: "task", taskId: "t1", commentId: "c1", sender: "Priya", title: "T", body: "@{usr_1} could you look? @{user:usr_9} too", readAt: null, createdAt: 1 },
  ] });
  await act(async () => render(<BoardMentions account="a" org="o" people={[{ id: "usr_1", name: "Sara" }]} onOpen={() => {}} defaultOpen />, root));
  await act(async () => {});
  expect(root.textContent).toContain("@Sara could you look? @someone too");
  expect(root.textContent).not.toContain("usr_");
});

it("says a name once for messages that follow on, and again after a pause, another writer or a notice", () => {
  const m = (from: string, at: number, extra = {}) => ({ from, at, body: "x", ...extra }) as never;
  expect(followsOn(m("user:a", 0), m("user:a", 60_000))).toBe(true);
  expect(followsOn(undefined, m("user:a", 0))).toBe(false);
  expect(followsOn(m("user:a", 0), m("user:b", 1))).toBe(false);
  expect(followsOn(m("user:a", 0), m("user:a", 10 * 60_000))).toBe(false);
  expect(followsOn(m("user:a", 0, { notice: {} }), m("user:a", 1))).toBe(false);
  expect(followsOn(m("user:a", 0), m("user:a", 1, { pending: true }))).toBe(false);
});

it("says how late an open milestone is, and nothing of the kind for a finished one", async () => {
  const ms = (id: string, title: string, done: number, total: number, status = "open") =>
    ({ id, title, status, dueDate: addDays(dayString(new Date()), -3), doneTasks: done, totalTasks: total }) as unknown as Milestone;
  await act(async () => render(<MilestoneManager milestones={[ms("a", "Open one", 1, 3), ms("b", "All done", 3, 3), ms("c", "Closed one", 1, 3, "closed"), ms("d", "Empty one", 0, 0)]}
    tasks={[]} doneColumn="done" api={{} as never} canWrite onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
  const row = (title: string) => [...document.querySelectorAll(".ms-row")].find((r) => r.textContent?.includes(title))?.textContent;
  expect(row("Open one")).toContain("3 days late");
  expect(row("All done")).not.toContain("late");
  expect(row("Closed one")).not.toContain("late");
  expect(row("Empty one")).toContain("No tasks");
});
