// A run told in plain lines (ui/run/history.ts): the words, and that the lines' time and cost add up to the run's.
import { describe, expect, it } from "vitest";
import type { HookLogEntry } from "../src/core/hook-log";
import type { Run, Step } from "../src/core/types";
import { historyOf, type HistoryWords } from "../src/ui/run/history";

const words: HistoryWords = { dur: (ms) => `${Math.round(ms / 1000)}s`, title: (s) => s.title, text: (t) => t, check: (e) => `A check: ${e.outcome}` };
let seq = 0;
const step = (o: Partial<Step>): Step => ({ id: `s${++seq}`, kind: "tool", title: "A step", status: "ok", startedAt: 0, endedAt: 0, ...o });
const model = (from: number, to: number, input = 1000, output = 100): Step => step({ kind: "model", action: "claude-sonnet", title: "Model", startedAt: from, endedAt: to, tokens: { inputTokens: input, outputTokens: output } });
const read = (from: number, to: number, title: string, action = "files.read.v1"): Step => step({ action, title, risk: "read", startedAt: from, endedAt: to, input: { path: title } });
function run(parts: (Step | string)[], o: Partial<Run> = {}): Run {
  const steps = parts.filter((p): p is Step => typeof p !== "string");
  return {
    id: "r", conversationId: "c", title: "T", prompt: "P", status: "done", startedAt: 0, endedAt: 10_000, mode: "full", research: false, maxSteps: 25, model: "claude-sonnet",
    steps, segments: parts.flatMap((p): Run["segments"] => (typeof p === "string" ? [{ type: "text", text: p }] : p.kind === "model" ? [] : [{ type: "step", stepId: p.id }])),
    tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  };
}
const told = (r: Run, checks: HookLogEntry[] = [], now = 20_000) => historyOf(r, words, now, checks).lines.map((l) => [l.words, l.note].filter(Boolean).join(" | "));

describe("a run told in plain lines", () => {
  it("puts looks together, names what was done, and ends with the answer", () => {
    const r = run([model(0, 1000), read(1000, 2000, "a.txt"), read(2000, 3000, "b.txt"), model(3000, 4000), step({ action: "notes.create.v1", title: "Create a note · Totals", risk: "write_local", startedAt: 4000, endedAt: 6000 }), model(6000, 10_000), "The total is 12."]);
    const h = historyOf(r, words, 0);
    expect(h.lines.map((l) => l.words)).toEqual(["Looked at 2 files", "Create a note · Totals", "Wrote the answer"]);
    expect(h.lines.map((l) => l.ms)).toEqual([3000, 3000, 4000]);
    expect(h.headline).toBe("Done in 10s. 1 other change.");
  });

  it("the lines' cost adds up to the run's own", () => {
    const r = run([model(0, 1, 50_000), read(1, 2, "a.txt"), model(2, 3, 80_000), "Done."], { cost: { usd: 0.5, unpriced: false } });
    const h = historyOf(r, words, 0);
    expect(h.usd).toBe(0.5);
    expect(h.lines.reduce((n, l) => n + l.usd, 0)).toBeCloseTo(0.5);
  });

  it("says what went wrong, what was refused and what waited, in words", () => {
    expect(told(run([
      step({ title: "Delete a file", status: "denied", waits: [{ from: 0, to: 1 }] }),
      step({ title: "Send mail", status: "denied", error: "Your rule does not allow it." }),
      step({ title: "Open a page", status: "error", error: "The page did not answer. Try later." }),
      step({ title: "Pay a bill", waits: [{ from: 0, to: 5000 }], endedAt: 6000 }),
      step({ title: "Post", unsettled: true }),
      step({ title: "Rename", takenBack: true }),
      step({ title: "Remove a bill", check: { state: "nothing", why: "No bill has that name." } }),
    ]))).toEqual([
      "Delete a file | You said no, so it was not done.",
      "Send mail | Not allowed, so it was not done.",
      "Open a page | It did not work. The page did not answer.",
      "Pay a bill | Waited 5s for your OK.",
      "Post | It was started. Mini could not see whether it took effect.",
      "Rename | Put back again.",
      "Remove a bill | The app says it changed nothing. No bill has that name.",
    ]);
  });

  it("tells the question it asked and the answer, what you added, and the room it made", () => {
    const ask = step({ virtual: "ask", action: "agent.ask_user.v1", title: "Asked you: Which Sam?", ask: { prompt: "Which Sam?" }, summary: "Sam Lee" });
    const r = run([ask, step({ kind: "model", action: "compact", title: "Summarise earlier messages", summary: "4 messages summarized", startedAt: 0, endedAt: 2000 }), read(2000, 3000, "a.txt")]);
    r.segments.push({ type: "steer", text: "Also the blue one." });
    expect(told(r)).toEqual(["Asked you: Which Sam? | You said: Sam Lee", "Shortened the earlier conversation to make room", "a.txt", "You added: Also the blue one."]);
  });

  it("puts what an automatic check did after the step it was about, and only this run's", () => {
    const e = (id: string, at: number, outcome: HookLogEntry["outcome"], runId = "r"): HookLogEntry => ({ id, at, hook: "h", source: "user", event: "PreToolUse", outcome, runId });
    const r = run([step({ title: "One", endedAt: 1000 }), step({ title: "Two", startedAt: 1000, endedAt: 3000 })]);
    expect(told(r, [e("c", 9000, "checked"), e("a", 900, "stopped"), e("x", 900, "stopped", "other"), e("b", 950, "ran")])).toEqual(["One", "A check: stopped", "Two", "A check: checked"]);
  });

  it("leaves out the run's own upkeep and keeps its time", () => {
    const r = run([model(0, 1000), step({ action: "agent.todo.v1", virtualKind: "upkeep", title: "Update the checklist", startedAt: 1000, endedAt: 1100 }), read(1100, 2000, "a.txt")]);
    const h = historyOf(r, words, 0);
    expect(h.lines).toHaveLength(1);
    expect(h.lines[0]?.ms).toBe(2000);
  });

  it("says where a run is while it goes", () => {
    const going = run([model(0, 1000), step({ title: "Add an event", status: "waiting", endedAt: undefined, startedAt: 1000 })], { status: "waiting", endedAt: undefined });
    expect(historyOf(going, words, 5000)).toMatchObject({ headline: "Waiting for you · 5s so far.", lines: [{ words: "Add an event", note: "Waiting for you.", live: true, ms: 5000 }] });
    const thinking = run([model(0, 1000), read(1000, 2000, "a.txt")], { status: "running", endedAt: undefined });
    expect(told(thinking, [], 5000)).toEqual(["a.txt", "Working out what to do next"]);
  });
});
