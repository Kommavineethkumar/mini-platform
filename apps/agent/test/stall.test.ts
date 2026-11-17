import { describe, expect, it } from "vitest";
import { StallDetector } from "../src/core/stall";
import { NoProgressDetector } from "../src/core/resilience";

const read = (d: StallDetector, path = "a", result: unknown = "same") => d.noteToolCall("files.read.v1", { path }, result);

describe("StallDetector", () => {
  it("detects identical reads with normalized names and stable nested argument keys", () => {
    const d = new StallDetector();
    expect(d.noteToolCall(" Files__Read__v1 ", { path: "a", range: { end: 2, start: 1 } }, { b: 2, a: 1 })).toBe(false);
    expect(d.noteToolCall("files.read.v1", { range: { start: 1, end: 2 }, path: "a" }, { a: 1, b: 2 })).toBe(false);
    expect(d.noteToolCall("files.read.v1", { path: "a", range: { end: 2, start: 1 } }, { a: 1, b: 2 })).toBe(true);
    expect(d.isStalled()).toBe(true);
  });

  it.each([2, 3])("detects a period %i cycle repeated three times", (period) => {
    // A higher individual threshold exercises cycle detection independently.
    const d = new StallDetector({ repetitions: 4 });
    for (let i = 0; i < period * 3 - 1; i++) expect(read(d, String(i % period))).toBe(false);
    expect(read(d, String(period - 1))).toBe(true);
  });

  it("clears history after a write using the existing risk classification", () => {
    const d = new StallDetector();
    read(d);
    read(d);
    expect(d.noteToolCall("files.write.v1", { path: "a" }, "ok", { sideEffect: "local" })).toBe(false);
    expect(read(d)).toBe(false);
    expect(read(d)).toBe(false);
    expect(read(d)).toBe(true);
  });

  it("clears all history when a call's result changes", () => {
    const d = new StallDetector();
    read(d, "a");
    read(d, "b");
    read(d, "a");
    read(d, "b");
    expect(read(d, "a", "changed")).toBe(false);
    expect(read(d, "b")).toBe(false);
    expect(read(d, "b")).toBe(false);
  });

  it("honors declared read-only actions", () => {
    const d = new StallDetector();
    for (let i = 0; i < 3; i++) d.noteToolCall("custom.execute.v1", {}, "ok", { sideEffect: "none" });
    expect(d.isStalled()).toBe(true);
  });

  it("keeps a stall visible through another unchanged read in the same batch", () => {
    const d = new StallDetector();
    read(d);
    read(d);
    read(d);
    expect(read(d, "b")).toBe(true);
  });

  it("forgets fingerprints outside the bounded window", () => {
    const d = new StallDetector();
    read(d);
    read(d);
    for (let i = 0; i < 12; i++) read(d, `other-${i}`);
    expect(read(d)).toBe(false);
  });

  it("issues one correction, then stops on a fresh stall, and supports reset", () => {
    const d = new NoProgressDetector();
    const call = () => d.noteToolCall("files.read.v1", {}, false, { result: "same" });
    for (let i = 0; i < 3; i++) call();
    d.checkStall();
    expect(d.correctiveNote).toContain("change approach or give a final answer");
    expect(d.stuck).toBe(false);
    call();
    d.checkStall();
    expect(d.stuck).toBe(false);
    call();
    call();
    d.checkStall();
    expect(d.stuck).toBe(true);
    expect(d.errorClass).toBe("no_progress");
    d.reset();
    expect(d.stuck).toBe(false);
    expect(d.stall.isStalled()).toBe(false);
    expect(d.correctiveNote).toBeUndefined();
  });
});

describe("NoProgressDetector stall episodes", () => {
  it("clears the corrective note after progress, so a later loop is warned again before stopping", async () => {
    const { NoProgressDetector } = await import("../src/core/resilience");
    const d = new NoProgressDetector();
    const read = () => d.noteToolCall("files.read.v1", { path: "a.ts" }, false, { result: "same", info: { sideEffect: "none" } });
    for (let i = 0; i < 3; i++) read();
    d.checkStall();
    expect(d.correctiveNote).toBeTruthy();
    expect(d.stuck).toBe(false);
    d.noteToolCall("files.write.v1", { path: "a.ts", content: "x" }, false, { result: "ok", info: { sideEffect: "local" } });
    d.checkStall();
    expect(d.correctiveNote).toBeUndefined();
    for (let i = 0; i < 3; i++) read();
    d.checkStall();
    expect(d.correctiveNote).toBeTruthy();
    expect(d.stuck).toBe(false);
  });
});

describe("stall warning after a changed read", () => {
  it("treats a changed result after the warning as progress", () => {
    const d = new NoProgressDetector();
    const read = (result: string) => d.noteToolCall("files.read.v1", { path: "a.ts" }, false, { result, info: { sideEffect: "none" } });
    for (let i = 0; i < 3; i++) read("old");
    d.checkStall();
    expect(d.correctiveNote).toBeTruthy();
    for (let i = 0; i < 3; i++) read("new");
    d.checkStall();
    expect(d.stuck).toBe(false);
    expect(d.correctiveNote).toBeTruthy();
  });
});
