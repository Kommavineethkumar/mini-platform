// @vitest-environment happy-dom
// PTL-37: the Approvals queue counts every kind the approver can decide, and sending back needs a reason.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPortalGetCache } from "./portal";
import { Approvals } from "./sections/Approvals";
import { ConfirmHost, ToastHost } from "./kitx";
import { GUARD_MS } from "@mini/kit";
import { lookAgain } from "./reach";
import { SessionProvider, useBoot } from "./session";
import { defaultKind, jointToDecide, listingSub, listingTitle, pendingDevices, reasonError, totalWaiting, waitingLine } from "./approvalsQueue";
import type { Device } from "./types";
import type { JointRun } from "./jointRun";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };


const state = vi.hoisted(() => ({
  listings: [] as unknown[], devices: [] as unknown[], agent: [] as unknown[], project: [] as unknown[],
  posts: [] as { path: string; body: unknown }[], failListings: false, versions: [] as unknown[],
  heldAgentDecision: undefined as Promise<object> | undefined,
  checkAgent: undefined as (() => Promise<object>) | undefined,
  readProject: undefined as (() => unknown) | undefined,
  projectReads: 0,
  heard: new Map<string, (e: unknown) => void>(), island: vi.fn(), portal: "online",
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const host = {
    ...real,
    hostStatus: async () => ({ portals: [{ id: "acct", url: "https://portal.acme.test", status: state.portal }] }),
    mini: {
      on: (type: string, f: (e: unknown) => void) => { state.heard.set(type, f); return () => state.heard.delete(type); },
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: state.island },
      portal: {
        async request(_: string, method: string, path: string, body: unknown) {
          if (path === "/orgs/acme/members/other-reviewer") return { member: { userId: "other-reviewer", name: "Casey Reviewer" } };
          if (path === "/me") return { user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "admin", workspaces: [] }] };
          if (method === "POST") {
            state.posts.push({ path, body });
            if (path.startsWith("/agent-requests/") && state.heldAgentDecision) return state.heldAgentDecision;
            if (path.startsWith("/listings/")) state.listings = state.listings.filter((l: any) => !path.includes(`/${l.id}/`));
            return {};
          }
          if (path === "/agent-requests/uncertain" && state.checkAgent) return state.checkAgent();
          if (path.startsWith("/packages/") && path.endsWith("/versions")) return { versions: state.versions };
          if (path.startsWith("/listings/pending")) { if (state.failListings) throw { status: 500, message: "down" }; return { listings: state.listings }; }
          if (path.startsWith("/orgs/acme/agent-requests")) return { requests: state.agent };
          if (path === "/orgs/acme/devices") return { devices: state.devices };
          if (path.startsWith("/orgs/acme/joint-runs")) return { jointRuns: [] };
          if (path === "/orgs/acme/project-access-requests") {
            state.projectReads++;
            return state.readProject ? state.readProject() : { mine: [], toDecide: state.project };
          }
          if (path === "/orgs/acme/workspace-access") return { available: [], toDecide: [] };
          return {};
        },
      },
    },
  };
  return { ...host, mini: { ...host.mini, request: async (method: string, path: string, body?: unknown) => {
    const [, , , , account, ...route] = path.split("/");
    return host.mini.portal.request(decodeURIComponent(account), method, `/${route.join("/")}`, body);
  } } };
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const buttons = (label: string) => [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.trim() === label);
/** Past the click-through guard: a button that allows waits this long once what it allows comes into view. */
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, GUARD_MS + 30)); });
const press = (label: string) => act(() => { buttons(label).at(-1)?.click(); });
function Harness({ active = true, account = "acct" }: { active?: boolean; account?: string }) {
  const { boot } = useBoot(account, "acme", { section: "approvals", params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, active ? h(Approvals, {}) : null, h(ConfirmHost, {}), h(ToastHost, {}));
}
const listing = (id: string, name: string) => ({
  id, packageId: `pkg_${id}`, version: "0.1.0", name, status: "pending", availability: "available", requestedAt: Date.now() - 60_000,
  requestedBy: { id: "u_tom", name: "Tomasz Wren" }, scope: { kind: "workspace", id: "ws_p", name: "Platform" },
  scan: { ok: true, findings: [] }, sha256: "a".repeat(64), size: 2048, capabilities: [{ id: "net.fetch", hosts: ["api.example.com"] }],
});
beforeEach(() => {
  clearPortalGetCache();
  state.projectReads = 0; state.readProject = undefined;
  state.listings = [listing("l1", "Focus timer"), listing("l2", "Notes")];
  state.devices = [{ id: "d1", name: "Linux box", userId: "u_k", ownerName: "Kofi", os: "Linux", status: "pending", createdAt: 1 }, { id: "d2", name: "Old mac", userId: "u_k", status: "approved", createdAt: 1 }];
  state.agent = [{ id: "ar1", userId: "u_p", summary: "Send email", risk: "low", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 }];
  state.project = []; state.portal = "online";
  state.posts.length = 0; state.failListings = false; state.versions = []; state.heldAgentDecision = undefined; state.checkAgent = undefined;
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
const mount = () => act(() => render(h(Harness, { active: true }), root));

describe("Approvals queue", () => {
  it("BLD-15: shows what changed since the version before, read from the two manifests", async () => {
    state.versions = [
      { version: "0.0.9", sha256: "b", size: 1024, manifest: { capabilities: [{ id: "net.fetch", hosts: ["api.example.com"] }, { id: "notify" }] } },
      { version: "0.1.0", sha256: "a", size: 2048, manifest: { capabilities: [{ id: "net.fetch", hosts: ["api.example.com", "cdn.example.com"] }, { id: "clipboard.write" }], actions: [{ id: "f.save.v1" }] } },
    ];
    mount();
    await findText("Changes from 0.0.9");
    const rows = [...root.querySelectorAll(".pt-changes tbody tr")].map((r) => r.textContent);
    expect(rows).toEqual([
      "net.fetchChanged: adds hosts cdn.example.com", "clipboard.writeAdded: New permission", "notifyRemoved: No longer asked for", "f.save.v1Added: New action",
    ]);
    expect(root.textContent).toContain("Package +1.0 KB since 0.0.9.");
  });

  it("BLD-15: says when there is no earlier version to compare with", async () => {
    state.versions = [{ version: "0.1.0", sha256: "a", size: 2048, manifest: {} }];
    mount();
    await findText("No earlier version of this app is visible to you here");
  });

  it("BLD-16: tells an approver that the submission is their own, and still lets them decide", async () => {
    state.listings = [{ ...listing("l1", "Focus timer"), requestedBy: { id: "me", name: "Me" } }, listing("l2", "Notes")];
    mount();
    await findText("You submitted this. You can approve it yourself");
    await guard();
    press("Approve");
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/listings/l1/decide", body: { decision: "approve" } }]));
  });

  it("BLD-16: says nothing about self-approval on someone else's submission", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    expect(root.textContent).not.toContain("You submitted this");
  });

  it("counts every kind and opens the first listing with its scan and permissions", async () => {
    mount();
    await findText("2 listings of 4 waiting.");
    for (const t of ["Listings2", "Agent requests1", "Devices1"]) expect(root.textContent?.replace(/\s+/g, "")).toContain(t.replace(/\s+/g, ""));
    // Nothing waits there, so it is not a choice.
    expect(root.querySelector('[role="group"][aria-label="Kind of request"]')?.textContent).not.toContain("Runs with partners");
    await findText("Focus timer 0.1.0");
    expect(root.textContent).toContain("Tomasz Wren · Platform");
    expect(root.textContent).toContain("api.example.com");
  });

  it("counts a request made while another page of Portal is open as soon as the organisation says so", async () => {
    act(() => render(h(Harness, { active: false }), root));
    await vi.waitFor(() => expect(state.island).toHaveBeenLastCalledWith("admin", "4 approvals"));
    state.agent = [...state.agent, { ...(state.agent[0] as object), id: "ar2" }];
    act(() => state.heard.get("portal.invalidate")?.({ account: "acct", orgId: "acme", scopes: ["members"] }));
    await vi.waitFor(() => expect(state.island).toHaveBeenLastCalledWith("admin", "5 approvals"));
  });

  it("counts a request made while there was no connection as soon as the connection is back", async () => {
    act(() => render(h(Harness, { active: false }), root));
    await vi.waitFor(() => expect(state.island).toHaveBeenLastCalledWith("admin", "4 approvals"));
    const look = (portal: string) => act(async () => { state.portal = portal; lookAgain(); await new Promise((r) => setTimeout(r, 5)); });
    await look("offline");
    state.agent = [...state.agent, { ...(state.agent[0] as object), id: "ar2" }];
    await look("online");
    await vi.waitFor(() => expect(state.island).toHaveBeenLastCalledWith("admin", "5 approvals"));
  });

  it("will not send a listing back without a reason, and sends the reason when given", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    press("Send back");
    await findText("Say why, so they know what to change.");
    expect(state.posts).toHaveLength(0);
    const input = must(root.querySelector<HTMLInputElement>('input[placeholder="Required when sending back"]'), "send back reason input");
    act(() => { input.value = "Needs a privacy note"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    press("Send back");
    await vi.waitFor(() => expect(state.posts).toHaveLength(1));
    expect(state.posts[0]).toEqual({ path: "/listings/l1/decide", body: { decision: "reject", note: "Needs a privacy note" } });
  });

  it("approves a listing without a reason", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    await guard();
    press("Approve");
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/listings/l1/decide", body: { decision: "approve" } }]));
  });

  it("never applies the previous catalog decision after selecting another listing before repaint", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    await guard();
    const details = () => root.querySelector(".pt-queue-detail");
    const approve = () => [...(details()?.querySelectorAll("button") ?? [])].find(button => button.textContent?.trim() === "Approve");
    const oldApprove = approve();
    const next = [...root.querySelectorAll<HTMLButtonElement>('ul[aria-label="Listings"] button')]
      .find(button => button.textContent?.includes("Notes"));
    expect(oldApprove).toBeDefined();
    expect(next).toBeDefined();
    await act(async () => { next?.click(); oldApprove?.click(); });
    expect(state.posts).toEqual([]);
    expect(details()?.textContent).toContain("Notes");
    await guard();
    await act(async () => approve()?.click());
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/listings/l2/decide", body: { decision: "approve" } }]));
  });

  it("will not deny an agent request without a reason", async () => {
    state.listings = [];
    mount();
    await findText("Send email");
    press("Don't allow");
    await findText("Say why, so they know what to change.");
    expect(state.posts).toHaveLength(0);
  });

  it("shows the Mac's card, who asked and where, and offers Allow once and Don't allow only (TRUST-SPEC.md 5.11)", async () => {
    state.listings = [];
    state.agent = [{
      id: "ar2", userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: "Send the report", risk: "medium", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000,
      detail: { device: "studio-mac", input: { to: "ops@example.com", token: "abc" }, card: { title: "Send the report to ops@example.com", what: { text: "Send 1 email", source: "mini" }, where: { text: "ops@example.com", source: "mini" }, cost: { text: "Free", source: "mini" }, undo: { text: "Can't be undone", source: "mini", state: "no" }, preview: { kind: "text", text: "Hello team" } } },
    }];
    mount();
    await findText("Send the report to ops@example.com");
    await guard();
    expect(root.textContent).toContain("Asked by Ada on studio-mac");
    expect([...root.querySelectorAll(".pt-card-cell dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(root.textContent).toContain("Hello team");
    expect(root.textContent).not.toContain("abc");
    expect(root.textContent).toContain("It makes no lasting rule on Ada's Mac");
    expect(buttons("Allow once")).toHaveLength(1);
    expect(buttons("Don't allow")).toHaveLength(1);
    expect(root.textContent).not.toMatch(/Allow for this task|Always for|Allow always/);
    press("Allow once");
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/agent-requests/ar2/decide", body: { decision: "allow" } }]));
  });

  it("shows the Mac card's Agent ID quietly under the cells, read-only, with the same buttons (Labs)", async () => {
    state.listings = [];
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    state.agent = [{
      id: "ar4", userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: "Create a ticket", risk: "medium", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000,
      detail: { card: { title: "Create a ticket in tickets", what: { text: "Create a ticket" }, where: { text: "MCP · tickets" }, cost: { text: "Free" }, undo: { text: "Can't be undone", state: "no" },
        offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
        agentId: { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" } } },
    }];
    mount();
    await findText("Create a ticket in tickets");
    const line = root.querySelector(".pt-agent-id");
    expect(line?.textContent).toBe(`Agent ID: ${SIGNS_IN}`);
    expect(line?.getAttribute("title")).toBe("agent/dev.mini.agent");
    expect(line?.querySelector("button")).toBeNull();
    expect(buttons("Allow once")).toHaveLength(1);
    expect(buttons("Don't allow")).toHaveLength(1);
    expect(root.textContent).not.toMatch(/Allow for this task|Always for|Allow always/);
  });

  it("offers Allow for this task only where the Mac's card does, in the card's own words (plan row 12)", async () => {
    state.listings = [];
    const card = (offers: unknown[]) => ({ title: "Send the report to ops@acme.test", what: { text: "Send 1 email" }, where: { text: "ops@acme.test" }, cost: { text: "Free" }, undo: { text: "Can't be undone", state: "no" }, offers });
    state.agent = [{
      id: "ar3", userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: "Send the report", risk: "medium", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000,
      detail: { card: card([{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }, { id: "task", decision: "allow_task_where", label: "Allow for this task, ops@acme.test only", bound: "ops@acme.test" }]) },
    }];
    mount();
    await findText("Send the report to ops@acme.test");
    await guard();
    expect(buttons("Allow for this task, ops@acme.test only")).toHaveLength(1);
    expect(buttons("Allow once")).toHaveLength(1);
    expect(root.textContent).toContain("or the rest of this task if you allow it for the task. It makes no lasting rule on Ada's Mac");
    expect(root.textContent).not.toMatch(/Always for|Allow always/);
    press("Allow for this task, ops@acme.test only");
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/agent-requests/ar3/decide", body: { decision: "allow_task" } }]));
  });

  it.each(["leave the page", "stay on the page"] as const)("ties a high-risk confirmation to its approval page when you %s", async action => {
    state.listings = []; state.devices = [];
    state.agent = [{ id: "held", userId: "u_p", summary: "Review fixture change", risk: "high", status: "pending",
      createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 }];
    const show = (active: boolean) => act(() => render(h(Harness, { active }), root));
    await show(true);
    await findText("Review fixture change");
    await guard();
    await press("Allow once");
    await findText("Allow a high-risk action once?");
    expect(state.posts).toHaveLength(0);
    try {
      if (action === "leave the page") {
        await show(false);
        expect(root.textContent).not.toContain("Allow a high-risk action once?");
        expect(state.posts).toHaveLength(0);
      } else {
        await press("Allow once");
        await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/agent-requests/held/decide", body: { decision: "allow" } }]));
      }
    } finally {
      await press("Cancel");
    }
  });

  it("posts only the first Agent decision when both buttons are pressed before repaint", async () => {
    state.listings = []; state.devices = [];
    state.agent = [{ id: "single", userId: "u_p", summary: "Review one fixture change", risk: "low", status: "pending",
      createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 }];
    let finish!: (value: object) => void;
    const held = new Promise<object>(resolve => { finish = resolve; });
    state.heldAgentDecision = held;
    await mount();
    await findText("Review one fixture change");
    await guard();
    try {
      const input = root.querySelector<HTMLInputElement>('input[placeholder="Required when denying"]');
      if (!input) throw new Error("Missing Agent decision reason");
      await act(() => { input.value = "Not approved for this test"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      const allow = buttons("Allow once").at(-1);
      const deny = buttons("Don't allow").at(-1);
      expect(allow).toBeDefined();
      expect(deny).toBeDefined();
      await act(() => { allow?.click(); deny?.click(); allow?.click(); });
      expect(state.posts).toEqual([{ path: "/agent-requests/single/decide", body: { decision: "allow", note: "Not approved for this test" } }]);
    } finally {
      await act(async () => { finish({}); await held; await new Promise(resolve => setTimeout(resolve, 0)); });
    }
  });

  it.each(["recorded once", "recorded for task", "recorded denial", "expired", "still pending", "wrong organisation", "account changed"] as const)("checks the exact Agent request after a missing decision reply: %s", async outcome => {
    state.listings = []; state.devices = [];
    const request = { id: "uncertain", orgId: "acme", userId: "u_p", summary: "Review the unsure fixture", risk: "low",
      status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 };
    state.agent = [request];
    const uncertain = { status: 503, message: "Fixture reply lost" };
    let lose!: (error: unknown) => void;
    const reply = new Promise<never>((_, reject) => { lose = reject; });
    state.heldAgentDecision = reply;
    const recorded = outcome.startsWith("recorded") || outcome === "expired" || outcome === "account changed";
    const observed = recorded ? {
      ...request,
      status: outcome === "expired" ? "expired" : outcome === "recorded denial" ? "denied" : "allowed",
      allowedFor: outcome === "recorded for task" ? "task" : "once",
      decidedBy: outcome === "expired" ? null : "other-reviewer",
    } : { ...request, orgId: outcome === "wrong organisation" ? "elsewhere" : "acme" };
    let finishRead!: (value: object) => void;
    const heldRead = new Promise<object>(resolve => { finishRead = resolve; });
    const read = vi.fn().mockRejectedValueOnce({ status: 503 })
      .mockImplementation(() => outcome === "account changed" ? heldRead : Promise.resolve({ request: observed }));
    state.checkAgent = read;
    await mount();
    await findText(request.summary);
    await guard();
    await press("Allow once");
    await act(async () => { lose(uncertain); await reply.catch(() => {}); });
    await findText("Portal did not confirm this decision.");
    const allow = () => buttons("Allow once").at(-1) as HTMLButtonElement | undefined;
    expect(allow()?.disabled).toBe(true);
    await press("Allow once");
    expect(state.posts).toHaveLength(1);
    await vi.waitFor(() => expect((buttons("Check request status").at(-1) as HTMLButtonElement | undefined)?.disabled).toBe(false));
    await press("Check request status");
    await findText("Could not check this request.");
    expect(allow()?.disabled).toBe(true);
    await vi.waitFor(() => expect((buttons("Check request status").at(-1) as HTMLButtonElement | undefined)?.disabled).toBe(false));
    await press("Check request status");
    if (outcome === "account changed") {
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      await act(() => render(h(Harness, { active: true, account: "replacement" }), root));
      await findText(request.summary);
      await act(async () => { finishRead({ request: observed }); await heldRead; await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(root.textContent).not.toContain("Portal recorded:");
      await guard();
      expect(allow()?.disabled).toBe(false);
    } else if (recorded) {
      const words = outcome === "recorded for task" ? "Allowed for this task" : outcome === "recorded denial" ? "Not allowed" : outcome === "expired" ? "Expired" : "Allowed once";
      await findText(outcome === "expired" ? `Portal recorded: ${words}.` : `Portal recorded: ${words}. Reviewer: Casey Reviewer.`);
      expect(root.textContent).not.toContain("Decided by you");
      expect(root.textContent).not.toContain("other-reviewer");
      if (outcome === "expired") expect(root.textContent).not.toContain("Reviewer:");
      expect(allow()?.disabled).toBe(true);
    } else if (outcome === "still pending") {
      await findText("The same request is still pending.");
      expect(allow()?.disabled).toBe(false);
    } else {
      await findText("Could not verify the original request.");
      expect(allow()?.disabled).toBe(true);
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(state.posts).toEqual([{ path: "/agent-requests/uncertain/decide", body: { decision: "allow" } }]);
    if (outcome === "still pending") {
      state.heldAgentDecision = undefined;
      await press("Allow once");
      await vi.waitFor(() => expect(state.posts).toHaveLength(2));
      expect(state.posts[1]).toEqual({ path: "/agent-requests/uncertain/decide", body: { decision: "allow" } });
    }
  });

  it("does not surface a late Agent decision after leaving Approvals", async () => {
    state.listings = []; state.devices = [];
    state.agent = [{ id: "late", userId: "u_p", user: { id: "u_p", name: "Aster Receipt" }, summary: "Apply approved fixture edit",
      risk: "low", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 }];
    let finish!: (value: object) => void;
    const held = new Promise<object>(resolve => { finish = resolve; });
    state.heldAgentDecision = held;
    const show = (active: boolean) => act(() => render(h(Harness, { active }), root));
    try {
      await show(true);
      await findText("Apply approved fixture edit");
      await guard();
      await press("Allow once");
      expect(state.posts).toEqual([{ path: "/agent-requests/late/decide", body: { decision: "allow" } }]);
      await show(false);
      await act(async () => { finish({}); await held; await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(root.textContent).not.toContain("Allowed once for Aster Receipt");
      expect(state.posts).toHaveLength(1);
    } finally { finish({}); }
  });

  it("puts the longest waiting first and says how long each has waited, and which one runs out soon", async () => {
    state.listings = []; state.devices = [];
    const row = (id: string, minutes: number, left: number) => ({ id, userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: `Ask ${id}`, risk: "low", status: "pending", createdAt: Date.now() - minutes * 60_000 - 5_000, expiresAt: Date.now() + left * 60_000 });
    state.agent = [row("new", 3, 2), row("old", 3 * 24 * 60, 9000), row("mid", 300, 600)];
    mount();
    await findText("Ask old");
    const rows = [...root.querySelectorAll('[aria-label="Requests"] [role="listitem"]')].map((r) => r.textContent ?? "");
    expect(rows.map((r) => /Ask (\w+?)Ada/.exec(r)?.[1])).toEqual(["old", "mid", "new"]);
    // Each row is a button inside its list item, so it is said to be a button.
    expect(root.querySelectorAll('[aria-label="Requests"] > [role="listitem"] > button:not([role])')).toHaveLength(3);
    expect(rows[0]).toContain("Waiting 3 days");
    expect(rows[1]).toContain("Waiting 5 hours");
    expect(rows[2]).toContain("Waiting 3 minutes");
    expect(rows[2]).toContain("1 min left");
    expect(rows[0]).not.toContain("left");
  });

  it("finds a decision by what was asked, who asked or what was decided", async () => {
    state.listings = []; state.devices = [];
    const done = (id: string, name: string, summary: string, over: object) => ({ id, userId: id, user: { id, name }, summary, risk: "low", createdAt: Date.now() - 60_000, decidedAt: Date.now(), expiresAt: Date.now() + 3_600_000, ...over });
    state.agent = [done("a", "Ada", "Edit the plan", { status: "allowed", allowedFor: "task" }), done("b", "Ben", "Send the bill", { status: "denied", note: "Use the newsletter" })];
    mount();
    await vi.waitFor(() => expect([...root.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Agent requests"))).toBe(true));
    act(() => [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Agent requests"))?.click());
    press("Decided");
    await findText("Edit the plan");
    const rows = () => [...root.querySelectorAll('[aria-label="Requests"] [role="listitem"]')].map((r) => r.textContent ?? "");
    const type = async (value: string) => {
      const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Find a decision"]'), "find box");
      await act(async () => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    expect(rows()).toHaveLength(2);
    await type("ben newsletter");
    expect(rows()).toHaveLength(1);
    expect(root.textContent).toContain("1 of 2 decisions");
    // The panel beside the list is about the one that was found.
    expect(root.querySelector(".adm-queue-main h2")?.textContent).toContain("Send the bill");
    await type("allowed for this task");
    expect(rows()[0]).toContain("Edit the plan");
    await type("nothing like it");
    expect(root.textContent).toContain("No decisions match");
    press("Show all decisions");
    expect(rows()).toHaveLength(2);
  });

  it("says a decided request was allowed for the task", async () => {
    state.listings = []; state.devices = [];
    state.agent = [
      { id: "ar5", userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: "Send email", risk: "low", status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 },
      { id: "ar4", userId: "u_p", user: { id: "u_p", name: "Ada" }, summary: "Edit the plan", risk: "low", status: "allowed", allowedFor: "task", decidedAt: Date.now(), createdAt: Date.now() - 60_000, expiresAt: Date.now() + 3_600_000 },
    ];
    mount();
    await findText("Send email");
    press("Decided");
    await findText("Allowed for this task. Decided");
  });

  it("shows project access requests the manager can decide, with a count", async () => {
    state.listings = []; state.devices = []; state.agent = [];
    state.project = [{ id: "par1", projectId: "p1", projectName: "Mini 1.4", requester: { userId: "u_d", name: "Dana" }, createdAt: Date.now() }];
    mount();
    await findText("1 waiting.");
    await findText("Dana wants back into Mini 1.4");
  });

  it.each(["failed", "malformed"] as const)("does not show a false empty Project Access queue for a %s read", async outcome => {
    state.listings = []; state.devices = []; state.agent = [];
    state.readProject = outcome === "failed" ? () => { throw { status: 503, message: "Unavailable" }; } : () => ({ toDecide: null });
    mount();
    // Nothing else waits, so the page opens on what could not be checked and Retry is in sight.
    await findText("Couldn’t check project access requests.");
    expect(root.textContent).not.toContain("Nothing waiting");
    const before = state.projectReads;
    expect(state.posts).toEqual([]);

    let complete!: (value: unknown) => void;
    state.readProject = () => new Promise(resolve => { complete = resolve; });
    const retry = buttons("Retry project access")[0];
    try {
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(complete).toBeDefined());
      await findText("Checking project access requests…");
      expect(root.textContent).not.toContain("Nothing waiting");
      expect(state.projectReads).toBe(before + 1);
    } finally { if (complete) await act(async () => complete({ toDecide: [] })); }
    await findText("Nothing waiting");
    expect(root.textContent).not.toContain("Couldn’t check project access requests.");
    expect(state.posts).toEqual([]);
  });

  it("shows the kinds plainly, and only while there is more than one to choose from", async () => {
    const kinds = () => root.querySelector('[aria-label="Kind of request"]');
    state.listings = []; state.devices = [];
    mount();
    await findText("Send email");
    await findText("1 waiting.");
    expect(kinds()).toBeNull();
    expect(buttons("Decided")).toHaveLength(1);
    act(() => render(null, root));
    clearPortalGetCache();
    state.listings = [listing("l1", "Focus timer")];
    mount();
    await findText("Focus timer 0.1.0");
    await findText("1 listing of 2 waiting.");
    expect(kinds()?.closest("[hidden]")).toBeNull();
    expect(kinds()?.textContent).toContain("Agent requests");
    expect(buttons("Filters")).toHaveLength(0);
  });

  it("still counts the other kinds when the listings source fails", async () => {
    state.failListings = true;
    mount();
    await findText("2 waiting.");
  });
});

describe("queue helpers", () => {
  const c = { listings: 2, agent: 1, devices: 1, joint: 0, project: 0 };
  it("totals and words the waiting count", () => {
    expect(totalWaiting(c)).toBe(4);
    expect(waitingLine(c)).toBe("4 waiting.");
    // Which of them the list shows, while there are others.
    expect(waitingLine(c, "known", "devices")).toBe("1 device of 4 waiting.");
    expect(waitingLine(c, "known", "joint")).toBe("4 waiting.");
    expect(waitingLine({ ...c, listings: 0, devices: 0 }, "known", "agent")).toBe("1 waiting.");
    const none = { listings: 0, agent: 0, devices: 0, joint: 0, project: 0 };
    expect(waitingLine(none)).toBe("Nothing waiting.");
    // Who asks to join a workspace waits too, beside the queue.
    expect(waitingLine(none, "known", undefined, 1)).toBe("1 waiting.");
    expect(waitingLine(c, "known", "devices", 1)).toBe("1 device of 5 waiting.");
    // Nothing is not said before it is known.
    expect(waitingLine(none, "checking")).toBe("Checking what is waiting…");
    expect(waitingLine(c, "checking")).toBe("4 waiting.");
    expect(waitingLine(none, "failed")).toBe("Requests to rejoin a project could not be checked.");
    expect(waitingLine(c, "failed")).toBe("4 waiting. Requests to rejoin a project could not be checked.");
  });
  it("opens a deep-linked agent request first, else the first kind with something waiting", () => {
    expect(defaultKind(c, true)).toBe("agent");
    expect(defaultKind({ ...c, listings: 0, agent: 0 }, false)).toBe("devices");
    expect(defaultKind({ listings: 0, agent: 0, devices: 0, joint: 0, project: 0 }, false)).toBe("listings");
  });
  it("requires a reason only when sending back", () => {
    expect(reasonError("sendBack", "  ")).toMatch(/Say why/);
    expect(reasonError("sendBack", "fix it")).toBeNull();
    expect(reasonError("approve", "")).toBeNull();
  });
  it("only counts pending devices for managers, and only joint runs waiting on this sponsor", () => {
    const ds = [{ status: "pending" }, { status: "approved" }] as Device[];
    expect(pendingDevices(ds, true)).toHaveLength(1);
    expect(pendingDevices(ds, false)).toHaveLength(0);
    const runs = [
      { state: "proposed", roles: { sponsor: true, requester: false } },
      { state: "proposed", roles: { sponsor: false, requester: true } },
      { state: "approved", roles: { sponsor: true, requester: false } },
    ] as unknown as JointRun[];
    expect(jointToDecide(runs)).toHaveLength(1);
  });
  it("titles a listing like the vision row", () => {
    expect(listingTitle({ name: "Focus timer", packageId: "p", version: "0.1.0" })).toBe("Focus timer 0.1.0");
    expect(listingSub({ requestedBy: "u", requestedByName: "Tomasz Wren", scopeName: "Platform" }, () => "?")).toBe("Tomasz Wren · Platform");
    // The portal names a deleted account "Unknown"; an older one sends no name at all.
    expect(listingSub({ requestedBy: "u", requestedByName: "Unknown", scopeName: "Platform" }, () => "?")).toBe("A former member · Platform");
    expect(listingSub({ requestedBy: "u", requestedByName: "" }, () => "Priya Nair")).toBe("Priya Nair");
  });
});
