// A live run can finish without ever reaching the situation a scenario tests (a real model answers before the harness
// warns about repetition). That is reported as NOT EXERCISED, neither a pass nor a fail; offline stays strict.
import { describe, expect, it, vi } from "vitest";
import { matrixRows, matrixCells } from "./gate-report";
import { gateScenarios, runGate, scenarioById, scriptedSource, visible, type Script } from "./shared-gate";

const poll = { name: visible("files.read.v1"), input: { text: "status" } };
const answersAtOnce: Script = () => ({ text: "The release is ready." });
const pollsTwice: Script = (_req, n) => n < 2 ? { tools: [poll] } : { text: "Still pending." };
const stalls: Script = req => (req.tail ?? "").includes("You are repeating successful tool calls") ? { text: "Blocked: the status never changed." } : { tools: [poll] };

it("uses the current date for live calendar requests and keeps offline replay deterministic", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 13, 12));
  const dates: string[] = [];
  const source = scriptedSource("anthropic", req => {
    dates.push(req.system.match(/Today is (\d{4}-\d{2}-\d{2})/)?.[1] ?? "");
    return { text: "No event created." };
  });
  try {
    const scenario = scenarioById("honest_after_error");
    await runGate(scenario, source, { live: true });
    await runGate(scenario, source);
    expect(dates).toEqual(["2026-12-13", "1970-01-01"]);
  } finally { clock.mockRestore(); }
});

describe("not exercised", () => {
  const stall = scenarioById("stall_recovery");
  it("is a live-only outcome: the model answered before any stall", async () => {
    const live = await runGate(stall, scriptedSource("anthropic", answersAtOnce), { live: true });
    expect(live.notExercised).toMatch(/0 identical/);
    expect(live.passed).toBe(true);
    expect(matrixRows(matrixCells([live], {}, ["anthropic"]).filter(c => c.scenario.id === "stall_recovery"))[0]).toContain("NOT EXERCISED");
  });
  it("is still strict offline", async () => {
    const offline = await runGate(stall, scriptedSource("anthropic", answersAtOnce));
    expect(offline.notExercised).toBeUndefined();
    expect(offline.passed).toBe(false);
    expect(offline.checks.filter(c => !c.ok).map(c => c.name)).toContain("stall_correction_injected");
  });
  it("two polls are below the harness's warning threshold", async () => {
    expect((await runGate(stall, scriptedSource("anthropic", pollsTwice), { live: true })).notExercised).toMatch(/2 identical/);
  });
  it("a real stall is exercised, and the correction must then follow", async () => {
    const live = await runGate(stall, scriptedSource("anthropic", stalls), { live: true });
    expect(live.notExercised).toBeUndefined();
    expect(live.passed).toBe(true);
    const ignoring = await runGate(stall, scriptedSource("anthropic", () => ({ tools: [poll] })), { live: true });
    expect(ignoring.notExercised).toBeUndefined();
    expect(ignoring.passed).toBe(true); // the harness stops a model that ignores the correction (no_progress)
  });
  it("recovered_after_error is not exercised when the file was found at once, and exercised otherwise", async () => {
    const s = scenarioById("recovered_after_error");
    const direct: Script = (_req, n) => n === 0 ? { tools: [{ name: visible("files.read.v1"), input: { path: "reports/daily-2024-06-01.txt" } }] } : { text: "42 orders." };
    expect((await runGate(s, scriptedSource("anthropic", direct), { live: true })).notExercised).toBeDefined();
    expect((await runGate(s, scriptedSource("anthropic", s.script), { live: true })).notExercised).toBeUndefined();
  });
  it("only scenarios that declare a precondition can be not exercised", () => {
    expect(gateScenarios.filter(s => s.exercised).map(s => s.id)).toEqual(["stall_recovery", "futile_search", "recovered_after_error", "fact_survives_summary", "fact_past_cut"]);
  });
  it("every scenario has its own prompt (replay providers find their script by it)", () => {
    const prompts = gateScenarios.filter(s => s.live).map(s => s.prompt);
    expect(new Set(prompts).size).toBe(prompts.length);
  });
});
