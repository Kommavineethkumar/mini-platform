// "Make a task" on a blocker: what the Board is given, what is kept, and what Mini's answers mean.
import { describe, expect, it } from "vitest";
import { blockerRows, boardWords, lineKey, readKept, readMade, retryKey, taskInput, taskNamed, withKept } from "../src/blockerTasks";
import { markdown } from "../src/core";

const body = (done: string, next: string, blockers: string) => markdown({ done, next, blockers });

describe("the lines", () => {
  it("keeps every line as written, with the lines under it, and offers a task only for a blocker", () => {
    const rows = blockerRows(body("", "", "- Waiting for the contract\n  They need the letter\n\n- waiting for the contract.\nNo access to photos\n- None"));
    expect(rows.map(r => [r.entry?.text, r.lines])).toEqual([
      ["Waiting for the contract", ["- Waiting for the contract", "  They need the letter"]], [undefined, ["- waiting for the contract."]],
      ["No access to photos", ["No access to photos"]], [undefined, ["- None"]]]);
    expect(blockerRows(body("", "", "- One\n- Two\n- Three"), 2)).toHaveLength(2);
    expect(blockerRows("Weekly check text")).toEqual([]);
  });
  it("tells one line from another by its words, and keeps none of them", () => {
    expect(lineKey("- Waiting for the contract")).toBe(lineKey("waiting for the contract."));
    expect(lineKey("Waiting for a contract")).not.toBe(lineKey("Waiting for the contract"));
    const key = retryKey({ account: "acct", workspace: "w".repeat(300), project: "p" }, lineKey("Secret plan"), 3);
    expect(key).toMatch(/^checkin\.blocker:[a-z0-9]+:[a-z0-9]+:3$/);
    expect(key).not.toMatch(/secret|plan/i);
    expect(retryKey({ workspace: "one" }, "x", 0)).not.toBe(retryKey({ workspace: "two" }, "x", 0));
  });
});

it("gives the Board the line as the title, and what does not fit as notes", () => {
  expect(taskInput({ text: "No access", more: [] })).toEqual({ title: "No access" });
  expect(taskInput({ text: "No access", more: ["Asked Tuesday"] })).toEqual({ title: "No access", notes: "Asked Tuesday" });
  // Half a character is no text the Board takes.
  expect(taskInput({ text: "No access", more: [`${"a".repeat(1999)}🚀`] }).notes).toBe("a".repeat(1999));
  const long = taskInput({ text: "a".repeat(260), more: [] });
  expect([long.title.length, long.notes?.length]).toEqual([200, 260]);
  expect(taskNamed([{ id: "t1", title: "No access." }], { text: "no access", more: [] })?.id).toBe("t1");
});

it("says which board and who sees it", () => {
  expect(boardWords({ personal: true, project: false })).toBe("A task goes on your own board on this device. Only you see it.");
  expect(boardWords({ personal: false, project: true, name: "Website launch" })).toBe("A task goes on the “Website launch” board, where everyone in the project can see it.");
  expect(boardWords({ personal: false, project: false })).toBe("A task goes on this workspace’s board, where everyone in the workspace can see it.");
});

it("reads what was kept without trusting it, and keeps the newest", () => {
  expect(readKept({ a: { n: 1, task: "t", at: 5 }, b: { n: -1 }, c: null, d: { n: 0, task: 4 } })).toEqual({ a: { n: 1, task: "t", at: 5 }, d: { n: 0, at: 0 } });
  for (const bad of [null, "x", [1]]) expect(readKept(bad)).toEqual({});
  let all = {};
  for (let i = 0; i < 205; i++) all = withKept(all, `k${i}`, { n: 0, at: i });
  expect(Object.keys(all)).toHaveLength(200);
  expect(all).not.toHaveProperty("k0");
});

it("knows a made task from one that may have been made, one to ask about and one refused", () => {
  const conflict = (detail: object) => ({ status: "denied", error: { code: "conflict", detail } });
  expect(readMade({ status: "ok", output: { task: { id: "t1", title: "X", updatedAt: 3 } } })).toEqual({ is: "made", task: { id: "t1", title: "X", updatedAt: 3 } });
  expect(readMade({ status: "pending", request: "r1" })).toEqual({ is: "ask", request: "r1" });
  expect(readMade(conflict({ reason: "already_ran", outcome: "ok" }))).toEqual({ is: "made" });
  expect(readMade(conflict({ reason: "already_ran", outcome: "error", errorCode: "invalid_input" }))).toEqual({ is: "again" });
  expect(readMade(conflict({ reason: "already_ran", outcome: "error", errorCode: "timeout" }))).toEqual({ is: "unsure", over: true });
  expect(readMade(conflict({ reason: "in_progress" }))).toEqual({ is: "unsure" });
  expect(readMade({ status: "error", error: { code: "invalid_input", message: "Priority is required." } })).toEqual({ is: "refused", message: "Priority is required." });
  expect(readMade(null)).toMatchObject({ is: "refused" });
});
