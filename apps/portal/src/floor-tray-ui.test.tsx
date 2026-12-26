// @vitest-environment happy-dom
// The org at a glance, follow-up: the draft-rule tray. Only an admin who may already dry-run policy drafts sees it; a rule is
// dropped on a team by dragging its chip or, from the keyboard, by picking the team from a list; the evaluator Portal has
// today answers what is missing; a counted answer lights counts-only dots on that team's room with the detail beside it;
// and nothing is ever saved, published or applied (no write call, no policy call).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Overview } from "./sections/Overview";
import { DraftRuleTray } from "./sections/FloorTray";
import type { Floor } from "./floor";
import { Home } from "./sections/Home";
import { ConfirmHost, ToastHost } from "./kitx";
import { OrgAtAGlance, forgetGlanceView, type FloorView } from "./sections/Floor";
import { SessionProvider, useBoot, type Session } from "./session";
import type { DryRunTeam, TeamDryRun, TeamDryRunEvaluator } from "./floorDryRun";
import type { RiskRule } from "./policy";
import { clearPortalGetCache, setAccount } from "./portal";

const state = vi.hoisted(() => ({
  settings: { labsFloor: true } as Record<string, unknown>,
  role: "admin",
  calls: [] as { method: string; path: string }[],
}));

// CollaborationInbox (on Home) uses the SDK event surface directly, unlike the host shim below.
vi.mock("@mini/sdk", async orig => ({ ...await orig<typeof import("@mini/sdk")>(), mini: { on: () => () => {}, activeInterval: () => () => {} } }));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      get settings() { return state.settings; },
      on: () => () => {},
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {}, setTitle: () => {} },
      portal: {
        async request(account: string, method: string, path: string) {
          state.calls.push({ method, path });
          if (method !== "GET") return {};
          const p = path.split("?")[0];
          if (p === "/me") return { user: { id: "u1", name: "Priya Nair" }, orgs: [{ id: "acme", name: "Acme", role: state.role, workspaces: [{ id: "ws_platform", name: "Platform", role: "member", projects: [] }] }] };
          if (p === "/orgs/acme/workspaces") return { workspaces: [{ id: "ws_platform", name: "Platform" }, { id: "ws_design", name: "Design" }] };
          if (p === "/orgs/acme/people" && account === "another-account") return { people: [{ userId: "u1", name: "Current viewer", teams: [{ workspaceId: "ws_platform", name: "Platform" }] }] };
          if (p === "/orgs/acme/people") return { people: [{ userId: "u1", name: "Priya Nair", teams: [{ workspaceId: "ws_platform", name: "Platform", lead: true }] }, { userId: "u2", name: "Dana Lee", teams: [{ workspaceId: "ws_design", name: "Design" }] }] };
          if (p === "/orgs/acme/agent-requests") return { requests: [] };
          if (p === "/orgs/acme/bots") return { bots: [] };
          if (p === "/orgs/acme/control-room") return { orders: [] };
          if (p === "/orgs/acme/compute/pools") return { owned: [], granted: [] };
          if (p === "/orgs/acme/gateway") return { gateway: { enabled: false, monthlyBudgetMicros: 0, workspaceBudgetsMicros: {} }, usage: { spentMicros: 0, byWorkspace: [] } };
          if (p === "/orgs/acme/overview") return { members: 2, invited: 0, devices: 0, devicesWaiting: 0, approvals: 0, listings: {}, activity: [] };
          return {};
        },
      },
    },
  };
});

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function Harness({ section }: { section: "overview" | "home" }) {
  const { boot } = useBoot("acct", "acme", { section, params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, h(section === "overview" ? Overview : Home, {}), h(ConfirmHost, {}), h(ToastHost, {}));
}
/** The glance itself with an evaluator of the test's own, as a team-scoped replay would answer. */
function Glance({ view, evaluate }: { view: FloorView; evaluate: TeamDryRunEvaluator }) {
  const { boot } = useBoot("acct", "acme", { section: "overview", params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, h(OrgAtAGlance, { view, evaluate }));
}
function must<T>(x: T | null | undefined, what: string): T { if (x === null || x === undefined) throw new Error(`missing: ${what}`); return x; }
const tray = () => root.querySelector<HTMLElement>('aside[aria-label="Draft rules"]');
const buttonByText = (text: RegExp) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => text.test(b.textContent ?? ""));
const writes = () => state.calls.filter((c) => c.method !== "GET");
const policyCalls = () => state.calls.filter((c) => c.path.includes("/policies"));
const room = (id: string) => must(root.querySelector<HTMLElement>(`.floor-room[data-drop-team="${id}"]`), `room ${id}`);
const chip = () => must(root.querySelector<HTMLButtonElement>(".floor-chip"), "chip");

async function type(el: HTMLInputElement, value: string) { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function choose(el: HTMLSelectElement, value: string) { await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); }
const field = (label: string) => must(tray()?.querySelector<HTMLInputElement>(`[aria-label="${label}"]`), label);
const teamSelect = () => must(tray()?.querySelector<HTMLSelectElement>("[data-tray-team] select"), "team list");

const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 });
async function drag(to: Element | null, dx = 40, dy = 30) {
  const from = chip();
  await act(async () => { from.dispatchEvent(pointer("pointerdown", 10, 10)); });
  await act(async () => { window.dispatchEvent(pointer("pointermove", 10 + dx, 10 + dy)); });
  await act(async () => { (to ?? document.body).dispatchEvent(pointer("pointerup", 10 + dx, 10 + dy)); });
  await flush();
}

const counted = (rule: RiskRule, team: DryRunTeam): TeamDryRun => ({
  kind: "counted", team, rule, windowDays: 30, counts: { allowed: 12, asked: 2, refused: 4 },
  lines: [{ action: rule.action, counts: { allowed: 0, asked: 2, refused: 4 } }, { action: "email.send", counts: { allowed: 12, asked: 0, refused: 0 } }],
});

// Each role fixture boots the same account; its /me response must come from this case.
beforeEach(() => { clearPortalGetCache(); state.settings = { labsFloor: true }; state.calls = []; state.role = "admin"; forgetGlanceView(); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("who sees the tray", () => {
  it("an admin on Overview gets it beside the plan; nothing is called for it", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(tray()).not.toBeNull();
    expect(root.querySelector(".floor-withtray section[aria-label=\"Floor plan of Acme\"]")).not.toBeNull();
    expect(tray()?.textContent).toContain("never saved or published");
    expect(policyCalls()).toEqual([]);
  });

  it("an approver, who may open Overview but not edit policies, does not", async () => {
    state.role = "approver";
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(root.querySelector('section[aria-label="Floor plan of Acme"]')).not.toBeNull();
    expect(tray()).toBeNull();
    expect(policyCalls()).toEqual([]);
  });

  it("a member on Home gets the plan but no tray", async () => {
    state.role = "member";
    render(h(Harness, { section: "home" }), root);
    await flush();
    expect(root.textContent).toContain("Acme at a glance");
    expect(tray()).toBeNull();
    expect(policyCalls()).toEqual([]);
  });

  it("with the lab off even an admin sees the normal Overview without the tray", async () => {
    state.settings = {};
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(buttonByText(/Invite people/)).toBeDefined();
    expect(root.textContent).toContain("Waiting for an admin");
    expect(tray()).toBeNull();
  });
});

describe("the keyboard way: pick a team from a list", () => {
  it("dry-runs the rule on the chosen team and, with Portal's evaluator, says what is missing and that nothing was saved", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    await type(field("Action"), "terminal.run git push");
    expect([...teamSelect().options].map((o) => o.textContent)).toEqual(["Design", "Platform"]);
    await choose(teamSelect(), "ws_platform");
    await act(async () => { must(buttonByText(/^Dry-run on Platform$/), "Dry-run").click(); });
    await flush();
    const panel = must(root.querySelector<HTMLElement>('section[aria-label="Dry run on Platform"]'), "result");
    expect(panel.textContent).toContain("“terminal.run git push: Admin approves (approvers)” could not be dry-run against Platform's past yet.");
    expect(panel.textContent).toContain("evaluates the organisation's saved draft");
    expect(panel.textContent).toContain("Dry run only: the rule was not saved, published or applied, and nobody was told.");
    expect(root.querySelector(".floor-dots")).toBeNull();
    expect(writes()).toEqual([]);
    expect(policyCalls()).toEqual([]);
  });

  it("a rule without an action does not run, and says why", async () => {
    const evaluate = vi.fn<TeamDryRunEvaluator>(async (r, t) => counted(r, t));
    render(h(Glance, { view: "plan", evaluate }), root);
    await flush();
    await act(async () => { must(buttonByText(/^Dry-run on /), "Dry-run").click(); });
    await flush();
    expect(evaluate).not.toHaveBeenCalled();
    expect(must(tray()?.querySelector('.floor-trayproblem'), "problem").textContent).toBe("Every rule needs an action, for example terminal.run git push.");
  });

  it("pressing a rule's chip picks it and moves to the team list; with two rules the rule list chooses which runs", async () => {
    const evaluate = vi.fn<TeamDryRunEvaluator>(async (r, t) => counted(r, t));
    render(h(Glance, { view: "list", evaluate }), root);
    await flush();
    await type(field("Action"), "email.send");
    await act(async () => { must(buttonByText(/^Add a draft rule$/), "Add").click(); });
    const actions = [...must(tray(), "tray").querySelectorAll<HTMLInputElement>('[aria-label="Action"]')];
    await type(actions[1], "files.write");
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".floor-chip")];
    await act(async () => { chips[0].click(); });
    expect(document.activeElement).toBe(teamSelect());
    expect(tray()?.textContent).toContain("Picked “email.send: Admin approves (approvers)”. Choose a team and press Dry-run.");
    const ruleList = must(tray()?.querySelector<HTMLSelectElement>("[data-tray-rule] select"), "rule list");
    expect(ruleList.value).toBe("r1");
    await choose(ruleList, "r2");
    await choose(teamSelect(), "ws_design");
    await act(async () => { must(buttonByText(/^Dry-run on Design$/), "Dry-run").click(); });
    await flush();
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0][0]).toEqual({ action: "files.write", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 30 });
    expect(evaluate.mock.calls[0][1]).toEqual({ id: "ws_design", name: "Design" });
  });
});

describe("dragging a rule onto a team", () => {
  it("dry-runs it there: counts-only dots on that room, the counts and the detail beside it", async () => {
    const evaluate = vi.fn<TeamDryRunEvaluator>(async (r, t) => counted(r, t));
    render(h(Glance, { view: "plan", evaluate }), root);
    await flush();
    await type(field("Action"), "terminal.run git push");
    await drag(room("ws_platform"));
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0][1]).toEqual({ id: "ws_platform", name: "Platform" });
    const dots = must(room("ws_platform").querySelector<HTMLElement>(".floor-dots"), "dots");
    expect(dots.getAttribute("role")).toBe("img");
    expect(dots.getAttribute("aria-label")).toBe("Dry run: 12 allowed, fewer than 3 asked, 4 refused.");
    expect([...dots.querySelectorAll(".floor-dotrow")].map((r) => [r.getAttribute("data-outcome"), r.querySelectorAll("i").length, r.querySelector("b")?.textContent])).toEqual([["allowed", 8, "12"], ["asked", 1, "fewer than 3"], ["refused", 3, "4"]]);
    expect(room("ws_design").querySelector(".floor-dots")).toBeNull();
    const panel = must(root.querySelector<HTMLElement>('section[aria-label="Dry run on Platform"]'), "result");
    expect(panel.textContent).toContain("would have allowed 12, held fewer than 3 to ask someone and refused 4 of 18 agent actions.");
    expect([...panel.querySelectorAll('[aria-label="Counts"] li')].map((li) => li.textContent)).toEqual(["Allowed: 12", "Asked: fewer than 3", "Refused: 4"]);
    expect([...panel.querySelectorAll('[aria-label="By kind of action"] li')].map((li) => li.textContent)).toEqual(["terminal.run git push: allowed 0, asked fewer than 3, refused 4", "email.send: allowed 12, asked 0, refused 0"]);
    expect(panel.textContent).toContain("Dry run only: the rule was not saved, published or applied");
    expect(tray()?.textContent).toContain("Dry-ran “terminal.run git push: Admin approves (approvers)” on Platform. Nothing was saved, published or applied.");
    expect(writes()).toEqual([]);

    await act(async () => { must(buttonByText(/^Clear$/), "Clear").click(); });
    expect(root.querySelector(".floor-dots")).toBeNull();
    expect(root.querySelector('section[aria-label="Dry run on Platform"]')).toBeNull();
  });

  it("dropping outside a team runs nothing, and a small move is a press, not a drag", async () => {
    const evaluate = vi.fn<TeamDryRunEvaluator>(async (r, t) => counted(r, t));
    render(h(Glance, { view: "plan", evaluate }), root);
    await flush();
    await type(field("Action"), "email.send");
    await drag(null);
    expect(evaluate).not.toHaveBeenCalled();
    expect(tray()?.textContent).toContain("Dropped outside a team. Nothing ran.");
    await drag(room("ws_design"), 2, 2);
    expect(evaluate).not.toHaveBeenCalled();
    // Escape puts a dragged rule down: letting go over a team afterwards runs nothing.
    await act(async () => { chip().dispatchEvent(pointer("pointerdown", 10, 10)); });
    await act(async () => { window.dispatchEvent(pointer("pointermove", 60, 60)); });
    expect(chip().classList.contains("floor-chip-dragging")).toBe(true);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(chip().classList.contains("floor-chip-dragging")).toBe(false);
    await act(async () => { room("ws_design").dispatchEvent(pointer("pointerup", 60, 60)); });
    await flush();
    expect(evaluate).not.toHaveBeenCalled();
    expect(tray()?.textContent).toContain("Put down. Nothing ran.");
  });

  it("works on the List too, and an answer about another team is not shown", async () => {
    const evaluate = vi.fn<TeamDryRunEvaluator>(async (r) => counted(r, { id: "ws_other", name: "Other" }));
    render(h(Glance, { view: "list", evaluate }), root);
    await flush();
    await type(field("Action"), "email.send");
    await drag(must(root.querySelector('.floor-listroom[data-drop-team="ws_design"]'), "list team"));
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(root.querySelector('section[aria-label^="Dry run on"]')).toBeNull();
    expect(tray()?.textContent).toContain("The dry run gave no answer Portal could use. Nothing was saved, published or applied.");
  });
});

it("replaces the previous account’s floor directory when IDs match", async () => {
  const show = async (account: string) => {
    const org = { id: "acme", name: "Acme", role: "admin", workspaces: [] };
    const noop = async () => {};
    const session: Session = {
      account, org, role: "admin", me: { user: { id: "u1", name: "Fixture", email: "fixture@example.test" }, orgs: [org] },
      isAdmin: true, seesAdmin: true, isOperator: false, people: [], portalHost: "fixture.invalid",
      nav: { section: "overview", params: {} }, go: () => {}, switchOrg: () => {},
      nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
      reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
    };
    setAccount(account);
    await act(() => render(h(SessionProvider, { session }, h(OrgAtAGlance, { view: "list" })), root));
    await flush();
  };
  try {
    await show("first-account");
    expect(root.textContent).toContain("Dana Lee");
    await show("another-account");
    expect(root.textContent).toContain("Current viewer");
    expect(root.textContent).not.toContain("Dana Lee");
    expect(writes()).toEqual([]);
  } finally { setAccount(""); }
});

it("discards an in-flight dry-run result for a team no longer on the plan", async () => {
  const teamRoom = (id: string, name: string): Floor["rooms"][number] => ({
    id, name, lobby: false, people: [], agents: [], waiting: 0, running: 0, state: "calm", label: name,
  });
  const platform = teamRoom("platform", "Platform");
  const newer = teamRoom("design", "Design");
  let finish: () => void = () => {};
  const evaluate = vi.fn<TeamDryRunEvaluator>((rule, team) => new Promise(resolve => { finish = () => resolve(counted(rule, team)); }));
  const onResult = vi.fn();
  const mount = (rooms: Floor["rooms"]) => act(() => {
    render(h(DraftRuleTray, {
      floor: { rooms, fixtures: [], summary: "", counts: { rooms: rooms.length, people: 0, agents: 0, waiting: 0, running: 0, over: 0 } },
      result: null, onResult, evaluate,
    }), root);
  });
  await mount([platform]);
  await type(field("Action"), "read report");
  await act(() => { must(buttonByText(/^Dry-run on Platform$/), "Dry-run").click(); });
  expect(evaluate).toHaveBeenCalledTimes(1);
  await mount([newer]);
  await act(async () => { finish(); });
  expect(onResult).toHaveBeenLastCalledWith(null);
  expect(teamSelect().value).toBe("design");
  expect(tray()?.textContent).toContain("That team is no longer on the plan");
  expect(state.calls).toEqual([]);
});
