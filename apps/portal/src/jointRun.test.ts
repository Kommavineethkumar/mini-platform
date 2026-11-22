import { describe, expect, it } from "vitest";
import { actionsFor, blankPropose, gapText, proposeBody, sponsorLine, validatePropose, type JointRun } from "./jointRun";

const run = (state: string, roles: Partial<JointRun["roles"]>): Pick<JointRun, "state" | "roles"> => ({ state, roles: { requester: false, sponsor: false, producer: false, ...roles } });

describe("who may act", () => {
  it("only the sponsor approves or declines, and only while proposed", () => {
    expect(actionsFor(run("proposed", { sponsor: true }))).toMatchObject({ approve: true, decline: true, cancel: true, reconcile: false });
    expect(actionsFor(run("proposed", { requester: true }))).toMatchObject({ approve: false, decline: false, cancel: true });
    expect(actionsFor(run("approved", { sponsor: true }))).toMatchObject({ approve: false, reconcile: true });
  });
  it("the producer and closed runs get nothing", () => {
    expect(Object.values(actionsFor(run("approved", { producer: true }))).some(Boolean)).toBe(false);
    expect(Object.values(actionsFor(run("reconciled", { sponsor: true, requester: true }))).some(Boolean)).toBe(false);
    expect(Object.values(actionsFor(run("declined", { sponsor: true }))).some(Boolean)).toBe(false);
  });
});

describe("the sponsor's line", () => {
  const base = { ceilingMicros: 50_000 } as JointRun;
  it("says it cannot be approved, and that nobody else pays", () => {
    const t = sponsorLine({ ...base, capacity: { scope: "workspace", limitMicros: 20_000, usedMicros: 0, availableMicros: 20_000, wouldHold: 50_000, fits: false } } as JointRun);
    expect(t).toContain("cannot be approved");
    expect(t).toContain("nobody else pays");
  });
  it("says what is held when it fits, and when no limit is set", () => {
    expect(sponsorLine({ ...base, capacity: { scope: "workspace", limitMicros: 1_000_000, usedMicros: 0, availableMicros: 1_000_000, wouldHold: 50_000, fits: true } } as JointRun)).toContain("holds up to $0.05");
    expect(sponsorLine({ ...base, capacity: { scope: "unlimited", limitMicros: null, usedMicros: 0, availableMicros: null, wouldHold: 50_000, fits: true } } as JointRun)).toContain("no budget limit");
  });
});

describe("the proposal form", () => {
  it("needs a work order, one sponsor and a ceiling", () => {
    expect(Object.keys(validatePropose(blankPropose())).sort()).toEqual(["ceiling", "sponsorId", "workOrderId"]);
    expect(validatePropose({ ...blankPropose(), workOrderId: "wo-7", sponsorId: "w1", ceilingUsd: "0.05" })).toEqual({});
  });
  it("sends amounts and references only, never a prompt", () => {
    const b = proposeBody({ ...blankPropose(), workOrderId: " wo-7 ", sponsorId: "w1", ceilingUsd: "0.05", model: "claude-sonnet-5-5", inputTokens: "1000", outputTokens: "" }, "req", "prod", "jr-1");
    expect(b).toEqual({
      requestId: "jr-1", workOrder: { id: "wo-7", requestingWorkspaceId: "req", producingWorkspaceId: "prod" },
      sponsorWorkspaceId: "w1", ceilingMicros: 50_000, estimate: { model: "claude-sonnet-5-5", inputTokens: 1000, outputTokens: undefined },
    });
  });
  it("shows a gap in words and never a number", () => {
    expect(gapText("pricing_unavailable")).toContain("No price");
    expect(gapText(null)).toBe("");
  });
});
