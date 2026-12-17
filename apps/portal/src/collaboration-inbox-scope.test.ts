// @vitest-environment happy-dom
import { request as http } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { CollaborationInbox } from "./sections/CollaborationInbox";
import { SessionProvider, type Session } from "./session";
import { clearPortalGetCache, setAccount } from "./portal";
import { publishLive } from "./live";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabDriver, fakeCollabHost, teamScope } from "../../../sdk/js/test/harness";

function need<T>(v: T | null | undefined, what: string): T {
	if (v == null) throw new Error(`missing ${what}`);
	return v;
}

const world = vi.hoisted(() => ({
  presence: undefined as undefined | { room: (name: string) => Promise<unknown>; onScope: (cb: () => void) => () => void },
  request: vi.fn(),
  fresh: vi.fn(),
  openBoard: vi.fn(),
  openView: vi.fn(),
  listeners: new Map<string, Set<(event: unknown) => void>>(),
}));
vi.mock("./host", async (original) => ({
  ...await original<typeof import("./host")>(),
  mini: { portal: { request: world.request }, ui: { openView: world.openView }, request: (method: string, path: string, body: unknown, init: RequestInit) => {
    world.fresh(method, path, body, init);
    const route = /^\/api\/v1\/portal\/([^/]+)(\/orgs\/[^/]+\/notifications\/[^/]+\/assigned-plan-[^/]+)$/.exec(path);
    if (!route || method !== "GET" || body !== undefined || init.cache !== "no-store") throw new Error("Unexpected exact notice request");
    return world.request(decodeURIComponent(need(route[1], "account")), method, need(route[2], "route"), body);
  } },
}));
vi.mock("@mini/sdk", async (original) => ({ ...await original<typeof import("@mini/sdk")>(), mini: {
  get collab() { return world.presence; },
  on(type: string, listener: (event: unknown) => void) {
    const handlers = world.listeners.get(type) ?? new Set();
    handlers.add(listener);
    world.listeners.set(type, handlers);
    return () => { handlers.delete(listener); };
  },
} }));
vi.mock("./sections/Projects", () => ({ openBoard: world.openBoard }));
vi.mock("./sections/BlockedEscalation", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return { BlockedEscalation: ({ onSummary }: { onSummary?: (s: { count: number; check: "settled" }) => void }) => {
    useLayoutEffect(() => { onSummary?.({ count: 0, check: "settled" }); }, [onSummary]);
    return null;
  } };
});

const row = (title: string): OrgNotification => ({
  id: `notice-${title}`, title, body: title, kind: "task", taskId: `task-${title}`, commentId: "comment",
  sender: "Fixture", workspaceId: "workspace", projectId: "project", createdAt: 123, readAt: null,
});
const deferred = () => {
  let resolve!: (v: { notifications: OrgNotification[] }) => void;
  const promise = new Promise<{ notifications: OrgNotification[] }>((ok) => { resolve = ok; });
  return { promise, finish: (title: string) => resolve({ notifications: [row(title)] }) };
};
let root: HTMLElement;
const go = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (account: string, org: string, ambient = account, viewer = account) => {
  await act(async () => {
    setAccount(ambient);
    const organization = { id: org, name: org, role: "member", workspaces: [] };
    const noop = async () => {};
    const session: Session = {
      account, org: organization, me: { user: { id: viewer, email: "fixture@example.test", name: "Fixture" }, orgs: [organization] },
      role: "member", isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "fixture.invalid", people: [],
      nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
      nav: { section: "home", params: {} }, go, switchOrg: () => {}, reloadMe: noop, reloadOrg: noop,
      reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0,
    };
    render(h(SessionProvider, { session, children: h(CollaborationInbox, {}) }), root);
  });
  await flush();
};

beforeEach(() => {
  clearPortalGetCache();
  world.request.mockReset();
  world.fresh.mockReset();
  world.openBoard.mockReset();
  world.openView.mockReset();
  go.mockClear();
  world.listeners.clear();
  world.presence = undefined;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); });

it.each(["open", "unavailable"])("retires closed Home presence while a replacement room is opening (%s)", async outcome => {
  // Use the real SDK lifecycle, with in-memory transports and no heartbeat or network.
  const oldScope = teamScope("member", { projectId: "research", self: false }), newScope = teamScope("member", { projectId: "systems", self: false });
  const oldHost = fakeCollabHost(oldScope), oldDriver = fakeCollabDriver();
  const newHost = fakeCollabHost(newScope), newDriver = fakeCollabDriver();
  const first = await createCollabRoom(oldHost.host, "portal", { driver: oldDriver.factory, presenceMs: 20_000 });
  const next = await createCollabRoom(newHost.host, "portal", { driver: newDriver.factory, presenceMs: 20_000 });
  oldDriver.push({ k: "presence", peer: { id: "asha", session: "asha-session", name: "Asha", role: "member", at: 1 } });
  newDriver.push({ k: "presence", peer: { id: "ben", session: "ben-session", name: "Ben", role: "member", at: 1 } });
  try {
    let currentScope: (() => void) | undefined;
    let finish!: (value: typeof next) => void;
    let fail!: (reason: unknown) => void;
    const held = new Promise<typeof next>((resolve, reject) => { finish = resolve; fail = reject; });
    const getRoom = vi.fn().mockResolvedValueOnce(first).mockReturnValueOnce(held);
    world.presence = { room: getRoom, onScope: cb => { currentScope = cb; return () => { currentScope = undefined; }; } };
    world.request.mockResolvedValue({ notifications: [row("Org-wide task")] });
    await mount("member", "team");
    const peer = (name: string) => root.querySelector(`[aria-label="${name} (member)"]`);
    await vi.waitFor(() => expect(peer("Asha")).not.toBeNull());
    await act(() => oldDriver.push({ k: "status", status: "offline" }));
    expect(peer("Asha")).not.toBeNull(); // transient offline in the same room is not a scope change
    await act(() => { currentScope?.(); oldHost.setScope(newScope); });
    expect(first.status).toBe("closed");
    expect(root.querySelector(".pt-need-presence"), "the inactive room no longer describes who is here").toBeNull();
    expect(root.textContent).toContain("Org-wide task");
    await act(async () => { if (outcome === "open") finish(next); else fail(new Error("Room not available")); });
    if (outcome === "open") await vi.waitFor(() => expect(peer("Ben")).not.toBeNull());
    else expect(root.querySelector(".pt-need-presence")).toBeNull();
    expect(peer("Asha")).toBeNull();
    expect(root.textContent).toContain("Org-wide task");
    expect(getRoom.mock.calls).toEqual([["portal"], ["portal"]]);
    expect(world.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(oldDriver.sends).toEqual([]); expect(newDriver.sends).toEqual([]);
  } finally { first.close(); next.close(); }
});

it("clears the old organization inbox immediately on switch, with no false caught-up state", async () => {
  const newer = deferred();
  world.request.mockResolvedValueOnce({ notifications: [row("First-team-only")] }).mockReturnValueOnce(newer.promise);
  await mount("alpha", "one");
  expect(root.textContent).toContain("First-team-only");
  await mount("alpha", "two");
  expect(root.textContent).not.toContain("First-team-only");
  expect(root.textContent).not.toContain("caught up");
  await act(async () => { newer.finish("Second-team-only"); });
  await flush();
  expect(root.textContent).toContain("Second-team-only");
});

it("loads for the new account even when the organization ID matches, ignoring an old completion", async () => {
  const old = deferred();
  world.request.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ notifications: [row("New-account-only")] });
  await mount("alpha", "same-id");
  await mount("bravo", "same-id");
  expect(world.request).toHaveBeenLastCalledWith("bravo", "GET", "/orgs/same-id/notifications", undefined);
  expect(root.textContent).toContain("New-account-only");
  await act(async () => { old.finish("Old-account-only"); });
  await flush();
  expect(root.textContent).not.toContain("Old-account-only");
  expect(root.textContent).toContain("New-account-only");
});

it("retires the previous person's inbox when the same Portal sign-in switches users", async () => {
  const newer = deferred();
  world.request.mockResolvedValueOnce({ notifications: [row("First-person-only")] }).mockReturnValueOnce(newer.promise);
  await mount("same-account", "same-org", "same-account", "first-person");
  const oldOpen = [...root.querySelectorAll("button")].find(b => b.textContent === "Open thread");
  expect(oldOpen).toBeDefined();
  await mount("same-account", "same-org", "same-account", "second-person");
  expect(root.textContent).not.toContain("First-person-only");
  expect(root.textContent).not.toContain("caught up");
  await act(() => oldOpen?.click());
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(world.request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);

  await act(async () => { newer.finish("Second-person-only"); });
  await flush();
  expect(root.textContent).toContain("Second-person-only");
});

it("ignores a superseded live refresh that would bring back unread rows", async () => {
  const old = deferred(), newer = deferred();
  world.request.mockReturnValueOnce(old.promise).mockReturnValueOnce(newer.promise);
  await mount("alpha", "one");
  await act(async () => { publishLive(new Set(["tasks"])); });
  await act(async () => { newer.finish("New-current-item"); });
  await flush();
  await act(async () => { old.finish("Old-superseded-item"); });
  await flush();
  expect(root.textContent).toContain("New-current-item");
  expect(root.textContent).not.toContain("Old-superseded-item");
});

it("shows an unconfirmed linked review check and lets the teammate retry once", async () => {
  const data: OrgNotification = { ...row("Linked review fixture"), externalReview: {
    id: "linked-review", taskId: "task-linked", projectId: "project",
    source: { id: "source", provider: "simulator", scope: "fixture/team", status: "active" },
    item: { kind: "pull_request", number: 2, title: "Fixture review", url: "https://example.test/review", state: "open", author: "fixture", updatedAt: 1 },
    state: "current", lastSyncedAt: 1, lastCheckAt: null, lastError: null, mirrored: ["state"], miniOwned: ["notes"],
  } };
  const checked = { ...data, externalReview: { ...need(data.externalReview, "linked review"), item: { ...need(data.externalReview, "linked review").item, state: "merged" } } };
  let checks = 0;
  world.request.mockImplementation(async (_a, method, path) => {
    if (method === "POST" && path === "/review-links/linked-review/refresh") {
      if (++checks === 1) throw new Error("Remote check failed.");
      return {};
    }
    if (method === "GET") return { notifications: [checks > 1 ? checked : data] };
    throw new Error("Unexpected fixture request");
  });
  await mount("linked-viewer", "linked-team");
  const button = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check now"), "Check now");
  await act(() => button().click());
  await vi.waitFor(() => expect(root.textContent).toContain("Could not confirm the linked review check."));
  expect(root.textContent).toContain("open");
  await act(() => { const retry = button(); retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("merged"));
  expect(checks).toBe(2);
  expect(root.textContent).not.toContain("Could not confirm the linked review check.");
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
});

it.each([true, false])("uses the exact saved linked review while a later Inbox read is unavailable (%s)", async same => {
  const review: NonNullable<OrgNotification["externalReview"]> = {
    id: "exact-link", taskId: "task-mirror", projectId: "project",
    source: { id: "fixture-source", provider: "simulator", scope: "fixture/team", status: "active" },
    item: { kind: "pull_request", number: 2, title: "Fixture review", url: "https://example.test/review", state: "open", author: "fixture", updatedAt: 1 },
    state: "current", lastSyncedAt: 1, lastCheckAt: null, lastError: null, mirrored: ["state"], miniOwned: ["notes"],
  };
  const data = { ...row("Saved mirror"), externalReview: review };
  const saved = { ...review, item: { ...review.item, state: "merged", updatedAt: 11 }, lastSyncedAt: 12 };
  const latest = { ...saved, state: "no_access" as const, lastCheckAt: 21 };
  let failInbox!: (error: Error) => void;
  let reads = 0;
  world.request.mockImplementation(async (_account, method, path) => {
    if (method === "POST" && path === "/review-links/exact-link/refresh") {
      return { link: same ? saved : { ...saved, projectId: "other-project" } };
    }
    if (method === "GET" && path === "/orgs/mirror-org/notifications") {
      if (++reads === 2) return new Promise((_ok, reject) => { failInbox = reject; });
      return { notifications: [reads === 1 ? data : { ...data, externalReview: latest }] };
    }
    throw new Error("Unexpected fixture request");
  });
  await mount("mirror-account", "mirror-org");
  const line = () => need(root.querySelector('[aria-label="Linked review outside Mini"]'), "linked review row");
  const check = need(line().querySelector("button"), "Check now");
  await act(async () => { check.click(); check.click(); });
  await vi.waitFor(() => expect(failInbox).toBeTypeOf("function"));
  if (same) {
    expect(line().textContent, "The exact saved mirror is available before the inbox reload").toContain(" · merged · ");
    expect(line().textContent).toContain("Portal saved this review status");
    expect(line().textContent).not.toContain("Up to date");
  } else {
    expect(line().textContent).toContain(" · open · ");
    expect(line().textContent).not.toContain("Portal saved this review status");
  }
  await act(async () => { failInbox(new Error("Synthetic Inbox read failed")); });
  await flush();
  expect(line().textContent).toContain(same ? " · merged · " : " · open · ");
  await act(async () => { publishLive(new Set(["tasks"])); });
  await vi.waitFor(() => expect(line().textContent).toContain("Mini lost access to fixture/team"));
  expect(line().textContent).not.toContain("Portal saved this review status");
  expect(world.request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
    ["mirror-account", "POST", "/review-links/exact-link/refresh", {}],
  ]);
  expect(reads).toBe(3);
});

it("opens an unread thread and marks it read once while the reply is pending", async () => {
  const data = row("Queued thread");
  let finish!: () => void;
  const mark = new Promise<void>(resolve => { finish = resolve; });
  world.request.mockImplementation(async (_account, method) => method === "POST" ? mark : { notifications: [data] });
  await mount("alpha", "one");
  const open = [...root.querySelectorAll("button")].find(b => b.textContent === "Open thread") as HTMLButtonElement;
  try {
    act(() => { open.click(); open.click(); });
    const writes = () => world.request.mock.calls.filter(([, method]) => method === "POST");
    expect(writes()).toEqual([["alpha", "POST", "/orgs/one/notifications/notice-Queued%20thread/read", {}]]);
    expect(world.openBoard).toHaveBeenCalledTimes(1);
    expect(open.disabled).toBe(true);
    expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
    world.request.mockResolvedValue({ notifications: [{ ...data, readAt: 456 }] });
  } finally {
    await act(async () => { finish(); });
  }
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Unread"]')).toBeNull());
});

const groupedNotices = () => {
  const newest = { ...row("Newest grouped notice"), id: "new-copy", createdAt: 200 };
  const earlier = { ...newest, id: "old-copy", title: "Earlier grouped notice", createdAt: 100 };
  return { newest, earlier };
};
const openThread = () => need([...root.querySelectorAll("button")].find(button => button.textContent === "Open thread"), "Open thread");

it("reads back a confirmed inbox mark when a grouped copy fails, then retries only the unread copy", async () => {
  const { newest, earlier } = groupedNotices();
  world.request
    .mockResolvedValueOnce({ notifications: [newest, earlier] })
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error("Copy unavailable"))
    .mockResolvedValueOnce({ notifications: [{ ...newest, readAt: 300 }, earlier] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ notifications: [{ ...newest, readAt: 300 }, { ...earlier, readAt: 400 }] });
  await mount("alpha", "one");
  expect(root.textContent).toContain("Newest grouped notice");
  expect(root.textContent).not.toContain("Earlier grouped notice");

  await act(async () => { openThread().click(); });
  await flush();
  expect(world.request.mock.calls, "A partial grouped mark must read back the confirmed copy").toEqual([
    ["alpha", "GET", "/orgs/one/notifications", undefined],
    ["alpha", "POST", "/orgs/one/notifications/new-copy/read", {}],
    ["alpha", "POST", "/orgs/one/notifications/old-copy/read", {}],
    ["alpha", "GET", "/orgs/one/notifications", undefined],
  ]);
  expect(root.textContent).toContain("Could not confirm that every copy");
  expect(root.textContent).toContain("Earlier grouped notice");
  expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(world.openBoard).toHaveBeenCalledTimes(1);

  await act(async () => { openThread().click(); });
  await flush();
  expect(world.request.mock.calls.slice(4)).toEqual([
    ["alpha", "POST", "/orgs/one/notifications/old-copy/read", {}],
    ["alpha", "GET", "/orgs/one/notifications", undefined],
  ]);
  expect(root.querySelector('[aria-label="Unread"]')).toBeNull();
  expect(world.openBoard).toHaveBeenCalledTimes(2);
});

it("does not add a readback when the first grouped mark was not confirmed", async () => {
  const { newest, earlier } = groupedNotices();
  world.request.mockResolvedValueOnce({ notifications: [newest, earlier] }).mockRejectedValueOnce(new Error("Unavailable"));
  await mount("alpha", "one");
  await act(async () => { openThread().click(); });
  await flush();
  expect(root.textContent).toContain("Could not mark this item as read");
  expect(world.request.mock.calls).toEqual([
    ["alpha", "GET", "/orgs/one/notifications", undefined],
    ["alpha", "POST", "/orgs/one/notifications/new-copy/read", {}],
  ]);
});

it("does not refresh a retired inbox if its older grouped mark fails after a scope change", async () => {
  const { newest, earlier } = groupedNotices();
  let fail!: (e: Error) => void;
  const held = new Promise<never>((_resolve, reject) => { fail = reject; });
  world.request.mockResolvedValueOnce({ notifications: [newest, earlier] }).mockResolvedValueOnce({}).mockReturnValueOnce(held)
    .mockResolvedValueOnce({ notifications: [row("Current inbox notice")] });
  await mount("alpha", "one");
  await act(async () => { openThread().click(); });
  await flush();
  expect(world.request).toHaveBeenCalledTimes(3);
  await mount("beta", "two");
  await act(async () => { fail(new Error("Old copy unavailable")); });
  expect(world.request.mock.calls.filter(([, method]) => method === "GET")).toEqual([
    ["alpha", "GET", "/orgs/one/notifications", undefined],
    ["beta", "GET", "/orgs/two/notifications", undefined],
  ]);
  expect(root.textContent).not.toContain("Could not confirm that every copy");
  expect(root.textContent).toContain("Current inbox notice");
});

it("opens the exact task and marks it read in the inbox's displayed account", async () => {
  const data = row("Task marker");
  world.request
    .mockResolvedValueOnce({ notifications: [data] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ notifications: [{ ...data, readAt: 456 }] });
  await mount("alpha", "one");
  const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open thread");
  expect(open).toBeDefined();
  setAccount("ambient-other-account");
  await act(async () => { open?.click(); });
  await flush();
  expect(world.openBoard).toHaveBeenCalledWith(expect.objectContaining({ account: "alpha" }), { workspaceId: "workspace", projectId: "project", task: data.kind === "task" && data.taskId });
  expect(world.request.mock.calls[1]).toEqual(["alpha", "POST", "/orgs/one/notifications/notice-Task%20marker/read", {}]);
  expect(root.querySelector('[aria-label="Unread"]')).toBeNull();
});

it.each([
  { kind: "task_assigned", assignee: "user:alpha" },
  { kind: "task_work", assignee: "bot:alpha/ledger", state: "done" },
  { kind: "review_requested" },
] as const)("opens $kind in Team Board and acknowledges only that exact notice", async (variant) => {
  const target: OrgNotification = {
    ...row("Release check"), ...variant, id: "notice-target", taskId: "task-target",
    workspaceId: "workspace-verified", projectId: variant.kind === "task_work" ? null : "project-verified",
    sender: "Release owner",
  };
  const other: OrgNotification = {
    ...target, id: "notice-other", taskId: "task-other", sender: "Other owner",
    workspaceId: "workspace-other", projectId: "project-other",
  };
  world.request
    .mockResolvedValueOnce({ notifications: [other, target] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ notifications: [other, { ...target, readAt: 456 }] });
  const { openBoard } = await vi.importActual<typeof import("./sections/Projects")>("./sections/Projects");
  world.openBoard.mockImplementationOnce(openBoard);
  await mount("alpha", "one");

  const launchFor = (sender: string) => {
    const entry = need([...root.querySelectorAll("li[data-need]")].find(li => li.textContent?.includes(sender)), sender);
    return need(entry.querySelector("button"), "notice action");
  };
  const launch = launchFor("Release owner");
  const label = launch.textContent;
  launch.focus();
  expect(document.activeElement).toBe(launch);
  await act(async () => { launch.click(); });
  await flush();

  expect(world.openView).toHaveBeenCalledExactlyOnceWith({
    app: "dev.mini.teamboard", view: "main",
    context: { account: "alpha", org: "one", workspace: "alpha/workspace-verified", ...(target.projectId ? { project: target.projectId } : {}) },
    params: { account: "alpha", org: "one", workspace: "workspace-verified", project: target.projectId ?? undefined, task: "task-target" },
  });
  expect(go).not.toHaveBeenCalled();
  expect(world.request.mock.calls).toEqual([
    ["alpha", "GET", "/orgs/one/notifications", undefined],
    ["alpha", "POST", "/orgs/one/notifications/notice-target/read", {}],
    ["alpha", "GET", "/orgs/one/notifications", undefined],
  ]);
  expect(launchFor("Other owner").closest("li")?.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(label).toBe("Open in Team Board");
});

it("updates the open inbox from a burst of messages in the shown account and opens the exact mention", async () => {
  const mention: OrgNotification = {
    id: "notice-msg", title: "Launch thread", body: "@Fixture please review", kind: "message",
    sender: "Teammate", conversationId: "conv-launch", messageId: "message-exact", workspaceId: null, projectId: null, createdAt: 150, readAt: null,
  };
  world.request.mockResolvedValueOnce({ notifications: [] }).mockResolvedValueOnce({ notifications: [mention] })
    .mockResolvedValueOnce({}).mockResolvedValueOnce({ notifications: [{ ...mention, readAt: 200 }] });
  await mount("alpha", "one");
  const emit = (account: string, orgId: string, seq: number, action = "message.created") => act(() => {
    for (const listener of world.listeners.get("portal.event") ?? []) {
      listener({ account, orgId, seq, action, detail: { conversation: "conv-launch", seq } });
    }
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await emit("bravo", "one", 1);
    await emit("alpha", "other", 2);
    await emit("alpha", "one", 3, "task.moved");
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(world.request).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("caught up");

    await emit("alpha", "one", 4);
    await emit("alpha", "one", 5);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(world.request.mock.calls).toEqual([
      ["alpha", "GET", "/orgs/one/notifications", undefined],
      ["alpha", "GET", "/orgs/one/notifications", undefined],
    ]);
  } finally { vi.useRealTimers(); }
  await flush();
  expect(root.textContent).toContain("@Fixture please review");
  const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open message");
  if (!open) throw new Error("The mention did not arrive");
  await act(async () => { open.click(); });
  await flush();
  expect(go).toHaveBeenCalledExactlyOnceWith("messages", { conversation: "conv-launch", message: "message-exact" });
  expect(world.request.mock.calls[2]).toEqual(["alpha", "POST", "/orgs/one/notifications/notice-msg/read", {}]);
  expect(root.querySelector('[aria-label="Unread"]')).toBeNull();
});

it.skipIf(!process.env.MINI_P22_HOST)("refreshes an open inbox from a real host message event and records the exact read", async () => {
  const account = process.env.MINI_P22_ACCOUNT ?? "", org = process.env.MINI_P22_ORG ?? "";
  const fixtureUrl = (base: string | undefined, path: string) => {
    const url = new URL(path, base);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Not a loopback fixture");
    return url;
  };
  const call = <T,>(url: URL, method: string, body?: unknown, token?: string): Promise<T> => new Promise((resolve, reject) => {
    const req = http(url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" } }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (part) => { data += part; });
      res.on("end", () => {
        if (res.statusCode !== 200) reject(new Error(`Fixture endpoint returned ${res.statusCode}`));
        else { try { resolve(JSON.parse(data) as T); } catch (e) { reject(e); } }
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(18_000, () => req.destroy(new Error("Fixture endpoint timed out")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const token = process.env.MINI_P22_APP_TOKEN ?? "";
  world.request.mockImplementation(async (shown, method, path, body) => {
    expect(shown).toBe(account);
    return call(fixtureUrl(process.env.MINI_P22_HOST, `/api/v1/portal/${shown}${path}`), method, body, token);
  });
  await mount(account, org);
  await vi.waitFor(() => expect(root.textContent).toContain("caught up"));
  const result = await call<{ event: unknown; body: string; messageId: string; conversationId: string }>(
    fixtureUrl(process.env.MINI_P22_BRIDGE, "/send"), "POST");
  expect(JSON.stringify(result.event)).not.toContain(result.body);
  await act(() => {
    for (const listener of world.listeners.get("portal.event") ?? []) listener(result.event);
  });
  await vi.waitFor(async () => { await flush(); expect(root.textContent).toContain("please check the live fixture"); });
  const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open message");
  if (!open) throw new Error("Missing incoming mention");
  await act(async () => { open.click(); });
  expect(go).toHaveBeenCalledExactlyOnceWith("messages", { conversation: result.conversationId, message: result.messageId });
  await vi.waitFor(async () => { await flush(); expect(root.querySelector('[aria-label="Unread"]')).toBeNull(); });
  expect(world.request.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET", "POST", "GET"]);
}, 22_000);

it("shows a scoped Agent change notice and marks it read without opening or changing a task", async () => {
  const data: OrgNotification = {
    ...row("Exact plan task"),
    kind:"assigned_plan_changes",
    body:"Not for the inbox preview.",
    taskId:"exact-task",
  };
  world.request.mockResolvedValueOnce({notifications:[data]}).mockResolvedValueOnce({})
    .mockResolvedValueOnce({notifications:[{...data,readAt:456}]});
  await mount("alpha","one");
  expect(root.textContent).toContain("requested Agent plan changes for");
  expect(root.textContent).toContain("Exact plan task");
  expect(root.textContent).not.toContain("Not for the inbox preview.");
  expect(root.textContent).not.toContain("Open thread");
  setAccount("ambient-unrelated");
  const mark = need([...root.querySelectorAll("button")].find(b => b.textContent === "Mark as read"), "[...root.querySelectorAll(\"button\")].find(b => b.t");
  await act(async () => { mark.click(); });
  await flush();
  expect(world.request.mock.calls[1]).toEqual(["alpha","POST","/orgs/one/notifications/notice-Exact%20plan%20task/read",{}]);
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  expect(root.querySelector('[aria-label="Unread"]')).toBeNull();
});

it("opens exact Agent feedback read-only and ignores mismatched and late replies", async () => {
  const data: OrgNotification = {
    ...row("Private plan review"),
    kind:"assigned_plan_changes",
    body:"",
    taskId:"exact-task",
  };
  const note = "Name the teammate who owns rollback.";
  const reply = {kind:"assigned-plan-change-feedback",notificationId:data.id,orgId:"one",
    authorId:"alpha",taskId:data.taskId,workspaceId:data.workspaceId,projectId:data.projectId,
    feedback:note,recordedAt:400};
  let release!: () => void;
  const delayed = new Promise(resolve => { release = () => resolve(reply); });
  world.request.mockResolvedValueOnce({notifications:[data]})
    .mockResolvedValueOnce({...reply,taskId:"wrong-task"})
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce({notifications:[]})
    .mockResolvedValueOnce({notifications:[data]})
    .mockResolvedValueOnce(reply);
  await mount("alpha","one");
  const open = async () => act(async () => {
    need([...root.querySelectorAll("button")].find(b => b.textContent === "Read feedback"), "[...root.querySelectorAll(\"button\")].find(b => b.t").click();
  });
  expect(root.textContent).not.toContain(note);
  setAccount("ambient-other-account");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("could not open the feedback"));
  expect(root.textContent).not.toContain(note);
  await open();
  expect(root.textContent).toContain("Opening the feedback");
  await mount("bravo","one");
  await act(async () => release());
  expect(root.textContent).not.toContain(note);
  await mount("alpha","one");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain(note));
  expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(world.request.mock.calls.filter(([,method]) => method !== "GET")).toEqual([]);
  const opens = world.request.mock.calls.filter(([, ,path]) => String(path).endsWith("/assigned-plan-change"));
  expect(opens).toEqual(Array.from({length:3},() => ["alpha","GET",
    "/orgs/one/notifications/notice-Private%20plan%20review/assigned-plan-change",undefined]));
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  await act(async () => need([...root.querySelectorAll("button")].find(b => b.textContent === "Close feedback"), "[...root.querySelectorAll(\"button\")].find(b => b.t").click());
  expect(root.textContent).not.toContain(note);
});

it("previews only the exact published revision without recording a review or marking it read", async () => {
  const data: OrgNotification = {...row("Published plan"),kind:"assigned_plan_revision_ready",body:"",taskId:"exact-task"};
  const reply = {kind:"assigned-plan-revision-preview",version:2,notificationId:data.id,orgId:"one",reviewerId:"reviewer",
    taskId:data.taskId,workspaceId:data.workspaceId,projectId:data.projectId,text:"Second plan. Fixture rollback checklist."};
  world.request.mockResolvedValueOnce({notifications:[data]})
    .mockResolvedValueOnce({...reply,version:1})
    .mockResolvedValueOnce(reply);
  await mount("reviewer","one");
  expect(root.textContent).toContain("published a revised Agent plan for");
  expect(root.textContent).not.toContain(reply.text);
  const preview = async () => act(async () => {
    need([...root.querySelectorAll("button")].find(b => b.textContent === "Preview revised plan"), "[...root.querySelectorAll(\"button\")].find(b => b.t").click();
  });
  await preview();
  await vi.waitFor(() => expect(root.textContent).toContain("could not open the revised plan"));
  expect(root.textContent).not.toContain(reply.text);
  await preview();
  await vi.waitFor(() => expect(root.textContent).toContain(reply.text));
  expect(root.textContent).toContain("Read-only preview");
  expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(world.request.mock.calls.filter(([,method]) => method !== "GET")).toEqual([]);
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
});

it.each(["signed-off","changes-requested"] as const)("reads the version 2 %s decision without changing its task",async decision => {
  const data: OrgNotification = {...row("Version 2 review"),kind:"assigned_plan_revision_decided",body:"",taskId:"exact-task"};
  const note = "Add the second reviewer to the rollback plan.";
  const reply = {kind:"assigned-plan-revision-outcome",version:2,notificationId:data.id,orgId:"one",authorId:"author",
    taskId:data.taskId,workspaceId:data.workspaceId,projectId:data.projectId,decision,feedback:decision === "signed-off" ? null : note};
  world.request.mockResolvedValueOnce({notifications:[data]})
    .mockResolvedValueOnce({...reply,version:1})
    .mockResolvedValueOnce(reply);
  await mount("author","one");
  expect(root.textContent).not.toContain(note);
  const open = async () => act(async () => {
    need([...root.querySelectorAll("button")].find(b => b.textContent === "Read decision on revised plan"), "[...root.querySelectorAll(\"button\")].find(b => b.t").click();
  });
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("could not open the decision on revised plan"));
  expect(root.textContent).not.toContain(note);
  await open();
  const message = decision === "signed-off" ? "signed off on the version 2 text plan" : "requested changes to version 2";
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Decision on revised plan"]')?.textContent).toContain(message));
  expect(root.textContent?.includes(note)).toBe(decision === "changes-requested");
  expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(world.request.mock.calls.filter(([,method]) => method !== "GET")).toEqual([]);
  expect(world.request.mock.calls[1]).toEqual(["author","GET","/orgs/one/notifications/notice-Version%202%20review/assigned-plan-outcome",undefined]);
  expect(world.openBoard).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
});

it("refreshes and retires Agent review notices from bodyless events for the displayed account and org",async () => {
  const data: OrgNotification = {...row("Exact assigned plan"),kind:"assigned_plan_revision_ready",body:"",taskId:"exact-task"};
  world.request.mockResolvedValueOnce({notifications:[]}).mockResolvedValueOnce({notifications:[data]}).mockResolvedValueOnce({notifications:[]});
  await mount("reviewer","one");
  const emit = (account:string, orgId:string) => act(() => {
    for (const listener of world.listeners.get("portal.event") ?? []) {
      listener({account,orgId,action:"inbox.assigned_plan.changed",detail:{}});
    }
  });
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
  try {
    await emit("different-account","one");
    await emit("reviewer","different-org");
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(world.request).toHaveBeenCalledTimes(1);
    await emit("reviewer","one");
    await emit("reviewer","one");
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(world.request).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("Exact assigned plan");
    expect(root.textContent).toContain("Preview revised plan");
    await emit("reviewer","one");
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(world.request).toHaveBeenCalledTimes(3);
    expect(root.textContent).not.toContain("Exact assigned plan");
    expect(root.textContent).not.toContain("Preview revised plan");
    expect(world.request.mock.calls.every(([,method,path]) => method === "GET" && path === "/orgs/one/notifications")).toBe(true);
  } finally { vi.useRealTimers(); }
});

it.each(["preview","decision"] as const)("opens only the version 3 %s matching the displayed notification",async action => {
  const preview = action === "preview";
  const data: OrgNotification = {...row("Latest plan"),kind:preview ? "assigned_plan_successor_ready" : "assigned_plan_successor_decided",
    body:"",taskId:"true-task"};
  const reply = {kind:preview ? "assigned-plan-revision-preview" : "assigned-plan-revision-outcome",
    version:3,notificationId:data.id,orgId:"one",authorId:"member",reviewerId:"member",
    taskId:data.taskId,workspaceId:data.workspaceId,projectId:data.projectId,
    text:"Version 3 fixture text.",decision:"changes-requested",feedback:"Version 3 fixture feedback."};
  world.request.mockResolvedValueOnce({notifications:[data]}).mockResolvedValueOnce({...reply,version:2}).mockResolvedValueOnce(reply);
  await mount("member","one");
  expect(root.textContent).toContain(preview ? "published version 3" : "reviewed version 3");
  expect(root.textContent).not.toContain(reply.text);
  expect(root.textContent).not.toContain(reply.feedback);
  const open = async () => act(async () => {
    need([...root.querySelectorAll("button")].find(b => b.textContent === (preview ? "Preview plan version 3" : "Read decision on plan version 3")), "[...root.querySelectorAll(\"button\")].find(b => b.t").click();
  });
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("The review may have changed."));
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain(preview ? reply.text : reply.feedback));
  expect(root.querySelector('[aria-label="Unread"]')).not.toBeNull();
  expect(world.request.mock.calls.filter(([,method]) => method !== "GET")).toEqual([]);
  expect(world.openBoard).not.toHaveBeenCalled();
});

it("does not say the teammate is caught up when refreshing an empty inbox fails", async () => {
  const account = "empty-refresh", org = "empty-refresh-team";
  world.request.mockResolvedValueOnce({ notifications: [] })
    .mockRejectedValueOnce(new Error("Fixture inbox refresh failed"))
    .mockResolvedValueOnce({ notifications: [row("New teammate message")] });
  await mount(account, org);
  expect(root.textContent).toContain("caught up");
  await act(async () => { publishLive(new Set(["tasks"])); });
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture inbox refresh failed"));
  expect(root.textContent).not.toContain("caught up");
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again"), "inbox retry");
  await act(() => retry.click());
  await vi.waitFor(() => expect(root.textContent).toContain("New teammate message"));
  expect(root.textContent).not.toContain("Fixture inbox refresh failed");
  expect(world.request.mock.calls).toEqual(Array.from({ length: 3 }, () => [account, "GET", "/orgs/empty-refresh-team/notifications", undefined]));
});

it("reopens the same feedback with a fresh exact read rather than inheriting a closed request", async () => {
  const data: OrgNotification = { ...row("Feedback recovery"), id: "retry-feedback",
    kind: "assigned_plan_changes", body: "", taskId: "exact-task" };
  const reply = { kind: "assigned-plan-change-feedback", notificationId: data.id, orgId: "one",
    authorId: "alpha", taskId: data.taskId, workspaceId: data.workspaceId, projectId: data.projectId, recordedAt: 400 };
  const path = "/orgs/one/notifications/retry-feedback/assigned-plan-change";
  let finish!: (value: unknown) => void;
  let reads = 0;
  const held = new Promise(resolve => { finish = resolve; });
  const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  world.request.mockImplementation(async (account, method, requestedPath) => {
    expect([account, method]).toEqual(["alpha", "GET"]);
    if (requestedPath === "/orgs/one/notifications") return { notifications: [data] };
    if (requestedPath !== path) throw new Error("Unexpected preview path");
    return ++reads === 1 ? held : { ...reply, feedback: "Current feedback" };
  });
  try {
    await mount("alpha", "one");
    const original = control("Read feedback");
    await act(async () => { original.click(); original.click(); });
    expect(reads).toBe(1);
    expect(root.textContent).toContain("Opening the feedback");
    await act(async () => { control("Close feedback").click(); });
    expect(reads).toBe(1);
    const reopen = control("Read feedback");
    await act(async () => { reopen.click(); reopen.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Current feedback"));
    expect(reads).toBe(2);
    await act(async () => { original.click(); });
    expect(reads).toBe(2);
    await act(async () => { finish({ ...reply, feedback: "Old feedback" }); });
    expect(root.textContent).toContain("Current feedback");
    expect(root.textContent).not.toContain("Old feedback");
    expect(control("Mark as read")).toBeDefined();
    expect(world.request.mock.calls.map(([, method, p]) => [method, p])).toEqual([
      ["GET", "/orgs/one/notifications"], ["GET", path], ["GET", path],
    ]);
    expect(world.fresh.mock.calls).toEqual(Array.from({ length: 2 }, () =>
      ["GET", `/api/v1/portal/alpha${path}`, undefined, { cache: "no-store" }]));
  } finally { finish({ ...reply, feedback: "Old feedback" }); }
});
