import { describe, expect, it } from "vitest";
import { actionsFor, ackWords, blockedWhy, escStatus, normDecision, normDecisions, rejectionWords, resolutionWords, routedWords, sortDecisions, waitingOnMe } from "./escalation";

const DEADLINE = 1_000_000;
const team = (id: string, name: string) => ({ id, name });
const who = (id: string, name: string) => ({ id, name });

function raw(over: Record<string, unknown> = {}) {
  return {
    id: "d1", workOrderId: "wo_1", decisionRef: "dec-1", kind: "approval", status: "pending", deadlineAt: DEADLINE,
    blocked: true,
    blockedReason: { code: "decision_overdue", overdueMs: 2 * 3_600_000, waitingOn: team("w_eng", "Engineering"), requestedBy: team("w_sup", "Support") },
    requesterTeam: team("w_sup", "Support"), deciderTeam: team("w_eng", "Engineering"),
    owners: { primary: who("u_priya", "Priya"), fallback: who("u_fiona", "Fiona"), primaryAway: false },
    escalation: { at: DEADLINE + 1, state: "routed", routedTo: who("u_priya", "Priya"), role: "primary", reason: "primary_available", routeCount: 1, acknowledgedBy: null, acknowledgedAt: null },
    resolution: null, callerCanDecide: false,
    ...over,
  };
}

describe("blocked decision wording", () => {
  it("says why the job is blocked, naming both teams", () => {
    expect(blockedWhy(normDecision(raw()))).toBe("Support is waiting on Engineering for an approval, 2 h past the deadline.");
  });
  it("says nothing before the deadline", () => {
    const d = normDecision(raw({ blocked: false, blockedReason: null, escalation: null }));
    expect(blockedWhy(d)).toBe("");
    expect(escStatus(d)).toBe("waiting");
  });
  it("explains a fallback route and that being named is not access", () => {
    const d = normDecision(raw({ escalation: { ...raw().escalation, routedTo: who("u_fiona", "Fiona"), role: "fallback", reason: "primary_away" } }));
    const words = routedWords(d);
    expect(words).toContain("The primary owner is away.");
    expect(words).toContain("Fiona (fallback)");
    expect(words).toContain("only if they have the access");
  });
  it("says plainly when nobody is eligible, and that the decision stays pending", () => {
    const d = normDecision(raw({ escalation: { ...raw().escalation, routedTo: null, role: null, reason: "no_eligible_owner", state: "unrouted" } }));
    expect(escStatus(d)).toBe("unrouted");
    expect(routedWords(d)).toContain("stays pending");
  });
  it("shows the acknowledgement to both teams and calls it not a decision", () => {
    const d = normDecision(raw({ escalation: { ...raw().escalation, state: "acknowledged", acknowledgedBy: who("u_priya", "Priya"), acknowledgedAt: DEADLINE + 5 } }));
    expect(escStatus(d)).toBe("acknowledged");
    expect(ackWords(d)).toBe("Acknowledged by Priya. This is not a decision.");
  });
  it("a resolved decision stays resolved and hides escalation prompts", () => {
    const d = normDecision(raw({ status: "resolved", blocked: false, blockedReason: null, resolution: { by: who("u_rahul", "Rahul"), at: DEADLINE + 9, outcome: "approved" } }));
    expect(escStatus(d)).toBe("resolved");
    expect(resolutionWords(d)).toBe("Approved by Rahul.");
    expect(routedWords(d)).toBe("");
    expect(ackWords(d)).toBe("");
  });
});

describe("what the caller may do", () => {
  it("lets the routed person acknowledge once, but resolve only if they qualify", () => {
    const d = normDecision(raw());
    expect(actionsFor(d, "u_priya")).toEqual({ acknowledge: true, resolve: false });
    expect(actionsFor(d, "u_fiona")).toEqual({ acknowledge: false, resolve: false });
  });
  it("offers resolve to anyone who independently qualifies, routed or not", () => {
    const d = normDecision(raw({ callerCanDecide: true }));
    expect(actionsFor(d, "u_rahul")).toEqual({ acknowledge: false, resolve: true });
  });
  it("offers nothing after acknowledgement by someone else or after resolution", () => {
    const ack = normDecision(raw({ escalation: { ...raw().escalation, state: "acknowledged" } }));
    expect(actionsFor(ack, "u_priya").acknowledge).toBe(false);
    const done = normDecision(raw({ status: "resolved", callerCanDecide: true }));
    expect(actionsFor(done, "u_priya")).toEqual({ acknowledge: false, resolve: false });
  });
});

describe("late response", () => {
  it("shows the server's reason and who decided", () => {
    const r = rejectionWords({ message: "This was already decided, so your response was not applied.", detail: { code: "escalation_already_resolved", resolvedBy: { id: "u_rahul", name: "Rahul" }, outcome: "rejected" } });
    expect(r.late).toBe(true);
    expect(r.message).toContain("This was already decided");
    expect(r.message).toContain("rejected by Rahul");
  });
  it("passes other refusals through unchanged", () => {
    expect(rejectionWords({ message: "You don't currently have the access needed to decide this.", detail: { code: "escalation_not_eligible" } })).toEqual({ late: false, message: "You don't currently have the access needed to decide this." });
  });
});

describe("lists", () => {
  it("normalises junk safely", () => {
    expect(normDecisions(null)).toEqual([]);
    expect(normDecision({}).status).toBe("pending");
    expect(normDecision({}).callerCanDecide).toBe(false);
  });
  it("puts unacknowledged escalations first and decided last, and counts what waits on me", () => {
    const routed = normDecision(raw({ id: "a" }));
    const done = normDecision(raw({ id: "b", status: "resolved", blocked: false, resolution: { by: null, at: 1, outcome: "approved" } }));
    const waiting = normDecision(raw({ id: "c", blocked: false, blockedReason: null, escalation: null }));
    expect(sortDecisions([done, waiting, routed]).map((d) => d.id)).toEqual(["a", "c", "b"]);
    expect(waitingOnMe([done, waiting, routed], "u_priya").map((d) => d.id)).toEqual(["a"]);
    expect(waitingOnMe([routed], "u_fiona")).toEqual([]);
  });
});
