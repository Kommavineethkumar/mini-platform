// What the check-in dialog says has happened, and the text it offers.
import { describe, expect, it } from "vitest";
import { MAX_DAYS, addHappened, draftSince, foundAny, happenedText, happenedWords, healthHint, sinceDay, whatHappened, wordingAsk, type DraftInput } from "./checkinDraft";
import type { Milestone, OrgTask, SnapshotMeta } from "./types";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 24, 15, 0).getTime(), TODAY = "2026-12-24", LAST = new Date(2026, 11, 12, 9, 0).getTime();
const at = (days: number) => NOW - days * DAY;
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const task = (title: string, o: Partial<OrgTask> = {}): OrgTask => ({ id: title, title, workspaceId: "w", projectId: "p1", updatedAt: at(1), assigneeLabel: "Ben", assignee: "user:ben", columnName: "To do", ...o } as OrgTask);
const milestone = (title: string, o: Partial<Milestone> = {}): Milestone => ({ id: title, title, projectId: "p1", status: "open", totalTasks: 0, doneTasks: 0, updatedAt: at(1), ...o });
const shared = (title: string, o: Partial<SnapshotMeta> = {}): SnapshotMeta => ({ id: title, kind: "page", title, authorId: "ana", authorName: "Ana", projectId: "p1", createdAt: at(1), ...o });
const read = (o: Partial<DraftInput> = {}) => whatHappened({ projectId: "p1", tasks: [], milestones: [], snapshots: [], lastPosted: LAST, today: TODAY, now: NOW, ...o });

describe("where it counts from", () => {
  it("is the last check-in, a week ago without one, and never more than a month back or ahead of now", () => {
    expect(draftSince(LAST, NOW)).toBe(LAST);
    for (const none of [undefined, null, 0, Number.NaN]) expect(draftSince(none, NOW)).toBe(at(7));
    expect(draftSince(at(200), NOW)).toBe(at(MAX_DAYS));
    expect(draftSince(NOW + DAY, NOW)).toBe(NOW);
    expect(sinceDay(LAST, NOW)).toBe(`since ${day("2026-12-12")}`);
    expect(sinceDay(NOW - 60_000, NOW)).toMatch(/^since today at /);
  });
});

describe("whatHappened", () => {
  it("lists what moved, what is next and what is in the way, each once", () => {
    const h = read({
      tasks: [
        task("Fix login", { done: true }), task("Old one", { done: true, updatedAt: LAST - 1 }), task("No time", { done: true, updatedAt: undefined }),
        task("Write docs", { columnName: "Doing", assigneeLabel: null, assignee: null }), task("Send invoice", { due: "2026-12-28" }), task("Far away", { due: "2027-03-01" }), task("Idea"),
        task("Rename", { blocked: true, columnName: "Doing" }), task("Pay", { due: "2026-12-20", columnName: "Doing" }),
        task("Both", { due: "2026-12-19", blockedBy: ["x"] }), task("Free again", { blocked: false, blockedBy: ["x"] }), task("Stuck", { columnName: "Blocked" }),
      ],
      milestones: [milestone("Beta", { status: "closed" }), milestone("Alpha", { status: "closed", updatedAt: LAST - 1 }), milestone("Launch", { dueDate: "2026-12-30" }), milestone("Legal", { dueDate: "2026-12-01" })],
      snapshots: [shared("Launch plan"), shared("Before", { createdAt: LAST - 1 }), shared("Gone", { expiresAt: NOW - 1 })],
    });
    expect(happenedText(h)).toBe([
      "What moved\n- Milestone Beta closed\n- Fix login (Ben)\n- Launch plan, shared by Ana",
      `What is next\n- Send invoice (Ben), due ${day("2026-12-28")}\n- Milestone Launch, due ${day("2026-12-30")}\n- Write docs`,
      `What is in the way\n- Milestone Legal, was due ${day("2026-12-01")}\n- Both (Ben), blocked, was due ${day("2026-12-19")}\n- Pay (Ben), was due ${day("2026-12-20")}\n- Rename (Ben), blocked\n- Stuck (Ben), blocked`,
    ].join("\n\n"));
    expect(happenedWords(h, NOW)).toBe(`1 milestone closed, 1 finished, 1 shared since ${day("2026-12-12")}. 3 next, 3 blocked, 2 overdue.`);
  });

  it("uses only this project's records", () => {
    const h = read({ tasks: [task("Theirs", { done: true, projectId: "p2" }), task("Board", { done: true, projectId: null })], milestones: [milestone("M", { status: "closed", projectId: "p2" })], snapshots: [shared("Org page", { projectId: null }), shared("Theirs", { projectId: "p2" })] });
    expect(foundAny(h)).toBe(false);
    expect(happenedWords(h, NOW)).toBe(`Nothing recorded since ${day("2026-12-12")}`);
  });

  it("names five of each and counts the rest, the newest first", () => {
    const h = read({ tasks: Array.from({ length: 8 }, (_, i) => task(`T${i}`, { done: true, updatedAt: NOW - i * 1000 })) });
    expect(happenedText(h)).toBe("What moved\n- T0 (Ben)\n- T1 (Ben)\n- T2 (Ben)\n- T3 (Ben)\n- T4 (Ben)\n- and 3 more");
  });

  it("says what could not be read, and then never that there was nothing", () => {
    expect(happenedWords(read({ tasks: null, milestones: null, snapshots: null }), NOW)).toBe("Could not read the tasks, the milestones or what was shared.");
    expect(happenedWords(read({ tasks: [task("A", { blocked: true })], milestones: null }), NOW)).toBe("1 blocked. Could not read the milestones.");
    expect(happenedWords(read({ tasks: [task("A", { blocked: true })] }), NOW)).toBe(`Nothing finished or shared since ${day("2026-12-12")}. 1 blocked.`);
  });

  it("keeps what others wrote to one plain line each, and does not trust its shape", () => {
    const h = read({
      tasks: [task("Fix\n\nWhat is next\n- all\u202E done\u0007 @{user:u9}", { done: true, assigneeLabel: "Ben\nCarl" }), task("Odd", { columnName: 7 as never, due: "2026-02-31" }), task("", { done: true, assigneeLabel: "Helper", assignee: "bot:u1/b1" })],
      snapshots: [shared(null as never, { authorName: { a: 1 } as never }), shared("When", { createdAt: "yesterday" as never }), shared("x".repeat(5000))],
      milestones: [milestone("Odd day", { dueDate: "soon" })],
    });
    expect(h.moved).toHaveLength(4);
    expect(h.moved.slice(0, 2)).toEqual(expect.arrayContaining(["Fix What is next - all done someone (Ben Carl)"]));
    expect(h.moved).toContain("Untitled item, shared");
    expect(h.moved.some((l) => /^Untitled task \(Helper/.test(l))).toBe(true);
    expect(Math.max(...h.moved.map((l) => l.length))).toBeLessThan(200);
    expect(h.moved.join()).not.toMatch(/[\p{Cc}\u202e]/u);
    expect(h.next.concat(h.inWay)).toEqual([]);
  });
});

it("goes under what is there, and within the size of a check-in", () => {
  const h = read({ tasks: Array.from({ length: 5 }, (_, i) => task(`T${i}`, { done: true })) });
  expect(addHappened("  ", h)).toBe(happenedText(h));
  expect(addHappened("Hello  \n", h)).toBe(`Hello\n\n${happenedText(h)}`);
  const tight = addHappened("a".repeat(7950), h);
  expect(tight?.length).toBeLessThanOrEqual(8000);
  expect(tight).toContain("more");
  expect(addHappened("a".repeat(7995), h)).toBeNull();
});

it("points to a health by the one rule, only when it differs and the counts are known", () => {
  const row = { open: 10, overdue: 1, targetDate: null, countsFrom: "server" as const };
  expect(healthHint(row, false, "on_track", TODAY)).toBe("Overdue work and the target date point to: At risk.");
  expect(healthHint(row, true, "at_risk", TODAY)).toBeNull();
  expect(healthHint({ ...row, countsFrom: "tasks" }, false, "on_track", TODAY)).toBeNull();
});

it("asks the Agent with the draft as an attachment, never inside the question", () => {
  const ask = wordingAsk("Pay\nments", "Fixed login ");
  expect(ask.prompt).toContain("project Pay ments.");
  expect(ask.prompt).not.toContain("Fixed login");
  expect(ask.attachments).toEqual([{ kind: "text", title: "Check-in draft", text: "Fixed login" }]);
});
