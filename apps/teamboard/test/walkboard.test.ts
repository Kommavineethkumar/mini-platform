// Walk the board (Labs), the pure part: who is walked and in which order, what each stop shows, the clock and the summary.
import { describe, expect, it } from "vitest";
import type { Person, Task } from "../src/core";
import { boardLab, WALK_LAB } from "../src/labs";
import { byName, namesById } from "../src/boardPeople";
import { clockWords, guideState, heldReasons, parseGuide, recentSince, stepStop, stopWords, summaryText, walkStops, walkSummary } from "../src/walk";
import type { WalkInput } from "../src/walk";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const person = (id: string, name: string, email = `${id}@acme.test`): Person => ({ id, name, email, role: "member" });
const people = [person("u_z", "Zoe"), person("u_a", "Ana"), person("u_me", "Mo")];
let n = 0;
const task = (o: Partial<Task> = {}): Task => ({
  id: `t${++n}`, title: `Task ${n}`, order: n, boardId: "b", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: n, updatedAt: 1_000, commentCount: 0, ...o,
});
const of = (id: string, o: Partial<Task> = {}) => task({ assignee: `user:${id}` as Task["assignee"], assigneeLabel: people.find((p) => p.id === id)?.name ?? id, ...o });
const walk = (tasks: Task[], o: Partial<WalkInput> = {}) => walkStops({ tasks, columns, doneColumn: "done", people, meId: "u_me", personal: false, today: "2026-03-11", since: 500, ...o });

describe("the switch", () => {
  it("is on only for a plain true", () => {
    expect(boardLab({ [WALK_LAB]: true }, WALK_LAB)).toBe(true);
    for (const s of [undefined, null, "x", {}, { [WALK_LAB]: "true" }, { [WALK_LAB]: 1 }]) expect(boardLab(s, WALK_LAB)).toBe(false);
  });
});

describe("names", () => {
  it("marks the reader and tells two people of one name apart", () => {
    const names = namesById([person("a", "Ana", "ana@x.test"), person("b", "ana", "other@x.test"), person("u_me", "Mo")], "u_me");
    expect([...names.values()]).toEqual(["Ana · ana@x.test", "ana · other@x.test", "Mo (you)"]);
    expect(namesById([person("me", "You", "")], "me").get("me")).toBe("You");
  });
  it("sorts the way a person would", () => {
    expect([{ name: "Éa" }, { name: "bo" }, { name: "Eb" }, { name: "Al" }].sort(byName).map((x) => x.name)).toEqual(["Al", "bo", "Éa", "Eb"]);
  });
});

describe("walkStops", () => {
  it("goes people by name, then unassigned, then bots, and leaves out who has nothing to go over", () => {
    const stops = walk([task({ assignee: "bot:u_me/b1", assigneeLabel: "Builder" }), task(), of("u_z"), of("u_a"), of("u_me", { column: "done", updatedAt: 1 }), task({ assigneeLabel: "Release agent" })]);
    expect(stops.map((s) => [s.kind, s.name])).toEqual([["person", "Ana"], ["person", "Zoe"], ["unassigned", "Unassigned"], ["bot", "Builder"], ["bot", "Release agent"]]);
  });
  it("puts each task in one section: finished and changed lately, blocked or overdue, in progress, next", () => {
    const [s] = walk([
      of("u_a", { id: "next2", order: 2 }), of("u_a", { id: "next1", order: 1 }),
      of("u_a", { id: "doing", column: "doing" }), of("u_a", { id: "review", column: "review" }),
      of("u_a", { id: "late", column: "doing", due: "2026-03-10" }), of("u_a", { id: "waits", blockedBy: [{ id: "x", title: "X" }] }), of("u_a", { id: "label", labels: ["Blocked"] }),
      of("u_a", { id: "due-today", column: "doing", due: "2026-03-11" }),
      of("u_a", { id: "fresh", column: "done", updatedAt: 600, due: "2026-01-01", labels: ["blocked"] }), of("u_a", { id: "newest", column: "done", updatedAt: 900 }), of("u_a", { id: "old", column: "done", updatedAt: 499 }),
      of("u_a", { id: "lost", column: "gone" }),
    ]);
    const ids = (l: Task[] | undefined) => (l ?? []).map((t) => t.id);
    expect(ids(s?.progress)).toEqual(["doing", "due-today", "review"]);
    expect(ids(s?.held)).toEqual(["waits", "label", "late"]);
    expect(ids(s?.done)).toEqual(["newest", "fresh"]);
    expect(ids(s?.next)).toEqual(["next1", "next2"]);
    expect(s && stopWords(s)).toBe("3 in progress, 3 blocked or overdue, 2 done recently, 2 next");
  });
  it("keeps a stop that a refresh emptied, in its place, and names someone who left the board by the task", () => {
    const first = walk([of("u_a"), of("u_z")]);
    const after = walk([of("u_z"), of("gone", { assigneeLabel: "Lee" })], { known: first });
    expect(after.map((s) => s.name)).toEqual(["Ana", "Lee", "Zoe"]);
    expect(after[0] && stopWords(after[0])).toBe("Nothing to go over on this board");
  });
  it("is one person on a personal board: assigned to me or to nobody is mine, a bot is its own", () => {
    const stops = walkStops({ tasks: [task(), task({ assignee: "user:me", assigneeLabel: "You" }), task({ assignee: "bot:me/b", assigneeLabel: "Scout" })], columns, doneColumn: "done", people: [person("me", "You", "")], meId: "me", personal: true, today: "2026-03-11", since: 0 });
    expect(stops.map((s) => [s.name, s.next.length])).toEqual([["You", 2], ["Scout", 1]]);
  });
});

describe("stepStop", () => {
  const stops = walk([of("u_a"), of("u_z"), task()]);
  const [a, z, un] = stops.map((s) => s.key);
  it("steps over who is away, and says when there is nobody left", () => {
    expect(stepStop(stops, null, new Set(), 1)).toBe(a);
    expect(stepStop(stops, a ?? "", new Set([z ?? ""]), 1)).toBe(un);
    expect(stepStop(stops, un ?? "", new Set(), 1)).toBeNull();
    expect(stepStop(stops, a ?? "", new Set(), -1)).toBeNull();
    expect(stepStop(stops, null, new Set([un ?? ""]), -1)).toBe(z);
    expect(stepStop([], null, new Set(), 1)).toBeNull();
  });
});

describe("recentSince", () => {
  const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
  it("is the start of yesterday, and of Friday on a Sunday or Monday", () => {
    expect(recentSince(at(2026, 3, 11))).toEqual({ from: at(2026, 3, 10, 0), words: "yesterday" }); // Wednesday
    expect(recentSince(at(2026, 3, 9))).toEqual({ from: at(2026, 3, 6, 0), words: "Friday" }); // Monday
    expect(recentSince(at(2026, 3, 8, 0))).toEqual({ from: at(2026, 3, 6, 0), words: "Friday" }); // Sunday, midnight
  });
  it("starts at local midnight across a daylight saving change and a year's end", () => {
    // clocks change on 2026-03-08 in New York and on 2026-03-29 in Europe; both Mondays look back past it
    for (const [y, m, d] of [[2026, 3, 9], [2026, 3, 30], [2026, 11, 2], [2027, 1, 1]] as const) {
      const from = new Date(recentSince(at(y, m, d, 0)).from);
      expect([from.getHours(), from.getMinutes()]).toEqual([0, 0]);
    }
    expect(recentSince(at(2027, 1, 1)).from).toBe(at(2026, 12, 31, 0));
  });
});

describe("the clock", () => {
  it("speaks in whole minutes, and never runs backwards", () => {
    expect([-5, 0, 59_999, 60_000, 754_000].map(clockWords)).toEqual(["Just started", "Just started", "Just started", "1 min", "12 min"]);
  });
  it("is a guide, not a limit", () => {
    expect(guideState(60_000, 2)).toEqual({ share: 0.5, words: "About 2 min each" });
    expect(guideState(600_000, 2)).toEqual({ share: 1, words: "Past 2 min" });
    expect(guideState(600_000, 0)).toBeNull();
  });
  it("reads back only a guide it offers", () => {
    expect([{ guide: 0 }, { guide: 5 }, { guide: 4 }, { guide: "3" }, null, "x", undefined].map(parseGuide)).toEqual([0, 5, 2, 2, 2, 2, 2]);
  });
});

describe("the summary", () => {
  it("counts the whole board, says who was away, and lists why each held task is held", () => {
    const stops = walk([
      of("u_a", { title: "Fix  login\nnow", column: "doing", due: "2026-03-09", blockedBy: [{ id: "k", title: "API keys" }, { id: "d", title: "Done one", done: true }] }),
      of("u_z", { title: "Ship", labels: ["blocked"] }), of("u_z", { column: "done", updatedAt: 900 }), task(),
    ]);
    const [a, z] = stops.map((s) => s.key);
    const s = walkSummary(stops, new Set([a ?? "", z ?? ""]), new Set([z ?? ""]), "2026-03-11");
    expect(s.counts).toEqual({ progress: 0, held: 2, done: 1, next: 1 });
    expect([s.seen, s.away]).toEqual([["Ana"], ["Zoe"]]);
    expect(summaryText(s, { where: "Team · Launch", date: "Wed, Mar 11, 2026", elapsed: 754_000, since: "yesterday" })).toBe([
      "Stand-up, Team · Launch, Wed, Mar 11, 2026", "Time: 12 min", "Went through: Ana", "Away: Zoe", "In progress: 0", "Blocked or overdue: 2",
      "Done, changed since yesterday: 1", "Next: 1", "", "Blocked or overdue:", "- Fix login now (Ana): waits on “API keys”; overdue 2 days", "- Ship (Zoe): blocked",
    ].join("\n"));
  });
  it("says less when there is less", () => {
    const text = summaryText(walkSummary([], new Set(), new Set(), "2026-03-11"), { where: "", date: "today", elapsed: 0, since: "Friday" });
    expect(text).toBe("Stand-up, today\nTime: under a minute\nIn progress: 0\nBlocked or overdue: 0\nDone, changed since Friday: 0\nNext: 0");
    expect(heldReasons(task(), "2026-03-11")).toEqual([]);
  });
});
