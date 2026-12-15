// @vitest-environment happy-dom
// PTL-37: the Approvals queue counts every kind the approver can decide, and sending back needs a reason.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPortalGetCache } from "./portal";
import { Approvals } from "./sections/Approvals";
import { ConfirmHost, ToastHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";
import { defaultKind, jointToDecide, listingSub, listingTitle, pendingDevices, reasonError, totalWaiting, waitingLine } from "./approvalsQueue";
import type { Device } from "./types";
import type { JointRun } from "./jointRun";

const state = vi.hoisted(() => ({
  listings: [] as unknown[], devices: [] as unknown[], agent: [] as unknown[], project: [] as unknown[],
  posts: [] as { path: string; body: unknown }[], failListings: false, versions: [] as unknown[],
  heldAgentDecision: undefined as Promise<object> | undefined,
  checkAgent: undefined as (() => Promise<object>) | undefined,
  readProject: undefined as (() => unknown) | undefined,
  projectReads: 0,
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const host = {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      on: () => () => {},
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {} },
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
    return host.mini.portal.request(decodeURIComponent(account), method, "/" + route.join("/"), body);
  } } };
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const buttons = (label: string) => [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.trim() === label);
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
  state.project = [];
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
    await findText("4 waiting.");
    for (const t of ["Listings2", "Agent requests1", "Devices1", "Runs with partners0"]) expect(root.textContent?.replace(/\s+/g, "")).toContain(t.replace(/\s+/g, ""));
    await findText("Focus timer 0.1.0");
    expect(root.textContent).toContain("Tomasz Wren · Platform");
    expect(root.textContent).toContain("api.example.com");
  });

  it("will not send a listing back without a reason, and sends the reason when given", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    press("Send back");
    await findText("Say why, so they know what to change.");
    expect(state.posts).toHaveLength(0);
    const input = root.querySelector<HTMLInputElement>('input[placeholder="Required when sending back"]')!;
    act(() => { input.value = "Needs a privacy note"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    press("Send back");
    await vi.waitFor(() => expect(state.posts).toHaveLength(1));
    expect(state.posts[0]).toEqual({ path: "/listings/l1/decide", body: { decision: "reject", note: "Needs a privacy note" } });
  });

  it("approves a listing without a reason", async () => {
    mount();
    await findText("Focus timer 0.1.0");
    press("Approve");
    await vi.waitFor(() => expect(state.posts).toEqual([{ path: "/listings/l1/decide", body: { decision: "approve" } }]));
  });

  it("never applies the previous catalog decision after selecting another listing before repaint", async () => {
    mount();
    await findText("Focus timer 0.1.0");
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

  it.each(["still in flight", "already returned"] as const)("P3822 checks a reopened approval without reusing the earlier pending read: %s", async earlier => {
    state.listings = []; state.devices = [];
    const request = { id: "uncertain", orgId: "acme", userId: "u_p", summary: "Exact earlier approval", risk: "low",
      status: "pending", createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 };
    const sibling = { ...request, id: "sibling", summary: "Another approval", expiresAt: request.expiresAt + 1 };
    state.agent = [request, sibling];
    let lose!: (error: unknown) => void;
    const lost = new Promise<never>((_, fail) => { lose = fail; });
    state.heldAgentDecision = lost;
    let finishOlder!: (response: object) => void, finishFresh!: (response: object) => void;
    const older = new Promise<object>(resolve => { finishOlder = resolve; });
    const fresh = new Promise<object>(resolve => { finishFresh = resolve; });
    const read = vi.fn().mockReturnValueOnce(older).mockReturnValueOnce(fresh);
    state.checkAgent = read;
    const pick = (title: string) => act(() => [...root.querySelectorAll<HTMLButtonElement>('button[role="listitem"]')]
      .find(row => row.textContent?.includes(title))!.click());
    const checkTwice = () => act(() => {
      const check = buttons("Check request status").at(-1) as HTMLButtonElement | undefined;
      expect(check?.disabled).toBe(false);
      check!.click();
      check!.click();
    });
    const allow = () => buttons("Allow once").at(-1) as HTMLButtonElement | undefined;
    const replyOlder = () => act(async () => {
      finishOlder({ request });
      await older;
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    try {
      await mount();
      await findText(request.summary);
      await press("Allow once");
      await act(async () => { lose({ status: 503, message: "Fixture decision reply lost" }); await lost.catch(() => {}); });
      await findText("Portal did not confirm this decision.");
      await vi.waitFor(() => expect((buttons("Check request status").at(-1) as HTMLButtonElement | undefined)?.disabled).toBe(false));
      await checkTwice();
      expect(read).toHaveBeenCalledTimes(1);

      await pick(sibling.summary);
      expect(buttons("Check request status")).toHaveLength(0);
      if (earlier === "already returned") await replyOlder();
      await pick(request.summary);
      expect(allow()?.disabled).toBe(true);
      await checkTwice();
      expect(read, "Reopening and checking deliberately must read Portal again").toHaveBeenCalledTimes(2);
      expect(allow()?.disabled).toBe(true);

      await act(async () => { finishFresh({ request: { ...request, status: "denied", decidedBy: "other-reviewer" } }); await fresh; });
      await findText("Portal recorded: Not allowed. Reviewer: Casey Reviewer.");
      await replyOlder();
      expect(root.textContent).toContain("Portal recorded: Not allowed. Reviewer: Casey Reviewer.");
      expect(root.textContent).not.toContain("The same request is still pending.");
      expect(allow()?.disabled).toBe(true);
      expect(read).toHaveBeenCalledTimes(2);
      expect(state.posts).toEqual([{ path: "/agent-requests/uncertain/decide", body: { decision: "allow" } }]);
    } finally {
      lose({ status: 503, message: "Fixture decision reply lost" });
      finishOlder({ request });
      finishFresh({ request });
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
      await press("Allow once");
      expect(state.posts).toEqual([{ path: "/agent-requests/late/decide", body: { decision: "allow" } }]);
      await show(false);
      await act(async () => { finish({}); await held; await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(root.textContent).not.toContain("Allowed once for Aster Receipt");
      expect(state.posts).toHaveLength(1);
    } finally { finish({}); }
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
    await vi.waitFor(() => expect(buttons("Project access")).toHaveLength(1));
    await press("Project access");
    await findText("Couldn’t check project access requests.");
    expect(root.textContent).not.toContain("Nothing waiting");
    expect(state.projectReads).toBe(1);
    expect(state.posts).toEqual([]);

    let complete!: (value: unknown) => void;
    state.readProject = () => new Promise(resolve => { complete = resolve; });
    const retry = buttons("Retry project access")[0]!;
    try {
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(complete).toBeDefined());
      await findText("Checking project access requests…");
      expect(root.textContent).not.toContain("Nothing waiting");
      expect(state.projectReads).toBe(2);
    } finally { if (complete) await act(async () => complete({ toDecide: [] })); }
    await findText("Nothing waiting");
    expect(root.textContent).not.toContain("Couldn’t check project access requests.");
    expect(state.posts).toEqual([]);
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
    expect(waitingLine({ listings: 0, agent: 0, devices: 0, joint: 0, project: 0 })).toBe("Nothing waiting.");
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
  });
});
