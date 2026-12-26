import { describe, expect, it } from "vitest";
import { canPublishThrough, describeDecision, describeDeciding, groupByChange, impactApi, isStale, publishFailure, recheckSummary, summarize, viewOf, type ImpactCase, type ImpactReport, type Preview } from "./policyImpact";

const outcome = (decision: any, source: any = "none", rule: string | null = null) => ({ decision, deciding: { source, rule } });
const kase = (orderId: string, state: "queued" | "running", change: any, extra: Partial<ImpactCase> = {}): ImpactCase => ({
  orderId, teamId: "support", state, action: "shell.run", change,
  current: outcome({ kind: "allowed" }), proposed: outcome({ kind: "blocked" }, "org", "shell.run rm"),
  guidance: "", freshAuthorizationRequired: change !== "unchanged", ...extra,
});

const report = (): ImpactReport => ({
  teams: [],
  queued: [kase("a", "queued", "unchanged"), kase("b", "queued", "becomes_blocked"), kase("c", "queued", "newly_allowed")],
  running: [kase("d", "running", "approver_changed")],
  unevaluated: [],
  counts: { unchanged: 1, becomesBlocked: 1, newlyAllowed: 1, approverChanged: 1 },
  warnings: [{ code: "baseline_moved", message: "moved" }],
});

const preview = (freshness: any = "fresh"): Preview => ({
  preview: { id: "ppv_1", orgId: "o", area: "agent", draftHash: "h", draftVersion: 2, baseVersion: 1, createdBy: "u", createdAt: 1, freshness, stale: freshness !== "fresh" },
  report: report(),
});

describe("impact api", () => {
  it("calls the three preview routes", async () => {
    const calls: unknown[][] = [];
    const api = impactApi((async (m: string, p: string, b?: unknown) => { calls.push([m, p, b]); return {}; }) as never);
    await api.create("org 1");
    await api.get("org 1", "ppv_1");
    await api.get("org 1", "ppv_1", { team: "Support & Co" });
    await api.publish("org 1", "ppv_1");
    expect(calls).toEqual([
      ["POST", "/orgs/org%201/policies/agent/previews", {}],
      ["GET", "/orgs/org%201/policies/agent/previews/ppv_1", undefined],
      ["GET", "/orgs/org%201/policies/agent/previews/ppv_1?team=Support%20%26%20Co", undefined],
      ["POST", "/orgs/org%201/policies/agent/previews/ppv_1/publish", {}],
    ]);
  });
});

describe("grouping", () => {
  it("puts the changes first and 'no change' last, and drops empty groups", () => {
    const g = groupByChange(report().queued);
    expect(g.map((x) => x.change)).toEqual(["becomes_blocked", "newly_allowed", "unchanged"]);
    expect(groupByChange([])).toEqual([]);
  });

  it("keeps queued and running apart and lists the cases needing a fresh authorisation check", () => {
    const v = viewOf(report());
    expect(v.queued.flatMap((g) => g.cases.map((c) => c.orderId))).toEqual(["b", "c", "a"]);
    expect(v.running.flatMap((g) => g.cases.map((c) => c.orderId))).toEqual(["d"]);
    expect(v.recheck.map((c) => c.orderId)).toEqual(["b", "c", "d"]);
    expect(v.changed).toBe(3);
    expect(v.total).toBe(4);
    expect(v.warnings).toHaveLength(1);
  });

  it("summarises in words", () => {
    expect(summarize(viewOf(report()))).toBe("1 would become blocked, 1 newly allowed, 1 would go to a different approver (of 4 cases).");
    const none = report();
    none.queued = [kase("a", "queued", "unchanged")];
    none.running = [];
    none.counts = { unchanged: 1, becomesBlocked: 0, newlyAllowed: 0, approverChanged: 0 };
    expect(summarize(viewOf(none))).toBe("No change for any of the 1 cases.");
    expect(summarize(viewOf({ ...none, queued: [], running: [] }))).toBe("No work orders were evaluated.");
  });
});

describe("words", () => {
  it("names the deciding rule and the decision", () => {
    expect(describeDeciding(outcome({ kind: "blocked" }, "org", "shell.run rm"))).toBe("Org rule “shell.run rm”");
    expect(describeDeciding(outcome({ kind: "blocked" }, "team", "email.send"))).toBe("Team rule “email.send”");
    expect(describeDeciding(outcome({ kind: "allowed" }))).toBe("No rule matched");
    expect(describeDecision({ kind: "admin", routeTo: "approvers", slaMinutes: 30 })).toBe("Needs an approver to approve (30 min)");
    expect(describeDecision({ kind: "blocked" })).toBe("Blocked");
  });
});

describe("stale preview and refused publish", () => {
  it("is stale unless fresh, and only a fresh preview can publish", () => {
    expect(isStale(preview())).toBe(false);
    expect(canPublishThrough(preview())).toBe(true);
    for (const f of ["draft_changed", "draft_gone", "baseline_moved"]) {
      expect(isStale(preview(f))).toBe(true);
      expect(canPublishThrough(preview(f))).toBe(false);
    }
    expect(canPublishThrough(null)).toBe(false);
  });

  it("explains a 409 in plain words and marks the preview stale", () => {
    const r = publishFailure({ code: "conflict", status: 409, message: "x", detail: { freshness: "draft_changed" } });
    expect(r.stale).toBe(true);
    expect(r.message).toMatch(/^Nothing was published\. The draft was edited after this preview/);
    expect(publishFailure({ status: 409 }).message).toContain("The draft changed after this preview.");
    const other = publishFailure({ code: "forbidden", message: "Not allowed" });
    expect(other).toEqual({ message: "Not allowed", stale: false });
  });

  it("says how many cases will be checked again", () => {
    expect(recheckSummary([])).toBe("No queued or running case is affected.");
    const one = { orderId: "a", teamId: "t", state: "queued" as const, action: "x", change: "becomes_blocked" as const };
    expect(recheckSummary([one, { ...one, state: "running" }, one])).toBe("2 queued and 1 running cases will be checked again before the next protected action.");
    expect(recheckSummary([one])).toBe("1 queued case will be checked again before the next protected action.");
  });
});
