// The org at a glance (Labs): the floor plan's model. What each role may see, where each thing opens, and the words.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOBBY_ID, buildFloor, floorOn, type FloorInput } from "./floor";
import type { AgentRequest, GatewayView, Person, TeamBot } from "./types";
import type { ControlOrder } from "./portal";
import type { ComputePools } from "./compute";

const person = (userId: string, name: string, teams: [string, boolean?][] = []): Person => ({ userId, name, teams: teams.map(([workspaceId, lead]) => ({ workspaceId, name: workspaceId, role: "member", lead: lead === true })) });
const request = (id: string, userId: string, status = "pending"): AgentRequest => ({ id, userId, summary: `Request ${id}`, detail: {}, risk: "high", status, createdAt: 1, expiresAt: 2 });
const bot = (id: string, name: string, workspaceId: string | null): TeamBot => ({ id, orgId: "acme", workspaceId, name, role: "Triage", instructions: "", defaultMode: "ask", recommendedModel: null, scheduleHint: null, allowedActions: [], createdBy: "u1", createdAt: 1, updatedAt: 1, tagline: "" });
const order = (id: string, team: string | null, runs: { taskId: string; title: string; outcome: string; team?: string | null; assignee?: string }[]): ControlOrder => ({
  id, title: `Order ${id}`, team: team ? { id: team, name: team } : null, rootVisible: true, paused: false, revision: 1, control: { paused: false, revision: 1 }, canIntervene: false, cannotInterveneBecause: null,
  runs: runs.map((r) => ({ taskId: r.taskId, title: r.title, team: r.team === undefined ? null : r.team ? { id: r.team, name: r.team } : null, assignee: r.assignee ?? null, parentId: null, state: "", step: "", outcome: r.outcome as never, note: "", pendingDecision: null, lastProgressAt: 1, heldByDevice: false })),
  hiddenRuns: 0, counts: {}, limits: "",
});
const pools: ComputePools = {
  owned: [{ id: "p1", name: "Build farm", status: "open", maxQueue: 10, leaseMs: 1, accepts: [], refuses: [], queued: 3, runners: [{ id: "r1", name: "r1", status: "ready", kinds: [], accepts: [], refuses: [], needsCleanup: false, online: true, lastSeen: 1 }], teams: [{ id: "ws_platform", name: "Platform", maxConcurrent: 2, maxQueued: 4, counts: { queued: 3, running: 2, done: 0, failed: 0 } }] }],
  granted: [],
};
const gateway = (spent: number, wsBudget: number): GatewayView => ({
  canManage: true, supportsConditionalSave: true,
  gateway: { enabled: true, defaultModel: null, allowedModels: [], monthlyBudgetMicros: 100_000_000, perMemberDailyMicros: 0, workspaceBudgetsMicros: {}, providers: [] },
  usage: { month: "2026-12", spentMicros: 40_000_000, remainingMicros: 60_000_000, inputTokens: 0, outputTokens: 0, requests: 0, myTodayMicros: 0, myTodayRemainingMicros: null,
    byWorkspace: [{ workspaceId: "ws_design", name: "Design", spentMicros: spent, budgetMicros: wsBudget, inputTokens: 0, outputTokens: 0, requests: 0 }] },
});

/** Fails the test, not a later line, when something is missing. */
function must<T>(x: T | null | undefined, what = "value"): T { if (x === null || x === undefined) throw new Error(`missing: ${what}`); return x; }

const base = (over: Partial<FloorInput>): FloorInput => ({
  role: "admin", meId: "u1",
  workspaces: [{ id: "ws_platform", name: "Platform" }, { id: "ws_design", name: "Design" }, { id: "ws_ops", name: "Ops" }],
  people: [person("u1", "Priya Nair", [["ws_platform", true]]), person("u2", "Dana Lee", [["ws_design"], ["ws_platform"]]), person("u3", "Sam Ito"), person("u4", "Kit Moss", [["ws_secret"]])],
  requests: [request("r1", "u2"), request("r2", "u3"), request("r3", "u2", "allowed")],
  bots: [bot("b1", "Scout", "ws_platform"), bot("b2", "Helper", null), bot("b3", "Hidden", "ws_secret")],
  orders: [order("o1", "ws_ops", [{ taskId: "t1", title: "Nightly sweep", outcome: "in_flight", assignee: "Scout" }, { taskId: "t2", title: "Old", outcome: "finished" }, { taskId: "t3", title: "Hold", outcome: "waiting" }])],
  pools,
  gateway: gateway(120_000_000, 100_000_000),
  ...over,
});

describe("the switch", () => {
  it("is the Portal app's own setting, off unless set to true", () => {
    expect(floorOn(undefined)).toBe(false);
    expect(floorOn({ labsFloor: "true" })).toBe(false);
    expect(floorOn({ labsFloor: true })).toBe(true);
  });
});

describe("an admin's floor", () => {
  const f = buildFloor(base({}));
  const room = (id: string) => must(f.rooms.find((r) => r.id === id), id);

  it("draws teams as rooms with their people, leads and waiting requests, and opens each in its section", () => {
    const platform = room("ws_platform");
    expect(platform.people.map((p) => [p.name, p.lead, p.waiting])).toEqual([["Priya Nair", true, 0], ["Dana Lee", false, 1]]);
    expect(platform.open).toEqual({ section: "workspaces", params: { workspace: "ws_platform" } });
    const dana = must(platform.people.find((p) => p.id === "u2"));
    expect(dana.open).toEqual({ section: "approvals", params: { id: "r1" } });
    expect(dana.label).toBe("Dana Lee: 1 agent request waiting for a decision.");
    expect(platform.people.find((p) => p.id === "u1")).toMatchObject({ you: true, open: { section: "people" }, label: "Priya Nair (you), team lead." });
    // A person in two teams stands in both rooms; each room counts the request once.
    expect(room("ws_design").people.map((p) => p.id)).toEqual(["u2"]);
    expect(platform.waiting).toBe(1);
    expect(f.counts.waiting).toBe(2);
  });

  it("puts what belongs to no team in the lobby, last, and leaves off what is in a team the viewer cannot see", () => {
    const lobby = f.rooms[f.rooms.length - 1];
    expect(lobby.id).toBe(LOBBY_ID);
    expect(lobby.lobby).toBe(true);
    expect(lobby.open).toBeUndefined();
    expect(lobby.people.map((p) => p.name)).toEqual(["Sam Ito"]);
    expect(lobby.agents.map((a) => a.name)).toEqual(["Helper"]);
    expect(f.rooms.flatMap((r) => r.people.map((p) => p.id))).not.toContain("u4");
    expect(f.rooms.flatMap((r) => r.agents.map((a) => a.name))).not.toContain("Hidden");
  });

  it("draws team bots and the runs going or waiting, not the finished ones", () => {
    expect(room("ws_platform").agents).toEqual([expect.objectContaining({ kind: "bot", name: "Scout", open: { section: "teambots" }, face: { seed: "b1", icon: "research" } })]);
    const ops = room("ws_ops");
    expect(ops.agents.map((a) => [a.name, a.running, a.waiting])).toEqual([["Nightly sweep", true, false], ["Hold", false, true]]);
    expect(ops.agents[0]).toMatchObject({ open: { section: "controlroom" }, label: "Agent run “Nightly sweep” by Scout: running." });
    expect(ops.running).toBe(1);
    expect(ops.state).toBe("busy");
  });

  it("marks a room over its AI budget, puts it first, and shows compute and the gateway as fixtures", () => {
    expect(f.rooms.map((r) => r.id)).toEqual(["ws_design", "ws_platform", "ws_ops", LOBBY_ID]);
    expect(room("ws_design")).toMatchObject({ state: "over", budget: { level: "over", spentMicros: 120_000_000, budgetMicros: 100_000_000 } });
    expect(room("ws_design").label).toBe("Team Design: 1 person, 1 request waiting for a decision, over its AI budget ($120.00 of $100.00).");
    expect(room("ws_platform").compute).toEqual({ running: 2, queued: 3 });
    expect(f.fixtures.map((x) => [x.kind, x.name, x.line, x.alert, x.open?.section])).toEqual([
      ["compute", "Build farm", "1 runner online · 2 running · 3 waiting", false, "compute"],
      ["gateway", "AI budgets", "$40.00 of $100.00 this month", false, "gateway"],
    ]);
  });

  it("leads with one sentence: counts, then what needs a look", () => {
    expect(f.summary).toBe("3 teams, 3 people, 4 agents. Design is over budget; 2 requests waiting in Design and Platform; 1 agent run going.");
  });

  it("calls a quiet floor quiet, and a near budget near", () => {
    const q = buildFloor(base({ requests: [], orders: [], gateway: gateway(85_000_000, 100_000_000) }));
    expect(q.rooms.find((r) => r.id === "ws_design")?.budget?.level).toBe("near");
    expect(q.summary).toMatch(/All quiet: nothing waiting, nothing running, no team over budget\.$/);
  });
});

describe("what other roles see", () => {
  it("a member sees only their own waiting request, opening My requests, and no budgets or Approvals", () => {
    const f = buildFloor(base({ role: "member", meId: "u2" }));
    const all = f.rooms.flatMap((r) => r.people);
    expect(all.filter((p) => p.waiting).map((p) => p.id)).toEqual(["u2", "u2"]);
    expect(all.find((p) => p.id === "u2")?.open).toEqual({ section: "requests" });
    expect(all.find((p) => p.id === "u3")?.waiting).toBe(0);
    expect(f.rooms.some((r) => r.budget)).toBe(false);
    expect(f.fixtures.map((x) => x.kind)).toEqual(["compute"]);
    const targets = [...f.rooms.flatMap((r) => [r.open, ...r.people.map((p) => p.open), ...r.agents.map((a) => a.open)]), ...f.fixtures.map((x) => x.open)].flatMap((t) => (t ? [t.section] : []));
    expect(targets).not.toContain("approvals");
    expect(targets).not.toContain("gateway");
    expect(f.summary).toContain("1 request of yours waiting");
  });

  it("an approver sees everyone's requests but no budgets: Gateway is not theirs to open", () => {
    const f = buildFloor(base({ role: "approver" }));
    expect(f.counts.waiting).toBe(2);
    expect(f.rooms.some((r) => r.budget)).toBe(false);
    expect(f.fixtures.some((x) => x.kind === "gateway")).toBe(false);
  });

  it("a guest sees rooms and agents but no people or compute, and still their own waiting request", () => {
    const f = buildFloor(base({ role: "guest", meId: "u9", workspaces: [{ id: "ws_platform", name: "Platform" }], requests: [request("r9", "u9"), request("r1", "u2")] }));
    expect(f.rooms.map((r) => r.id)).toEqual(["ws_platform", LOBBY_ID]);
    expect(f.rooms[0].people).toEqual([]);
    expect(f.rooms[0].agents.map((a) => a.name)).toEqual(["Scout"]);
    expect(f.rooms[1].people).toEqual([expect.objectContaining({ id: "u9", name: "You", you: true, waiting: 1, open: { section: "requests" } })]);
    expect(f.fixtures).toEqual([]);
    // The Ops run is in a team the guest cannot see.
    expect(f.counts.running).toBe(0);
  });

  it("says so when there is nothing to show", () => {
    const f = buildFloor({ role: "member", meId: "u1", workspaces: [] });
    expect(f.rooms).toEqual([]);
    expect(f.summary).toMatch(/^Nothing to show yet/);
  });
});

describe("motion and contrast", () => {
  const css = readFileSync(new URL("./sections/floor.css", import.meta.url), "utf8");
  it("animates only when motion is welcome, stops under Mini's reduced motion, and draws borders in forced colours", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^}]*animation/);
    expect(css).toMatch(/:root\[data-motion="reduced"\][^{]*\{ animation: none; \}/);
    expect(css).toContain("@media (forced-colors: active)");
  });
});
