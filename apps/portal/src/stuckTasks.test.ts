import { expect, it } from "vitest";
import { canHelpBody, type HandoverComment } from "@mini/briefs/handover";
import { STUCK_READS, inTurn, mayBeStuck, stuckRows } from "./stuckTasks";
import type { OrgTask } from "./types";

const DAY = 86_400_000, NOW = 1_800_000_000_000;
const task = (id: string, o: Partial<OrgTask> = {}): OrgTask => ({ id, title: id, workspaceId: "ws", projectId: "p1", columnName: "Doing", updatedAt: NOW, commentCount: 1, assignee: "user:ben", assigneeLabel: "Ben", ...o }) as OrgTask;
const said = (body: string, days = 1, who = "ben"): HandoverComment => ({ id: `${who}${days}${body}`, author: { id: who, name: who }, body, createdAt: NOW - days * DAY });
const stuck = (days = 1) => said("I'm stuck: no key\nStatus: Doing", days);

it("reads only open tasks of this project that a person here has and somebody commented on, what changed last first, and never more than it may", () => {
  const no = [task("done", { done: true }), task("quiet", { commentCount: 0 }), task("free", { assignee: null as never }), task("bot", { assignee: "bot:ben/helper" as never }), task("far", { assignee: "user:ben@other.example" as never }), task("other", { projectId: "p2" })];
  expect(mayBeStuck([...no, task("old", { updatedAt: NOW - 90 * DAY }), task("new")], "acct/p1").map((t) => t.id)).toEqual(["new", "old"]);
  expect(mayBeStuck(Array.from({ length: 60 }, (_, i) => task(`t${i}`)), "p1")).toHaveLength(STUCK_READS);
});

it("lists whoever has waited longest first, and says nothing of a task that was not read", () => {
  const all: Record<string, HandoverComment[]> = { a: [stuck(1)], b: [stuck(3), said(canHelpBody("ben"), 2, "cy")], c: [stuck(2), said("On track.\nStatus: Doing", 1)] };
  const rows = stuckRows([task("a"), task("b"), task("c"), task("unread")], (id) => all[id], NOW);
  expect(rows.map((r) => [r.task.id, r.stuck.words, r.stuck.helpers.length])).toEqual([["b", "no key", 1], ["a", "no key", 0]]);
});

it("drops one that went to somebody else or on to a review, and keeps one that was moved to Blocked", () => {
  const of = (o: Partial<OrgTask>) => stuckRows([task("a", o)], () => [stuck()], NOW).length;
  expect([of({ assignee: "user:cy" }), of({ columnName: "In review" }), of({ columnName: "Blocked" })]).toEqual([0, 0, 1]);
});

it("reads a few at a time, in order, also when one fails", async () => {
  let now = 0, most = 0;
  const started: number[] = [];
  const read = inTurn(async (n: number) => { started.push(n); most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 1)); now--; if (n === 1) throw new Error("offline"); return n; }, 2);
  const got = await Promise.allSettled([0, 1, 2, 3, 4].map((n) => read(n)));
  expect(most).toBe(2);
  expect(started).toEqual([0, 1, 2, 3, 4]);
  expect(got.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled", "fulfilled"]);
});
