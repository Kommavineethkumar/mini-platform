// "Write a check-in" from the Dashboard: what counts as that ask, and which lines are finished today.
import { describe, expect, it, vi } from "vitest";
import type { Candidate, Task } from "../src/core";
import { dayAsked, dayTasks, dayWords, finishedSince, sinceToday, withoutTaskTimes } from "../src/fromDay";
import { gather, type Client } from "../src/service";

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(); // a Thursday
const NOW = at(24, 17), START = at(24, 0);

describe("the ask", () => {
  it("is today's date, asked a moment ago, and nothing else is", () => {
    expect(dayAsked({ fromDay: "2026-12-24", at: NOW }, NOW + 1000)).toBe(NOW);
    for (const bad of [null, "2026-12-24", [], {}, { fromDay: "2026-12-24" }, { fromDay: "2026-12-23", at: NOW }, { fromDay: "2026-12-24", at: String(NOW) }, { fromDay: "2026-12-24", at: NOW - 180_000 }, { fromDay: 20261224, at: NOW }]) expect(dayAsked(bad, NOW), JSON.stringify(bad)).toBeNull();
  });
  it("looks from the start of the day, or from a check-in posted today", () => {
    expect(sinceToday(null, NOW)).toBe(START);
    expect(sinceToday(at(22, 9), NOW)).toBe(START);
    expect(sinceToday(at(24, 12), NOW)).toBe(at(24, 12));
    expect(sinceToday(NOW + 9, NOW)).toBe(START);
  });
});

describe("the lines", () => {
  const c = (o: Partial<Candidate>): Candidate => ({ key: "k", source: "notes", bucket: "done", title: "T", ...o });
  it("finished today is picked; what is open, or finished some other day, is not", () => {
    expect(finishedSince(c({}), START)).toBe(true);
    expect(finishedSince(c({ bucket: "today" }), START)).toBe(false);
    expect(finishedSince(c({ source: "board", at: NOW }), START)).toBe(true);
    for (const source of ["board", "agent"] as const) { expect(finishedSince(c({ source, at: at(23, 17) }), START)).toBe(false); expect(finishedSince(c({ source }), START)).toBe(false); }
  });
  it("of the board: finished since then first, then what is blocked or due by the next working day; never what a bot has", () => {
    const t = (id: string, o: Partial<Task>): Task => ({ id, title: id, column: "To do", columnId: "todo", ...o });
    const tasks = [t("due", { due: "2026-12-25" }), t("later", { due: "2026-12-30" }), t("none", {}), t("stuck", { labels: ["Blocked"] }), t("today", { columnId: "done", updatedAt: NOW }), t("old", { columnId: "done", updatedAt: at(20, 9) }), t("bot", { columnId: "done", updatedAt: NOW, assignee: "bot:me/helper" }), null as unknown as Task];
    expect(dayTasks(tasks, "done", START, NOW).map((x) => x.id)).toEqual(["today", "due", "stuck"]);
  });
  it("time set aside for a Board task is no meeting", () => {
    const met = c({ source: "schedule", title: "Met: Draft the talk" }), review = c({ source: "schedule", title: "Met: Design review" }), next = c({ source: "schedule", bucket: "today", title: "Draft the talk tomorrow at 11:00" });
    expect(withoutTaskTimes([met, review, next], [{ title: "Draft  the talk" }, {}])).toEqual([review, next]);
  });
  it("says what is picked, and that a draft stays", () => {
    expect(dayWords(true, false)).toBe("What you finished today is picked. Nothing is shared until you post it.");
    expect(dayWords(false, true)).toBe("Nothing finished today was found, so nothing is picked. Your draft below stays, and what you pick is added to it.");
  });
  it("on the person's own board the day asks for every task, because nobody has to be named there", async () => {
    const asked: unknown[] = [];
    const invoke = vi.fn(async (action: string, input: unknown) => {
      if (action !== "teamboard.tasks.list.v1") throw new Error("not here");
      asked.push(input);
      return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Fix the link", columnId: "done", column: "Done", updatedAt: NOW }] };
    });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" }, START, NOW, true);
    expect(g.items).toEqual([expect.objectContaining({ title: "Fix the link", at: NOW })]);
    await gather({ invoke } as unknown as Client, { workspace: "local:x" }, START, NOW);
    expect(asked).toEqual([{}, { assignee: "me" }]);
  });
});
