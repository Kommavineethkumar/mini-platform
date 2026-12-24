import { expect, it } from "vitest";
import { readiness, type Signoff, type Task } from "../src/core";
import { daysLate, holdingSentence, holdingText, inTheWay, isSharedReason, rowWords, waitsOn, whoHas, type InTheWay, type Why } from "../src/inTheWay";

const TODAY = "2026-12-24";
const task = (id: string, more: Record<string, unknown> = {}): Task => ({ id, title: `Task ${id}`, column: "todo", ...more });
const sign = (id: string, reviewedAt: number | null = null): Signoff => ({ id, title: `Sign ${id}`, reviewedAt });
const list = (tasks: Task[], signs: Signoff[] = []) => inTheWay(tasks, signs, "done", TODAY);
const rows = (l: InTheWay) => [...l.main, ...l.unfinished];

it("puts each thing once under its strongest reason, with every reason it has", () => {
  const l = list([
    task("plain"), task("late1", { due: "2026-12-23" }), task("late9", { due: "2026-12-15T10:00:00Z", risk: "high" }),
    task("stuck", { blocked: true, due: "2026-12-22", risk: "high", assigneeLabel: "Ana" }), task("risky", { labels: ["High risk"] }),
    task("doneRisky", { column: "done", risk: "high", approvalStatus: "pending", blocked: true, due: "2026-01-01" }),
    task("fine", { column: "done" }), task("yes", { column: "done", risk: "high", approvalStatus: "approved" }),
  ], [sign("a"), sign("b", 5)]);
  expect(l.main.map(r => [r.key, rowWords(r)])).toEqual([
    ["task:stuck", "Blocked · 2 days late · High risk, not approved · Ana"], ["task:late9", "9 days late · High risk, not approved"], ["task:late1", "1 day late"],
    ["task:risky", "High risk, not approved"], ["task:doneRisky", "High risk, not approved (finished)"], ["sign:a", "Sign-off still open"],
  ]);
  expect(l.unfinished.map(r => r.key)).toEqual(["task:plain"]);
  expect(isSharedReason(l)).toBe(true);
  expect(holdingSentence(l)).toBe("Seven things stand in the way: 1 blocked task, 2 overdue tasks, 2 high-risk tasks without approval, 1 unfinished task and 1 open sign-off.");
});

it("says it in one plain sentence", () => {
  expect(holdingSentence(list([task("a", { blocked: true })], [sign("s")]))).toBe("Two things stand in the way: 1 blocked task and 1 open sign-off.");
  expect(holdingSentence(list([task("a")]))).toBe("One thing stands in the way: 1 unfinished task.");
  expect(holdingSentence(list(Array.from({ length: 12 }, (_, i) => task(`${i}`))))).toBe("12 things stand in the way: 12 unfinished tasks.");
  expect(holdingSentence(list([task("a", { column: "done" })], [sign("s", 1)]))).toBe("Nothing stands in the way of this release.");
  expect(holdingSentence(list([]))).toBe("This milestone has no tasks yet, so there is nothing to go by.");
  expect(holdingSentence(list([], [sign("s")]))).toBe("One thing stands in the way: 1 open sign-off. This milestone has no tasks yet.");
});

it("names what a task waits on only when the board does", () => {
  const on = (blockedBy: unknown) => rowWords(list([task("a", { blocked: true, blockedBy })]).main[0] ?? { key: "", why: "blocked", title: "", reasons: [] });
  expect(on([{ id: "1", title: "Keys" }, { id: "2", title: "Old", done: true }])).toBe("Blocked, waiting on “Keys”");
  expect(on([{ title: "A" }, { title: "B" }])).toBe("Blocked, waiting on “A” and “B”");
  expect(on([{ title: "A" }, { title: "B" }, { title: "C" }, { title: "D" }])).toBe("Blocked, waiting on “A”, “B” and 2 more");
  for (const odd of [undefined, null, "x", [null, 3, {}, { title: 4 }]]) expect(on(odd)).toBe("Blocked");
  // The counts go by the board's own word that it is blocked, and so does the list.
  expect(list([task("b", { blockedBy: [{ title: "Keys" }] })]).main).toEqual([]);
  expect(waitsOn(task("b"))).toEqual([]);
});

it("gives a name and never an address", () => {
  expect(whoHas(task("a", { assignee: "user:u1", assigneeLabel: "Ana  Li" }))).toBe("Ana Li");
  expect(whoHas(task("a", { assignee: "Ana" }))).toBe("Ana");
  expect(whoHas(task("a", { assignee: "agent:Scout" }))).toBe("Scout");
  for (const assignee of ["user:u1", "bot:u1/x", "", null, undefined, { id: "u1" }]) expect(whoHas(task("a", { assignee }))).toBeUndefined();
});

it("counts late days by the calendar, over clock changes, a leap day and a new year", () => {
  expect(daysLate("2026-03-28", "2026-03-30")).toBe(2);
  expect(daysLate("2026-10-24", "2026-10-26")).toBe(2);
  expect(daysLate("2028-02-28", "2028-03-01")).toBe(2);
  expect(daysLate("2026-12-31T23:59:00Z", "2027-01-01")).toBe(1);
  for (const odd of [null, undefined, "", "12/1/2026", "2026-99-99"]) expect(daysLate(odd, TODAY)).toBeNull();
  // A date the counts call overdue but nobody can count from still shows, without a number.
  expect(rowWords(list([task("a", { due: "12/1/2026" })]).main[0] ?? { key: "", why: "overdue", title: "", reasons: [] })).toBe("Overdue");
});

it("copies as plain text, one line a thing", () => {
  expect(holdingText(list([task("a", { title: "Ship\n it", blocked: true, assignee: "Ana" }), task("b")], [sign("s")]), "Launch")).toBe(
    "What is holding Launch\nThree things stand in the way: 1 blocked task, 1 unfinished task and 1 open sign-off.\n\n- Ship it (Blocked; Ana)\n- Sign s (Sign-off still open)\n- Task b (Not finished)");
});

it("never disagrees with the readiness counts, over generated data", () => {
  let seed = 7;
  const pick = <T,>(...from: T[]): T => { seed = (seed * 1103515245 + 12345) % 2147483648; return from[Math.floor((seed / 2147483648) * from.length)] as T; };
  for (let round = 0; round < 1500; round++) {
    const tasks = Array.from({ length: pick(0, 1, 2, 5, 9) }, (_, i) => task(`${i}`, {
      column: pick("todo", "Done", "done", "doing"), columnId: pick(undefined, undefined, "done", "todo"), blocked: pick(undefined, false, true),
      labels: pick(undefined, [], ["Blocked"], ["high risk"], ["HIGH RISK", "Approved"], ["blocked", "high risk"]),
      due: pick(undefined, null, "", "2026-12-23", TODAY, "2026-12-25", "2025-02-01T09:00:00Z", "1/2/2026", "soon"),
      risk: pick(undefined, null, "low", "high"), approvalStatus: pick(undefined, "none", "pending", "approved", "rejected"),
      blockedBy: pick(undefined, [{ title: "Keys" }], [{ title: "Keys", done: true }]),
    }));
    const signs = Array.from({ length: pick(0, 0, 1, 3) }, (_, i) => sign(`${i}`, pick(null, 0, 5)));
    const l = list(tasks, signs), r = readiness(tasks, signs, "done", TODAY), all = rows(l);
    const says = (words: RegExp) => all.filter(x => x.why !== "signoff" && x.reasons.some(y => words.test(y))).length;
    const under = (why: Why) => all.filter(x => x.why === why).length;
    expect([says(/^Blocked/), says(/late$|^Overdue$/), says(/^High risk/), under("signoff")]).toEqual([r.blocked, r.overdue, r.unapproved, r.unsigned]);
    expect(all.filter(x => x.task !== undefined && !x.reasons.some(y => y.endsWith("(finished)"))).length).toBe(r.total - r.done);
    expect(new Set(all.map(x => x.key)).size).toBe(all.length);
    expect(l.ready).toBe(r.ready);
    expect(all.length === 0 && r.total > 0).toBe(r.ready);
    if (r.ready) expect(holdingSentence(l)).toContain("Nothing stands in the way");
  }
});
