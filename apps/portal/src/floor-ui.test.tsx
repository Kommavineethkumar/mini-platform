// @vitest-environment happy-dom
// The org at a glance (Labs): admins get the floor plan on Overview, everyone else on Home; each element opens its own
// Portal section; the list says the same in words; nothing is written; and each role's plan is drawn from only the calls
// that role's own sections already make.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Overview } from "./sections/Overview";
import { Home } from "./sections/Home";
import { publishLive } from "./live";
import { clearPortalGetCache } from "./portal";
import { ConfirmHost, ToastHost } from "./kitx";
import { forgetGlanceView } from "./sections/Floor";
import { SessionProvider, useBoot, useSession } from "./session";

const state = vi.hoisted(() => ({
  settings: { labsFloor: true } as Record<string, unknown>,
  listeners: [] as ((s: Record<string, unknown>) => void)[],
  role: "admin",
  calls: [] as { method: string; path: string }[],
  homeDueTasks: undefined as Promise<unknown> | undefined,
  homeDecisions: undefined as (() => Promise<unknown>) | undefined,
}));

// CollaborationInbox uses the SDK event surface directly, unlike the host shim above.
vi.mock("@mini/sdk", async orig => ({ ...await orig<typeof import("@mini/sdk")>(), mini: { on: () => () => {}, activeInterval: () => () => {} } }));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      get settings() { return state.settings; },
      on: (ev: string, fn: (s: Record<string, unknown>) => void) => { if (ev === "settings") state.listeners.push(fn); return () => {}; },
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {}, setTitle: () => {} },
      portal: {
        async request(_: string, method: string, path: string) {
          state.calls.push({ method, path });
          if (method !== "GET") return {};
          const p = path.split("?")[0];
          if (p === "/orgs/acme/tasks" && path.endsWith("?assignee=me") && state.homeDueTasks) return state.homeDueTasks;
          if (p === "/orgs/acme/blocked-decisions") return state.homeDecisions ? state.homeDecisions() : { decisions: [] };
          if (p === "/orgs/acme/notifications") {
            if (state.homeDueTasks || state.homeDecisions) return { notifications: [] };
            const title = `New mention ${state.calls.filter((c) => c.path === p).length}`;
            return { notifications: [{ kind: "message", id: "m1", sender: "Dana", title, body: "Hello", readAt: null, conversationId: "c", messageId: "m" }] };
          }
          if (p === "/me") return { user: { id: "u1", name: "Priya Nair" }, orgs: [{ id: "acme", name: "Acme", role: state.role, workspaces: [{ id: "ws_platform", name: "Platform", role: "member", projects: [] }] }] };
          if (p === "/orgs/acme/workspaces") return { workspaces: [{ id: "ws_platform", name: "Platform" }, { id: "ws_design", name: "Design" }] };
          if (p === "/orgs/acme/people") return { people: [{ userId: "u1", name: "Priya Nair", teams: [{ workspaceId: "ws_platform", name: "Platform", lead: true }] }, { userId: "u2", name: "Dana Lee", teams: [{ workspaceId: "ws_design", name: "Design" }] }] };
          if (p === "/orgs/acme/agent-requests") return { requests: [{ id: "r1", userId: "u2", summary: "Send mail", detail: {}, risk: "high", status: "pending", createdAt: 1, expiresAt: 2 }] };
          if (p === "/orgs/acme/bots") return { bots: [{ id: "b1", name: "Scout", role: "Triage", workspaceId: "ws_platform" }] };
          if (p === "/orgs/acme/control-room") return { orders: [{ id: "o1", title: "Sweep", team: { id: "ws_platform", name: "Platform" }, runs: [{ taskId: "t1", title: "Nightly sweep", team: { id: "ws_platform", name: "Platform" }, outcome: "in_flight", assignee: null }] }] };
          if (p === "/orgs/acme/compute/pools") return { owned: [], granted: [] };
          if (p === "/orgs/acme/gateway") return { gateway: { enabled: true, monthlyBudgetMicros: 0, workspaceBudgetsMicros: { ws_design: 1_000_000 } }, usage: { spentMicros: 2_000_000, byWorkspace: [{ workspaceId: "ws_design", name: "Design", spentMicros: 2_000_000, budgetMicros: 1_000_000 }] } };
          if (p === "/orgs/acme/overview") return { members: 2, invited: 0, devices: 0, devicesWaiting: 0, approvals: 0, listings: {}, activity: [] };
          return {};
        },
      },
    },
  };
});

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
let nav: { section: string; params: Record<string, string> } | undefined;
function Spy() { const s = useSession(); nav = s.nav; return null; }
function Harness({ section }: { section: "overview" | "home" }) {
  const { boot } = useBoot("acct", "acme", { section, params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, h(section === "overview" ? Overview : Home, {}), h(Spy, {}), h(ConfirmHost, {}), h(ToastHost, {}));
}
const plan = () => root.querySelector<HTMLElement>('section[aria-label="Floor plan of Acme"]');
/** Fails the test, not a later line, when something is missing. */
function must<T>(x: T | null | undefined, what: string): T { if (x === null || x === undefined) throw new Error(`missing: ${what}`); return x; }
const button = (label: RegExp) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => label.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const gets = () => state.calls.filter((c) => c.method === "GET").map((c) => c.path.split("?")[0]);

beforeEach(() => { clearPortalGetCache(); state.settings = { labsFloor: true }; state.listeners = []; state.calls = []; state.role = "admin"; nav = undefined; forgetGlanceView(); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("on Overview, for an admin", () => {
  it("opens on the floor plan: rooms, people, agents and a room over budget, each with words", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(plan()).not.toBeNull();
    expect(root.textContent).toContain("2 teams, 2 people, 2 agents. Design is over budget; 1 request waiting in Design; 1 agent run going.");
    const rooms = [...root.querySelectorAll<HTMLElement>(".floor-room")];
    expect(rooms.map((r) => r.dataset.state)).toEqual(["over", "busy"]);
    expect(button(/^Dana Lee: 1 agent request waiting for a decision\. Opens Approvals\.$/)).toBeTruthy();
    expect(button(/^Team bot Scout, Triage\. Opens Team bots\.$/)).toBeTruthy();
    expect(button(/^Agent run “Nightly sweep”: running\. Opens Agent runs\.$/)).toBeTruthy();
    expect(button(/^AI budgets: \$2\.00 this month, no monthly limit\. Opens AI budgets\.$/)).toBeTruthy();
    expect(root.querySelector(".floor-room[data-state=\"over\"]")?.textContent).toContain("Over budget");
  });

  it("pressing a thing opens its existing section, and nothing is ever written", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    await act(async () => { must(button(/^Dana Lee:/), "Dana").click(); });
    expect(nav).toEqual({ section: "approvals", params: { id: "r1" } });
    expect(state.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("the room's name opens the team in Workspaces", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    await act(async () => { must(button(/^Team Platform:/), "Platform").click(); });
    expect(nav).toEqual({ section: "workspaces", params: { workspace: "ws_platform" } });
  });

  it("List says the same things as text, and Numbers is the Overview as it was", async () => {
    render(h(Harness, { section: "overview" }), root);
    await flush();
    const seg = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Show as"] button, [role="radiogroup"] button, [role="tablist"] button')].find((b) => b.textContent === name);
    await act(async () => { must(seg("List"), "List").click(); });
    await flush();
    expect(plan()).toBeNull();
    const list = must(root.querySelector(".floor-list"), "list");
    expect(list.textContent).toContain("Team Design: 1 person, 1 request waiting for a decision, over its AI budget ($2.00 of $1.00).");
    expect(list.textContent).toContain("Dana Lee: 1 agent request waiting for a decision.");
    expect(list.textContent).toContain("Agent run “Nightly sweep”: running.");
    expect(list.textContent).toContain("AI budgets: $2.00 this month, no monthly limit.");
    await act(async () => { must(seg("Numbers"), "Numbers").click(); });
    await flush();
    expect(root.querySelector(".floor-list")).toBeNull();
    expect(root.textContent).toContain("Waiting for an admin");
  });

  it("with the lab off, Overview is unchanged and the plan's calls are not made", async () => {
    state.settings = {};
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(plan()).toBeNull();
    expect(root.textContent).toContain("Waiting for an admin");
    expect(gets()).not.toContain("/orgs/acme/control-room");
    expect(gets()).not.toContain("/orgs/acme/gateway");
  });

  it("follows the switch live", async () => {
    state.settings = {};
    render(h(Harness, { section: "overview" }), root);
    await flush();
    expect(plan()).toBeNull();
    await act(async () => { for (const fn of state.listeners) fn({ labsFloor: true }); });
    await flush();
    expect(plan()).not.toBeNull();
  });
});

describe("on Home, for everyone else", () => {
  it("never calls the inbox caught up before the routed decisions response settles", async () => {
    state.role = "member";
    state.homeDueTasks = Promise.resolve({ tasks: [] });
    let fail!: (error: unknown) => void;
    const held = new Promise((_, reject) => { fail = reject; });
    state.homeDecisions = vi.fn().mockReturnValueOnce(held).mockResolvedValueOnce({ decisions: [] });
    const inbox = () => root.querySelector('[data-testid="needs-you"]');
    try {
      await act(() => render(h(Harness, { section: "home" }), root));
      await flush();
      expect(inbox()?.textContent).toContain("Checking for decisions…");
      expect(inbox()?.textContent).not.toContain("You are all caught up");
      await act(async () => { fail({ status: 503, message: "Decisions temporarily unavailable" }); await held.catch(() => {}); });
      await flush();
      expect(inbox()?.textContent).toContain("Decisions temporarily unavailable");
      expect(inbox()?.textContent).not.toContain("You are all caught up");
      expect(inbox()?.textContent).not.toContain("Nothing is waiting on a decision");
      const retry = [...inbox()!.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
      if (!retry) throw Error("Missing decisions retry");
      await act(() => retry.click());
      await vi.waitFor(() => expect(inbox()?.textContent).toContain("You are all caught up"));
      expect(state.calls.filter(c => c.path === "/orgs/acme/blocked-decisions?routedToMe=true")).toEqual([
        { method: "GET", path: "/orgs/acme/blocked-decisions?routedToMe=true" },
        { method: "GET", path: "/orgs/acme/blocked-decisions?routedToMe=true" },
      ]);
      expect(state.calls.every(c => c.method === "GET")).toBe(true);
    } finally { state.homeDueTasks = undefined; state.homeDecisions = undefined; }
  });


  it.each(["empty", "populated", "failed"] as const)("keeps the Needs you due-task result honest while held and when %s", async outcome => {
    state.role = "member";
    let finish!: (result: unknown) => void;
    let fail!: (error: object) => void;
    const held = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    state.homeDueTasks = held;
    const needs = () => root.querySelector('[data-testid="needs-you"]');
    const readCount = (path: string) => state.calls.filter(call => call.method === "GET" && call.path === path).length;
    try {
      await act(() => render(h(Harness, { section: "home" }), root));
      await flush();
      expect(readCount("/orgs/acme/tasks?assignee=me")).toBe(1);
      expect(readCount("/orgs/acme/notifications")).toBe(1);
      expect(needs()?.textContent).not.toContain("You are all caught up");
      expect(needs()?.querySelector('[role="status"]')?.textContent).toBe("Checking for due tasks…");
      await act(async () => {
        if (outcome === "failed") fail({ status: 503, message: "Fixture task read unavailable" });
        else finish({ tasks: outcome === "empty" ? [] : [
          { id: "t_due", title: "Review fixture plan", assignee: "user:u1", due: "2025-01-01", workspaceId: "ws_platform" },
        ] });
        await held.catch(() => {});
      });
      await flush();
      expect(needs()?.textContent).not.toContain("Checking for due tasks");
      if (outcome === "empty") expect(needs()?.textContent).toContain("You are all caught up");
      else {
        expect(needs()?.textContent).not.toContain("You are all caught up");
        if (outcome === "failed") expect(needs()?.querySelector('[role="status"]')?.textContent).toBe("Could not check for due tasks.");
        else expect(needs()?.textContent).toContain("Review fixture plan");
      }
      expect(readCount("/orgs/acme/tasks?assignee=me")).toBe(1);
      expect(readCount("/orgs/acme/notifications")).toBe(1);
      expect(state.calls.every(call => call.method === "GET")).toBe(true);
    } finally {
      finish({ tasks: [] });
      state.homeDueTasks = undefined;
    }
  });

  it("reads notifications once for Needs you on mount and each task flush", async () => {
    state.role = "member";
    render(h(Harness, { section: "home" }), root);
    await flush();
    const check = (count: number) => {
      expect(gets().filter((p) => p === "/orgs/acme/notifications")).toHaveLength(count);
      const title = `New mention ${count}`;
      expect(root.querySelector('[data-testid="needs-you"]')?.textContent).toContain(title);
      expect(root.querySelector(".portal-row [aria-label='Unread']")?.parentElement?.textContent).toContain(title);
    };
    check(1);
    act(() => {
      publishLive(new Set(["tasks"]));
      window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } }));
    });
    await flush();
    check(2);
  });

  it("a member sees their own teams, no budgets and no one else's requests, and the Gateway is never read", async () => {
    state.role = "member";
    render(h(Harness, { section: "home" }), root);
    await flush();
    expect(root.textContent).toContain("Acme at a glance");
    expect(plan()).not.toBeNull();
    expect([...root.querySelectorAll(".floor-room")].map((r) => r.querySelector(".floor-door")?.textContent)).toEqual(["Platform"]);
    expect(button(/Dana Lee/)).toBeUndefined();
    expect(root.querySelector(".floor-room[data-state=\"over\"]")).toBeNull();
    expect(gets()).not.toContain("/orgs/acme/gateway");
    expect(gets()).not.toContain("/orgs/acme/workspaces");
    expect(state.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("a guest gets no directory and no compute calls, and sees no people", async () => {
    state.role = "guest";
    render(h(Harness, { section: "home" }), root);
    await flush();
    expect(plan()).not.toBeNull();
    expect(root.querySelectorAll(".floor-person").length).toBe(0);
    expect(gets()).not.toContain("/orgs/acme/compute/pools");
    expect(gets()).not.toContain("/orgs/acme/gateway");
  });

  it("an admin's Home does not repeat it: the plan is on Overview", async () => {
    render(h(Harness, { section: "home" }), root);
    await flush();
    expect(root.textContent).not.toContain("Acme at a glance");
  });
});
