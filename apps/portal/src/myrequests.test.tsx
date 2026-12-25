// @vitest-environment happy-dom
// PTL-18: one list of what I asked (workspace access, listings, devices), a detail per request, and Withdraw where the portal allows it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyRequests } from "./sections/MyRequests";
import { ConfirmHost, ToastHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";
import { eitherOf, followUpNames, fromAccess, fromDevices, fromListings, listingState, newestFirst, normDevices } from "./myRequests";
import type { AgentRequest, Listing } from "./types";
import { clearPortalGetCache, setAccount } from "./portal";

const DAY = 86_400_000;
const state = vi.hoisted(() => ({ mine: [] as any[], workspaces: [] as { id: string; name: string; role?: string }[], recentWithdrawals: [] as unknown[], devices: [] as unknown[], listings: [] as unknown[], agent: [] as AgentRequest[], failAgent: false, posts: [] as string[], postedAccounts: [] as string[], reads: 0, failAccess: false, exactReads: [] as string[], exactReply: "legacy" as "legacy" | "approved" | "denied" | "withdrawn" | "absent" | "mismatch", loseWithdrawal: false, holdWithdrawal: null as Promise<void> | null }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  hostStatus: async () => ({ portals: [] }),
  mini: {
    on: () => () => {}, visible: true, ui: { island: () => {} },
    onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; }, activeInterval: () => () => {},
    portal: {
      async request(account: string, method: string, path: string) {
        if (path === "/me") return { user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: state.workspaces }] };
        if (path === "/orgs/acme/workspace-access") { state.reads++; if (state.failAccess) throw { status: 503, message: "Fixture access unavailable" }; return { available: [{ workspaceId: "ws_p", name: "Platform", approvers: ["Priya Nair"] }], mine: state.mine, toDecide: [], recentWithdrawals: state.recentWithdrawals }; }
        if (method === "GET" && path === "/workspaces/ws_p/access-requests/war_1") {
          state.exactReads.push(path);
          if (state.exactReply === "legacy") throw { status: 404, message: "No such endpoint." };
          if (state.exactReply === "absent") throw { status: 404, message: "Access request not found." };
          return { request: { id: "war_1", workspaceId: state.exactReply === "mismatch" ? "ws_q" : "ws_p", status: state.exactReply === "withdrawn" || state.exactReply === "denied" ? state.exactReply : "approved" } };
        }
        if (path === "/me/devices") return { devices: state.devices };
        if (method === "POST") { state.posts.push(path); state.postedAccounts.push(account); await state.holdWithdrawal; if (state.loseWithdrawal) throw { status: 503, message: "fixture lost reply" }; state.mine = state.mine.filter((r) => !path.includes(r.id)); return { withdrawn: true }; }
        return {};
      },
    },
  },
}));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), orgListings: async () => state.listings, agentRequests: async () => { if (state.failAgent) throw Error("Fixture Agent requests unavailable"); return state.agent; } }));

const listing = (o: Partial<Listing>): Listing => ({ id: "l1", packageId: "p1", name: "Ledger", version: "1.0.0", scopeKind: "org", scopeId: "acme", status: "pending", requestedBy: "me", requestedAt: Date.now() - DAY, ...o } as Listing);

describe("building the rows", () => {
  it("names who may decide a pending access request, never who decided it", () => {
    const rows = fromAccess([
      { id: "a1", workspaceId: "ws_p", workspaceName: "Platform", status: "pending", createdAt: 5 },
      { id: "a2", workspaceId: "ws_q", workspaceName: "Quality", status: "denied", createdAt: 4 },
    ], (id) => (id === "ws_p" ? ["Priya Nair", "Marcus Lee"] : ["Aiko Tanaka"]));
    expect(rows[0]).toMatchObject({ title: "Access to Platform", state: "pending", decider: "Priya Nair or Marcus Lee", note: "No reason needed", withdraw: { kind: "workspace", id: "a1" } });
    expect(rows[1]).toMatchObject({ state: "denied", decider: "", withdraw: undefined });
    expect(rows[0]?.deciders).toEqual(["Priya Nair", "Marcus Lee"]);
    expect(rows[1]?.deciders).toEqual([]);
  });
  it("offers a follow-up message only to the named deciders of a request that still waits (PTL-18)", () => {
    expect(followUpNames({ state: "pending", deciders: ["Priya Nair", " Priya Nair ", "", "Marcus Lee", "Aiko Tanaka", "Dana Ruiz"] })).toEqual(["Priya Nair", "Marcus Lee", "Aiko Tanaka"]);
    expect(followUpNames({ state: "approved", deciders: ["Priya Nair"] })).toEqual([]);
    expect(followUpNames({ state: "pending", deciders: [] })).toEqual([]);
  });
  it("never says who blocked a version, nor any note on it", () => {
    expect(listingState("approved", true)).toBe("blocked");
    const [r] = fromListings([listing({ status: "approved", versionBlockedAt: 9, decidedByName: "Priya Nair", note: "fine" } as Partial<Listing>)], (l) => l.name ?? "");
    expect(r).toMatchObject({ state: "blocked", decider: "", note: "" });
    const [ok] = fromListings([listing({ status: "approved", decidedByName: "Priya Nair" } as Partial<Listing>)], (l) => l.name ?? "");
    expect(ok).toMatchObject({ state: "approved", decider: "Priya Nair", withdraw: undefined });
    expect(fromListings([listing({ status: "rejected" })], () => "x")[0].state).toBe("denied");
  });
  it("shows devices without a decider and orders newest first", () => {
    const d = fromDevices(normDevices({ devices: [{ id: "d1", name: "New laptop", status: "approved", createdAt: 3 }, { name: "no id" }] }));
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ kind: "device", title: "New laptop", state: "approved", decider: "" });
    expect(d[0].withdraw).toBeUndefined();
    expect(newestFirst([{ askedAt: 1 }, { askedAt: 3 }] as never).map((r: any) => r.askedAt)).toEqual([3, 1]);
    expect(eitherOf([])).toBe("");
    expect(eitherOf(["A", "B", "C"])).toBe("A, B or C");
  });
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const press = (label: string) => act(() => { [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.includes(label)).at(-1)?.click(); });
const navs = vi.hoisted(() => [] as unknown[]);
function Harness() {
  const { boot } = useBoot("acct", "acme", { section: "requests", params: {} }, (n: unknown) => { navs.push(n); });
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, h(MyRequests, {}), h(ConfirmHost, {}), h(ToastHost, {}));
}
beforeEach(() => {
  state.mine = [{ id: "war_1", workspaceId: "ws_p", workspaceName: "Platform", status: "pending", createdAt: Date.now() - 2 * DAY }];
  state.recentWithdrawals = [];
  state.workspaces = [];
  state.devices = [{ id: "d1", name: "New laptop", status: "approved", createdAt: Date.now() - 3 * DAY }];
  state.listings = [listing({})];
  state.agent = [];
  state.failAgent = false;
  state.posts.length = 0;
  state.postedAccounts.length = 0;
  state.reads = 0;
  state.failAccess = false;
  state.exactReads.length = 0;
  state.exactReply = "legacy";
  state.loseWithdrawal = false;
  state.holdWithdrawal = null;
  document.body.append(root);
});
afterEach(() => { press("Cancel"); press("Dismiss"); act(() => render(null, root)); root.remove(); });

it("withdraws a submission in the reviewed account, not the ambient Portal account", async () => {
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("My submissions");
  await findText("Ledger");
  press("Withdraw");
  await findText("Withdraw Ledger?");
  setAccount("another-account");
  press("Withdraw");
  await vi.waitFor(() => expect(state.posts).toEqual(["/listings/l1/withdraw"]));
  expect(state.postedAccounts).toEqual(["acct"]);
});

it("dismisses a listing withdrawal review when My submissions is left", async () => {
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("My submissions");
  await findText("Ledger");
  press("Withdraw");
  await findText("Withdraw Ledger?");
  const old = [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === "Withdraw").at(-1);
  press("All requests");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Withdraw Ledger?"));
  await act(async () => { old?.click(); });
  expect(state.posts).toEqual([]);
});

describe("All requests", () => {
  it.each(["confirmed own", "other requester", "unavailable"] as const)("states which requests its empty list covers (%s)", async mode => {
    state.mine = [];
    state.devices = [];
    state.listings = [];
    state.agent = [{ id: "fixture-agent", userId: mode === "other requester" ? "other" : "me",
      summary: "Approve reading the team brief", detail: null, risk: "low", status: "pending", createdAt: 1, expiresAt: 2 }];
    state.failAgent = mode === "unavailable";
    act(() => render(h(Harness, {}), root));
    await findText("No workspace, app or device requests");
    const hint = "What your agent asked for is under Asked by my agent.";
    if (mode === "confirmed own") {
      await findText("1 waiting on an admin");
      await findText(hint);
    } else {
      expect(root.textContent).not.toContain("waiting on an admin");
      expect(root.textContent).not.toContain(hint);
    }
    expect(root.textContent).not.toContain("Approve reading the team brief");
    const reads = state.reads;
    press("Asked by my agent");
    if (mode === "confirmed own") await findText("Approve reading the team brief");
    else await findText(mode === "unavailable" ? "Fixture Agent requests unavailable" : "Your agent has asked for nothing");
    expect(state.reads).toBe(reads);
    expect(state.posts).toEqual([]);
  });

  it.each(["current", "unlisted", "unknown role", "ambiguous", "pending"] as const)("only opens an approved workspace in the current roster (%s)", async (scope) => {
    clearPortalGetCache("acct");
    navs.length = 0;
    state.listings = [];
    state.mine = [{ ...state.mine[0], status: scope === "pending" ? "pending" : "approved" }];
    state.workspaces = [
      { id: "ws_q", name: "Platform", role: "member" },
      ...(scope !== "unlisted" ? [{ id: "acct/ws_p", name: "Platform", role: scope === "unknown role" ? undefined : "member" }] : []),
      ...(scope === "ambiguous" ? [{ id: "ws_p", name: "Platform", role: "member" }] : []),
    ];
    act(() => render(h(Harness, {}), root));
    await findText("Access to Platform");
    press("Access to Platform");
    await findText("No reason needed");
    const reads = state.reads;
    if (scope === "current") {
      await findText("Open workspace");
      press("Open workspace");
    } else expect(root.textContent).not.toContain("Open workspace");
    expect(navs).toEqual(scope === "current" ? [{ section: "workspaces", params: { workspace: "ws_p" } }] : []);
    expect(state.reads).toBe(reads);
    expect(state.posts).toEqual([]);
  });

  it("does not call unreadable requests empty and retries without sending anything", async () => {
    state.mine = [];
    state.devices = [];
    state.listings = [];
    state.failAccess = true;
    act(() => render(h(Harness, {}), root));
    await findText("Retry request lists");
    expect(root.textContent).toContain("workspace access requests");
    expect(root.textContent).not.toContain("No workspace, app or device requests");
    const reads = state.reads;
    state.failAccess = false;
    press("Retry request lists");
    await findText("No workspace, app or device requests");
    expect(state.reads).toBe(reads + 1);
    expect(state.posts).toEqual([]);
  });

  it("labels a known waiting subtotal when access requests are unavailable", async () => {
    state.failAccess = true;
    act(() => render(h(Harness, {}), root));
    await findText("Retry request lists");
    expect(root.textContent).toContain("At least 1 waiting on an admin");
    expect(root.textContent).toContain("Ledger");
    state.failAccess = false;
    press("Retry request lists");
    await findText("2 waiting on an admin");
    expect(root.textContent).not.toContain("At least");
    expect(state.posts).toEqual([]);
  });

  it("follows up by opening a message to a named decider, and never says anyone was nudged", async () => {
    navs.length = 0;
    act(() => render(h(Harness, {}), root));
    await findText("Access to Platform");
    press("Access to Platform");
    await findText("Message Priya Nair");
    press("Message Priya Nair");
    expect(navs.at(-1)).toEqual({ section: "messages", params: { to: "Priya Nair" } });
    expect(root.textContent).not.toContain("nudged");
    expect(state.posts).toEqual([]);
  });
  it("mixes workspace access, listings and devices in one list", async () => {
    act(() => render(h(Harness, {}), root));
    await findText("Access to Platform");
    expect(root.textContent).toContain("Ledger listing");
    expect(root.textContent).toContain("New laptop");
    expect(root.textContent).toContain("Workspace ·");
    expect(root.textContent).toContain("Device ·");
  });
  it("opens a detail with who may decide, and withdraws the request after a confirmation", async () => {
    act(() => render(h(Harness, {}), root));
    await findText("Access to Platform");
    press("Access to Platform");
    await findText("Priya Nair");
    expect(root.textContent).toContain("No reason needed");
    expect(root.textContent).toContain("does not send reminders");
    press("Withdraw");
    await findText("It leaves the queue");
    press("Withdraw");
    await vi.waitFor(() => expect(state.posts).toEqual(["/workspaces/ws_p/access-requests/war_1/withdraw"]));
    await vi.waitFor(() => expect(root.textContent).not.toContain("Access to Platform"));
  });
  it("offers no Withdraw on a device", async () => {
    act(() => render(h(Harness, {}), root));
    await findText("New laptop");
    press("New laptop");
    await findText("Asked");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Withdraw")).toBe(false);
  });
});

it("dismisses a withdrawal confirmation when the workspace request is decided by a teammate", async () => {
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  const oldConfirm = [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent === "Withdraw").at(-1)!;
  state.mine = [{ ...state.mine[0], status: "approved" }];
  act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
  await findText("Approved");
  await vi.waitFor(() => expect(root.textContent).not.toContain("It leaves the queue"));
  act(() => oldConfirm.click());
  expect(state.posts).toHaveLength(0);
  expect(root.querySelector('[aria-label="My requests"]')?.textContent).toContain("Access to Platform");
});

it.each(["approved", "absent"] as const)("checks the exact workspace request read-only after a lost reply (%s)", async (outcome) => {
  state.loseWithdrawal = true;
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  press("Withdraw");
  await findText("Portal did not confirm the withdrawal.");
  const from = state.reads;
  expect(state.posts).toEqual(["/workspaces/ws_p/access-requests/war_1/withdraw"]);
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Withdraw")).toBe(false);
  const sameName = { ...state.mine[0], id: "different-request", status: "approved" };
  state.mine = outcome === "approved" ? [{ ...state.mine[0], status: "approved" }, sameName] : [sameName];
  press("Check request status");
  await findText(outcome === "approved" ? "This workspace request was approved." : "Portal did not return this request. Withdrawal is still unconfirmed.");
  expect(state.reads).toBe(from + 1);
  expect(state.exactReads).toEqual(["/workspaces/ws_p/access-requests/war_1"]);
  expect(state.posts).toHaveLength(1);
  expect(root.textContent).not.toContain("Request withdrawn");
});

it("keeps only the original withdrawal on hold when reopening details", async () => {
  state.loseWithdrawal = true;
  state.mine.push({ ...state.mine[0], id: "war_2", workspaceId: "ws_q", workspaceName: "Quality" });
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  press("Withdraw");
  await findText("Portal did not confirm the withdrawal.");
  press("Access to Quality");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Portal did not confirm the withdrawal."));
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Withdraw")).toBe(true);
  press("Access to Platform");
  await findText("Check request status");
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Withdraw")).toBe(false);
  expect(state.posts).toEqual(["/workspaces/ws_p/access-requests/war_1/withdraw"]);
});

it("does not offer a second withdrawal while its first reply is pending or after late success", async () => {
  let release!: () => void;
  state.holdWithdrawal = new Promise<void>(resolve => { release = resolve; });
  state.mine.push({ ...state.mine[0], id: "war_2", workspaceId: "ws_q", workspaceName: "Quality" });
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  press("Withdraw");
  await findText("Waiting for Portal to confirm");
  press("Access to Quality");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Waiting for Portal to confirm"));
  await act(async () => { release(); await state.holdWithdrawal; });
  press("Access to Platform");
  await findText("Portal confirmed this request was withdrawn.");
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Withdraw")).toBe(false);
  expect(state.posts).toEqual(["/workspaces/ws_p/access-requests/war_1/withdraw"]);
});

it.each(["approved", "denied", "withdrawn", "absent", "mismatch"] as const)("uses the exact current Portal status without falling back to the list (%s)", async outcome => {
  state.loseWithdrawal = true;
  state.exactReply = outcome;
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  press("Withdraw");
  await findText("Portal did not confirm the withdrawal.");
  const from = state.reads;
  const id = state.mine[0].id;
  state.mine = [{ ...state.mine[0], id: `newer-than-${id}`, status: "denied" }];
  press("Check request status");
  await findText(outcome === "approved" ? "This workspace request was approved." :
    outcome === "denied" ? "This workspace request was denied." :
    outcome === "withdrawn" ? "Portal confirmed this request was withdrawn." :
    outcome === "absent" ? "Portal did not return this request. Withdrawal is still unconfirmed." :
      "Could not check this request. Withdrawal is still unconfirmed.");
  expect(state.exactReads).toEqual(["/workspaces/ws_p/access-requests/war_1"]);
  const listRow = [...root.querySelectorAll('[aria-label="My requests"] li')].find(row => row.textContent?.includes("Access to Platform"));
  if (outcome === "withdrawn" || outcome === "approved" || outcome === "denied") {
    expect(listRow?.textContent).toContain({ withdrawn: "Withdrawn", approved: "Approved", denied: "Denied" }[outcome]);
    expect(root.textContent).toContain("1 waiting on an admin");
    expect([...root.querySelectorAll("button")].some(b => ["Withdraw", "Check request status"].includes(b.textContent ?? ""))).toBe(false);
  } else {
    expect(listRow?.textContent).toContain("Pending");
    expect(root.textContent).toContain("2 waiting on an admin");
  }
  expect(state.reads).toBe(from);
  expect(state.posts).toEqual(["/workspaces/ws_p/access-requests/war_1/withdraw"]);
});

it("shows recent confirmed withdrawals on a fresh open without changing another pending request", async () => {
  state.recentWithdrawals = [{ ...state.mine[0], id: "old-request", status: "withdrawn", createdAt: Date.now() - 3 * DAY }];
  act(() => render(h(Harness, {}), root));
  await findText("Withdrawn");
  const list = root.querySelector('[aria-label="My requests"]')!;
  const sameName = [...list.querySelectorAll("li")].filter(row => row.textContent?.includes("Access to Platform"));
  expect(sameName).toHaveLength(2);
  expect(sameName[0].textContent).toContain("Pending");
  expect(sameName[1].textContent).toContain("Withdrawn");
  const retired = [...sameName[1].querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Access to Platform"))!;
  act(() => retired.click());
  await findText("Asked");
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Withdraw")).toBe(false);
  expect(state.exactReads).toHaveLength(0);
  expect(state.posts).toHaveLength(0);
});

it("ignores a retained status-check action once the request is confirmed", async () => {
  state.loseWithdrawal = true;
  state.exactReply = "approved";
  act(() => render(h(Harness, {}), root));
  await findText("Access to Platform");
  press("Access to Platform");
  await findText("Priya Nair");
  press("Withdraw");
  await findText("It leaves the queue");
  press("Withdraw");
  await findText("Portal did not confirm the withdrawal.");
  const old = [...root.querySelectorAll("button")].find(b => b.textContent === "Check request status");
  if (!old) throw new Error("Missing request status button");
  await act(async () => {
    old.click();
    // Drain the request/reply microtasks while Preact is still batching this turn.
    for (let i = 0; i < 12; i++) await Promise.resolve();
    state.exactReply = "absent";
    old.dispatchEvent(new Event("click", { bubbles: true }));
  });
  await findText("This workspace request was approved.");
  expect(state.exactReads).toEqual(["/workspaces/ws_p/access-requests/war_1"]);
});
