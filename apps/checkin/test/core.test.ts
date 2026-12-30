import { describe, expect, it } from "vitest";
import { explain, markdown, oneLine, readiness, type Task } from "../src/core";
const task = (id: string, column: string, rest: Partial<Task> = {}): Task => ({ id, title: id, column, ...rest });
describe("check-in and release calculations", () => {
  it("formats a readable check-in with empty sections", () => {
    expect(markdown({ done: "- Done", next: "", blockers: "  " })).toBe("## Completed\n- Done\n\n## Up next\nNone\n\n## Blockers\nNone");
  });
  it("cuts a long title between characters, as a check-in with half an emoji cannot be posted", () => {
    expect(oneLine(`${"a".repeat(138)}😀 more`)).toBe(`${"a".repeat(138)}…`);
  });
  it("says what to do when the portal or Mini did not answer", () => {
    expect(explain({ code: "upstream_error", message: "Could not reach the portal: timeout: global" })).toBe("The portal could not be reached. Check your connection, then try again.");
    expect(explain({ code: "network_error", message: "Could not reach the Mini host (127.0.0.1)" })).toBe("Mini did not answer. Wait a moment, then try again.");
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
    expect(readiness([task("done", "done")], [{ ...sign[0], reviewedAt: 1 }])).toMatchObject({ ready: true });
    expect(readiness([], []).ready).toBe(false);
    expect(readiness([task("high risk", "done", { labels: ["high risk"] })], []).unapproved).toBe(1);
  });
});

import { composeDraft, noteCandidates, runCandidates } from "../src/core";
import { focusCandidates } from "../src/yourDay";
describe("smart draft", () => {
  it("parses defensively and composes buckets", () => {
    expect(runCandidates({ nope: 1 }, 0)).toBeNull();
    expect(focusCandidates(null, 0, 1)).toBeNull();
    expect(noteCandidates({ notes: [{ id: "n", text: "Plan\nmore" }, 3] }, 0)?.[0]?.title).toBe("Plan");
    const runs = runCandidates({ runs: [{ id: "r", title: "Ship", status: "done", endedAt: 1000 }, { id: "x", title: "Err", status: "error" }, { id: "o", title: "Old", status: "done", endedAt: 400 }] }, 500)!;
    expect(runs.map(r => r.title)).toEqual(["Ship"]);
    expect(composeDraft(runs).done).toBe("- Ship");
  });
});

import { mergeDraft, selectedByDefault } from "../src/core";
describe("malformed payloads and merging", () => {
  it("returns null for malformed shapes of every source", () => {
    for (const bad of [undefined, null, 5, "x", [], { runs: "x" }, { digests: {} }, { notes: 1 }]) {
      if (!(bad && typeof bad === "object" && !Array.isArray(bad))) { expect(runCandidates(bad, 0)).toBeNull(); expect(focusCandidates(bad, 0, 1)).toBeNull(); expect(noteCandidates(bad, 0)).toBeNull(); }
    }
    expect(runCandidates({ runs: "x" }, 0)).toBeNull();
    expect(focusCandidates({ digests: {} }, 0, 1)).toBeNull();
    expect(noteCandidates({ notes: 1 }, 0)).toBeNull();
    expect(focusCandidates({ digests: [null, { id: "f" }] }, 0, 1)).toEqual([]);
  });
  it("only board items are selected by default", () => {
    const board = { key: "board:a", source: "board", bucket: "today", title: "A" } as const;
    expect(selectedByDefault(board)).toBe(true);
    expect(selectedByDefault({ ...board, rest: true })).toBe(false);
    expect(noteCandidates({ notes: [{ id: "n", text: "N" }] }, 0)?.map(selectedByDefault)).toEqual([false]);
  });
  it("appends without duplicating or removing typed text", () => {
    expect(mergeDraft({ done: "- Mine\n- A", next: "", blockers: "" }, { done: "- A\n- B", next: "- C", blockers: "" })).toEqual({ done: "- Mine\n- A\n- B", next: "- C", blockers: "" });
  });
});
