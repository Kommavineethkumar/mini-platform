// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { request as http } from "node:http";
import { act } from "preact/test-utils";
import { SessionProvider, useBoot, type Session } from "./session";
import { BlockedEscalation } from "./sections/BlockedEscalation";
import { setAccount } from "./portal";

const { request, listeners } = vi.hoisted(() => ({
  request: vi.fn(), listeners: new Map<string, (value: unknown) => void>(),
}));
vi.mock("./host", async (original) => ({
  ...await original<typeof import("./host")>(),
  hostStatus: async () => ({}),
  mini: {
    activeInterval: () => () => {}, onActive: () => () => {}, portal: { request },
    on: (type: string, fn: (value: unknown) => void) => {
      listeners.set(type, fn);
      return () => { if (listeners.get(type) === fn) listeners.delete(type); };
    },
  },
}));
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

it("keeps the supervisor’s recorded decision while the blocked-job list still says pending", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pending = raw({ callerCanDecide: true });
  request.mockReset().mockImplementation(async (_account, method, _path, body) => {
    if (method === "GET") return { decisions: [pending] };
    return { decision: { ...pending, status: "resolved", blocked: false,
      resolution: { by: who("u_priya", "Priya"), at: DEADLINE + 2, outcome: body.outcome } } };
  });
  const organization = { id: "org", name: "Fixture", role: "admin" as const, workspaces: [] };
  const noop = async () => {};
  const session: Session = {
    account: "fixture", org: organization, me: { user: { id: "u_priya", name: "Priya", email: "fixture@example.test" }, orgs: [organization] },
    role: "admin", isAdmin: true, seesAdmin: true, isOperator: false, portalHost: "fixture.invalid",
    people: [], nameOf: () => "Priya", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
    nav: { section: "home", params: {} }, go: () => {}, switchOrg: () => {},
    reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: false, liveAt: 0,
  };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(h(SessionProvider, { session }, h(BlockedEscalation, { org: "org" })), root));
    await vi.waitFor(() => expect(button("Approve")?.disabled).toBe(false));
    await act(() => button("Approve")?.click());
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(2));
    await vi.waitFor(() => expect(root.textContent).toContain("Approved by Priya."));
    expect(button("Approve")).toBeUndefined();
    expect(button("Reject")).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  } finally {
    await act(() => render(null, root));
    root.remove(); request.mockReset();
  }
});

it.each([true, false])("shows only the exact current blocked-job acknowledgement (%s)", async matching => {
  const root = document.body.appendChild(document.createElement("div"));
  const pending = raw();
  let listed = pending;
  request.mockReset().mockImplementation(async (_account, method) => {
    if (method === "GET") return { decisions: [listed] };
    return { decision: { ...pending, workOrderId: matching ? pending.workOrderId : "other-order",
      escalation: { ...pending.escalation, state: "acknowledged", acknowledgedBy: who("u_priya", "Priya"), acknowledgedAt: DEADLINE + 5 } } };
  });
  const organization = { id: "org", name: "Fixture", role: "admin" as const, workspaces: [] };
  const noop = async () => {};
  const session: Session = {
    account: "fixture", org: organization, me: { user: { id: "u_priya", name: "Priya", email: "fixture@example.test" }, orgs: [organization] },
    role: "admin", isAdmin: true, seesAdmin: true, isOperator: false, portalHost: "fixture.invalid",
    people: [], nameOf: () => "Priya", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
    nav: { section: "home", params: {} }, go: () => {}, switchOrg: () => {},
    reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: false, liveAt: 0,
  };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(h(SessionProvider, { session }, h(BlockedEscalation, { org: "org" })), root));
    await vi.waitFor(() => expect(button("Acknowledge")?.disabled).toBe(false));
    const oldButton = button("Acknowledge");
    await act(() => oldButton?.click());
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(2));
    if (!matching) {
      await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact acknowledgement."));
      expect(root.textContent).toContain("Not acknowledged yet.");
      expect(button("Acknowledge")).toBeTruthy();
      return;
    }
    expect(root.textContent, "Keep the exact acknowledgement through the lagging list").toContain("Acknowledged by Priya. This is not a decision.");
    expect(button("Acknowledge")).toBeUndefined();
    expect(button("Approve")).toBeUndefined();
    expect(button("Reject")).toBeUndefined();
    await act(() => oldButton?.click());
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["fixture", "POST", "/blocked-decisions/d1/acknowledge", {}],
    ]);
    listed = raw({ escalation: { ...pending.escalation, at: DEADLINE + 20, routeCount: 2, routedTo: who("u_fiona", "Fiona"), role: "fallback" } });
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Routed to Fiona"));
    expect(root.textContent).not.toContain("Acknowledged by Priya");
    listed = pending;
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Routed to Priya"));
    expect(root.textContent).not.toContain("Acknowledged by Priya");
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  } finally {
    await act(() => render(null, root));
    root.remove(); request.mockReset();
  }
});

it("loads the displayed account and drops earlier blocked-job rows on account or work-order switch", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const flush = () => act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });
  const mount = async (account: string, workOrderId?: string) => {
    // The session in this view controls the account, not the ambient API default.
    setAccount("ambient-fixture");
    const org = { id: "same-org", name: "Fixture org", role: "member", workspaces: [] };
    const noop = async () => {};
    const session: Session = {
      account, org, me: { user: { id: account, email: "fixture@example.test", name: "Fixture" }, orgs: [org] },
      role: "member", isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "fixture.invalid",
      people: [], nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
      nav: { section: "home", params: {} }, go: () => {}, switchOrg: () => {},
      reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
    };
    await act(async () => { render(h(SessionProvider, { session, children: h(BlockedEscalation, { org: org.id, workOrderId }) }), root); });
    await flush();
  };
  let finish!: (result: unknown) => void;
  const delayed = new Promise((ok) => { finish = ok; });
  request.mockReset()
    .mockResolvedValueOnce({ decisions: [raw({ decisionRef: "First fixture decision" })] })
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce({ decisions: [raw({ decisionRef: "Exact second work order", workOrderId: "wo_2" })] });
  try {
    await mount("alpha");
    expect(root.textContent).toContain("First fixture decision");
    await mount("bravo");
    expect(root.textContent).not.toContain("First fixture decision");
    expect(root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await mount("bravo", "wo_2");
    expect(root.textContent).toContain("Exact second work order");
    await act(async () => { finish({ decisions: [raw({ decisionRef: "Late fixture decision" })] }); });
    await flush();
    expect(root.textContent).not.toContain("Late fixture decision");
    expect(root.textContent).toContain("Exact second work order");
    expect(request.mock.calls).toEqual([
      ["alpha", "GET", "/orgs/same-org/blocked-decisions", undefined],
      ["bravo", "GET", "/orgs/same-org/blocked-decisions", undefined],
      ["bravo", "GET", "/orgs/same-org/blocked-decisions?workOrderId=wo_2", undefined],
    ]);
  } finally {
    render(null, root);
    root.remove();
  }
});

it.skipIf(!process.env.MINI_P59_LIVE)("renders a real host escalation in an already-open view and records only acknowledgement", async () => {
  const account = process.env.MINI_P22_ACCOUNT ?? "", org = process.env.MINI_P22_ORG ?? "";
  function call<T>(base: string | undefined, path: string, method: string, body?: unknown, token?: string): Promise<T> {
    const url = new URL(path, base);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Not a loopback fixture");
    return new Promise((ok, fail) => {
      const req = http(url, {
        method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (part) => { text += part; });
        res.on("end", () => {
          if (res.statusCode !== 200) { fail(new Error(`Fixture endpoint ${url.pathname} returned ${res.statusCode}`)); return; }
          try { ok(JSON.parse(text) as T); } catch (e) { fail(e); }
        });
      });
      req.on("error", fail);
      req.setTimeout(18_000, () => req.destroy(new Error("Fixture endpoint timed out")));
      req.end(body == null ? undefined : JSON.stringify(body));
    });
  }
  request.mockReset().mockImplementation((shown, method, path, body) => {
    expect(shown).toBe(account);
    return call(process.env.MINI_P22_HOST, `/api/v1/portal/${shown}${path}`, method, body, process.env.MINI_P22_APP_TOKEN);
  });
  function View() {
    const { boot } = useBoot(account, org, { section: "home", params: {} }, () => {});
    return boot.state === "ready" ? h(SessionProvider, { session: boot.session, children: h(BlockedEscalation, { org, routedToMe: true }) }) : null;
  }
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(h(View, {}), root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing is waiting on a decision."));
    const { event, ref } = await call<{ event: { type: string }; ref: string }>(process.env.MINI_P22_BRIDGE, "/send", "POST");
    expect(event.type).toBe("portal.invalidate");
    const onEvent = listeners.get(event.type);
    expect(onEvent).toBeDefined();
    await act(async () => { onEvent?.(event); });
    await vi.waitFor(() => expect(root.textContent).toContain(ref), { timeout: 4_000 });
    expect(root.textContent).toContain("Not acknowledged yet.");
    const ack = [...root.querySelectorAll("button")].find((button) => button.textContent === "Acknowledge");
    if (!ack) throw new Error("The named recipient is missing the acknowledgement control");
    await act(async () => { ack.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Acknowledged by Recipient. This is not a decision."));
    expect(await call(process.env.MINI_P22_BRIDGE, "/observe", "POST")).toEqual({ acknowledged: true, status: "pending" });
    expect(request.mock.calls.filter(([, method]) => method === "POST").map(([, , path]) => path)).toEqual([
      expect.stringMatching(/^\/blocked-decisions\/[^/]+\/acknowledge$/),
    ]);
  } finally {
    render(null, root);
    root.remove();
  }
}, 22_000);
