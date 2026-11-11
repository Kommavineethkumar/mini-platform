import { describe, expect, it } from "vitest";
import { draft, explain, markdown, readiness, type Task } from "../src/core";
const task = (id: string, column: string, rest: Partial<Task> = {}): Task => ({ id, title: id, column, ...rest });
describe("check-in and release calculations", () => {
  it("drafts completed, upcoming, blocked and overdue tasks", () => {
    const d = draft([task("Finished", "done"), task("Working", "doing"), task("Waiting", "todo", { blocked: true }), task("Late", "todo", { due: "2026-01-01" })], "done", "2026-02-01");
    expect(d).toEqual({ done: "- Finished", next: "- Working", blockers: "- Waiting\n- Late", suggestedHealth: "off_track" });
    expect(draft([task("Late", "todo", { due: "2026-01-01" })], "done", "2026-02-01").suggestedHealth).toBe("at_risk");
  });
  it("formats a readable check-in with empty sections", () => {
    expect(markdown({ done: "- Done", next: "", blockers: "  " })).toBe("## Completed\n- Done\n\n## Up next\nNone\n\n## Blockers\nNone");
  });
  it("explains both snapshot and project-update secret refusals", () => {
    expect(explain({ detail: { reason: "secret_detected", paths: ["body.text"] } })).toContain("body.text");
    expect(explain({ detail: { code: "secret_detected" } })).toContain("Remove it");
  });
  it("recognizes native risk and approval fields alongside labels", () => {
    const pending = task("pending", "done", { risk: "high", approvalStatus: "pending" });
    expect(readiness([pending], [])).toMatchObject({ unapproved: 1, ready: false });
    expect(readiness([{ ...pending, approvalStatus: "approved" }], [])).toMatchObject({ unapproved: 0, ready: true });
    expect(readiness([task("snake case", "done", { risk: "high", approval_status: "approved" })], []).unapproved).toBe(0);
    expect(readiness([task("label", "done", { labels: ["high risk", "approved"] })], []).unapproved).toBe(0);
  });
  it("requires tasks and every gate, including human sign-off", () => {
    const tasks = [task("done", "done"), task("risk", "todo", { blocked: true, due: "2026-01-01", labels: ["high risk"] })];
    const sign = [{ id: "1", title: "QA", reviewedAt: null }];
    expect(readiness(tasks, sign, "done", "2026-02-01")).toMatchObject({ total: 2, done: 1, blocked: 1, overdue: 1, unapproved: 1, unsigned: 1, ready: false });
    expect(readiness([task("done", "done")], [{ ...sign[0]!, reviewedAt: 1 }])).toMatchObject({ ready: true });
    expect(readiness([], []).ready).toBe(false);
    expect(readiness([task("high risk", "done", { labels: ["high risk"] })], []).unapproved).toBe(1);
  });
});
