import { describe, expect, it } from "vitest";
import { boardTaskId } from "../../core/boardTask";
import { stepsOf } from "../../../../teamboard/src/steps";
import { fitSteps, NOTES_MAX, parseTask, passesAgain, taskNotes, taskTitle, typedTitle } from "./task";
import { reportText, type LastRun } from "./store";
import type { StepResult } from "./replay";

const step = (i: number, state: StepResult["state"], say = `Press “Button ${i}”`, note?: string): StepResult => ({ id: `s${i}`, say, state, ms: 12, ...(note ? { note } : {}) });
const run = (more: Partial<LastRun> = {}): LastRun => ({ ok: false, at: 5, ms: 40, said: "Failed at step 2: could not find “Join now”", steps: [step(1, "passed"), step(2, "failed", "Press “Join now”", "The page has “Start free trial”."), step(3, "skipped")], errors: ["TypeError: x is undefined"], errorsKnown: true, url: "https://shop.example/join", hasPicture: true, ...more });
const long = (n: number, fail: number, wide = 200) => run({ said: `Failed at step ${fail}: gone`, steps: Array.from({ length: n }, (_, i) => step(i + 1, i + 1 < fail ? "passed" : i + 1 === fail ? "failed" : "skipped", `Step ${i + 1} ${"x".repeat(wide)}`)) });

describe("the title", () => {
  it("says which check fails, where and why, in 200 characters", () => {
    expect(taskTitle("Sign up", "Failed at step 4: could not find “Join now”")).toBe("“Sign up” fails at step 4: could not find “Join now”");
    expect(taskTitle("Sign up", "Something else")).toBe("“Sign up” fails");
    const t = taskTitle("Sign up", `Failed at step 4: ${"🙂".repeat(140)}`);
    expect(t.length).toBeLessThanOrEqual(200);
    expect(() => encodeURIComponent(t)).not.toThrow(); // no half of an emoji
    expect(typedTitle("  Fix\nthis  ")).toBe("Fix this");
    expect(typedTitle(" \n ")).toBe("");
  });
});

describe("the notes", () => {
  it("are the person's words, then the report, with where the picture is in place of its last line", () => {
    const n = taskNotes("Sign up", run(), "today", "  Broken since Monday\n- [ ] ask Ana ", "Pictures/a.jpg");
    expect(n.notes).toBe(`Broken since Monday\n- [ ] ask Ana\n\n${reportText("Sign up", run(), "today").trimEnd().replace("A picture of the failing step is kept in Mini.", "Picture: Pictures/a.jpg in Files")}`);
    const none = taskNotes("Sign up", run(), "today", "", null);
    expect(none.notes).toBe(none.report);
    expect(none.notes).not.toMatch(/picture/i);
    expect(none.notes.endsWith("- TypeError: x is undefined")).toBe(true);
  });
  it("hold nothing Board would show as a step to tick, whatever the page wrote", () => {
    const r = run({ steps: [step(1, "failed", "[ ] Buy milk"), step(2, "skipped", "[x] Done")], errors: ["[ ] tick me", "[X] me too"] });
    expect(stepsOf(reportText("A", r, "today"))).not.toEqual([]); // it would without the care taken
    expect(stepsOf(taskNotes("A", r, "today", "", null).notes)).toEqual([]);
  });
  it("leave steps out in the middle, in words, never the failing step or the page's errors", () => {
    const errors = Array.from({ length: 10 }, (_, i) => `Error ${i} ${"e".repeat(300)}`), r = { ...long(180, 150), errors };
    const { notes } = taskNotes("A".repeat(80), r, "today", "w".repeat(2000), `Pictures/${"p".repeat(120)}.jpg`);
    expect(notes.length).toBeLessThanOrEqual(NOTES_MAX);
    expect(notes).toContain("1. Step 1 "); expect(notes).toContain("149. Step 149 "); expect(notes).toMatch(/150\. Step 150 x+ \(FAILED/);
    expect(notes).toMatch(/\n… \d+ steps that passed are left out\n/);
    expect(notes).toContain("… 30 steps that were not run are left out");
    for (const e of errors) expect(notes).toContain(e);
    expect(notes.endsWith(".jpg in Files")).toBe(true);
  });
  it("count what is left out exactly, and leave out nothing that fits", () => {
    for (const [n, fail, most] of [[40, 40, 3000], [40, 1, 3000], [9, 5, 700], [30, 12, 2500], [3, 2, 9000]] as const) {
      const lines = fitSteps(long(n, fail).steps, most), left = lines.map((l) => Number(/^… (\d+) /.exec(l)?.[1] ?? 0)).reduce((a, b) => a + b, 0);
      expect(lines.filter((l) => !l.startsWith("…")).length + left).toBe(n);
      expect(lines.join("\n").length).toBeLessThanOrEqual(most);
      expect(lines.some((l) => l.startsWith(`${fail}. `))).toBe(true);
    }
    expect(fitSteps([step(1, "passed", "a"), step(2, "passed", "b".repeat(300)), step(3, "failed", "c")], 200)[1]).toBe("… 1 step that passed is left out");
  });
});

describe("the remembered task", () => {
  it("is read field by field", () => {
    expect(parseTask({ id: "tsk_1", title: "T", at: 3, failedAt: "Failed at step 2: x", more: 1 })).toEqual({ id: "tsk_1", title: "T", at: 3, failedAt: "Failed at step 2: x" });
    expect(parseTask({ id: "../x", title: "T\u202e", at: "now" })).toEqual({ title: "T", at: 0, failedAt: "" });
    for (const bad of [null, "x", [], {}, { title: "" }, { title: 4 }]) expect(parseTask(bad)).toBeNull();
  });
  it("has an id only when Board itself took the task", () => {
    const output = { task: { id: "tsk_9" } };
    expect(boardTaskId({ handler: "dev.mini.teamboard/teamboard.task.create.v1", output })).toBe("tsk_9");
    expect(boardTaskId({ handler: "dev.mini.teamboardx/a", output })).toBeUndefined();
    expect(boardTaskId({ handler: "acme.tasks/a", output })).toBeUndefined();
    for (const o of [undefined, null, {}, { task: null }, { task: { id: 4 } }, { task: { id: "a b" } }]) expect(boardTaskId({ handler: "dev.mini.teamboard/a", output: o })).toBeUndefined();
  });
  it("is told in one sentence, with when", () => { expect(passesAgain("Sign up", "May 4")).toBe("The page check “Sign up” passes again. It ran on May 4."); });
});
