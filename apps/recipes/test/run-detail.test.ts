// "What this run found" (Labs): only from what the history keeps, compared with the last run that finished.
import { describe, expect, it } from "vitest";
import { type RunRecord, type StepResult, slimOutput } from "../src/core";
import { changeWords, diffRun, diffValues, hasDetail, keptOutput, lastGood, maybeShort } from "../src/runDiff";

const step = (output: unknown, o: Partial<StepResult> = {}): StepResult => ({ action: "notes.list.v1", label: "List", status: "ok", output, ms: 1, ...o });
const rec = (id: string, steps: StepResult[], o: Partial<RunRecord> = {}): RunRecord => ({ id, recipeId: "r", at: 1, durationMs: 1, via: "schedule", status: "ok", summary: "", steps, ...o });
const words = (a: unknown, b: unknown) => diffValues(a, b).map(changeWords);

describe("what is different", () => {
  it("matches a list's items by id, then says what is new, gone and changed", () => {
    const a = { notes: [{ id: 1, title: "Plan", status: "Open" }, { id: 2, title: "Old" }], count: 2 };
    const b = { notes: [{ id: 3, title: "New" }, { id: 1, title: "Plan", status: "Done" }], count: 2 };
    expect(words(a, b)).toEqual(["Notes: New is new", "Notes, Plan, Status: was Open, now Done", "Notes: Old is gone"]);
  });
  it("matches by title when the ids are new on every run, and leaves out ids, times and secrets", () => {
    expect(words([{ id: "x1", title: "A", at: 1 }, { id: "x2", title: "B" }], [{ id: "y1", title: "A", at: 2 }, { id: "y2", title: "B" }])).toEqual([]);
    expect(words({ runId: "a", durationMs: 5, token: "abc", fetchedAt: 1 }, { runId: "b", durationMs: 9, token: "xyz", fetchedAt: 2 })).toEqual([]);
  });
  it("compares a text by its lines, and says so when only the end of a long one changed", () => {
    expect(words("- a\n- b", "- a\n- c")).toEqual(["c is new", "b is gone"]);
    expect(words("### Trip\n- [ ] Buy tickets", "### Trip\n- [ ] Buy tickets\n### More\n- [ ] Phone the vet\n1. #launch\n-5 degrees")).toEqual(["More is new", "Phone the vet is new", "#launch is new", "-5 degrees is new"]);
    expect(words("x".repeat(100), `${"x".repeat(100)}y`)).toEqual(["changed"]);
    expect(words({ total: 3 }, { total: 4 })).toEqual(["Total: was 3, now 4"]);
  });
  it("handles order, repeats, empties and a changed shape", () => {
    expect(words(["a", "b", "a"], ["b", "a", "a"])).toEqual([]);
    expect(words(["a", "a"], ["a"])).toEqual(["a is gone"]);
    expect(words({ a: null, b: "" }, { b: [] })).toEqual([]);
    expect(words({ a: null }, { a: ["x"] })).toEqual(["A: x is new"]);
    expect(words({ a: "x" }, {})).toEqual(["A: x is gone"]);
    expect(words([1], { n: 1 })).toEqual(["was 1 item, now details"]);
    expect(diffValues(Array.from({ length: 500 }, (_, i) => ({ a: i })), []).length).toBe(500);
  });
});

describe("which run", () => {
  const old = rec("1", [step({ n: 1 })]), bad = rec("2", [step({ n: 2 })], { status: "error" }), now = rec("3", [step({ n: 3 })]);
  it("is the last one before it that finished, never a failed or a later one", () => {
    expect(lastGood([now, bad, old], now)?.id).toBe("1");
    expect(lastGood([now, bad, old], old)).toBeUndefined();
    expect(diffRun([now, bad, old], now)?.changes.map((c) => changeWords(c.change))).toEqual(["N: was 1, now 3"]);
    expect(diffRun([bad], bad)).toBeNull();
    expect(lastGood([now], rec("other", []))).toBeUndefined();
  });
  it("compares only steps both runs did: a recipe edited since is not mixed up", () => {
    const edited = rec("3", [step({ n: 3 }, { action: "files.list.v1" }), step({ n: 9 }, { status: "skipped" })]);
    expect(diffRun([edited, rec("1", [step({ n: 1 }), step({ n: 1 })])], edited)).toMatchObject({ compared: 0, changes: [] });
  });
  it("tells what a step gave twice, as a list and as its text, once and by what it says", () => {
    const had = { text: "- Buy tickets", todos: [{ noteId: "n1", text: "Buy tickets" }] };
    const has = { text: "- Buy tickets\n- Phone the vet", todos: [{ noteId: "n1", text: "Buy tickets" }, { noteId: "n2", text: "Phone the vet" }] };
    const run = rec("2", [step(has)]);
    expect(diffRun([run, rec("1", [step(had)])], run)?.changes.map((c) => changeWords(c.change))).toEqual(["Text: Phone the vet is new"]);
    expect(words({ todos: had.todos }, { todos: has.todos })).toEqual(["Todos: Phone the vet is new"]);
  });
  it("a run that kept only its line has nothing to open", () => {
    expect([hasDetail(rec("1", [])), hasDetail(rec("1", [], { text: " " })), hasDetail(rec("1", [], { text: "Hi" })), hasDetail(old)]).toEqual([false, false, true, true]);
  });
});

describe("what the history cut", () => {
  it("reads a cut text back and never compares it", () => {
    const long = `Line "one"\n${"é\t".repeat(2000)}`;
    const kept = slimOutput(long);
    const r = keptOutput(kept);
    expect(r.cut).toBe(true);
    expect(String(r.value).startsWith('Line "one"\né\t')).toBe(true);
    const a = rec("2", [step(kept)]);
    expect(diffRun([a, rec("1", [step("short")])], a)).toMatchObject({ compared: 0, tooLong: ["List"], changes: [] });
    // Cut in the middle of an escape.
    for (let n = 1990; n < 2000; n++) expect(keptOutput(slimOutput(`${"a".repeat(n)}\u0001${"b".repeat(50)}`)), String(n)).toMatchObject({ cut: true, value: expect.stringMatching(/^a+/) });
    expect(keptOutput(slimOutput({ a: "x".repeat(3000) }))).toMatchObject({ cut: true });
    expect(keptOutput("ends in a dot dot dot…")).toEqual({ value: "ends in a dot dot dot…", cut: false });
  });
  it("warns when a long list may have lost its end", () => {
    const items = (from: number) => ({ items: Array.from({ length: 80 }, (_, i) => ({ id: i + from, title: `Item number ${i + from}` })) });
    const a = rec("2", [step(slimOutput(items(1)))]);
    const d = diffRun([a, rec("1", [step(slimOutput(items(0)))])], a);
    expect(d?.short).toBe(true);
    expect(maybeShort({ items: [1, 2] })).toBe(false);
    expect(maybeShort({ text: "x".repeat(1500) })).toBe(false);
  });
  it("never tells a secret whose name is kept beside it", () => {
    const at = (value: string) => ({ headers: [{ name: "Authorization", value }, { name: "Age", value }] });
    expect(diffValues(at("zebra1"), at("zebra2"))).toEqual([{ kind: "changed", where: "Headers, Age, Value", before: "zebra1", after: "zebra2" }]);
  });
});
