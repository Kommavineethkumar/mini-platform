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

const fx = vi.hoisted(() => ({ request: vi.fn(), openView: vi.fn(), go: vi.fn(), viewer: { account: "fixture", id: "u_me" } }));
vi.mock("./session", () => ({
  useSession: () => ({ account: fx.viewer.account, org: { id: "org-1" }, me: { user: { id: fx.viewer.id } }, go: fx.go }),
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
  fx.viewer = { account: "fixture", id: "u_me" };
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

const stamp = (at: number) => new Date(at).toISOString();
const held = () => {
  let release!: (value: unknown) => void;
  let fail!: (failure: unknown) => void;
  const reply = new Promise<unknown>((resolve, reject) => { release = resolve; fail = reject; });
  return { reply, release, fail };
};
const checked = Date.UTC(2026, 11, 15, 9, 0, 0);
const ran = checked - 70_000;
const ping = checked - 8_000;
const activeRun = () => run({
  state: "running", step: "Running", outcome: "in_flight", pendingDecision: null, lastProgressAt: checked - 2_000,
  progress: { workerContact: { state: "recent", at: ping }, lastReportedPhase: { phase: "running", at: ran } },
});
const snapshot = (runs: unknown[] = [activeRun()], at: unknown = checked, title = "Exact investigation") =>
  ({ orders: [order("order-a", title, runs)], at });
const roomCalls = () => fx.request.mock.calls.filter(([, , path]) => path === "/orgs/org-1/control-room");
function takesRoom(next: (account: string) => unknown) {
  fx.request.mockImplementation(async (account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("The run check must never write");
    if (path === "/orgs/org-1/control-room") return next(account);
    if (path === "/orgs/org-1/blocked-decisions") return { decisions: [] };
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
}
const dates = (parent: ParentNode = root) => [...parent.querySelectorAll("time")].map(t => t.getAttribute("datetime"));
const paintRoom = async () => {
  await act(async () => { render(h("div", null, h(ControlRoom, null), h(ToastHost, null)), root); });
};
const openExact = async (title = "Exact investigation") => {
  await paintRoom();
  await vi.waitFor(() => expect(root.textContent).toContain(title));
  await act(async () => { button(title).click(); });
};

describe("#3419 Control Room evidence", () => {
  it("separates Portal check, contact and phase, keeping a same-title sibling unknown", async () => {
    takesRoom(() => snapshot([
      activeRun(),
      run({ taskId: "t-2", state: "running", step: "Running", outcome: "unknown", pendingDecision: null, lastProgressAt: checked - 4_000,
        progress: { workerContact: { state: "expired", at: checked - 900_001 }, lastReportedPhase: null } }),
      run({ taskId: "t-3", state: "waiting_owner", step: "Waiting for its owner", outcome: "waiting", pendingDecision: { kind: "owner", text: "Owner approval needed" },
        progress: { workerContact: { state: "reported", at: ping - 500 }, lastReportedPhase: { phase: "waiting_owner", at: ping - 500 } } }),
    ]));
    await openExact();
    expect(root.textContent).toContain("Portal last checked");
    expect(dates()).toEqual([stamp(checked), stamp(ping), stamp(ran), stamp(checked - 900_001), stamp(ping - 500), stamp(ping - 500)]);
    expect(root.textContent).toContain("Last worker contact");
    expect(root.textContent).toContain("Last work phase reported");
    expect(root.textContent).toContain("Contact expired");
    expect(root.textContent).toContain("Outcome unknown");
    expect(root.textContent).toContain("Owner approval needed");
    const row = [...root.querySelectorAll("tr")].find(element => element.textContent?.includes("Contact expired"));
    expect(row?.textContent).toContain("Unknown");
    expect(dates(row)).not.toContain(stamp(ran));
    expect(roomCalls()).toHaveLength(1);
  });

  it("leaves legacy, conflicting and future evidence unknown without treating it as an empty list", async () => {
    let current: unknown = {
      orders: snapshot([
        run({ taskId: "t-1", state: "running" }),
        run({ taskId: "t-2", state: "running", progress: { workerContact: { state: "recent", at: checked + 1 },
          lastReportedPhase: { phase: "waiting_owner", at: ran } } }),
      ]).orders,
      at: checked,
    };
    takesRoom(() => current);
    await openExact();
    expect(dates()).toEqual([stamp(checked)]);
    expect(root.textContent?.match(/Unconfirmed/g)).toHaveLength(2);
    expect(root.textContent?.match(/Unknown/g)).toHaveLength(2);
    current = { ...snapshot([activeRun()], "invalid check time") };
    await act(async () => { button("Check run status").click(); });
    await vi.waitFor(() => expect(dates()).toEqual([]));
    expect(root.textContent).toContain("Portal last checked: Unknown");
    expect(root.textContent).toContain("Unconfirmed");
    expect(root.textContent).not.toContain("No active shared runs");
  });

  it("checks once while pending and a failed reply never advances the last check", async () => {
    const pending = held();
    const newCheck = checked + 20_000;
    let calls = 0;
    takesRoom(() => ++calls === 1 ? snapshot() : calls === 2 ? pending.reply : snapshot([
      run({ state: "waiting_owner", progress: { workerContact: { state: "reported", at: checked + 1 },
        lastReportedPhase: { phase: "waiting_owner", at: checked + 1 } } }),
    ], newCheck));
    await openExact();
    const check = button("Check run status");
    await act(async () => { check.click(); check.click(); });
    expect(roomCalls()).toHaveLength(2);
    expect(button("Checking run status…")).toHaveProperty("disabled", true);
    expect(dates()[0]).toBe(stamp(checked));
    await act(async () => { pending.fail({ status: 503, code: "unavailable", message: "Fixture unavailable" }); });
    await vi.waitFor(() => expect(root.textContent).toContain("Showing the last check"));
    expect(dates()[0]).toBe(stamp(checked));
    expect(roomCalls()).toHaveLength(2);
    await act(async () => { button("Try again").click(); });
    await vi.waitFor(() => expect(dates()[0]).toBe(stamp(newCheck)));
    expect(root.textContent).toContain("Waiting for owner");
    expect(roomCalls()).toHaveLength(3);
  });

  it("conceals a previously visible snapshot after refusal throughout a failed and pending retry", async () => {
    const pending = held();
    let calls = 0;
    takesRoom(() => {
      switch (++calls) {
        case 1: return snapshot();
        case 2: throw { status: 404, code: "not_found", message: "Not available" };
        case 3: throw { status: 503, code: "unavailable", message: "Fixture unavailable" };
        default: return pending.reply;
      }
    });
    await openExact();
    expect(dates()[0]).toBe(stamp(checked));
    await act(async () => { button("Check run status").click(); });
    await vi.waitFor(() => expect(root.textContent).not.toContain("Exact investigation"));
    expect(dates()).toEqual([]);
    await act(async () => { button("Try again").click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture unavailable"));
    expect(root.textContent).not.toContain("Exact investigation");
    expect(dates()).toEqual([]);
    await act(async () => { button("Try again").click(); });
    expect(root.textContent).not.toContain("Exact investigation");
    expect(dates()).toEqual([]);
    await act(async () => { pending.release(snapshot([activeRun()], checked + 50_000)); });
    await vi.waitFor(() => expect(root.textContent).toContain("Exact investigation"));
    expect(dates()[0]).toBe(stamp(checked + 50_000));
    expect(roomCalls()).toHaveLength(4);
  });

  it.each(["viewer", "account"] as const)("never carries old evidence across a %s change", async change => {
    const pending = held();
    let calls = 0;
    takesRoom(() => ++calls === 1 ? snapshot() : calls === 2 ? pending.reply :
      snapshot([run({ state: "running" })], checked + 60_000, "New caller's run"));
    await openExact();
    await act(async () => { button("Check run status").click(); });
    if (change === "account") { fx.viewer.account = "fixture-b"; setAccount("fixture-b"); }
    else fx.viewer.id = "u_other";
    await paintRoom();
    await vi.waitFor(() => expect(root.textContent).toContain("New caller's run"));
    expect(root.textContent).not.toContain("Exact investigation");
    expect(dates()).toEqual([stamp(checked + 60_000)]);
    await act(async () => { pending.release(snapshot([activeRun()], checked + 90_000)); });
    expect(root.textContent).not.toContain("Exact investigation");
    expect(dates()).toEqual([stamp(checked + 60_000)]);
    expect(roomCalls().map(([account]) => account)).toEqual(["fixture", "fixture", fx.viewer.account]);
  });
});
