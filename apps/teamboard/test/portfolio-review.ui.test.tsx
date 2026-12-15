// @vitest-environment happy-dom
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Portfolio } from "../src/Portfolio";
import { GoalChangeProposal } from "../src/GoalChangeProposal";
import { GoalProposalSharing } from "../src/GoalProposalSharing";
import type { PortfolioData } from "../src/portfolio-model";

const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const fx = vi.hoisted(() => ({ request: vi.fn(), readCheck: vi.fn(async () => undefined), saveCheck: vi.fn(async (_key: string, _expected: unknown, _next: unknown, _scope: string) => true) }));
vi.mock("@mini/sdk", async load => ({
  ...await load<object>(),
  mini: { view: { params: {} }, kv: { get: fx.readCheck, compareExchange: fx.saveCheck }, portal: { request: fx.request }, ui: { setTitle() {} } },
}));
it.each(["duplicate click", "switch portfolio"] as const)("records only the current portfolio review after a %s", async action => {
  fx.request.mockReset();
  const data = (id: string): PortfolioData => ({ portfolio: { id, name: id, leadUserId: "lead" },
    view: "lead", items: [], projects: [], dependencies: [], reviewVersion: `visible-${id}` });
  let finish!: (result: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return pending;
    if (path === "orgs/org/portfolios") return { portfolios: [
      { id: "first", name: "First portfolio", role: "lead" }, { id: "second", name: "Second portfolio", role: "lead" },
    ] };
    if (path === "portfolios/first") return data("first");
    if (path === "portfolios/second") return data("second");
    throw new Error(`Unexpected fixture request: ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Mark reviewed");
  const writes = () => fx.request.mock.calls.filter(call => call[1] === "POST");
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    const prior = button();
    const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]');
    if (!prior || !picker) throw new Error("Missing portfolio review fixture");
    await act(() => {
      if (action === "switch portfolio") {
        picker.value = "second";
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      }
      prior.click(); prior.click();
    });
    if (action === "duplicate click") {
      expect(writes()).toEqual([["fixture", "POST", "portfolios/first/reviews", { reviewVersion: "visible-first" }]]);
      expect(button()?.disabled).toBe(true);
    } else {
      expect(writes()).toEqual([]);
      await vi.waitFor(() => expect(button()?.disabled).toBe(false));
      await act(() => { button()?.click(); });
      expect(writes()).toEqual([["fixture", "POST", "portfolios/second/reviews", { reviewVersion: "visible-second" }]]);
    }
    await act(async () => { finish({ review: { id: "saved" } }); await pending; });
    expect(writes()).toHaveLength(1);
  } finally {
    finish({ review: { id: "saved" } });
    await act(() => render(null, root));
    root.remove();
  }
});


it("does not show a stale goal-sharing status after a failed refresh", async () => {
  const path = "portfolios/first/goal-proposals/requester/3/review-shares";
  const recipient = { id: "peer", name: "Peer team" };
  const base = { portfolioId: "first", requestingWorkspaceId: "requester", proposalRevision: 3, currentProposal: true };
  fx.request.mockReset()
    .mockResolvedValueOnce({ ...base, teams: [{ recipient, share: null, decision: null }] })
    .mockRejectedValueOnce(new Error("Fixture Portal unavailable"))
    .mockResolvedValueOnce({ ...base, teams: [{ recipient,
      share: { shareId: "shared", reviewBinding: "a".repeat(64) }, decision: { choice: "acknowledged", reason: null },
    }] });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await act(() => render(<GoalProposalSharing account="fixture" portfolio="first" workspace="requester"
      revision={3} goal="Ship the pilot" checkScope={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Not shared"));
    const refresh = () => button("Refresh team review status")?.click();
    await act(refresh);
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture Portal unavailable"));
    expect(root.textContent).not.toContain("Not shared");
    expect(button("Review share with Peer team")).toBeUndefined();
    await act(refresh);
    await vi.waitFor(() => expect(root.textContent).toContain("Shared · Acknowledged"));
    expect(root.textContent).not.toContain("Fixture Portal unavailable");
    expect(fx.request.mock.calls).toEqual(Array.from({ length: 3 }, () => ["fixture", "GET", path, undefined]));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});


it.each([
  "connection lost", "timed out", "different recipient", "different work order", "missing receipt", "refused",
  "missing proposal", "unknown failure", "ambiguous upstream failure", "wrong status envelope", "left scope",
] as const)("handles a recorded goal share when checking latest team status: %s", async what => {
  const path = "portfolios/first/goal-proposals/requester/3/review-shares";
  const recipient = { id: "peer", name: "Reviewed team" };
  const goal = "Ship the pilot";
  const reviewBinding = "a".repeat(64);
  const proposal = {
    portfolio: { id: "first", name: "First portfolio" }, requester: { id: "requester", name: "Requester" },
    recipient, proposalRevision: 3, proposedGoal: goal, changesApplied: false,
    impact: [{ workOrderId: "order-one", status: "queued", disposition: "review_before_dispatch" }],
  };
  const shareId = `pfrs_${"a".repeat(32)}`;
  const receipt = { shareId, sharedAt: 1, reviewBinding, currentProposal: true,
    proposal: { ...proposal, recipient: { id: what === "different recipient" ? "other" : "peer", name: "Do not show this receipt label" },
      impact: what === "different work order" ? [{ ...proposal.impact[0], workOrderId: "order-two" }] : proposal.impact } };
  const base = { portfolioId: "first", requestingWorkspaceId: "requester", proposalRevision: 3, currentProposal: true };
  let inScope = true, statusReads = 0;
  let completeStatus!: () => void;
  const pendingStatus = new Promise<void>(resolve => { completeStatus = resolve; });
  const isRecorded = what === "connection lost" || what === "timed out";
  fx.request.mockReset().mockImplementation(async (_account, method, dest) => {
    if (dest === `${path}/peer`) return method === "POST" ? what === "missing receipt" ? {} : receipt
      : { shared: false, reviewBinding, proposal };
    if (method !== "GET" || dest !== path) throw new Error(`Unexpected request: ${method} ${dest}`);
    if (++statusReads === 1) return { ...base, teams: [{ recipient, share: null, decision: null }] };
    if (statusReads === 2) {
      await pendingStatus;
      if (what === "wrong status envelope") return { ...base, proposalRevision: 4, teams: [] };
      if (what === "refused") throw new MiniApiError("forbidden", "Team status refused", 403);
      if (what === "missing proposal") throw new MiniApiError("not_found", "Team status missing", 404);
      if (what === "timed out") throw new MiniApiError("timeout", "Team status timed out");
      if (what === "unknown failure") throw new Error("Team status unknown");
      if (what === "ambiguous upstream failure") throw new MiniApiError("upstream_error", "Team status not returned", 502);
      throw new MiniApiError("network_error", "Team connection lost");
    }
    return { ...base, teams: [{ recipient: { ...recipient, name: "Current team name" },
      share: { shareId, reviewBinding }, decision: { choice: "acknowledged", reason: null } }] };
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const recorded = "Portal recorded sharing revision 3 with Reviewed team. Latest team status is unavailable.";
  try {
    await act(() => render(<GoalProposalSharing account="fixture" portfolio="first" workspace="requester"
      revision={3} goal={goal} checkScope={() => { if (!inScope) throw new Error("Original workspace changed"); }} />, root));
    await vi.waitFor(() => expect(button("Review share with Reviewed team")?.disabled).toBe(false));
    await act(() => must(button("Review share with Reviewed team")).click());
    await vi.waitFor(() => expect(root.textContent).toContain("Share revision 3 with Reviewed team?"));
    await act(() => must(button("Share reviewed proposal")).click());
    await vi.waitFor(() => expect(statusReads).toBe(2));
    expect(root.textContent).not.toContain(recorded);
    if (what === "left scope") inScope = false;
    await act(completeStatus);
    await vi.waitFor(() => expect(button("Refresh team review status")?.disabled).toBe(false));
    if (isRecorded) expect(root.textContent).toContain(recorded);
    else expect(root.textContent).not.toContain(recorded);
    expect(root.textContent).not.toContain("Do not show this receipt label");
    expect(root.textContent).not.toContain("Not shared");
    expect(root.textContent).not.toContain("Awaiting response");
    expect(root.textContent).not.toContain("Acknowledged");
    expect(button("Review share with Reviewed team")).toBeUndefined();
    const requests = [
      ["fixture", "GET", path, undefined], ["fixture", "GET", `${path}/peer`, undefined],
      ["fixture", "POST", `${path}/peer`, { reviewBinding }], ["fixture", "GET", path, undefined],
    ];
    expect(fx.request.mock.calls).toEqual(requests);
    if (what !== "left scope") {
      await act(() => must(button("Refresh team review status")).click());
      await vi.waitFor(() => expect(root.textContent).toContain("Current team name · Shared · Acknowledged"));
      expect(root.textContent).not.toContain(recorded);
      expect(fx.request.mock.calls).toEqual([...requests, ["fixture", "GET", path, undefined]]);
    }
  } finally {
    completeStatus();
    await act(() => render(null, root));
    root.remove();
  }
});


it("previews the latest goal and selected work orders before repaint", async () => {
  const recipient = { id: "peer", name: "Peer team" };
  const orders = ["one", "two"].map(id => ({ workOrderId: id, label: id, status: "queued", recipient }));
  const previewPath = "portfolios/first/goal-change-preview";
  fx.request.mockReset().mockImplementation(async (_account, method, path, body) => {
    if (method === "GET") return { portfolioId: "first", requestingWorkspaceId: "requester", orders, next: null };
    if (path === previewPath) return {
      portfolioId: "first", requestingWorkspaceId: "requester", proposedGoal: body.proposedGoal,
      latestProposalRevision: 1, reviewBinding: "a".repeat(64), changesApplied: false, approvalsCarriedForward: false,
      impact: body.workOrderIds.map((workOrderId: string) => ({ workOrderId, recipient, status: "queued",
        disposition: "review_before_dispatch", reusableUnderProposedGoal: false })),
    };
    throw new Error("No proposal should be recorded by Preview");
  });
  const root = document.body.appendChild(document.createElement("div"));
  const findButton = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Preview goal impact");
  const onClose = vi.fn();
  try {
    await act(() => render(<GoalChangeProposal ctx={{ account: "fixture", workspace: "fixture/requester" }}
      portfolio="first" owner="lead" onClose={onClose} />, root));
    await vi.waitFor(() => expect(document.querySelectorAll('ul[aria-label="Work orders available to review"] input')).toHaveLength(2));
    const text = document.querySelector("textarea");
    const [first, second] = document.querySelectorAll<HTMLInputElement>('ul[aria-label="Work orders available to review"] input');
    if (!text || !first || !second) throw new Error("Missing goal draft fixture");
    const type = (value: string) => { text.value = value; text.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type("Earlier goal"); first.click(); });
    const preview = findButton();
    if (!preview || preview.disabled) throw new Error("Missing enabled goal preview");
    await act(() => { type("Latest goal"); second.click(); first.click(); preview.click(); preview.click(); });
    const writes = fx.request.mock.calls.filter(call => call[1] === "POST");
    expect(writes).toEqual([["fixture", "POST", previewPath, {
      proposedGoal: "Latest goal", requestingWorkspaceId: "requester", workOrderIds: ["two"],
    }]]);
    await vi.waitFor(() => expect(document.querySelector("h4")?.textContent).toBe("Latest goal"));
    const find = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find(b => b.textContent?.trim() === label);
    const close = find("Close");
    const oldRecord = find("Record reviewed proposal");
    if (!close || !oldRecord) throw new Error("Missing open goal review controls");
    fx.saveCheck.mockClear();
    await act(async () => { close.click(); oldRecord.click(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Discard your unsent goal proposal?");
    const keep = find("Keep editing");
    if (!keep) throw new Error("Missing keep-draft action");
    await act(() => keep.click());
    expect(document.querySelector("h4")?.textContent).toBe("Latest goal");
    const closeAgain = find("Close");
    if (!closeAgain) throw new Error("Missing reopened proposal close action");
    await act(() => closeAgain.click());
    const discard = find("Discard proposal");
    if (!discard) throw new Error("Missing discard action");
    await act(() => discard.click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(fx.saveCheck).not.toHaveBeenCalled();
    expect(fx.request.mock.calls.filter(call => call[1] === "POST")).toEqual(writes);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["wording", "work selection"] as const)("keeps newer goal draft %s when the old impact preview returns", async edited => {
  const recipient = { id: "peer", name: "Peer team" };
  const orders = ["first-work", "second-work"].map(workOrderId => ({ workOrderId, label: workOrderId, status: "queued", recipient }));
  const previewPath = "portfolios/first/goal-change-preview";
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let previews = 0;
  fx.readCheck.mockClear();
  fx.saveCheck.mockClear();
  fx.request.mockReset().mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path.startsWith("portfolios/first/goal-change-options?")) {
      return { portfolioId: "first", requestingWorkspaceId: "requester", orders, next: null };
    }
    if (method === "POST" && path === previewPath) {
      if (++previews === 1) await held;
      return { portfolioId: "first", requestingWorkspaceId: "requester", proposedGoal: body.proposedGoal,
        latestProposalRevision: 1, reviewBinding: "a".repeat(64), changesApplied: false, approvalsCarriedForward: false,
        impact: body.workOrderIds.map((workOrderId: string) => ({ workOrderId, recipient, status: "queued",
          disposition: "review_before_dispatch", reusableUnderProposedGoal: false })) };
    }
    throw new Error(`Unexpected synthetic request: ${method} ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const choices = () => [...root.querySelectorAll<HTMLInputElement>('ul[aria-label="Work orders available to review"] input')];
  const posts = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  const wording = edited === "wording" ? "My updated collaboration goal" : "Initial shared goal";
  const workOrder = edited === "work selection" ? "second-work" : "first-work";
  try {
    await act(() => render(<GoalChangeProposal ctx={{ account: "fixture", workspace: "fixture/requester" }}
      portfolio="first" owner="lead" onClose={() => {}} />, root));
    await vi.waitFor(() => expect(choices()).toHaveLength(2));
    const field = root.querySelector<HTMLTextAreaElement>("textarea");
    const [first, second] = choices();
    if (!field || !first || !second) throw new Error("Missing goal editor");
    const type = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type("Initial shared goal"); first.click(); });

    await act(() => {
      button("Preview goal impact")?.click();
      // The draft controls are still mounted before the pending preview repaints.
      if (edited === "wording") type(wording);
      else { first.click(); second.click(); }
    });
    expect(posts()).toEqual([["fixture", "POST", previewPath, {
      proposedGoal: "Initial shared goal", requestingWorkspaceId: "requester", workOrderIds: ["first-work"],
    }]]);
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.textContent).not.toContain("Checking Portal…"));
    expect(button("Record reviewed proposal")).toBeUndefined();
    expect(root.textContent).toContain("The goal draft changed while Portal checked it.");
    expect(root.querySelector("textarea")?.value).toBe(wording);
    expect(choices().map(input => input.checked)).toEqual(edited === "wording" ? [true, false] : [false, true]);
    expect(fx.saveCheck).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(1);

    await act(() => button("Preview goal impact")?.click());
    expect(posts()[1]).toEqual(["fixture", "POST", previewPath, {
      proposedGoal: wording, requestingWorkspaceId: "requester", workOrderIds: [workOrder],
    }]);
    await vi.waitFor(() => expect(button("Record reviewed proposal")).toBeDefined());
    expect(root.querySelector("h4")?.textContent).toBe(wording);
    expect(fx.saveCheck).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(2);
  } finally {
    await act(async () => { release(); await held; render(null, root); });
    root.remove();
  }
});

it.each(["return", "keep", "empty", "composing"] as const)("opens a recorded goal without losing the separate draft: %s", async action => {
  const recipient = { id:"peer", name:"Peer team" };
  const orders = ["first-work", "second-work"].map(id => ({ workOrderId:id, label:id, status:"queued", recipient }));
  const rootPath = "portfolios/first";
  const proposalPath = `${rootPath}/goal-proposals/requester`;
  const saved = {
    requestId:"recorded_request_1", proposalRevision:3, state:"proposed",
    preview:{ portfolioId:"first", requestingWorkspaceId:"requester", proposedGoal:"Previously recorded goal",
      reviewBinding:"a".repeat(64), changesApplied:false, approvalsCarriedForward:false, impact:[] },
  };
  fx.readCheck.mockClear();
  fx.saveCheck.mockClear();
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.startsWith(`${rootPath}/goal-change-options?`)) {
      return { portfolioId:"first", requestingWorkspaceId:"requester", orders, next:null };
    }
    if (method === "GET" && path === `${proposalPath}/latest`) return { proposal:saved };
    if (method === "GET" && path === `${proposalPath}/3/review-shares`) {
      return { portfolioId:"first", requestingWorkspaceId:"requester", proposalRevision:3, currentProposal:true,
        teams:[{ recipient, share:null, decision:null }] };
    }
    throw new Error(`Unexpected fake Portal request: ${method} ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const field = () => root.querySelector<HTMLTextAreaElement>("textarea");
  const choices = () => [...root.querySelectorAll<HTMLInputElement>('ul[aria-label="Work orders available to review"] input')];
  const onClose = vi.fn(() => render(null, root));
  try {
    await act(() => render(<GoalChangeProposal ctx={{ account:"fixture", workspace:"fixture/requester" }}
      portfolio="first" owner="lead" onClose={onClose} />, root));
    await vi.waitFor(() => expect(choices()).toHaveLength(2));
    if (action !== "empty") {
      await act(() => {
        must(field(), "goal field").value = "  My unsent next goal  ";
        must(field(), "goal field").dispatchEvent(new Event("input", { bubbles:true }));
        must(choices()[1], "second work order").click();
      });
    }
    const finalized = action === "composing" ? "  設計レビューを完了する  " : "  My unsent next goal  ";
    if (action === "composing") {
      const input = must(field(), "goal draft");
      const open = must(button("Open latest proposal"), "Open latest proposal");
      const prior = fx.request.mock.calls.length;
      await act(async () => {
        input.focus();
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input.value = "せっけい";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        open.click();
      });
      expect.soft(fx.request).toHaveBeenCalledTimes(prior);
      expect.soft(field() === input, "the current goal composer must stay mounted").toBe(true);
      expect.soft(open.disabled).toBe(true);
      if (!input.isConnected || fx.request.mock.calls.length !== prior) return;
      expect(input.value).toBe("せっけい");
      await act(() => {
        input.value = finalized;
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      expect(field()?.value).toBe(finalized);
      expect(open.disabled).toBe(false);
      expect(fx.request).toHaveBeenCalledTimes(prior);
    }
    await act(() => must(button("Open latest proposal"), "Open latest proposal button").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Not shared"));
    expect(root.textContent).toContain("Proposal revision 3 recorded: Previously recorded goal");
    expect(field()).toBeNull();
    const before = fx.request.mock.calls.length;
    expect(fx.request.mock.calls.filter(([, , path]) => path === `${proposalPath}/latest`)).toHaveLength(1);

    if (action === "return" || action === "composing") {
      expect(button("Return to goal draft")).toBeTruthy();
      await act(() => must(button("Return to goal draft"), "Return to goal draft button").click());
    } else {
      await act(() => must(button("Close"), "Close button").click());
      if (action === "keep") {
        expect(onClose).not.toHaveBeenCalled();
        expect(root.textContent).toContain("Discard your unsent goal proposal?");
        await act(() => must(button("Keep editing"), "Keep editing button").click());
      }
    }
    if (action === "empty") expect(onClose).toHaveBeenCalledOnce();
    else {
      expect(onClose).not.toHaveBeenCalled();
      expect(field()?.value).toBe(finalized);
      expect(choices().map(option => option.checked)).toEqual([false, true]);
      expect(root.textContent).not.toContain("Previously recorded goal");
    }
    expect(saved.preview.proposedGoal).toBe("Previously recorded goal");
    expect(fx.request).toHaveBeenCalledTimes(before);
    expect(fx.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([]);
    expect(fx.saveCheck).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("allows reviewing a different portfolio while the first portfolio confirmation is pending", async () => {
  const data = (id: string): PortfolioData => ({ portfolio: { id, name: id, leadUserId: "lead" },
    view: "lead", items: [], projects: [], dependencies: [], reviewVersion: `visible-${id}` });
  let finish!: () => void;
  const pending = new Promise(resolve => { finish = () => resolve({ review: { id: "first-review" } }); });
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (path === "orgs/org/portfolios") return { portfolios: [
      { id: "first", name: "First portfolio", role: "lead" }, { id: "second", name: "Second portfolio", role: "lead" },
    ] };
    if (method === "POST") return path.includes("/first/") ? pending : { review: { id: "second-review" } };
    return data(path.split("/")[1]);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Mark reviewed");
  const select = async (id: string) => {
    const picker = root.querySelector('select[aria-label="Portfolio"]') as HTMLSelectElement;
    await act(() => { picker.value = id; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(() => button()?.click());
    expect(button()?.disabled).toBe(true);
    await select("second");
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(() => button()?.click());
    expect(fx.request.mock.calls.filter(call => call[1] === "POST")).toEqual([
      ["fixture", "POST", "portfolios/first/reviews", { reviewVersion: "visible-first" }],
      ["fixture", "POST", "portfolios/second/reviews", { reviewVersion: "visible-second" }],
    ]);
    await select("first");
    await vi.waitFor(() => expect(button()?.disabled).toBe(true));
    await act(async () => { finish(); await pending; });
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a dismissed goal proposal closed when returning to its portfolio", async () => {
  const data = (id: string): PortfolioData => ({ portfolio: { id, name: id, leadUserId: "lead" },
    view: "lead", items: [], projects: [], dependencies: [], reviewVersion: `visible-${id}` });
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("No proposal should be written");
    if (path === "orgs/org/portfolios") return { portfolios: [
      { id: "first", name: "First portfolio", role: "lead" }, { id: "second", name: "Second portfolio", role: "lead" },
    ] };
    if (path === "portfolios/first" || path === "portfolios/second") return data(path.split("/")[1]);
    return { portfolioId: "first", requestingWorkspaceId: "ws", orders: [], next: null };
  });
  const root = document.body.appendChild(document.createElement("div"));
  const propose = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Propose goal change");
  const dialog = () => root.querySelector('[role="dialog"][aria-label="Propose a goal change"]');
  const select = (id: string, after?: () => void) => act(() => {
    const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]');
    if (!picker) throw new Error("Missing portfolio selector");
    picker.value = id;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    after?.();
  });
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(propose()).toBeTruthy());
    const old = propose();
    await act(() => old?.click());
    expect(dialog()).not.toBeNull();
    await select("second", () => old?.click());
    await vi.waitFor(() => expect(propose()).toBeTruthy());
    expect(dialog()).toBeNull();
    await select("first");
    await vi.waitFor(() => expect(propose()).toBeTruthy());
    expect(dialog()).toBeNull();
    await act(() => propose()?.click());
    expect(dialog()).not.toBeNull();
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("retries an unreadable goal proposal check without submitting or writing another one", async () => {
  const recipient = { id: "peer", name: "Peer team" };
  fx.request.mockReset().mockResolvedValue({ portfolioId: "first", requestingWorkspaceId: "requester",
    orders: [{ workOrderId: "one", label: "First order", status: "queued", recipient }], next: null });
  fx.readCheck.mockClear().mockRejectedValueOnce(new Error("Fixture storage unavailable"));
  fx.saveCheck.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const close = vi.fn();
  const retry = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry saved proposal check");
  try {
    await act(() => render(<GoalChangeProposal ctx={{ account: "fixture", workspace: "fixture/requester" }}
      portfolio="first" owner="lead" onClose={close} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture storage unavailable"));
    expect(fx.request).not.toHaveBeenCalled();
    expect(retry()).toBeTruthy();
    await act(() => { retry()?.click(); retry()?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("First order"));
    expect(fx.readCheck).toHaveBeenCalledTimes(2);
    expect(fx.request.mock.calls).toEqual([["fixture", "GET", "portfolios/first/goal-change-options?requestingWorkspaceId=requester", undefined]]);
    expect(fx.saveCheck).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("recovers from the first portfolio list failing without closing the view or writing anything", async () => {
  let finish: (value: unknown) => void = () => {};
  const held = new Promise(resolve => { finish = resolve; });
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("Recovery should only read");
    if (path === "orgs/org/portfolios") {
      const current = fx.request.mock.calls.filter(call => call[2] === path).length;
      if (current === 1) throw new Error("Fixture connection unavailable");
      return held;
    }
    if (path === "portfolios/first") return {
      portfolio: { id: "first", name: "Recovered portfolio", leadUserId: "lead" },
      view: "lead", items: [], projects: [], dependencies: [], reviewVersion: "visible-first",
    } satisfies PortfolioData;
    throw new Error(`Unexpected fixture route: ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const retry = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry portfolio list");
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture connection unavailable"));
    const button = retry();
    expect(button).toBeDefined();
    if (!button) throw new Error("Missing list retry");
    await act(() => { button.click(); button.click(); });
    expect(fx.request.mock.calls.map(call => call.slice(1, 3))).toEqual([
      ["GET", "orgs/org/portfolios"], ["GET", "orgs/org/portfolios"],
    ]);
    await act(async () => { finish({ portfolios: [{ id: "first", name: "Recovered portfolio", role: "lead" }] }); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Recovered portfolio"));
    expect(root.textContent).not.toContain("Fixture connection unavailable");
    expect(fx.request.mock.calls.map(call => call.slice(1, 3))).toEqual([
      ["GET", "orgs/org/portfolios"], ["GET", "orgs/org/portfolios"], ["GET", "portfolios/first"],
    ]);
  } finally {
    finish({ portfolios: [] });
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["stays selected", "switches during retry"] as const)("can retry the first exact portfolio detail after a transient failure when a viewer %s", async scenario => {
  const data = (id: string, title: string): PortfolioData => ({
    portfolio: { id, name: "Shared delivery portfolio", leadUserId: "lead" }, view: "limited",
    projects: [{ id: "p", name: "Delivery", workspaceName: "Fixture" }],
    items: [{ shareId: `${id}-share`, projectId: "p", kind: "task", itemId: `${id}-item`, title,
      due: null, done: false, late: false }], dependencies: [],
  });
  const first = data("first", "First teammate commitment");
  const second = data("second", "Second teammate commitment");
  let finish!: (value: PortfolioData) => void;
  const held = new Promise<PortfolioData>(resolve => { finish = resolve; });
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("Detail recovery should only read");
    if (path === "orgs/org/portfolios") return { portfolios: [first, second].map(({ portfolio }) => ({
      id: portfolio.id, name: portfolio.name, role: "viewer",
    })) };
    if (path === "portfolios/first") {
      if (fx.request.mock.calls.filter(call => call[2] === path).length === 1) throw new Error("Fixture detail unavailable");
      return held;
    }
    if (path === "portfolios/second") return second;
    throw new Error(`Unexpected fixture route: ${path}`);
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const calls = () => fx.request.mock.calls.map(call => call.slice(1, 3));
  const initial = [["GET", "orgs/org/portfolios"], ["GET", "portfolios/first"]];
  const retry = ["GET", "portfolios/first"];
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture detail unavailable"));
    expect(calls()).toEqual(initial);
    expect(button("Retry portfolio list")).toBeUndefined();
    expect(button("Retry portfolio access")).toBeUndefined();
    const control = button("Retry portfolio details");
    expect(control).toBeDefined();
    await act(() => { control?.click(); control?.click(); });
    expect(button("Checking portfolio details…")?.disabled).toBe(true);
    expect(calls()).toEqual([...initial, retry]);

    if (scenario === "switches during retry") {
      const picker = must(root.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]'), "portfolio picker");
      await act(() => { picker.value = "second"; picker.dispatchEvent(new Event("change", { bubbles: true })); control?.click(); });
      await vi.waitFor(() => expect(root.textContent).toContain("Second teammate commitment"));
      expect(calls()).toEqual([...initial, retry, ["GET", "portfolios/second"]]);
    }
    await act(async () => { finish(first); await held; });
    expect(root.textContent).toContain(scenario === "stays selected" ? "First teammate commitment" : "Second teammate commitment");
    expect(root.textContent).not.toContain(scenario === "stays selected" ? "Second teammate commitment" : "First teammate commitment");
    expect(root.textContent).not.toContain("Fixture detail unavailable");
    expect(button("Retry portfolio details")).toBeUndefined();
    expect(button("Mark reviewed")).toBeUndefined();
  } finally {
    finish(first);
    await act(() => render(null, root));
    root.remove();
  }
});

it("clears only an unused proposal reservation when the view is left before Portal submit", async () => {
  const recipient = { id: "peer", name: "Peer team" };
  const orders = [{ workOrderId: "one", label: "First order", status: "queued", recipient }];
  fx.request.mockReset().mockImplementation(async (_account, method, path, body) => {
    if (method === "GET") return { portfolioId: "first", requestingWorkspaceId: "requester", orders, next: null };
    if (path === "portfolios/first/goal-change-preview") return {
      portfolioId: "first", requestingWorkspaceId: "requester", proposedGoal: body.proposedGoal,
      latestProposalRevision: 1, reviewBinding: "a".repeat(64), changesApplied: false, approvalsCarriedForward: false,
      impact: [{ workOrderId: "one", recipient, status: "queued", disposition: "review_before_dispatch", reusableUnderProposedGoal: false }],
    };
    throw new Error("Leaving the view should not submit a proposal");
  });
  let finish = () => {};
  const saving = new Promise<boolean>(resolve => { finish = () => resolve(true); });
  fx.readCheck.mockClear();
  fx.saveCheck.mockClear().mockImplementationOnce(() => saving);
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => <GoalChangeProposal ctx={{ account: "fixture", workspace: "fixture/requester" }}
    portfolio="first" owner="lead" onClose={() => {}} />;
  const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text);
  try {
    await act(() => render(show(), root));
    await vi.waitFor(() => expect(root.textContent).toContain("First order"));
    const input = root.querySelector("textarea");
    const order = root.querySelector<HTMLInputElement>('ul[aria-label="Work orders available to review"] input');
    if (!input || !order) throw new Error("Missing draft controls");
    await act(() => { input.value = "Reviewed goal"; input.dispatchEvent(new Event("input", { bubbles: true })); order.click(); });
    await act(() => find("Preview goal impact")?.click());
    await vi.waitFor(() => expect(find("Record reviewed proposal")?.disabled).toBe(false));
    await act(() => find("Record reviewed proposal")?.click());
    const [reserved] = fx.saveCheck.mock.calls;
    expect(reserved).toEqual([expect.any(String), undefined, expect.objectContaining({ revision: 2 }), "fixture/requester"]);
    if (!reserved) throw new Error("Missing local reservation");
    await act(() => render(null, root));
    await act(async () => { finish(); await saving; });
    expect(fx.request.mock.calls.filter(call => call[1] === "POST").map(call => call[2])).toEqual(["portfolios/first/goal-change-preview"]);
    expect(fx.saveCheck.mock.calls).toEqual([reserved, [reserved[0], reserved[2], undefined, reserved[3]]]);
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["updates commitments", "confirms the portfolio is unavailable"] as const)(
  "lets a viewer retry a previously confirmed portfolio and %s", async outcome => {
    const display = (title: string): PortfolioData => ({
      portfolio: { id: "shared", name: "Shared delivery portfolio", leadUserId: "lead" }, view: "limited",
      projects: [{ id: "delivery", name: "Delivery", workspaceName: "Fixture" }],
      items: [{ shareId: "commitment", kind: "task", projectId: "delivery", itemId: "card", title, due: null, done: false, late: false }],
      dependencies: [],
    });
    const before = display("Old shared commitment");
    const after = display("New shared commitment");
    let resolve!: (value: PortfolioData) => void;
    let reject!: (error: Error) => void;
    const held = new Promise<PortfolioData>((ready, fail) => { resolve = ready; reject = fail; });
    let reads = 0;
    const list = "orgs/org/portfolios", detail = "portfolios/shared";
    fx.request.mockReset().mockImplementation(async (account, method, path) => {
      if (account !== "fixture" || method !== "GET") throw new Error("Portfolio recovery should only read this account");
      if (path === list) return { portfolios: [{ id: "shared", name: before.portfolio.name, role: "viewer" }] };
      if (path !== detail) throw new Error("Unexpected fixture route");
      reads++;
      if (reads === 1) return before;
      if (reads === 2) throw new Error("Fixture could not refresh existing detail");
      return held;
    });
    const root = document.body.appendChild(document.createElement("div"));
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const displayed = () => root.querySelector('button[data-share="commitment"]');
    try {
      await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
      await vi.waitFor(() => expect(displayed()?.textContent).toBe("Old shared commitment"));
      const original = displayed();
      await act(() => { window.dispatchEvent(new Event("focus")); });
      await vi.waitFor(() => expect(root.textContent).toContain("Fixture could not refresh existing detail"));
      expect(reads).toBe(2);
      expect(displayed()).toBe(original);
      expect(button("Retry portfolio access")).toBeUndefined();

      const retry = button("Retry portfolio details");
      expect(retry).toBeDefined();
      await act(() => { retry?.click(); retry?.click(); });
      expect(button("Checking portfolio details…")?.disabled).toBe(true);
      expect(displayed()).toBe(original);
      expect(reads).toBe(3);

      if (outcome === "updates commitments") {
        await act(async () => { resolve(after); await held; });
        expect(displayed()?.textContent).toBe("New shared commitment");
        expect(root.textContent).not.toContain("Fixture could not refresh existing detail");
        expect(button("Retry portfolio access")).toBeUndefined();
      } else {
        await act(async () => {
          reject(Object.assign(new Error("Portfolio not found."), { code: "not_found", status: 404 }));
          await held.catch(() => {});
        });
        expect(displayed()).toBeNull();
        expect(root.textContent).not.toContain(before.portfolio.name);
        expect(root.textContent).toContain("Portfolio not found.");
        expect(button("Retry portfolio access")).toBeDefined();
      }
      expect(button("Retry portfolio details")).toBeUndefined();
      expect(button("Mark reviewed")).toBeUndefined();
      expect(fx.request.mock.calls).toEqual([
        ["fixture", "GET", list, undefined],
        ["fixture", "GET", detail, undefined],
        ["fixture", "GET", detail, undefined],
        ["fixture", "GET", detail, undefined],
      ]);
    } finally {
      resolve(after);
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each(["stays empty", "gets a first commitment"] as const)(
  "does not claim a selected portfolio is empty while a viewer checks whether it %s", async outcome => {
    const empty: PortfolioData = {
      portfolio: { id: "shared", name: "Shared delivery portfolio", leadUserId: "lead" }, view: "limited",
      projects: [{ id: "delivery", name: "Delivery", workspaceName: "Fixture" }], items: [], dependencies: [],
    };
    const updated: PortfolioData = { ...empty, items: outcome === "stays empty" ? [] : [
      { shareId: "first", kind: "task", projectId: "delivery", itemId: "card", title: "First shared commitment", due: null, done: false, late: false },
    ] };
    let reject!: (error: Error) => void;
    const pending = new Promise<PortfolioData>((_, refuse) => { reject = refuse; });
    let reads = 0;
    const list = "orgs/org/portfolios", detail = "portfolios/shared";
    fx.request.mockReset().mockImplementation(async (account, method, path) => {
      if (account !== "fixture" || method !== "GET") throw new Error("Portfolio check must be read-only");
      if (path === list) return { portfolios: [{ id: "shared", name: empty.portfolio.name, role: "viewer" }] };
      if (path === detail) return ++reads === 1 ? empty : reads === 2 ? pending : updated;
      throw new Error("Unexpected fixture route");
    });
    const root = document.body.appendChild(document.createElement("div"));
    const text = () => root.textContent ?? "";
    const title = () => root.querySelector(".pf-body .mini-empty-panel-title")?.textContent;
    const emptyTitle = "Nothing is shared into this portfolio yet.";
    const checking = "Checking shared commitments…";
    const unavailable = "Could not confirm current shared commitments.";
    try {
      await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
      await vi.waitFor(() => expect(title()).toBe(emptyTitle));
      await act(() => { window.dispatchEvent(new Event("focus")); });
      expect(reads).toBe(2);
      expect.soft(title()).toBe(checking);
      expect.soft(text()).not.toContain(emptyTitle);

      await act(async () => { reject(new Error("Fixture commitments unavailable")); await pending.catch(() => {}); });
      expect(text()).toContain("Fixture commitments unavailable");
      expect.soft(title()).toBe(unavailable);
      expect.soft(text()).not.toContain(emptyTitle);
      const retry = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry portfolio details"), "portfolio details retry");
      await act(() => { retry.click(); retry.click(); });
      expect(reads).toBe(3);
      await vi.waitFor(() => expect(text()).not.toContain("Fixture commitments unavailable"));
      if (outcome === "stays empty") {
        expect(title()).toBe(emptyTitle);
      } else {
        expect(root.querySelector('button[data-share="first"]')?.textContent).toBe("First shared commitment");
        expect(text()).not.toContain(emptyTitle);
      }
      expect(text()).not.toContain(checking);
      expect(text()).not.toContain(unavailable);
      expect(fx.request.mock.calls).toEqual([
        ["fixture", "GET", list, undefined],
        ["fixture", "GET", detail, undefined],
        ["fixture", "GET", detail, undefined],
        ["fixture", "GET", detail, undefined],
      ]);
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it("removes previously confirmed portfolio details when Portal confirms access is gone", async () => {
  const data: PortfolioData = { portfolio: { id: "first", name: "Private release review", leadUserId: "lead" },
    view: "lead", projects: [{ id: "p", name: "Release", workspaceName: "Workspace" }],
    items: [{ shareId: "share", projectId: "p", kind: "task", itemId: "card", title: "Private fixture commitment",
      due: null, done: false, late: false }], dependencies: [], reviewVersion: "reviewed-v1" };
  let mode: "available" | "offline" | "denied" = "available";
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("Nothing should be recorded");
    if (path === "orgs/org/portfolios") return { portfolios: [{ id: "first", name: data.portfolio.name, role: "lead" }] };
    if (path === "portfolios/first") {
      if (mode === "offline") throw new Error("Fixture is temporarily offline");
      if (mode === "denied") throw Object.assign(new Error("Portfolio not found."), { code: "not_found", status: 404 });
      return data;
    }
    throw new Error("Unexpected fixture request");
  });
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const refresh = () => act(() => { window.dispatchEvent(new Event("focus")); });
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Private fixture commitment"));
    mode = "offline";
    await refresh();
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture is temporarily offline"));
    expect(root.textContent).toContain("Private fixture commitment");

    mode = "denied";
    await refresh();
    await vi.waitFor(() => expect(root.textContent).toContain("Portfolio not found."));
    expect(root.textContent).not.toContain("Private fixture commitment");
    expect(root.textContent).not.toContain(data.portfolio.name);
    expect(button("Mark reviewed")).toBeUndefined();
    expect(button("Propose goal change")).toBeUndefined();

    mode = "available";
    const retry = button("Retry portfolio access");
    if (!retry) throw new Error("Missing portfolio retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Private fixture commitment"));
    expect(button("Mark reviewed")).toBeDefined();
    expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("refreshes a confirmed empty portfolio list when a teammate shares access", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
  fx.request.mockReset()
    .mockResolvedValueOnce({ portfolios: [] })
    .mockRejectedValueOnce(Error("Portfolio directory offline"))
    .mockResolvedValueOnce({ portfolios: [{ id:"shared", name:"Shared teammate portfolio", role:"viewer" }] })
    .mockResolvedValueOnce({ portfolio:{ id:"shared", name:"Shared teammate portfolio", leadUserId:"lead" }, view:"viewer", items:[], projects:[], dependencies:[] });
  try {
    await act(() => render(<Portfolio ctx={{ account:"fixture", org:"fixture/org", workspace:"fixture/ws" }} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("No portfolio yet"));
    const refresh = button("Refresh portfolios");
    expect(refresh).toBeDefined();
    await act(() => { refresh?.click(); refresh?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Portfolio directory offline"));
    expect(root.textContent).not.toContain("No portfolio yet");
    await act(() => button("Retry portfolio list")?.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Shared teammate portfolio"));
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["GET", "orgs/org/portfolios"], ["GET", "orgs/org/portfolios"], ["GET", "orgs/org/portfolios"], ["GET", "portfolios/shared"],
    ]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("requires a fresh portfolio read before marking the previous view reviewed after a read failure", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
  const data = (version: string): PortfolioData => ({
    portfolio: { id:"review", name:"Portfolio with commitments", leadUserId:"lead" },
    view:"lead", items:[], projects:[], dependencies:[], reviewVersion:version,
  });
  let eligible = true;
  let revision = "old-reviewed";
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { review: { id: "saved" } };
    if (path === "orgs/org/portfolios") return { portfolios: [{ id:"review", name:"Portfolio with commitments", role:"lead" }] };
    if (path === "portfolios/review" && !eligible) throw Error("Could not confirm current portfolio");
    if (path === "portfolios/review") return data(revision);
    throw Error(`Unexpected request ${path}`);
  });
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(<Portfolio ctx={{ account:"fixture", org:"fixture/org", workspace:"fixture/ws" }} />, root));
    await vi.waitFor(() => expect(button("Mark reviewed")?.disabled).toBe(false));
    const stale = button("Mark reviewed");
    eligible = false;
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not confirm current portfolio"));
    expect(root.textContent).toContain("Portfolio with commitments");
    expect(button("Mark reviewed")?.disabled).toBe(true);
    await act(() => stale?.click());
    expect(writes()).toEqual([]);
    eligible = true;
    revision = "current-reviewed";
    await act(() => button("Refresh portfolio")?.click());
    await vi.waitFor(() => expect(button("Mark reviewed")?.disabled).toBe(false));
    await act(() => button("Mark reviewed")?.click());
    expect(writes()).toEqual([["fixture", "POST", "portfolios/review/reviews", { reviewVersion:"current-reviewed" }]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  ["access lost", "review settles first"],
  ["access lost", "read settles first"],
  ["commitment withdrawn", "review settles first"],
  ["commitment withdrawn", "read settles first"],
] as const)("keeps the exact Portfolio read separate from a rejected review: %s, %s", async (result, order) => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
  const list = "orgs/org/portfolios", detail = "portfolios/review", review = detail + "/reviews";
  const declined = "The portfolio changed. Refresh it before marking it reviewed.";
  const unavailable = "Portfolio not found.";
  const oldTitle = "Earlier shared commitment", newTitle = "Current exact commitment";
  const item = (id: string, title: string): PortfolioData["items"][number] => ({
    shareId: id + "-share", projectId: "p", kind: "task", itemId: id, title, due: null, done: false, late: false,
  });
  const before: PortfolioData = {
    portfolio: { id: "review", name: "Private release portfolio", leadUserId: "lead" },
    view: "lead", projects: [{ id: "p", name: "Release", workspaceName: "Delivery" }],
    items: [item("old", oldTitle)], dependencies: [], reviewVersion: "before-teammate-change",
  };
  const current: PortfolioData = { ...before, items: [item("new", newTitle)], reviewVersion: "current-after-withdrawal" };
  const deliberatelyRefreshed: PortfolioData = { ...current, reviewVersion: "deliberately-checked" };
  let rejectWrite!: (error: Error) => void;
  const pendingWrite = new Promise<never>((_, reject) => { rejectWrite = reject; });
  let releaseRead!: () => void;
  const pendingRead = new Promise<void>(resolve => { releaseRead = resolve; });
  let postCount = 0, readCount = 0;
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === list) return { portfolios: [{ id: "review", name: before.portfolio.name, role: "lead" }] };
    if (method === "GET" && path === detail) {
      if (++readCount === 1) return before;
      if (readCount === 2) {
        await pendingRead;
        if (result === "access lost") throw new MiniApiError("not_found", unavailable, 404);
      }
      return readCount < 4 ? current : deliberatelyRefreshed;
    }
    if (method === "POST" && path === review) return ++postCount === 1 ? pendingWrite : { review: { id: "new-review" } };
    throw new Error("Unexpected synthetic Portfolio request");
  });
  const requests = () => fx.request.mock.calls.map(([, method, path]) => [method, path]);
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  const settleWrite = () => act(async () => {
    rejectWrite(new MiniApiError("conflict", declined, 409));
    await pendingWrite.catch(() => {});
  });
  const settleRead = () => act(async () => { releaseRead(); await pendingRead; });
  const focusRefresh = () => act(() => { window.dispatchEvent(new Event("focus")); });
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(button("Mark reviewed")?.disabled).toBe(false));
    await act(() => must(button("Mark reviewed")).click());
    await focusRefresh();
    expect(root.textContent).toContain("Checking current portfolio summary.");
    expect(root.textContent).toContain(oldTitle);
    expect(writes()).toEqual([["fixture", "POST", review, { reviewVersion: "before-teammate-change" }]]);

    if (order === "review settles first") {
      await settleWrite();
      await settleRead();
    } else {
      await settleRead();
      await settleWrite();
    }
    const initial = [["GET", list], ["GET", detail], ["POST", review], ["GET", detail]];
    expect.soft(requests()).toEqual(initial);
    expect.soft(root.textContent).not.toContain("Checking current portfolio summary.");
    expect.soft(root.textContent).not.toContain(oldTitle);
    if (result === "access lost") {
      expect.soft(root.textContent).toContain(unavailable);
      expect.soft(root.textContent).not.toContain(declined);
      expect.soft(root.textContent).not.toContain(before.portfolio.name);
      expect.soft(button("Mark reviewed")).toBeUndefined();
      expect.soft(button("Propose goal change")).toBeUndefined();
      const retry = button("Retry portfolio access");
      expect(retry).toBeDefined();
      await act(() => retry?.click());
      await vi.waitFor(() => expect(button("Mark reviewed")?.disabled).toBe(false));
      expect(requests()).toEqual([...initial, ["GET", detail]]);
      expect(writes()).toHaveLength(1);
      return;
    }

    expect.soft(root.textContent).toContain(newTitle);
    expect.soft(root.textContent).toContain("Not reviewed yet");
    expect(root.textContent).toContain(declined);
    expect(button("Mark reviewed")?.disabled).toBe(true);
    await focusRefresh();
    await vi.waitFor(() => expect(root.textContent).not.toContain("Checking current portfolio summary."));
    expect.soft(root.textContent).toContain(declined);
    expect.soft(button("Mark reviewed")?.disabled).toBe(true);
    const check = button("Refresh portfolio");
    expect(check).toBeDefined();
    if (!check || !button("Mark reviewed")?.disabled) return;
    await act(() => must(button("Mark reviewed")).click());
    expect(requests()).toEqual([...initial, ["GET", detail]]);
    await act(() => check.click());
    await vi.waitFor(() => expect(button("Mark reviewed")?.disabled).toBe(false));
    expect(root.textContent).not.toContain(declined);
    expect(writes()).toHaveLength(1);
    expect(requests()).toEqual([...initial, ["GET", detail], ["GET", detail]]);
    await act(() => must(button("Mark reviewed")).click());
    expect(writes()[1]).toEqual(["fixture", "POST", review, { reviewVersion: "deliberately-checked" }]);
  } finally {
    releaseRead();
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a late declined Portfolio review out of the other selected Portfolio", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const list = "orgs/org/portfolios", first = "portfolios/first", second = "portfolios/second";
  const data = (id: string): PortfolioData => ({ portfolio: { id, name: "Release review", leadUserId: "lead" },
    view: "lead", items: [], projects: [], dependencies: [], reviewVersion: "confirmed-" + id });
  let rejectWrite!: (error: Error) => void;
  const pendingWrite = new Promise<never>((_, reject) => { rejectWrite = reject; });
  let finishSecond!: () => void;
  const pendingSecond = new Promise<void>(resolve => { finishSecond = resolve; });
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === list) return { portfolios: ["first", "second"].map(id => ({ id, name: "Release review", role: "lead" })) };
    if (method === "GET" && path === first) return data("first");
    if (method === "GET" && path === second) { await pendingSecond; return data("second"); }
    if (method === "POST" && path === first + "/reviews") return pendingWrite;
    if (method === "POST" && path === second + "/reviews") return { review: { id: "second-review" } };
    throw new Error("Unexpected synthetic Portfolio request");
  });
  const mark = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Mark reviewed");
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(mark()?.disabled).toBe(false));
    await act(() => must(mark()).click());
    await act(() => {
      const picker = must(root.querySelector<HTMLSelectElement>('select[aria-label="Portfolio"]'));
      picker.value = "second";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["GET", list], ["GET", first], ["POST", first + "/reviews"], ["GET", second],
    ]);
    await act(async () => {
      rejectWrite(new MiniApiError("conflict", "Earlier Portfolio review was declined.", 409));
      await pendingWrite.catch(() => {});
    });
    await act(async () => { finishSecond(); await pendingSecond; });
    await vi.waitFor(() => expect(mark()?.disabled).toBe(false));
    expect(root.textContent).not.toContain("Earlier Portfolio review was declined.");
    expect(writes()).toHaveLength(1);
    await act(() => must(mark()).click());
    expect(writes()[1]).toEqual(["fixture", "POST", second + "/reviews", { reviewVersion: "confirmed-second" }]);
  } finally {
    finishSecond();
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["pending", "failed"] as const)("does not present a cached portfolio summary as current during a %s refresh", async phase => {
  const root = document.body.appendChild(document.createElement("div"));
  const baseline: PortfolioData = {
    portfolio: { id: "review", name: "Team commitments", leadUserId: "lead" },
    view: "lead", reviewVersion: "accepted",
    projects: [{ id: "a", name: "Design", workspaceName: "Workspace" }, { id: "b", name: "Delivery", workspaceName: "Workspace" }],
    items: [
      { shareId: "share-a", projectId: "a", kind: "task", itemId: "a-task", title: "Prepare assets", due: null, done: false, late: false, changes: ["added"] },
      { shareId: "share-b", projectId: "b", kind: "task", itemId: "b-task", title: "Send update", due: null, done: false, late: false },
    ],
    dependencies: [{ id: "depends", shareId: "share-a", dependentKind: "task", dependentId: "b-task", blockerDone: false, blockerVisible: true }],
    review: { id: "prior", reviewedBy: "lead", reviewedAt: 2_000 },
  };
  const updated: PortfolioData = { ...baseline, reviewVersion: "updated", risks: [{
    dependencyId: "depends", blockerItemId: "a-task", blockerProjectId: "a", dependentItemId: "b-task", dependentProjectId: "b",
    reasons: ["late_blocker"], decisionOwner: { userId: "lead", name: "Lead", source: "portfolio_lead" },
  }] };
  const list = "orgs/org/portfolios", detail = "portfolios/review";
  const failure = "Fixture could not confirm updated commitments";
  let resolveRead!: (value: PortfolioData) => void, rejectRead!: (error: Error) => void;
  const held = new Promise<PortfolioData>((resolve, reject) => { resolveRead = resolve; rejectRead = reject; });
  let reads = 0;
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === list) return { portfolios: [{ id: "review", name: baseline.portfolio.name, role: "lead" }] };
    if (method === "GET" && path === detail) return ++reads === 1 ? baseline : reads === 2 ? held : updated;
    throw new Error("Unexpected fixture request");
  });
  const summary = () => root.querySelector(".pf-sum")?.textContent;
  const cachedRow = () => root.querySelector('button.pf-open[data-share="share-a"]');
  const pending = "Checking current portfolio summary. Showing the last confirmed commitments.";
  const unavailable = "Current portfolio summary unavailable. Showing the last confirmed commitments.";
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(summary()).toContain("Nothing at risk"));
    expect(summary()).toContain("1 changed since review");
    const cached = cachedRow();
    expect(cached?.textContent).toBe("Prepare assets");

    await act(() => { window.dispatchEvent(new Event("focus")); });
    expect(reads).toBe(2);
    if (phase === "failed") {
      await act(async () => { rejectRead(new Error(failure)); await held.catch(() => {}); });
      expect(root.textContent).toContain(failure);
    }
    expect(summary()).toBe(phase === "pending" ? pending : unavailable);
    expect(cachedRow()).toBe(cached);

    if (phase === "pending") await act(async () => { resolveRead(updated); await held; });
    else {
      const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh portfolio");
      expect(retry).toBeTruthy();
      await act(() => must(retry, "refresh button").click());
    }
    await vi.waitFor(() => expect(summary()).toContain("1 at risk"));
    expect(summary()).toContain("1 changed since review");
    expect(root.textContent).not.toContain(failure);
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual(
      [["GET", list], ...Array(phase === "pending" ? 2 : 3).fill(["GET", detail])],
    );
  } finally {
    await act(() => render(null, root));
    resolveRead(updated);
    root.remove();
  }
});

it("keeps Mark reviewed inactive through the ordinary portfolio refresh and uses the freshly displayed version", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const mark = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Mark reviewed");
  const info: PortfolioData = {
    portfolio: { id: "review", name: "Team commitments", leadUserId: "lead" },
    view: "lead", projects: [], items: [], dependencies: [], reviewVersion: "previous-version",
  };
  const updated: PortfolioData = { ...info, reviewVersion: "current-version" };
  let reads = 0, finish!: (value: PortfolioData) => void;
  const held = new Promise<PortfolioData>(resolve => { finish = resolve; });
  const list = "orgs/org/portfolios", detail = "portfolios/review";
  fx.request.mockReset().mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === list) return { portfolios: [{ id: "review", name: info.portfolio.name, role: "lead" }] };
    if (method === "GET" && path === detail) return ++reads === 1 ? info : reads === 2 ? held : updated;
    if (method === "POST" && path === `${detail}/reviews`) return { review: { id: "saved" } };
    throw new Error("Unexpected fixture request");
  });
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(<Portfolio ctx={{ account: "fixture", org: "fixture/org", workspace: "fixture/ws" }} />, root));
    await vi.waitFor(() => expect(mark()?.disabled).toBe(false));
    const before = must(mark(), "mark reviewed button");
    await act(() => { window.dispatchEvent(new Event("focus")); before.click(); });
    expect(reads).toBe(2);
    expect(writes()).toEqual([]);
    expect(root.textContent).toContain("Checking current portfolio summary.");
    expect(mark()?.disabled).toBe(true);
    await act(() => mark()?.click());
    expect(writes()).toEqual([]);

    await act(async () => { finish(updated); await held; });
    await vi.waitFor(() => expect(mark()?.disabled).toBe(false));
    await act(() => { const button = must(mark(), "mark reviewed button"); button.click(); button.click(); });
    expect(writes()).toEqual([["fixture", "POST", `${detail}/reviews`, { reviewVersion: "current-version" }]]);
    await vi.waitFor(() => expect(reads).toBe(3)); // Initial view, focus refresh and normal post-review read.
  } finally {
    await act(() => render(null, root));
    finish(updated);
    root.remove();
  }
});

it.each(["Not shared", "Awaiting response"] as const)(
  "keeps last team sharing status from looking current while refreshing: %s", async previous => {
    const path = "portfolios/first/goal-proposals/requester/3/review-shares";
    const recipient = { id: "peer", name: "Peer team" };
    const base = { portfolioId: "first", requestingWorkspaceId: "requester", proposalRevision: 3, currentProposal: true };
    const shared = { shareId: "existing", reviewBinding: "a".repeat(64) };
    const before = { ...base, teams: [{ recipient, share: previous === "Awaiting response" ? shared : null, decision: null }] };
    const current = { ...base, teams: [{ recipient, share: shared, decision: { choice: "acknowledged", reason: null } }] };
    let deliver = (_status: typeof current) => {};
    const held = new Promise<typeof current>(resolve => { deliver = resolve; });
    fx.request.mockReset().mockResolvedValueOnce(before).mockReturnValueOnce(held);
    const root = document.body.appendChild(document.createElement("div"));
    const button = (name: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name), `${name} button`);
    const teams = () => must(root.querySelector('ul[aria-label="Affected teams"]'), "affected teams list");
    const calls = () => fx.request.mock.calls;
    try {
      await act(() => render(<GoalProposalSharing account="fixture" portfolio="first" workspace="requester"
        revision={3} goal="Ship the pilot" checkScope={() => {}} />, root));
      await vi.waitFor(() => expect(teams().textContent).toContain(previous));
      const refresh = button("Refresh team review status");
      await act(() => { refresh.click(); refresh.click(); });
      expect(root.textContent).toContain("Checking Portal…");
      expect(teams().textContent).toContain(recipient.name);
      expect(teams().textContent).not.toContain(previous);
      if (previous === "Not shared") {
        const preview = button("Review share with Peer team");
        expect(preview.disabled).toBe(true);
        await act(() => preview.click());
      }
      expect(calls()).toEqual(Array.from({ length: 2 }, () => ["fixture", "GET", path, undefined]));

      await act(async () => { deliver(current); await held; });
      await vi.waitFor(() => expect(teams().textContent).toContain("Shared · Acknowledged"));
      expect(teams().textContent).not.toContain(previous);
      expect(root.textContent).not.toContain("Checking Portal…");
      expect(calls()).toHaveLength(2);
    } finally {
      deliver(current);
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each(["renamed exact team", "replaced recipient", "unchanged team"] as const)(
  "keeps exact goal work-order choice details when returning to another page: %s", async scenario => {
    const recipient = { id:"peer", name:"Original receiving team" };
    const changed = scenario === "renamed exact team" ? { ...recipient, name:"Renamed receiving team" }
      : scenario === "replaced recipient" ? { id:"other-peer", name:"Replacement receiving team" } : recipient;
    const chosen = { workOrderId:"exact-order-001", label:"Release follow-up", status:"queued", recipient };
    const decoy = { ...chosen, workOrderId:"decoy-order-02", recipient:{ id:"decoy", name:"Same-title teammate team" } };
    const updated = { ...chosen, status:"accepted", recipient:changed };
    const later = { ...decoy, workOrderId:"later-order-03", label:"Later page work order" };
    const readPath = "portfolios/first/goal-change-options?requestingWorkspaceId=requester";
    const previewPath = "portfolios/first/goal-change-preview";
    const page = (orders: typeof chosen[], next: string | null) => ({ portfolioId:"first", requestingWorkspaceId:"requester", orders, next });
    let firstPageReads = 0;
    fx.readCheck.mockClear();
    fx.saveCheck.mockClear();
    fx.request.mockReset().mockImplementation(async (_account, method, path, body) => {
      if (method === "GET" && path === readPath) return page([++firstPageReads === 1 ? chosen : updated, decoy], "page2");
      if (method === "GET" && path === readPath + "&after=page2") return page([later], null);
      if (method === "POST" && path === previewPath) return {
        portfolioId:"first", requestingWorkspaceId:"requester", proposedGoal:body.proposedGoal,
        latestProposalRevision:1, reviewBinding:"b".repeat(64), changesApplied:false, approvalsCarriedForward:false,
        impact:body.workOrderIds.map((workOrderId: string) => ({
          workOrderId, recipient:workOrderId === chosen.workOrderId ? changed : decoy.recipient, status:"accepted",
          disposition:"fresh_team_confirmation", reusableUnderProposedGoal:false,
        })),
      };
      throw new Error("This fixture never records or shares a goal.");
    });
    const root = document.body.appendChild(document.createElement("div"));
    const choose = () => [...root.querySelectorAll<HTMLInputElement>('[aria-label="Work orders available to review"] input')];
    const btn = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
    const offPage = () => root.querySelector<HTMLElement>('[aria-label="Selected from other pages"]');
    const wording = "  Keep my revised launch goal  ";
    try {
      await act(() => render(<GoalChangeProposal ctx={{ account:"fixture", workspace:"fixture/requester" }}
        portfolio="first" owner="lead" onClose={() => {}} />, root));
      await vi.waitFor(() => expect(choose()).toHaveLength(2));
      const draft = must(root.querySelector("textarea"));
      await act(() => { draft.value = wording; draft.dispatchEvent(new Event("input", { bubbles:true })); must(choose()[0]).click(); });
      expect(choose().map(input => input.checked)).toEqual([true, false]);
      await act(() => must(btn("First work-order page")).click());
      await vi.waitFor(() => expect(root.textContent).toContain(changed.name + " · accepted"));
      if (scenario === "replaced recipient") {
        expect.soft(choose().map(input => input.checked), "an old choice must never select a different receiving team").toEqual([false, false]);
        expect.soft(choose()[0]?.disabled).toBe(true);
        expect.soft(offPage()?.textContent).toContain(recipient.name);
      } else {
        expect(choose().map(input => input.checked)).toEqual([true, false]);
      }
      expect(draft.value).toBe(wording);
      await act(() => must(btn("More work orders")).click());
      await vi.waitFor(() => expect(root.textContent).toContain(later.label));
      const expectedTeam = scenario === "replaced recipient" ? recipient.name : changed.name;
      expect.soft(offPage()?.textContent, "the exact selected work order keeps its latest confirmed receiving-team name").toContain(expectedTeam);
      expect(offPage()?.textContent).not.toContain(decoy.recipient.name);
      expect(choose().map(input => input.checked)).toEqual([false]);
      expect(draft.value).toBe(wording);
      expect(fx.request.mock.calls).toEqual([
        ["fixture", "GET", readPath, undefined],
        ["fixture", "GET", readPath, undefined],
        ["fixture", "GET", readPath + "&after=page2", undefined],
      ]);
      await act(() => must(btn("Preview goal impact")).click());
      await vi.waitFor(() => expect(btn("Preview goal impact")?.disabled !== true || btn("Record reviewed proposal") !== undefined).toBe(true));
      if (scenario === "replaced recipient") {
        expect.soft(root.textContent).toContain("A selected work order’s receiving team changed.");
        expect.soft(btn("Record reviewed proposal")).toBeUndefined();
        expect(draft.value).toBe(wording);
      } else {
        expect(btn("Record reviewed proposal")).toBeDefined();
        expect(root.querySelector("h4")?.textContent).toBe(wording.trim());
      }
      expect(fx.request.mock.calls.slice(3)).toEqual([[
        "fixture", "POST", previewPath, { proposedGoal:wording.trim(), requestingWorkspaceId:"requester", workOrderIds:[chosen.workOrderId] },
      ]]);
      expect(fx.saveCheck).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each(["before repaint", "detached", "explicit removal"] as const)("keeps only the valid goal work-order selection across paging: %s", async when => {
  const recipient = { id: "peer", name: "Peer team" };
  const order = (workOrderId: string, label: string) => ({ workOrderId, label, status: "queued", recipient });
  const first = order("earlier-order", "First checked order");
  const fresh = order("fresh-order", "Current page order");
  const rootPath = "portfolios/first";
  const readPath = rootPath + "/goal-change-options?requestingWorkspaceId=requester";
  const previewPath = rootPath + "/goal-change-preview";
  const reply = (orders: ReturnType<typeof order>[], next: string | null) => ({
    portfolioId: "first", requestingWorkspaceId: "requester", orders, next,
  });
  let finish!: () => void;
  const held = new Promise<ReturnType<typeof reply>>(resolve => { finish = () => resolve(reply([fresh], null)); });
  fx.readCheck.mockClear();
  fx.saveCheck.mockClear();
  fx.request.mockReset().mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path === readPath) return reply([first], "page2");
    if (method === "GET" && path === readPath + "&after=page2") return held;
    if (method === "POST" && path === previewPath) return {
      portfolioId: "first", requestingWorkspaceId: "requester", proposedGoal: body.proposedGoal,
      latestProposalRevision: 1, reviewBinding: "b".repeat(64), changesApplied: false, approvalsCarriedForward: false,
      impact: body.workOrderIds.map((workOrderId: string) => ({ workOrderId, recipient, status: "queued",
        disposition: "review_before_dispatch", reusableUnderProposedGoal: false })),
    };
    throw new Error("Preview must not record a proposal.");
  });
  const root = document.body.appendChild(document.createElement("div"));
  const picker = () => root.querySelector<HTMLInputElement>('[aria-label="Work orders available to review"] input');
  const btn = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name);
  const previous = () => root.querySelector<HTMLElement>('[aria-label="Selected from other pages"]');
  const wording = "  Keep the next release goal  ";
  const uncheck = (input: HTMLInputElement) => {
    input.checked = false;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await act(() => render(<GoalChangeProposal ctx={{ account: "fixture", workspace: "fixture/requester" }}
      portfolio="first" owner="lead" onClose={() => {}} />, root));
    await vi.waitFor(() => expect(picker()).not.toBeNull());
    const old = must(picker(), "initial work order");
    const text = must(root.querySelector("textarea"), "goal draft");
    await act(() => { text.value = wording; text.dispatchEvent(new Event("input", { bubbles: true })); old.click(); });
    expect(old.checked).toBe(true);
    const more = must(btn("More work orders"), "more button");
    await act(() => {
      more.click();
      if (when === "before repaint") uncheck(old);
    });
    expect(fx.request.mock.calls).toEqual([
      ["fixture", "GET", readPath, undefined],
      ["fixture", "GET", readPath + "&after=page2", undefined],
    ]);

    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain(fresh.label));
    expect(old.isConnected).toBe(false);
    if (when === "detached") await act(() => uncheck(old));
    const earlier = previous();
    expect(earlier?.textContent, "the last confirmed selection carries forward").toContain(first.label);
    expect(text.value).toBe(wording);
    if (when === "explicit removal") {
      await act(() => must([...must(earlier).querySelectorAll("button")].find(b => b.textContent === "Remove")).click());
      expect(previous()).toBeNull();
    }
    await act(() => must(picker(), "current work order").click());
    await act(() => must(btn("Preview goal impact"), "preview").click());
    await vi.waitFor(() => expect(root.querySelector("h4")?.textContent).toBe(wording.trim()));
    expect(fx.request.mock.calls.filter(([, method]) => method !== "GET")).toEqual([
      ["fixture", "POST", previewPath, {
        proposedGoal: wording.trim(), requestingWorkspaceId: "requester",
        workOrderIds: when === "explicit removal" ? [fresh.workOrderId] : [first.workOrderId, fresh.workOrderId],
      }],
    ]);
    expect(fx.saveCheck).not.toHaveBeenCalled();
  } finally {
    await act(async () => { finish(); await held; render(null, root); });
    root.remove();
  }
});
