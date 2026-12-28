import { describe, expect, it } from "vitest";
import { finishedBody, handoverBody, looksGoodBody, notYetBody, takeBody } from "@mini/briefs/handover";
import { changedWords, gaveOut, gaveWords, groupOf, inGroups, mayAsk, saidOf, type GaveRow } from "./gaveOut";
import type { MeWorkspace, OrgTask } from "./types";

const now = new Date(2026, 11, 24, 12).getTime(), DAY = 86_400_000;
const task = (id: string, o: Partial<OrgTask> = {}): OrgTask => ({
  id, title: id, workspaceId: "ws_1", projectId: "p1", columnName: "To do", done: false, due: null, updatedAt: now - DAY,
  assignedBy: "user:me", assignee: "user:ben" as never, assigneeLabel: "Ben", ...o,
});
const list = (...tasks: OrgTask[]) => gaveOut(tasks, "acct/me", "2026-12-24", now);
const only = (o: Partial<OrgTask> = {}): GaveRow => {
  const [row] = list(task("t", o));
  if (!row) throw new Error("this task is not listed");
  return row;
};
let n = 0;
const says = (who: string, body: string, daysBack: number, from: string | null = null) => ({ id: `c${++n}`, author: { id: who, name: who }, body, createdAt: now - daysBack * DAY, from });

describe("which tasks were given out", () => {
  it("lists what this person gave to other people, and nothing else", () => {
    expect(list(
      task("given"), task("mine", { assignee: "user:me" as never }), task("theirs", { assignedBy: "user:cara" }), task("bot", { assignee: "bot:me/scout" as never }),
      task("nobody", { assignee: null }), task("old portal", { assignedBy: null }), task("elsewhere", { assignedBy: "user:me@other.example" }),
    ).map((r) => r.task.id)).toEqual(["given"]);
  });
  it("puts late work first, then the longest without a change, and what was finished last", () => {
    const rows = list(
      task("fresh"), task("done", { done: true, updatedAt: now - 2 * DAY }), task("quiet", { updatedAt: now - 9 * DAY }),
      task("late", { due: "2026-12-20" }), task("done long ago", { done: true, updatedAt: now - 8 * DAY }),
    );
    expect(rows.map((r) => r.task.id)).toEqual(["late", "quiet", "fresh", "done"]);
    expect(gaveWords(rows)).toBe("3 open, 1 finished lately");
  });
  it("groups by where the work stands, in the order it moves, without empty groups", () => {
    const rows = list(task("a", { columnName: "Backlog" }), task("b", { columnName: "In progress" }), task("c", { columnName: "In review" }), task("d", { columnName: "Editing" }), task("e", { done: true }));
    expect(inGroups(rows).map((g) => [g.group, g.rows.map((r) => r.task.id)])).toEqual([["waiting", ["a"]], ["going", ["b", "d"]], ["review", ["c"]], ["finished", ["e"]]]);
    expect(groupOf(task("x", { approvalStatus: "pending" }))).toBe("review");
  });
  it("says when a task changed, never when it was finished", () => {
    const at = (days: number) => changedWords(task("t", { done: true, updatedAt: now - days * DAY }), now);
    expect([at(0), at(1), at(2), at(30)]).toEqual(["changed today", "changed yesterday", "changed 2 days ago", "changed 4 weeks ago"]);
  });
});

describe("what the comments say", () => {
  const words = (row: GaveRow, ...comments: ReturnType<typeof says>[]) => saidOf(row, comments, "me", now).words;
  it("claims nothing before the comments are read", () => expect(saidOf(only(), undefined, "me", now)).toEqual({ words: "" }));
  it("says who answered, and that nobody did only while the work has not begun", () => {
    expect(words(only(), says("me", handoverBody("ben", {}), 2))).toBe("No answer yet");
    expect(words(only(), says("me", handoverBody("ben", {}), 2), says("ben", takeBody("me"), 1))).toBe("Ben has this");
    expect(words(only({ columnName: "Doing" }))).toBe("");
  });
  it("keeps what this person said about finished work, and what came back since", () => {
    const back = [says("ben", finishedBody(["me"], "Two images"), 3), says("me", notYetBody("ben", "The caption"), 2)];
    expect(words(only({ columnName: "Doing" }), ...back)).toBe("You said what is missing 2 days ago");
    expect(words(only({ columnName: "Doing" }), ...back, says("ben", "@{me} Which caption?", 1))).toBe("Ben answered yesterday: you Which caption?");
    expect(words(only({ columnName: "Doing" }), ...back, says("ben", takeBody("me"), 1))).toBe("Ben has this");
    const good = saidOf(only({ done: true }), [says("ben", finishedBody(["me"]), 2), says("me", looksGoodBody("ben"), 1)], "me", now);
    expect(good).toEqual({ words: "You said that it looks good" });
    expect(saidOf(only({ done: true }), back.slice(0, 1), "me", now)).toEqual({ words: "Ben: Two images", look: true });
  });
  it("asks nothing of whoever gave it out once the person who asked for it with a form has answered", () => {
    const row = only({ done: true, notes: "Asked with the form “Design request”.", createdBy: { id: "dana", name: "Dana" } } as never), note = says("ben", finishedBody(["me", "dana"], "Two images"), 2);
    expect(saidOf(row, [note], "me", now)).toMatchObject({ look: true });
    expect(saidOf(row, [note, says("dana", looksGoodBody("ben"), 1)], "me", now)).toEqual({ words: "dana asked for this and says this is it" });
    expect(saidOf(only({ done: true }), [note, says("dana", looksGoodBody("ben"), 1)], "me", now)).toMatchObject({ look: true });
  });
  it("shows the words of a finished note with the people in it named", () => {
    const row = only({ done: true });
    expect(words(row, says("ben", finishedBody(["me"], "Shipped, thanks to @{me} and @{zed}"), 1))).toBe("Ben: Shipped, thanks to you and someone");
    expect(words(row, says("ben", finishedBody(["me"]), 1))).toBe("");
    // Another person cannot say it for the one who has the task, and neither can a bot.
    expect(words(row, says("cara", finishedBody([], "Not mine"), 1), says("ben", finishedBody([], "Bot"), 1, "bot:ben/scout"))).toBe("");
  });
});

describe("asking", () => {
  it("is only for people who may write on the task, and to a person on this portal", () => {
    const at = (ws: string, project = ""): MeWorkspace[] => [{ id: "acct/ws_1", name: "Eng", role: ws, projects: [{ id: "acct/p1", name: "Launch", role: project }] }];
    const may = (w: MeWorkspace[], role = "member", row = only()) => mayAsk(row, w, role);
    expect([may(at("member")), may(at("", "member")), may(at("viewer", "manager")), may([], "admin")]).toEqual([true, true, true, true]);
    expect([may(at("member"), "guest"), may(at("viewer")), may(at("member", "viewer")), may([])]).toEqual([false, false, false, false]);
    expect(may(at("member"), "member", only({ assignee: "user:ben@other.example" as never }))).toBe(false);
  });
});
