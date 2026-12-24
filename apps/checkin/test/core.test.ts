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

import { composeDraft, noteCandidates, runCandidates } from "../src/core";
import { focusCandidates } from "../src/yourDay";
describe("smart draft", () => {
  it("parses defensively and composes buckets", () => {
    expect(runCandidates({ nope: 1 })).toBeNull();
    expect(focusCandidates(null)).toBeNull();
    expect(noteCandidates({ notes: [{ id: "n", text: "Plan\nmore" }, 3] })?.[0]?.title).toBe("Plan");
    const runs = runCandidates({ runs: [{ id: "r", title: "Ship", status: "done", endedAt: 1000 }, { id: "x", title: "Err", status: "error" }] }, 2000)!;
    expect(runs.map(r => r.title)).toEqual(["Ship"]);
    expect(composeDraft(runs).done).toBe("- Ship");
  });
});

import { boardCandidates, mergeDraft, selectedByDefault } from "../src/core";
describe("malformed payloads and merging", () => {
  it("returns null for malformed shapes of every source", () => {
    for (const bad of [undefined, null, 5, "x", [], { runs: "x" }, { digests: {} }, { notes: 1 }]) {
      if (!(bad && typeof bad === "object" && !Array.isArray(bad))) { expect(runCandidates(bad)).toBeNull(); expect(focusCandidates(bad)).toBeNull(); expect(noteCandidates(bad)).toBeNull(); }
    }
    expect(boardCandidates({})).toBeNull();
    expect(runCandidates({ runs: "x" })).toBeNull();
    expect(focusCandidates({ digests: {} })).toBeNull();
    expect(noteCandidates({ notes: 1 })).toBeNull();
    expect(boardCandidates([null, 1, { id: 1 }, { id: "a", title: "" }])).toEqual([]);
    expect(focusCandidates({ digests: [null, { id: "f" }] })).toEqual([]);
  });
  it("only board items are selected by default", () => {
    const b = boardCandidates([{ id: "a", title: "A", column: "todo" }])![0];
    expect(selectedByDefault(b)).toBe(true);
    expect(selectedByDefault(noteCandidates({ notes: [{ id: "n", text: "N" }] })![0])).toBe(false);
  });
  it("appends without duplicating or removing typed text", () => {
    expect(mergeDraft({ done: "- Mine\n- A", next: "", blockers: "" }, { done: "- A\n- B", next: "- C", blockers: "" })).toEqual({ done: "- Mine\n- A\n- B", next: "- C", blockers: "" });
  });
});

describe("board tasks with missing or odd fields", () => {
  it("keeps a board task that has no column, labels or due date instead of throwing", () => {
    expect(boardCandidates([{ id: "a", title: "A" }])).toEqual([{ key: "board:a", source: "board", bucket: "today", title: "A", detail: undefined }]);
    expect(boardCandidates([{ id: "b", title: "B", column: 3, labels: "blocked", due: 20260101 }], "done", "2026-02-01")?.[0]?.bucket).toBe("today");
    expect(boardCandidates([{ id: "c", title: "C", column: "todo", labels: [1, "Blocked"] }])?.[0]?.bucket).toBe("blockers");
  });
});
