// @vitest-environment node
// The background model's constants and its three settings (spec section 8): all off, nothing calls a model yet.
import { describe, expect, it } from "vitest";
import { THRESHOLDS } from "../src/core/run-health";
import { readSettings } from "../src/core/settings";

describe("background-model THRESHOLDS", () => {
  it("pins the spec's numbers and the plan's digest budgets", () => {
    expect(THRESHOLDS).toMatchObject({
      bgDailyBudgetUsd: 0.25,
      bgOverCapMultiple: 2,
      bgCeilingPerM: 6,
      bgMinContext: 16_000,
      bgJudgeInTokens: 3_000,
      bgJudgeOutTokens: 400,
      bgDiagnoseInTokens: 6_000,
      bgDiagnoseOutTokens: 1_200,
      bgDigestRequestChars: 1_200,
      bgDigestAnswerChars: 2_400,
      bgDigestSteps: 40,
      bgPreviewRuns: 10,
      bgBytesPerToken: 3,
    });
  });
});

describe("background settings readers", () => {
  it("defaults to off, no model, 0.25", () => {
    const s = readSettings({});
    expect(s.backgroundAi).toBe(false);
    expect(s.backgroundModel).toBe("");
    expect(s.backgroundDailyBudgetUsd).toBe(0.25);
  });

  it("backgroundAi is on only for a literal true", () => {
    expect(readSettings({ backgroundAi: true }).backgroundAi).toBe(true);
    for (const v of ["true", 1, undefined]) expect(readSettings({ backgroundAi: v }).backgroundAi).toBe(false);
  });

  it("backgroundModel is trimmed text, else empty", () => {
    expect(readSettings({ backgroundModel: "  anthropic::claude-haiku-4  " }).backgroundModel).toBe("anthropic::claude-haiku-4");
    for (const v of [42, undefined]) expect(readSettings({ backgroundModel: v }).backgroundModel).toBe("");
  });

  it("backgroundDailyBudgetUsd: a number, 0 or less is off, unreadable keeps the default", () => {
    const b = (v: unknown) => readSettings({ backgroundDailyBudgetUsd: v }).backgroundDailyBudgetUsd;
    expect(b("0.5")).toBe(0.5);
    expect(b(0)).toBe(0);
    expect(b("0")).toBe(0);
    expect(b(-1)).toBe(0);
    for (const v of ["", "abc", Number.NaN, Number.POSITIVE_INFINITY, undefined]) expect(b(v)).toBe(0.25);
  });
});
