// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { GoalReviews } from "./sections/GoalReviews";

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const { request, fresh } = vi.hoisted(() => ({ request: vi.fn(), fresh: vi.fn() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { request: fresh, context: { workspace: "fixture" }, portal: { request } } }));
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); setAccount(""); request.mockReset(); fresh.mockReset(); });
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)?.disabled, root.textContent ?? "").toBe(false));
  await act(async () => { button(label)?.click(); });
}
async function show(workspace: string) {
  setAccount("recipient-fixture");
  await act(async () => render(h(GoalReviews, { account: "recipient-fixture", workspace, workspaceName: "Support", onClose: vi.fn() }), root));
}
function loopback(base: string) {
  const uri = new URL(base);
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) throw new Error("Disposable Portal required");
  return (method: string, path: string, body: unknown) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method,
      headers: { authorization: `Bearer ${process.env.MINI_P67_REVIEW_TOKEN}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) },
    }, res => {
      let text = ""; res.setEncoding("utf8"); res.on("data", d => { text += d; });
      res.on("end", () => { try { const v = JSON.parse(text); Number(res.statusCode) < 400 ? resolve(v) : reject(new Error(v.error?.message)); } catch (e) { reject(e); } });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out"))); req.on("error", reject); req.end(data);
  });
}

it("P67 recipient reviews an exact goal and recovers a lost team decision without writing twice", async () => {
  const base = process.env.MINI_P67_REVIEW_BASE;
  const workspace = process.env.MINI_P67_REVIEW_WS ?? "support";
  const shareId = "pfrs_example";
  let decided: unknown = null;
  const fake = async (method: string, path: string, body: unknown) => {
    if (method === "POST") {
      const decision = body as { choice: string; reason: string };
      decided = { choice: decision.choice, reason: decision.reason, changesApplied: false };
      return { decision: decided };
    }
    if (path.endsWith("/goal-reviews")) return { workspaceId: workspace, next: null,
      reviews: [{ shareId, proposalRevision: 1, portfolioName: "Launch pilot", requesterName: "Engineering", currentProposal: true, decision: null }] };
    return { shareId, currentProposal: true, decisionBinding: "a".repeat(64), decision: decided,
      proposal: { portfolio: { name: "Launch pilot" }, requester: { name: "Engineering" }, recipient: { id: workspace, name: "Support" },
        proposalRevision: 1, proposedGoal: "Use a smaller pilot", changesApplied: false,
        impact: [{ workOrderId: "wo_test", status: "accepted", disposition: "fresh_team_confirmation" }] } };
  };
  const call = base ? loopback(base) : fake;
  request.mockImplementation(async (_account, method, path, body) => {
    const outcome = await call(method, path, body);
    if (method === "POST" || method === "DELETE") throw new Error("Synthetic lost action reply");
    return outcome;
  });
  await show(workspace);
  await vi.waitFor(() => expect(button("Review Launch pilot · revision 1 · Engineering")).toBeTruthy());
  expect(root.textContent).not.toContain("Use a smaller pilot");
  await click("Review Launch pilot · revision 1 · Engineering");
  await vi.waitFor(() => expect(root.textContent).toContain("Needs fresh confirmation"));
  if (process.env.MINI_P67_HOLD_ORDER) {
    await click("Review acceptance hold");
    expect(request.mock.calls.every(args => args[1] === "GET")).toBe(true);
    await click("Confirm acceptance hold");
    await vi.waitFor(() => expect(root.textContent).toContain("Acceptance held."));
    expect(request.mock.calls.filter(args => args[1] === "POST")).toHaveLength(1);
    expect(request.mock.calls.some(args => args[1] === "GET" && args[2].includes("/receipts/"))).toBe(true);
    await click("Review hold release");
    await click("Confirm hold release");
    await vi.waitFor(() => expect(root.textContent).toContain("The request was not accepted automatically."));
    expect(request.mock.calls.filter(args => args[1] === "DELETE")).toHaveLength(1);
  }
  await click("Review request for changes");
  expect(request.mock.calls.filter(args => args[1] === "POST" && args[2].endsWith("/decision"))).toHaveLength(0);
  const input = need(root.querySelector<HTMLTextAreaElement>("textarea"), "root.querySelector<HTMLTextAreaElement>(\"textarea\"");
  await act(async () => { input.value = "Keep the original deadline."; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Record team response");
  await vi.waitFor(() => expect(root.textContent).toContain("Changes requested: Keep the original deadline."));
  expect(request.mock.calls.filter(args => args[1] === "POST" && args[2].endsWith("/decision"))).toHaveLength(1);
  expect(request.mock.calls.at(-1)?.[1]).toBe("GET");
  expect(button("Record team response")).toBeUndefined();
});

it.each(["place", "release"] as const)("keeps a cancelled goal acceptance hold %s from writing", async mode => {
  const { GoalReviewHolds } = await import("./sections/GoalReviewHolds");
  const hold = { holdId:"fixture-hold", workOrderId:"fixture-order", releasedAt:null, scope:"new_acceptance_only" as const, runningWorkStopped:false as const };
  const binding = "a".repeat(64);
  const row = { workOrderId:hold.workOrderId, canReviewHold:mode === "place", activeHold:mode === "release" ? hold : null };
  const refresh = vi.fn(async () => {});
  request.mockImplementation(async (_account, method) => method === "GET"
    ? { workOrderId:hold.workOrderId, proposalRevision:2, holdBinding:binding, scope:hold.scope, runningWorkStopped:false }
    : { ...hold, releasedAt:mode === "release" ? 1 : null });
  setAccount("recipient-fixture");
  await act(() => render(h(GoalReviewHolds, { account:"recipient-fixture", workspace:"support", share:"fixture-share", revision:2, row, refresh }), root));
  const start = mode === "place" ? "Review acceptance hold" : "Review hold release";
  const confirm = mode === "place" ? "Confirm acceptance hold" : "Confirm hold release";
  const cancel = mode === "place" ? "Cancel hold" : "Cancel release";
  const writes = () => request.mock.calls.filter(call => call[1] !== "GET");
  await click(start);
  await vi.waitFor(() => expect(button(confirm)).toBeDefined());
  const old = need(button(confirm), "old confirmation");
  await act(async () => { button(cancel)?.click(); old.click(); });
  expect(writes()).toEqual([]);
  expect(refresh).not.toHaveBeenCalled();
  await click(start);
  await click(confirm);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(writes().map(call => call[1])).toEqual([mode === "place" ? "POST" : "DELETE"]);
});

it.each(["place", "release"] as const)("shows the verified goal hold %s even when the review refresh fails", async mode => {
  const { GoalReviewHolds } = await import("./sections/GoalReviewHolds");
  const hold = { holdId: "fixture-hold", workOrderId: "fixture-order", releasedAt: null, scope: "new_acceptance_only" as const, runningWorkStopped: false as const };
  const row = { workOrderId: hold.workOrderId, canReviewHold: mode === "place", activeHold: mode === "release" ? hold : null };
  const refresh = vi.fn(async () => { throw new Error("Review refresh unavailable"); });
  request.mockImplementation(async (_account, method) => method === "GET"
    ? { ...hold, proposalRevision: 2, holdBinding: "a".repeat(64) }
    : { ...hold, releasedAt: mode === "release" ? 1 : null });
  setAccount("recipient-fixture");
  await act(() => render(h(GoalReviewHolds, { account: "recipient-fixture", workspace: "support", share: "fixture-share", revision: 2, row, refresh }), root));
  await click(mode === "place" ? "Review acceptance hold" : "Review hold release");
  await click(mode === "place" ? "Confirm acceptance hold" : "Confirm hold release");
  await vi.waitFor(() => expect(root.textContent).toContain("Review refresh unavailable"));
  expect(root.querySelector('[role="status"]')?.textContent).toBe(mode === "place"
    ? "Acceptance held." : "Acceptance hold released. The request was not accepted automatically.");
  expect(root.textContent).toContain("Use Refresh reviews");
  expect(root.textContent).not.toContain("Acceptance held for goal review");
  expect(button("Review acceptance hold")).toBeUndefined();
  expect(button("Review hold release")).toBeUndefined();
  expect(request.mock.calls.filter(([, method]) => method !== "GET").map(([, method]) => method)).toEqual([mode === "place" ? "POST" : "DELETE"]);
});

it.each(["cancel", "submit", "compose"] as const)("uses only the active receiving-team decision on %s", async action => {
  const workspace = "support", shareId = "fixture-share", decisionBinding = "b".repeat(64);
  const path = "/workspaces/support/goal-reviews";
  let decision: { choice: string; reason: string; changesApplied: false } | null = null;
  request.mockImplementation(async (_account, method, route, body) => {
    if (route === path) return { workspaceId: workspace, next: null, reviews: [
      { shareId, proposalRevision: 2, portfolioName: "Pilot", requesterName: "Engineering", currentProposal: true, decision: null },
    ] };
    if (route === `${path}/${shareId}` && method === "GET") return {
      shareId, currentProposal: true, decision, decisionBinding,
      proposal: { portfolio: { name: "Pilot" }, requester: { name: "Engineering" }, recipient: { id: workspace },
        proposalRevision: 2, proposedGoal: "Limit the pilot", changesApplied: false, impact: [] },
    };
    if (route === `${path}/${shareId}/decision` && method === "POST") {
      decision = { choice: body.choice, reason: body.reason, changesApplied: false };
      return { decision };
    }
    throw new Error("Unexpected goal-review request");
  });
  await show(workspace);
  await click("Review Pilot · revision 2 · Engineering");
  await click("Review request for changes");
  const input = need(root.querySelector<HTMLTextAreaElement>("textarea"), "decision reason");
  const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => type("Earlier reason"));
  const record = need(button("Record team response"), "decision button");
  const cancel = need(button("Cancel decision"), "cancel button");
  if (action === "compose") {
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("Unfinished feedback");
      record.click();
    });
    expect(request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
  }
  await act(() => {
    if (action === "compose") {
      input.value = "Latest review reason";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    } else type("Latest review reason");
    if (action === "cancel") cancel.click();
    record.click(); record.click();
  });
  const writes = request.mock.calls.filter(call => call[1] === "POST");
  if (action === "cancel") expect(writes).toEqual([]);
  else {
    expect(writes).toEqual([["recipient-fixture", "POST", `${path}/${shareId}/decision`,
      { decisionBinding, choice: "changes_requested", reason: "Latest review reason" }]]);
    await vi.waitFor(() => expect(root.textContent).toContain("Changes requested: Latest review reason"));
  }
});

it("retains the current goal review page when an older page fails and retries its exact cursor", async () => {
  const workspace = "support";
  const path = "/workspaces/support/goal-reviews";
  const cursor = "cursor with spaces /";
  const older = `${path}?after=${encodeURIComponent(cursor)}`;
  const summary = (shareId: string, portfolioName: string) => ({ shareId, portfolioName, requesterName: "Fixture team",
    proposalRevision: 1, currentProposal: true, decision: null });
  let olderReads = 0;
  request.mockImplementation(async (_account, method, route) => {
    expect(method).toBe("GET");
    if (route === path) return { workspaceId: workspace, next: cursor, reviews: [summary("new", "Current review")] };
    if (route !== older) throw new Error("Unexpected goal review fixture request");
    if (++olderReads === 1) throw new Error("Older goal reviews could not be read");
    return { workspaceId: workspace, next: null, reviews: [summary("old", "Older review")] };
  });
  await show(workspace);
  await click("More reviews");
  await vi.waitFor(() => expect(root.textContent).toContain("Older goal reviews could not be read"));
  expect(root.textContent).toContain("Current review");
  const retry = need(button("Retry more reviews"), "retry older goal reviews");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Older review"));
  expect(root.textContent).not.toContain("Current review");
  expect(request.mock.calls).toEqual([
    ["recipient-fixture", "GET", path], ["recipient-fixture", "GET", older], ["recipient-fixture", "GET", older],
  ]);
});

it("keeps the last goal review list through an unavailable Refresh", async () => {
  const path = "/workspaces/support/goal-reviews";
  let reads = 0;
  let rejectRefresh!: (error: Error) => void;
  request.mockImplementation(async () => {
    if (++reads === 2) await new Promise<void>((_, reject) => { rejectRefresh = reject; });
    return { workspaceId: "support", next: null, reviews: [{ shareId: "goal",
      portfolioName: reads === 1 ? "Previous proposal" : "Latest proposal", requesterName: "Fixture team",
      proposalRevision: 1, currentProposal: true, decision: null }] };
  });
  await show("support");
  await vi.waitFor(() => expect(root.textContent).toContain("Previous proposal"));
  await click("Refresh reviews");
  expect(root.textContent).toContain("Previous proposal");
  rejectRefresh(new Error("Goal reviews are temporarily unavailable"));
  await vi.waitFor(() => expect(root.textContent).toContain("Goal reviews are temporarily unavailable"));
  expect(root.textContent).toContain("Previous proposal");
  expect(root.textContent).toContain("Showing the last loaded reviews.");
  await click("Refresh reviews");
  await vi.waitFor(() => expect(root.textContent).toContain("Latest proposal"));
  expect(root.textContent).not.toContain("Showing the last loaded reviews.");
  expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => ["recipient-fixture", "GET", path]));
});

it.each(["same", "changed", "refused", "unavailable"] as const)("rechecks the exact open goal with an unsent reason: %s", async outcome => {
  const workspace = "support", shareId = "fixture-share", path = "/workspaces/support/goal-reviews";
  const original = "a".repeat(64), changed = "b".repeat(64);
  const entry = { shareId, proposalRevision: 2, portfolioName: "Pilot", requesterName: "Engineering", currentProposal: true, decision: null };
  const detail = { shareId, currentProposal: true, decision: null as null | { choice: string; reason: string; changesApplied: false },
    decisionBinding: original, proposal: { portfolio: { name: "Pilot" }, requester: { name: "Engineering" }, recipient: { id: workspace },
      proposalRevision: 2, proposedGoal: "Limit the exact pilot", changesApplied: false, impact: [] } };
  request.mockImplementation(async (_account, method, route, body) => {
    if (method === "GET" && route === path) return { workspaceId: workspace, next: null, reviews: [entry] };
    if (method === "GET" && route === `${path}/${shareId}`) return detail;
    if (method === "POST" && route === `${path}/${shareId}/decision`) {
      detail.decision = { choice: body.choice, reason: body.reason, changesApplied: false };
      return { decision: detail.decision };
    }
    throw new Error("Unexpected goal-review request");
  });
  let settle!: (value?: unknown) => void;
  fresh.mockImplementationOnce(() => new Promise((r, reject) => {
    settle = outcome === "refused" ? () => reject({ status: 403, code: "forbidden", message: "Review access refused." })
      : outcome === "unavailable" ? () => reject({ status: 503, code: "upstream_error", message: "Portal temporarily unavailable." })
      : r;
  }));
  await show(workspace);
  await click("Review Pilot · revision 2 · Engineering");
  await click("Review request for changes");
  const input = need(root.querySelector<HTMLTextAreaElement>("textarea"), "decision reason");
  await act(() => { input.value = "Keep our deadline"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const stale = need(button("Record team response"), "previous submit");
  const recheck = need(button("Recheck this review"), "in-place recheck");
  await act(() => { recheck.click(); recheck.click(); stale.click(); });
  expect(fresh.mock.calls).toEqual([["GET", "/api/v1/portal/recipient-fixture/workspaces/support/goal-reviews/fixture-share", undefined, { cache: "no-store" }]]);
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  expect(posts()).toEqual([]);
  await act(async () => settle(outcome === "changed" ? { ...detail, decisionBinding: changed } : detail));
  await vi.waitFor(() => expect(button("Recheck this review")?.disabled).toBe(false));
  if (outcome === "refused") {
    expect(root.textContent).not.toContain("Limit the exact pilot");
    expect(button("Record team response")).toBeUndefined();
    expect(posts()).toEqual([]);
    fresh.mockResolvedValueOnce(detail);
    await click("Recheck this review");
    await click("Review request for changes");
    expect(root.querySelector("textarea")?.value).toBe("Keep our deadline");
  } else if (outcome === "unavailable") {
    expect(root.querySelector("textarea")?.value).toBe("Keep our deadline");
    expect(button("Record team response")?.disabled).toBe(true);
    await act(() => stale.click());
    expect(posts()).toEqual([]);
    fresh.mockResolvedValueOnce(detail);
    await click("Recheck this review");
  } else if (outcome === "changed") {
    expect(root.textContent).toContain("The review changed. Review it again before responding.");
    expect(button("Record team response")).toBeUndefined();
    expect(posts()).toEqual([]);
    await click("Review request for changes");
  }
  expect(root.querySelector("textarea")?.value).toBe("Keep our deadline");
  expect(posts()).toEqual([]);
  await click("Record team response");
  expect(posts()).toEqual([["recipient-fixture", "POST", `${path}/${shareId}/decision`,
    { decisionBinding: outcome === "changed" ? changed : original, choice: "changes_requested", reason: "Keep our deadline" }]]);
});

it("offers keyboard Back to the exact list row after an ordinary Goal Review refusal", async () => {
  const workspace = "support", path = "/workspaces/support/goal-reviews";
  const row = { shareId: "selected", proposalRevision: 2, portfolioName: "Pilot", requesterName: "Engineering",
    currentProposal: true, decision: null };
  request.mockImplementation(async (_account, method, target) => {
    expect(method).toBe("GET");
    if (target === path) return { workspaceId: workspace, next: null, reviews: [{ ...row, shareId: "other" }, row] };
    if (target !== `${path}/selected`) throw new Error("Unexpected fixture read");
    return { shareId: "selected", currentProposal: true, decision: null, decisionBinding: "a".repeat(64),
      proposal: { portfolio: { name: row.portfolioName }, requester: { name: row.requesterName }, recipient: { id: workspace },
        proposalRevision: 2, proposedGoal: "Fixture withdrawn proposal details", changesApplied: false, impact: [] } };
  });
  fresh.mockRejectedValueOnce({ status: 403, code: "forbidden", message: "Review access refused." });
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Received goal reviews"] button')];
  await show(workspace);
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  await act(() => rows()[1]?.click());
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture withdrawn proposal details"));
  await click("Recheck this review");
  await vi.waitFor(() => expect(root.textContent).toContain("This goal review is not available."));
  expect(root.textContent).not.toContain("Fixture withdrawn proposal details");
  expect(button("Review acknowledgement")).toBeUndefined();
  const back = button("Back to reviews");
  expect(back, "An unavailable Goal Review must still allow local Back").toBeDefined();
  back?.focus();
  await act(() => { back?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).toBe(rows()[1]);
  expect(root.textContent).not.toContain("Fixture withdrawn proposal details");
  expect(request.mock.calls.map(([, method, target]) => [method, target])).toEqual([["GET", path], ["GET", `${path}/selected`]]);
  expect(fresh).toHaveBeenCalledTimes(1);
});

it.each(["recorded", "refused", "left"] as const)("can check the exact goal response after both replies fail: %s", async outcome => {
  const account = "recipient-fixture", workspace = "support", shareId = "fixture-response";
  const path = "/workspaces/support/goal-reviews";
  const entry = { shareId, proposalRevision: 1, portfolioName: "Launch pilot", requesterName: "Engineering", currentProposal: true, decision: null };
  const detail = { shareId, currentProposal: true, decisionBinding: "a".repeat(64), decision: null,
    proposal: { portfolio: { name: "Launch pilot" }, requester: { name: "Engineering" }, recipient: { id: workspace, name: "Support" },
      proposalRevision: 1, proposedGoal: "Use a smaller pilot", changesApplied: false, impact: [] } };
  let sent = false;
  request.mockImplementation(async (a, method, p) => {
    if (a !== account) throw new Error("Unexpected account");
    if (p === path && method === "GET") return { workspaceId: workspace, reviews: [entry], next: null };
    if (p === `${path}/${shareId}` && method === "GET") {
      if (sent) throw new Error("First response lookup interrupted");
      return detail;
    }
    if (p === `${path}/${shareId}/decision` && method === "POST") {
      sent = true;
      throw new Error("Lost response submission reply");
    }
    throw new Error("Unexpected request");
  });
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  const recorded = { ...detail, decision: { choice: "acknowledged", reason: null, changesApplied: false } };
  fresh.mockResolvedValueOnce(detail).mockImplementationOnce(() => outcome === "refused" ? Promise.reject({ status: 403, code: "forbidden" }) : held);
  try {
    await show(workspace);
    await click("Review Launch pilot · revision 1 · Engineering");
    await click("Review acknowledgement");
    const oldRecheck = need(button("Recheck this review"), "original recheck");
    const stale = need(button("Record team response"), "original confirm");
    await click("Record team response");
    await vi.waitFor(() => expect(button("Check team response")?.disabled).toBe(false));
    expect(button("Refresh reviews")).toBeUndefined();
    expect(button("Review acknowledgement")).toBeUndefined();
    expect(button("Back to reviews")).toBeUndefined();
    await act(async () => { oldRecheck.click(); });
    expect(fresh).not.toHaveBeenCalled();
    await click("Check team response");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal has not confirmed the team response."));
    const check = need(button("Check team response"), "exact response check");
    await act(async () => { check.click(); check.click(); stale.click(); });
    expect(fresh.mock.calls).toEqual(Array.from({ length: 2 }, () =>
      ["GET", `/api/v1/portal/${account}${path}/${shareId}`, undefined, { cache: "no-store" }]));
    if (outcome === "left") {
      await act(async () => render(null, root));
      await act(async () => { finish(recorded); });
      expect(root.textContent).toBe("");
    } else if (outcome === "recorded") {
      await act(async () => { finish(recorded); });
      await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged"));
      expect(button("Check team response")).toBeUndefined();
    } else {
      await vi.waitFor(() => expect(root.textContent).toContain("This goal review is not available."));
      expect(root.textContent).not.toContain("Use a smaller pilot");
      expect(button("Record team response")).toBeUndefined();
    }
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  } finally { finish(recorded); }
});

it.each([false, true])("returns Goal Review focus only after a focused keyboard-style Back action (keyboard: %s)", async keyboard => {
  const workspace = "support";
  const row = { proposalRevision: 1, portfolioName: "Same title", requesterName: "Team",
    currentProposal: true, decision: null };
  request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/goal-reviews")) return { workspaceId: workspace, next: null,
      reviews: [{ ...row, shareId: "decoy" }, { ...row, shareId: "selected" }] };
    if (!path.endsWith("/selected")) throw new Error("Unexpected review");
    return { shareId: "selected", currentProposal: true, decisionBinding: null, decision: null,
      proposal: { portfolio: { name: "Same title" }, requester: { name: "Team" }, recipient: { id: workspace, name: "Support" },
        proposalRevision: 1, proposedGoal: "Fictional goal", changesApplied: false, impact: [] } };
  });
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Received goal reviews"] button')];
  await show(workspace);
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  await act(() => rows()[1]?.click());
  await vi.waitFor(() => expect(button("Back to reviews")?.disabled).toBe(false));
  const back = need(button("Back to reviews"), "Back to reviews");
  if (keyboard) back.focus();
  else need(button("Close"), "Close").focus();
  await act(() => { back.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: keyboard ? 0 : 1 })); });
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).toBe(keyboard ? rows()[1] : button("Close"));
  expect(document.activeElement).not.toBe(rows()[0]);
  expect(request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
    ["GET", "/workspaces/support/goal-reviews"], ["GET", "/workspaces/support/goal-reviews/selected"],
  ]);
  expect(fresh).not.toHaveBeenCalled();
});

it("does not repeat an old empty Goal Reviews result during a failed refresh", async () => {
  let fail!: (error: Error) => void;
  const held = new Promise((_resolve, reject) => { fail = reject; });
  request.mockResolvedValueOnce({ workspaceId: "support", reviews: [], next: null })
    .mockReturnValueOnce(held).mockResolvedValueOnce({ workspaceId: "support", next: null, reviews: [
      { shareId: "fixture-share", proposalRevision: 1, portfolioName: "Teammate pilot", requesterName: "Engineering",
        currentProposal: true, decision: null },
    ] });
  const empty = "No goal reviews are shared";
  try {
    await show("support");
    await vi.waitFor(() => expect(root.textContent).toContain(empty));
    await click("Refresh reviews");
    expect(root.textContent).toContain("Checking Portal");
    expect(root.textContent).not.toContain(empty);
    await act(async () => { fail(new Error("Fixture reviews unavailable")); await held.catch(() => undefined); });
    expect(root.textContent).toContain("Fixture reviews unavailable");
    expect(root.textContent).not.toContain(empty);
    expect(root.textContent).not.toContain("Showing the last loaded reviews");
    await click("Refresh reviews");
    await vi.waitFor(() => expect(root.textContent).toContain("Teammate pilot"));
    expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () =>
      ["recipient-fixture", "GET", "/workspaces/support/goal-reviews"]));
    expect(fresh).not.toHaveBeenCalled();
  } finally { fail(new Error("fixture closed")); }
});

it.each(["typed","composing","empty"] as const)("protects only unsent Goal Review feedback from incidental dismissal (%s)", async state => {
  const workspace = "support", shareId = "dismiss-fixture";
  const onClose = vi.fn();
  request.mockImplementation(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/goal-reviews")) return { workspaceId:workspace, next:null, reviews:[
      { shareId, proposalRevision:2, portfolioName:"Pilot", requesterName:"Engineering", currentProposal:true, decision:null },
    ] };
    expect(path).toBe(`/workspaces/support/goal-reviews/${shareId}`);
    return { shareId, currentProposal:true, decision:null, decisionBinding:"a".repeat(64),
      proposal:{ portfolio:{ name:"Pilot" }, recipient:{ id:workspace }, proposalRevision:2,
        proposedGoal:"Review the exact pilot", changesApplied:false, impact:[] } };
  });
  setAccount("recipient-fixture");
  await act(() => render(h(GoalReviews, { account:"recipient-fixture", workspace, workspaceName:"Support", onClose }), root));
  await click("Review Pilot · revision 2 · Engineering");
  await click("Review request for changes");
  const note = need(root.querySelector("textarea"), "change request reason");
  const reason = "Keep the reviewed date";
  if (state === "typed") await act(() => {
    note.value=reason; note.dispatchEvent(new Event("input", { bubbles:true }));
  });
  if (state === "composing") await act(() => {
    note.dispatchEvent(new Event("compositionstart", { bubbles:true }));
    note.value="途中";
  });
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true })); });
  if (state === "empty") {
    expect(onClose).toHaveBeenCalledTimes(1);
  } else {
    expect(onClose, "Escape must not close a Goal Review with unsent feedback").not.toHaveBeenCalled();
    expect(root.textContent).toContain("Your unsent feedback is still here.");
    expect(root.querySelector("textarea")).toBe(note);
    if (state === "composing") await act(() => {
      note.value=reason; note.dispatchEvent(new Event("compositionend", { bubbles:true }));
    });
    expect(note.value).toBe(reason);
    await click("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  }
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  expect(fresh).not.toHaveBeenCalled();
});

it.each(["typed", "composing", "empty"] as const)("leaving a Goal Review does not discard feedback without a deliberate choice (%s)", async mode => {
  const workspace = "support", shareId = "back-draft-fixture";
  const path = "/workspaces/support/goal-reviews";
  const label = "Review Pilot · revision 2 · Engineering";
  request.mockImplementation(async (_account, method, url) => {
    expect(method).toBe("GET");
    if (url === path) return { workspaceId: workspace, next: null, reviews: [
      { shareId, proposalRevision: 2, portfolioName: "Pilot", requesterName: "Engineering", currentProposal: true, decision: null },
    ] };
    expect(url).toBe(`${path}/${shareId}`);
    return { shareId, currentProposal: true, decision: null, decisionBinding: "a".repeat(64),
      proposal: { portfolio: { name: "Pilot" }, recipient: { id: workspace }, proposalRevision: 2,
        proposedGoal: "Exact proposed date", changesApplied: false, impact: [] } };
  });
  await show(workspace);
  await click(label);
  await click("Review request for changes");
  const note = need(root.querySelector<HTMLTextAreaElement>("textarea"), "feedback input");
  const reason = "Keep the original launch date.";
  const goBack = need(button("Back to reviews"), "back to reviews");
  await act(() => {
    if (mode === "typed") {
      note.value = reason;
      note.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (mode === "composing") {
      note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      note.value = "途中";
    }
    goBack.focus();
    goBack.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
  });
  if (mode === "empty") {
    expect(button(label)).toBeDefined();
    expect(button("Discard feedback and go back")).toBeUndefined();
  } else {
    expect(root.querySelector("textarea"), "Back must retain the exact unsent Goal Review feedback").toBe(note);
    expect(root.textContent).toContain("Your unsent feedback is still here");
    if (mode === "composing") await act(() => {
      note.value = reason;
      note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    expect(note.value).toBe(reason);
    const stale = need(button("Discard feedback and go back"), "discard option");
    await act(() => { need(button("Keep editing"), "keep editing").click(); stale.click(); });
    expect(root.querySelector("textarea")).toBe(note);
    expect(note.value).toBe(reason);
    await act(() => { goBack.focus(); goBack.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    await click("Discard feedback and go back");
    expect(button(label)).toBeDefined();
  }
  expect(document.activeElement).toBe(button(label));
  expect(request.mock.calls).toEqual([["recipient-fixture", "GET", path], ["recipient-fixture", "GET", `${path}/${shareId}`]]);
  expect(fresh).not.toHaveBeenCalled();
  await click(label);
  await click("Review request for changes");
  expect(root.querySelector("textarea")?.value).toBe("");
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it.each(["lost","acknowledged"] as const)("keeps Goal Review check-only when a response read shows no decision after %s submission", async reply => {
  const account = "recipient-fixture", workspace = "support", shareId = "pending-fixture";
  const path = "/workspaces/support/goal-reviews";
  const entry = { shareId, proposalRevision:3, portfolioName:"Pilot", requesterName:"Engineering", currentProposal:true, decision:null };
  const detail = { shareId, currentProposal:true, decisionBinding:"a".repeat(64), decision:null,
    proposal:{ portfolio:{ name:"Pilot" }, recipient:{ id:workspace }, proposalRevision:3,
      proposedGoal:"Review the new pilot", changesApplied:false, impact:[] } };
  const recorded = { ...detail, decision:{ choice:"acknowledged", reason:null, changesApplied:false } };
  request.mockImplementation(async (_account, method, route) => {
    if (method === "POST" && route === `${path}/${shareId}/decision`) {
      if (reply === "lost") throw { status:503, code:"unavailable", message:"Submission reply lost." };
      return { decision:recorded.decision };
    }
    if (method === "GET" && route === path) return { workspaceId:workspace, reviews:[entry], next:null };
    if (method === "GET" && route === `${path}/${shareId}`) return detail;
    throw new Error("Unexpected Goal Review request");
  });
  fresh.mockResolvedValueOnce(detail).mockResolvedValueOnce(recorded);
  await show(workspace);
  await click("Review Pilot · revision 3 · Engineering");
  await click("Review acknowledgement");
  const confirm = need(button("Record team response"), "original confirmation");
  await click("Record team response");
  await vi.waitFor(() => expect(request.mock.calls.filter(([,,route]) => route === `${path}/${shareId}`)).toHaveLength(2));
  expect(button("Check team response"), "A read without a decision must not unlock another response").toBeDefined();
  expect(button("Review acknowledgement")).toBeUndefined();
  await click("Check team response");
  expect(button("Check team response")).toBeDefined();
  expect(button("Review request for changes")).toBeUndefined();
  await act(() => confirm.click());
  await click("Check team response");
  await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged"));
  expect(button("Check team response")).toBeUndefined();
  expect(request.mock.calls.filter(([,method]) => method === "POST")).toHaveLength(1);
  expect(fresh.mock.calls).toEqual(Array.from({ length:2 }, () =>
    ["GET", `/api/v1/portal/${account}${path}/${shareId}`, undefined, { cache:"no-store" }]));
});
