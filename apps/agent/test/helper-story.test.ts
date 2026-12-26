// Labs: A helper's work, told in order (`labsHelperStory`): the story read from a helper's run, where each figure of its answer
// was read, and the steps it suggests. Pure parts; the page is in helper-story.ui.test.tsx.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readSettings } from "../src/core/settings";
import type { Run, Step } from "../src/core/types";
import { doStepsLabel, helperStoryOn, planIn, planMessage, planSent, readName, readsOf, storyOf } from "../src/ui/agents/story";
import { cutAtFigures, isWhole, linesOf, linesOfText, tokensIn, traceAnswer, traceCount, traceLine, type Read } from "../src/ui/agents/trace";

const step = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 1, endedAt: 2, action: "files.read.v1", ...o } as Step);
const seg = (stepId: string) => ({ type: "step", stepId }) as const;
const say = (text: string) => ({ type: "text", text }) as const;
const run = (steps: Step[], segments: Run["segments"], status: Run["status"] = "done"): Pick<Run, "steps" | "segments" | "status"> => ({ steps, segments, status });
const read = (name: string, text: string, o: Partial<Read> = {}): Read => ({ stepId: name, name, lines: linesOf(text), whole: true, ...o });
const verdicts = (answer: string, reads: Read[]) => Object.fromEntries([...traceAnswer(answer, reads)].map(([k, f]) => [k, f.verdict]));

describe("the switch", () => {
  it("is off unless it is a stored true, and the manifest says so", () => {
    for (const v of [undefined, null, {}, { labsHelperStory: "true" }, { labsHelperStory: 1 }]) expect(helperStoryOn(v as never)).toBe(false);
    expect(helperStoryOn({ labsHelperStory: true })).toBe(true);
    expect(readSettings({}).labsHelperStory).toBe(false);
    expect(readSettings({ labsHelperStory: true }).labsHelperStory).toBe(true);
    expect(manifest.settings.find((s) => s.key === "labsHelperStory")).toMatchObject({ type: "boolean", default: false });
  });
});

describe("figures in a text", () => {
  const found = (s: string) => tokensIn(s).map((t) => `${t.kind}:${t.key}`);
  it("reads money, shares, times, dates and scaled numbers", () => {
    expect(found("$48,200 a month")).toEqual(["number:48200"]);
    expect(found("about $1.2m, €3bn and 48.2k")).toEqual(["number:1200000", "number:3000000000", "number:48200"]);
    expect(found("18% or 4.5 percent")).toEqual(["percent:18", "percent:4.5"]);
    expect(found("at 9:05 on 2026-12-24, until 10:30:15")).toEqual(["time:09:05", "date:2026-12-24", "time:10:30:15"]);
    expect(found("₹12,50,000")).toEqual(["number:1250000"]);
  });
  it("leaves names, versions and minutes alone", () => {
    expect(found("A100 p95 v2 x86_64 H2O 13th")).toEqual([]);
    expect(found("version 1.2.3")).toEqual([]);
    // "3m" is three minutes: the figure is the 3, and the letter is not a million.
    expect(tokensIn("3m 07s").map((t) => [t.text, t.value])).toEqual([["3", 3]]);
  });
});

describe("what a result says, line by line", () => {
  it("a record is one line of names and values, and a list of records a line each", () => {
    expect(linesOf({ rows: [{ service: "pages", cost: 18450 }, { service: "search", cost: 7200 }] })).toEqual(["service: pages · cost: 18450", "service: search · cost: 7200"]);
  });
  it("a table written as text gets its columns' names, quoted cells kept whole", () => {
    expect(linesOf('service,machines,cost\nreport-builder,22,61300\n"a, b",9,"18,450"')).toEqual(["service · machines · cost", "service: report-builder · machines: 22 · cost: 61300", "service: a, b · machines: 9 · cost: 18,450"]);
  });
  it("prose with commas stays prose", () => {
    expect(linesOf("In May, June and July it was 1,234, then less.")).toEqual(["In May, June and July it was 1,234, then less."]);
  });
  it("a result kept as JSON text reads as its record, whole or cut", () => {
    expect(linesOfText('{"cost":61300}')).toEqual(["cost: 61300"]);
    expect(linesOfText('{"rows":[{"cost":61300},{"co').join(" ")).toContain("61300");
    expect(isWhole({ _truncated: true, preview: "{" })).toBe(false);
  });
});

describe("where a figure was read", () => {
  it("finds the same value however it is written, and shows the line", () => {
    const f = traceAnswer("It costs **$61,300** a month.", [read("november.csv", "service,cost\nreport-builder,61300")]).get("$61,300");
    expect(f?.verdict).toBe("read");
    expect(f?.hits[0]).toMatchObject({ before: "service: report-builder · cost: ", match: "61300", after: "" });
  });
  it("a rounded figure matches what it rounds, to the places it gives and no further", () => {
    expect(verdicts("about 48.2k visits", [read("a", "visits 48,213")])).toEqual({ "48.2k": "read" });
    expect(verdicts("about 48.2k visits", [read("a", "visits 48,913")])).toEqual({ "48.2k": "absent" });
    expect(verdicts("a cost of 48,000", [read("a", "cost 48,213")])).toEqual({ "48,000": "absent" });
  });
  it("a share is only found as a share, and a number is not found inside another", () => {
    expect(verdicts("18% spare", [read("a", "18 machines, 180 cores, 1.18 load")])).toEqual({ "18%": "absent" });
    expect(verdicts("14 idle", [read("a", "machine rb-14, 140 idle, 3.14")])).toEqual({ "14": "absent" });
  });
  it("puts the line most like the sentence first, one line for each thing read", () => {
    const f = traceAnswer("There are 14 idle machines.", [read("log", "14 deploys this week\n14 people on call"), read("usage.json", "idle machines: 14")]).get("14");
    expect(f?.hits.map((h) => h.read.name)).toEqual(["usage.json", "log"]);
  });
  it("says nothing about a figure it cannot find while something read is held only in part, or when nothing was read", () => {
    expect(verdicts("$900 saved", [read("a", "nothing", { whole: false })])).toEqual({ $900: "unsure" });
    expect(verdicts("$900 saved", [])).toEqual({ $900: "unsure" });
  });
  it("what the helper typed itself is told apart from what it read, and never stands in for it", () => {
    expect(verdicts("Start at 01:00.", [read("limits", "none"), read("run", "simulate --start 01:00", { own: true })])).toEqual({ "01:00": "own" });
    const both = traceAnswer("Start at 01:00.", [read("run", "--start 01:00", { own: true }), read("log", "started 01:00")]).get("01:00");
    expect(both?.verdict).toBe("read");
    expect(both?.hits.map((h) => h.read.name)).toEqual(["log"]);
  });
  it("leaves out small bare numbers, years, list numbers, code blocks and addresses", () => {
    expect(verdicts("1. Use 3 of them in 2026\n\n```\n48200\n```\nSee [it](https://x.test/77) or https://x.test/88", [read("a", "z")])).toEqual({});
  });
  it("a name in code marks is said only when found", () => {
    expect(verdicts("Look in `config/app.toml`, not `config/old.toml`.", [read("a", "loaded config/app.toml")])).toEqual({ "config/app.toml": "read" });
  });
  it("counts in one line, never over what it could check", () => {
    const line = (a: string, r: Read[]) => traceLine(traceCount(traceAnswer(a, r)));
    const r = [read("a", "61300 and 104 and 14")];
    expect(line("$61,300, 104 and 18%", r)).toBe("2 of 3 figures are in what it read");
    expect(line("$61,300 and 104", r)).toBe("Both figures are in what it read");
    expect(line("$61,300", r)).toBe("The figure is in what it read");
    expect(line("18%", r)).toBe("The figure is not in what it read");
    expect(line("18% and 19%", r)).toBe("Neither figure is in what it read");
    expect(line("No figures.", r)).toBe("");
    expect(line("18%", [read("a", "z", { whole: false })])).toBe("");
  });
  it("cuts a sentence at its figures and loses no letter of it", () => {
    const trace = traceAnswer("From $61,300 to 104 ms and 18%.", [read("a", "61300 104")]);
    const cut = cutAtFigures("From $61,300 to 104 ms and 18%.", trace);
    expect(cut.map((x) => (typeof x === "string" ? x : `[${x.text}]`)).join("")).toBe("From [$61,300] to [104] ms and [18%].");
  });
  it("reads a long result in well under a second", () => {
    const text = Array.from({ length: 6000 }, (_, i) => `row ${i} cost ${i * 37} at 0${i % 9}:15 share ${i % 100}%`).join("\n");
    const t = performance.now();
    traceAnswer("Between $61,300 and 104 ms, 18% at 01:15.", Array.from({ length: 5 }, (_, i) => read(`f${i}`, text)));
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe("the story", () => {
  it("groups what it looked at, keeps its notes and what it did in order, and ends with the answer", () => {
    const steps = [step("a", { input: { path: "x/costs.csv" } }), step("b", { input: { path: "y/costs.csv" } }), step("w", { action: "notes.create.v1", title: "Create a note · Costs" }), step("m", { kind: "model" }), step("t", { action: "agent.todo.update.v1" })];
    const s = storyOf(run(steps, [say("Let me **look**. Then more."), seg("a"), seg("m"), seg("b"), seg("t"), seg("w"), say("Done:"), say("All good.")]));
    expect(s.beats.map((b) => (b.kind === "note" ? b.text : b.kind === "looked" ? b.sources.map((x) => `${x.name}×${x.steps.length}`).join() : b.step.id))).toEqual(["Let me look.", "costs.csv×2", "w"]);
    expect(s.answer).toBe("Done:\n\nAll good.");
  });
  it("a read that failed, and one a request held, are told as steps of their own", () => {
    const s = storyOf(run([step("a", { status: "error", error: "gone" }), step("b", { status: "waiting" })], [seg("a"), seg("b")], "running"));
    expect(s.beats.map((b) => b.kind)).toEqual(["did", "did"]);
  });
  it("has no answer while it works, and answers with its last words when it ended on a step", () => {
    const steps = [step("a")];
    expect(storyOf(run(steps, [say("Looking."), seg("a")], "running")).answer).toBe("");
    const ended = storyOf(run(steps, [say("It is in the log."), seg("a")]));
    expect(ended.answer).toBe("It is in the log.");
    expect(ended.beats.map((b) => b.kind)).toEqual(["looked"]);
  });
  it("tells a step the record has no place for", () => {
    expect(storyOf(run([step("a"), step("b", { input: { path: "b" } })], [seg("a"), say("x")])).beats[0]).toMatchObject({ sources: [{}, { name: "b" }] });
  });
  it("names what was read in a person's words", () => {
    expect(readName(step("a", { input: { path: "C:\\work\\bill.xlsx" } }))).toBe("bill.xlsx");
    expect(readName(step("a", { input: { url: "https://www.x.test/a/" }, output: { title: "Prices" } }))).toBe("Prices");
    expect(readName(step("a", { input: { url: "https://www.x.test/a/" } }))).toBe("x.test/a");
    expect(readName(step("a", { input: { query: "idle machines" } }))).toBe("“idle machines”");
    expect(readName(step("a", { title: "Read a note · Costs" }))).toBe("Costs");
  });
  it("reads: the task, then each result, whole only when the record or its kept copy is", () => {
    const steps = [step("a", { output: { _truncated: true, preview: "{" }, outputRef: "out:r:a" }), step("b", { output: "ok" })];
    expect(readsOf({ steps }, "Keep it under 120 ms").map((r) => [r.name, r.whole])).toEqual([["What it was asked", true], ["a", false], ["b", true]]);
    expect(readsOf({ steps }, "", new Map([["a", { text: "all of it 77", whole: true }]]))[0]).toMatchObject({ whole: true, lines: ["all of it 77"] });
  });
});

describe("the steps it suggests", () => {
  const answer = "It saves money.\n\n## Move the reports\n\n1. Save the **settings**\n2. Move them to 01:00\n   - Tell Data first\n\n3. Watch for a day\n\nRisk: none.";
  it("takes a plan out of the answer with its title and what is under each step", () => {
    expect(planIn(answer, "planner")).toEqual({ title: "Move the reports", steps: [{ text: "Save the settings", more: [] }, { text: "Move them to 01:00", more: ["Tell Data first"] }, { text: "Watch for a day", more: [] }], rest: "It saves money.\n\nRisk: none." });
  });
  it("a numbered list that is not something to do stays in the answer", () => {
    expect(planIn("Three findings:\n1. It is slow\n2. It is old", "reviewer")).toBeUndefined();
    expect(planIn("Next steps:\n1. Only one", "reviewer")).toBeUndefined();
    expect(planIn("```\n1. a\n2. b\n```", "planner")).toBeUndefined();
    expect(planIn("Next steps:\n1. Fix it\n2. Ship it", "reviewer")?.title).toBe("Next steps");
  });
  it("the message is what the card shows, left-out steps named, and the chat's copy reads back the same", () => {
    const plan = planIn(answer, "planner");
    if (!plan) throw new Error("no plan");
    const off = new Set([2]);
    const text = planMessage("Planner", plan, off);
    expect(text).toBe("Do these 2 steps from Planner’s report (Move the reports):\n\n1. Save the settings\n2. Move them to 01:00\n   - Tell Data first\n\nLeave out:\n- Watch for a day");
    expect([...(planSent(text, "Planner", plan) ?? [])]).toEqual([2]);
    expect(planSent(planMessage("Planner", plan, new Set()), "Planner", plan)?.size).toBe(0);
    expect(planSent(text, "Reviewer", plan)).toBeUndefined();
    expect(planSent("Do these 2 steps", "Planner", plan)).toBeUndefined();
    expect([doStepsLabel(1), doStepsLabel(4)]).toEqual(["Do 1 step", "Do 4 steps"]);
  });
});
