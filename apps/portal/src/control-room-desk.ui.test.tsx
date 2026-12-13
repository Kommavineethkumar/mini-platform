// @vitest-environment happy-dom
// Agent runs (PTL-19, PTL-20): what each run needs, Open run on the Team board, the Blocked state on a work order with an
// overdue decision, its escalation in the order's panel, and a pointer to Approvals for blocked jobs listed elsewhere.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";
import { setAccount } from "./portal";
import { normDecision, type EscDecision } from "./escalation";
import { blockedElsewhere, blockedOrderIds, decisionsByOrder, isBlocked, runNeeds, runWorkspace } from "./controlRoomRuns";

const fx = vi.hoisted(() => ({ request: vi.fn(), openView: vi.fn(), go: vi.fn() }));
vi.mock("./session", () => ({
  useSession: () => ({ account: "fixture", org: { id: "org-1" }, me: { user: { id: "u_me" } }, go: fx.go }),
}));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: { portal: { request: fx.request }, ui: { openView: fx.openView }, on: () => () => {}, activeInterval: () => () => {}, onActive: () => () => {} },
}));
import { ControlRoom } from "./sections/ControlRoom";

const team = (id: string, name: string) => ({ id, name });
function decision(over: Record<string, unknown> = {}) {
  return {
    id: "d1", workOrderId: "order-a", decisionRef: "Export ledger", kind: "approval", status: "pending", deadlineAt: Date.now() - 3_600_000,
    blocked: true,
    blockedReason: { code: "decision_overdue", overdueMs: 3_600_000, waitingOn: team("w_fin", "Finance Ops"), requestedBy: team("w_plat", "Platform") },
    requesterTeam: team("w_plat", "Platform"), deciderTeam: team("w_fin", "Finance Ops"),
    owners: { primary: { id: "u_ines", name: "Ines Ferreira" }, fallback: null, primaryAway: false },
    escalation: { at: 2, state: "acknowledged", routedTo: { id: "u_ines", name: "Ines Ferreira" }, role: "primary", reason: "primary_available", routeCount: 1, acknowledgedBy: { id: "u_ines", name: "Ines Ferreira" }, acknowledgedAt: 3 },
    resolution: null, callerCanDecide: false,
    ...over,
  };
}
const run = (over: Record<string, unknown> = {}) => ({
  taskId: "t-1", title: "Q4 summary", team: team("ws-fin", "Finance Ops"), assignee: "Ledger bot", parentId: "order-a", state: "waiting",
  step: "Waiting for approval", outcome: "waiting", note: "", pendingDecision: { kind: "approval", text: "An approval request for this task is open." },
  lastProgressAt: Date.now(), heldByDevice: false, ...over,
});
const order = (id: string, title: string, runs: unknown[]) => ({
  id, title, team: team("ws-plat", "Platform"), rootVisible: true, paused: false, revision: 1, control: { paused: false, revision: 1 },
  canIntervene: false, cannotInterveneBecause: "Only managers of Platform can pause.", runs, hiddenRuns: 0, counts: {}, limits: "",
});

describe("run desk helpers", () => {
  it("says what a run needs, in a few words", () => {
    expect(runNeeds({ pendingDecision: { kind: "approval", text: "x" } })).toBe("An approver");
    expect(runNeeds({ pendingDecision: { kind: "owner", text: "x" } })).toBe("Its owner");
    expect(runNeeds({ pendingDecision: { kind: "other", text: "x" } })).toBe("A decision");
    expect(runNeeds({ pendingDecision: null })).toBe("");
  });
  it("opens a run only in a team the caller can read", () => {
    expect(runWorkspace({ team: team("ws-1", "One") })).toBe("ws-1");
    expect(runWorkspace({ team: null })).toBeNull();
  });
  it("finds blocked work orders and the blocked jobs listed elsewhere", () => {
    const list: EscDecision[] = [
      normDecision(decision()),
      normDecision(decision({ id: "d2", workOrderId: "order-z" })),
      normDecision(decision({ id: "d3", workOrderId: "order-b", blocked: false, blockedReason: null, escalation: null })),
      normDecision(decision({ id: "d4", workOrderId: "order-c", status: "resolved" })),
    ];
    const [first, , third] = list;
    expect(first && isBlocked(first)).toBe(true);
    expect(third && isBlocked(third)).toBe(false);
    expect([...blockedOrderIds(list)].sort()).toEqual(["order-a", "order-z"]);
    expect([...decisionsByOrder(list).keys()].sort()).toEqual(["order-a", "order-b", "order-z"]);
    expect(blockedElsewhere(list, [{ id: "order-a" }, { id: "order-b" }]).map((d) => d.id)).toEqual(["d2"]);
  });
});

const root = document.createElement("div");
let decisions: unknown[];
beforeEach(() => {
  setAccount("fixture");
  decisions = [decision(), decision({ id: "d2", workOrderId: "order-elsewhere", decisionRef: "Close books" })];
  fx.openView.mockReset();
  fx.go.mockReset();
  fx.request.mockReset().mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path === "/orgs/org-1/control-room") return { orders: [order("order-a", "Export ledger", [run(), run({ taskId: "t-2", title: "Hidden team run", team: null, pendingDecision: null })])] };
    if (method === "GET" && path === "/orgs/org-1/blocked-decisions") return { decisions };
    if (method === "GET" && path === "/orgs/org-1/blocked-decisions?workOrderId=order-a") return { decisions: [decision()] };
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
});
afterEach(() => { render(null, root); setAccount(""); });

const button = (name: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent === name || x.getAttribute("aria-label") === name);
  if (!b) throw new Error(`Missing ${name}: ${root.textContent}`);
  return b;
};
const mount = async () => {
  await act(async () => { render(h("div", null, h(ControlRoom, null), h(ToastHost, null)), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Blocked"));
};

describe("Agent runs", () => {
  it("marks a work order with an overdue decision Blocked and points to Approvals for the others", async () => {
    await mount();
    expect(root.textContent).toContain("1 blocked job is not on this list");
    await act(async () => { button("Open Approvals").click(); });
    expect(fx.go).toHaveBeenCalledWith("approvals");
  });

  it("shows what each run needs, opens a readable run on the Team board, and the escalation both teams see", async () => {
    await mount();
    await act(async () => { button("Export ledger").click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged by Ines Ferreira"));
    expect(root.textContent).toContain("Needs");
    expect(root.textContent).toContain("An approver");
    expect(root.textContent).toContain("Platform is waiting on Finance Ops for an approval");
    expect(() => button("Open run Hidden team run")).toThrow();
    await act(async () => { button("Open run Q4 summary").click(); });
    expect(fx.openView).toHaveBeenCalledTimes(1);
    expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.teamboard", params: { workspace: "ws-fin", task: "t-1" } });
  });


  it("retries unavailable blocked decisions without losing the readable run list", async () => {
    let checks = 0;
    fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
      if (method === "GET" && path === "/orgs/org-1/control-room") return { orders: [order("order-a", "Export ledger", [run()])] };
      if (method === "GET" && path === "/orgs/org-1/blocked-decisions") {
        if (++checks === 1) throw { status: 503, code: "unavailable", message: "Temporarily unavailable" };
        return { decisions };
      }
      throw new Error(`Unexpected fixture request: ${method} ${path}`);
    });
    await act(async () => { render(h("div", null, h(ControlRoom, null), h(ToastHost, null)), root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Export ledger"));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check blocked decisions"));
    await act(async () => { button("Retry blocked decisions").click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("1 blocked job is not on this list"));
    expect(root.textContent).not.toContain("Could not check blocked decisions");
    expect(fx.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["GET", "/orgs/org-1/control-room"],
      ["GET", "/orgs/org-1/blocked-decisions"],
      ["GET", "/orgs/org-1/blocked-decisions"],
    ]);
  });

  it("keeps the run desk when the portal has no escalation route", async () => {
    decisions = [];
    fx.request.mockImplementation(async (_account: string, method: string, path: string) => {
      if (method === "GET" && path === "/orgs/org-1/control-room") return { orders: [order("order-a", "Export ledger", [run()])] };
      throw { code: "not_found", message: "No such route" };
    });
    await act(async () => { render(h("div", null, h(ControlRoom, null), h(ToastHost, null)), root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Export ledger"));
    expect(root.textContent).not.toContain("Blocked");
    expect(root.textContent).not.toContain("Could not check blocked decisions");
    expect(root.textContent).not.toContain("not on this list");
  });
});
