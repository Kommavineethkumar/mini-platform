import { describe, expect, it, vi, afterEach } from "vitest";
import { reasonText, requestStateView, verdictView } from "./gateway";
import { normGatewayRequest } from "./portal";

describe("gateway decision log labels", () => {
  it("names every state, with a colour that matches", () => {
    expect(requestStateView("allowed")).toEqual({ label: "Allowed", kind: "ok" });
    expect(requestStateView("waiting").kind).toBe("warn");
    expect(requestStateView("declined").kind).toBe("danger");
    expect(requestStateView("failed").label).toBe("Provider failed");
    expect(requestStateView("odd")).toEqual({ label: "odd", kind: "neutral" });
  });

  it("explains the rule behind a refusal by scope", () => {
    expect(reasonText("budget_exceeded", "member")).toMatch(/daily allowance/);
    expect(reasonText("budget_exceeded", "workspace")).toMatch(/workspace's monthly budget/);
    expect(reasonText("budget_exceeded", "org")).toMatch(/organisation's monthly budget/);
    expect(reasonText("model_not_allowed", null)).toMatch(/not on the organisation's list/);
    expect(reasonText("duplicate_request", null)).toMatch(/Already sent/);
    expect(reasonText("already_answered", null)).toMatch(/charged again/);
    expect(reasonText(null, null)).toBe("");
  });

  it("explains provider outcomes without guessing", () => {
    expect(reasonText("provider_status_529", null)).toBe("The provider answered 529");
    expect(reasonText("provider_timeout", null)).toBe("The provider could not be reached (timeout)");
    expect(reasonText("usage_estimated", null)).toMatch(/estimated/);
    expect(reasonText("outcome_unknown", null)).toMatch(/may have charged/);
    expect(reasonText("something_new", null)).toBe("something new");
  });

  it("labels reconciliation verdicts", () => {
    expect(verdictView("match").kind).toBe("ok");
    expect(verdictView("mismatch").kind).toBe("danger");
    expect(verdictView("several_members")).toEqual({ label: "Several members share this run id", kind: "warn" });
    expect(verdictView("pending").kind).toBe("warn");
    expect(verdictView("estimated").kind).toBe("warn");
    expect(verdictView("unknown_run").label).toBe("No usage recorded");
  });
});

describe("normGatewayRequest", () => {
  it("fills in what an older or partial row leaves out", () => {
    const r = normGatewayRequest({ id: "gwr_1", state: "declined", reason: "budget_exceeded", scope: "member", nextStep: "Wait." });
    expect(r).toMatchObject({ id: "gwr_1", state: "declined", inputTokens: 0, costMicros: 0, estimated: false, user: null, runId: null, nextStep: "Wait." });
  });
});

describe("gatewayRequests", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("returns null against a portal without the decision log", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "not_found", message: "no" } }), { status: 404, headers: { "content-type": "application/json" } })));
    const { gatewayRequests } = await import("./portal");
    expect(await gatewayRequests("org_1")).toBeNull();
  });
});
