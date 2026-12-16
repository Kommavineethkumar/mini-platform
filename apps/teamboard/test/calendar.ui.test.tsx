// @vitest-environment happy-dom
// The Board's month calendar: tasks on their due dates, a task opens from its day, and months step.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Task } from "../src/core";
import { CalendarView } from "../src/CalendarView";

const host = document.createElement("div");
document.body.append(host);
const today = "2026-12-16";
const mk = (id: string, title: string, p: Partial<Task> = {}): Task => ({
  id, boardId: "b", workspaceId: "local:ws", projectId: null, title, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...p,
});
const tasks = [
  mk("a", "Plan the launch", { due: "2026-12-16" }), mk("b", "Send invoices", { due: "2026-12-03" }), mk("c", "Old and done", { due: "2026-12-03", column: "done" }),
  mk("d", "January review", { due: "2027-01-20", repeat: { every: "monthly", anchor: "2027-01-20" } }), mk("e", "Loose end"),
];
const show = (p: Partial<Parameters<typeof CalendarView>[0]> = {}) => act(async () => {
  render(h(CalendarView, { tasks, today, doneColumn: "done", selected: null, filtered: false, total: tasks.length, narrow: false, onOpen: () => {}, ...p }), host);
});
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const cell = (day: string) => must(host.querySelector(`[data-day="${day}"]`));
const press = (label: string) => act(async () => { (host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click(); });

describe("Board calendar", () => {
  afterEach(() => { render(null, host); });

  it("opens on this month, with each task on its due date and today marked", async () => {
    await show();
    expect(host.querySelector(".cv-title")?.textContent).toBe("December 2026");
    expect([...host.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect([...cell("2026-12-16").querySelectorAll(".cv-task")].map((b) => b.textContent?.trim())).toEqual(["Plan the launch"]);
    expect([...cell("2026-12-03").querySelectorAll(".cv-task")].map((b) => b.textContent?.trim())).toEqual(["Send invoices", "Old and done"]);
    expect(cell("2026-12-16").getAttribute("aria-current")).toBe("date");
    expect(cell("2026-12-03").getAttribute("aria-current")).toBeNull();
    // overdue and finished tasks read differently, and say so to a screen reader
    expect(cell("2026-12-03").querySelector('[data-task="b"]')?.getAttribute("aria-label")).toBe("Send invoices, overdue");
    expect(cell("2026-12-03").querySelector('[data-task="c"]')?.getAttribute("aria-label")).toBe("Old and done, done");
    expect(host.querySelector(".cv-sum")?.textContent).toBe("3 due this month · 1 with no due date");
  });

  it("a task opens from its day", async () => {
    const onOpen = vi.fn();
    await show({ onOpen });
    await act(async () => { (cell("2026-12-16").querySelector('[data-task="a"]') as HTMLButtonElement).click(); });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0].id).toBe("a");
  });

  it("steps to the next month and back to today's", async () => {
    await show();
    await press("Next month");
    expect(host.querySelector(".cv-title")?.textContent).toBe("January 2027");
    const jan = must(cell("2027-01-20").querySelector('[data-task="d"]'));
    expect(jan.textContent?.trim()).toBe("January review");
    expect(jan.getAttribute("aria-label")).toBe("January review, repeats every month");
    await press("Previous month");
    await press("Previous month");
    expect(host.querySelector(".cv-title")?.textContent).toBe("November 2026");
    const back = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Today") as HTMLButtonElement;
    await act(async () => { back.click(); });
    expect(host.querySelector(".cv-title")?.textContent).toBe("December 2026");
  });

  it("a crowded day shows three and the rest behind a count; picking it lists the day, bounded", async () => {
    const many = Array.from({ length: 10_000 }, (_, i) => mk(`t${i}`, `Task ${i}`, { due: "2026-12-16", order: i }));
    const onOpen = vi.fn();
    await show({ tasks: many, total: many.length, onOpen });
    expect(cell("2026-12-16").querySelectorAll(".cv-task").length).toBe(3);
    const more = cell("2026-12-16").querySelector(".cv-more") as HTMLButtonElement;
    expect(more.textContent?.trim()).toBe("+9,997 more");
    expect(host.querySelectorAll("button").length).toBeLessThan(40);
    await act(async () => { more.click(); });
    const list = must(host.querySelector(".cv-daylist"));
    expect(list.querySelector("h3")?.textContent).toBe("Wednesday, December 16 · 10,000 tasks");
    expect(list.querySelectorAll("[data-day-task]").length).toBe(50);
    expect(list.querySelector(".cv-rest")?.textContent).toBe("And 9,950 more. Use Table, sorted by Due, to see them all.");
    await act(async () => { (list.querySelector('[data-day-task="t49"]') as HTMLButtonElement).click(); });
    expect(onOpen.mock.calls[0]?.[0].id).toBe("t49");
  });

  it("on a narrow pane a day shows how many are due, and picking it lists them", async () => {
    await show({ narrow: true });
    expect(cell("2026-12-03").querySelector(".cv-task")).toBeNull();
    const count = cell("2026-12-03").querySelector(".cv-count") as HTMLButtonElement;
    expect(count.textContent?.trim()).toBe("2");
    expect(count.getAttribute("aria-label")).toBe("Thursday, December 3, 2 tasks");
    await act(async () => { count.click(); });
    expect([...host.querySelectorAll("[data-day-task]")].map((b) => b.textContent?.trim())).toEqual(["Send invoices", "Old and done"]);
  });

  it("says so when nothing has a due date, or nothing matches", async () => {
    await show({ tasks: [mk("e", "Loose end")], total: 1 });
    expect(host.querySelector(".cv-sum")?.textContent).toBe("No task has a due date yet. Give one a due date to see it here.");
    await show({ tasks: [], total: 4, filtered: true });
    expect(host.textContent).toContain("No tasks match the filters.");
    await show({ tasks: [], total: 0 });
    expect(host.textContent).toContain("No tasks yet.");
  });

  it("shows the New task field above the month while it is open", async () => {
    await show({ addSlot: h("div", { class: "tv-add" }, "New task field") });
    expect(host.querySelector(".cv-wrap > .tv-add")?.textContent).toBe("New task field");
  });

  it("a linked card says where else it lives (labs: One surface)", async () => {
    await show({ alsoOn: (id) => (id === "a" ? "Also on: Notes" : "") });
    expect(cell("2026-12-16").querySelector('[data-task="a"]')?.getAttribute("aria-label")).toBe("Plan the launch. Also on: Notes");
    expect(cell("2026-12-03").querySelector('[data-task="b"]')?.getAttribute("aria-label")).not.toContain("Also on");
  });
});
