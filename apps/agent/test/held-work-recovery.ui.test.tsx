// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { capabilitiesFor, collabScopeKey, type CollabScope, type Context } from "@mini/types";
import { sha256Hex } from "../src/core/store";
import type { Controller, UiState } from "../src/ui/controller";
import { ControllerWork, type WorkUiHost } from "../src/ui/controllerWork";
import type { HeldWorkRow } from "../src/ui/heldWorkReview";
import { WorkView } from "../src/ui/WorkView";

const BODY = "Owner-private synthetic report.\nSecond line.";
const WRONG = "Never expose the unverified response body.";
const OWNER = "usr_owner";
const ORG = "org-fixture";
const WS = "ws-exact";
const PROJECT = "project-exact";
const ACCOUNT = "acct-fixture";
const QUEUE = `orgs/${ORG}/work?owner=me`;
const DETAIL = "tasks/task-exact/work";
const task = (options: {
  id?: string; workspaceId?: string; projectId?: string; assignee?: string; run?: string; body?: string; digest?: string;
} = {}) => {
  const body = options.body ?? BODY;
  return {
    id: options.id ?? "task-exact", orgId: ORG, workspaceId: options.workspaceId ?? WS, projectId: options.projectId ?? PROJECT,
    boardId: "board-exact", title: "Check the brief", notes: "Never expose the task notes in this report preview.",
    assignee: options.assignee ?? `bot:${OWNER}/device-a-bot`, assignedBy: "user:usr_assigner", column: "doing", depth: 0,
    work: { state: "waiting_owner", wait: "result", held: { run: options.run ?? "run:fixture-a", hash: options.digest ?? sha256Hex(body), body } },
  };
};

function fixture() {
  const root = document.body.appendChild(document.createElement("div"));
  let context: Context;
  let scope: CollabScope;
  const setScope = (p: Partial<Context> & { owner?: string; canRead?: boolean } = {}) => {
    const account = p.account ?? ACCOUNT;
    context = { account, org: p.org ?? ORG, workspace: p.workspace ?? `${account}/${WS}`, project: p.project ?? PROJECT };
    const ids = { account: context.account, orgId: context.org, workspaceId: context.workspace, projectId: context.project };
    scope = { ...ids, kind: "project", key: collabScopeKey("project", ids), role: "member",
      capabilities: { ...capabilitiesFor("member", "project"), canRead: p.canRead ?? true },
      label: { workspace: "Matching workspace title", project: "Matching project title" }, self: { id: p.owner ?? OWNER, name: "Same display name" } };
  };
  setScope();
  const reads: { account: string; path: string; init?: RequestInit }[] = [];
  const queue = vi.fn<() => Promise<unknown>>().mockResolvedValue({ tasks: [task()] });
  const detail = vi.fn<() => Promise<unknown>>().mockResolvedValue({ task: task() });
  const unexpected = vi.fn();
  const localGet = vi.fn(async () => { throw new Error("Remote report must never look up local fallback text."); });
  const events = new Map<string, () => void>();
  const on = (event: string, fn: () => void) => { events.set(event, fn); return () => events.delete(event); };
  const api = async (account: string, method: string, path: string, init?: RequestInit) => {
    if (method !== "GET") {
      unexpected(method, path);
      throw new Error("Unexpected work mutation.");
    }
    reads.push({ account, path, init });
    if (path === QUEUE) return queue();
    if (path === DETAIL) return detail();
    if (path === `orgs/${ORG}/bots/members`) return { bots: [] };
    unexpected(method, path);
    throw new Error("Unexpected Portal route.");
  };
  const mini = {
    get context() { return context; },
    on, collab: { scope: () => scope, onScope: (fn: () => void) => on("scope", fn) },
    portal: { request: (account: string, method: string, path: string) => api(account, method, path) },
    request: (method: string, path: string, _body: unknown, init: RequestInit) => {
      const matched = /^\/api\/v1\/portal\/([^/]+)\/(.+)$/.exec(path);
      if (!matched) { unexpected(method, path); throw new Error("Unexpected Host route."); }
      return api(decodeURIComponent(matched[1]!), method, matched[2]!, init);
    },
  };
  let state = { convs: [], sessions: {}, runs: {} } as unknown as UiState;
  const draw = () => render(<WorkView c={c} s={state} />, root);
  const work = new ControllerWork({
    get state() { return state; }, get disposed() { return false; }, mini,
    store: { getConversation: async () => undefined },
    platform: { store: { get: localGet, set: unexpected, compareExchange: unexpected, delete: unexpected } },
    set: (patch: Partial<UiState>) => { state = { ...state, ...patch }; queueMicrotask(() => { if (mounted) draw(); }); },
  } as unknown as WorkUiHost);
  const c = { get state() { return state; }, mini, loadWork: () => work.load(),
    scheduledRuns: async () => ({ runs: [], incomplete: false }),
    checkHeldWorkReport: (row: HeldWorkRow, signal: AbortSignal) => work.checkHeldWorkReport(row, signal), workAct: unexpected,
  } as unknown as Controller;
  let mounted = true;
  work.start();
  const reports = () => {
    const section = root.querySelector<HTMLElement>('section[aria-label="Reports to review"]');
    expect(section, "ordinary Agent Work should expose the owner’s held reports on a clean device").not.toBeNull();
    return section!;
  };
  const button = (label: string) => [...reports().querySelectorAll("button")].find(node => node.textContent === label);
  const click = (label: string) => act(async () => {
    const target = button(label);
    expect(target, label).toBeDefined();
    target!.click();
  });
  const openPage = () => act(async () => { mounted = true; draw(); });
  const closePage = () => act(async () => { mounted = false; render(null, root); });
  const setLocalBot = () => {
    state = { ...state, convs: [{ id: "device-a-bot", title: "Imported fixture bot", bot: true }] } as UiState;
    return act(async () => draw());
  };
  const emit = (event: string) => events.get(event)?.();
  const close = async () => {
    await closePage();
    work.stop();
    root.remove();
    expect(unexpected).not.toHaveBeenCalled();
    expect(localGet).not.toHaveBeenCalled();
  };
  return { root, draw, openPage, closePage, setLocalBot, reports, button, click, reads, queue, detail, work, setScope, emit, close,
    state: () => state };
}

function heldReply() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(done => { resolve = done; });
  return { promise, resolve };
}

it("finds one Portal-held report through the Host's account-prefixed workspace, and reads only on open", async () => {
  const f = fixture();
  f.queue.mockResolvedValue({ tasks: [
    task(), task({ id: "same-name-other-workspace", workspaceId: "other", body: WRONG }),
    task({ id: "same-name-other-project", projectId: "other", body: WRONG }),
  ] });
  try {
    await f.openPage();
    await vi.waitFor(() => expect(f.button("Read report")).toBeDefined());
    expect(f.reports().querySelectorAll('[aria-label="Read report: Check the brief"]')).toHaveLength(1);
    expect(f.root.textContent).not.toContain(BODY);
    expect(f.root.textContent).not.toContain(WRONG);
    expect(JSON.stringify(f.state().work?.reports)).not.toContain(BODY);
    expect(f.detail).not.toHaveBeenCalled();
    expect(f.reads.filter(r => r.path === QUEUE)).toEqual([{ account: ACCOUNT, path: QUEUE, init: { cache: "no-store" } }]);
    await f.click("Read report");
    await vi.waitFor(() => expect(f.root.textContent).toContain(BODY));
    expect(f.reads.filter(r => r.path === DETAIL)).toEqual([
      { account: ACCOUNT, path: DETAIL, init: { cache: "no-store", signal: expect.any(AbortSignal) } },
    ]);
    expect(f.reports().textContent).not.toMatch(/Post report|Turn down|Try again|Start/);
    expect(f.reports().textContent).toContain("This is not a live view.");
    await f.closePage();
    expect(f.root.textContent).not.toContain(BODY);
    await f.openPage();
    await vi.waitFor(() => expect(f.button("Read report")).toBeDefined());
    expect(f.detail).toHaveBeenCalledTimes(1);
    expect(f.reports().textContent).not.toContain(BODY);
    await f.click("Read report");
    await vi.waitFor(() => expect(f.root.textContent).toContain(BODY));
    expect(f.detail).toHaveBeenCalledTimes(2);
    await f.setLocalBot();
    await vi.waitFor(() => expect(f.button("Read report")).toBeUndefined());
    expect(f.reports().textContent).not.toContain(BODY);
    expect(f.detail).toHaveBeenCalledTimes(2);
  } finally { await f.close(); }
});

it.each([WS, `other-account/${WS}`, `${ACCOUNT}/`, `${ACCOUNT}/nested/${WS}`, `${ACCOUNT}/..`])(
  "rejects the unsupported Host workspace reference %s without opening a held report", async workspace => {
    const f = fixture();
    f.setScope({ workspace });
    try {
      await f.openPage();
      await vi.waitFor(() => expect(f.queue).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(f.state().work?.loading).toBe(false));
      expect(f.root.querySelector('section[aria-label="Reports to review"]')).toBeNull();
      expect(f.root.textContent).not.toContain(BODY);
      expect(f.detail).not.toHaveBeenCalled();
      expect(f.reads.filter(r => r.path === QUEUE).every(r => r.init?.cache !== "no-store")).toBe(true);
    } finally { await f.close(); }
  },
);

it("retires an old report when another account has the same raw workspace, project and owner IDs", async () => {
  const f = fixture(), old = heldReply();
  const otherAccount = "acct-second", otherBody = "A separate, verified report in account B.";
  f.detail.mockReturnValueOnce(old.promise);
  try {
    await f.openPage();
    await vi.waitFor(() => expect(f.button("Read report")).toBeDefined());
    await f.click("Read report");
    await vi.waitFor(() => expect(f.detail).toHaveBeenCalledTimes(1));
    f.queue.mockResolvedValue({ tasks: [task({ body: otherBody })] });
    f.detail.mockResolvedValue({ task: task({ body: otherBody }) });
    await act(async () => { f.setScope({ account: otherAccount }); f.emit("context"); f.emit("scope"); });
    await vi.waitFor(() => expect(f.button("Read report")?.disabled).toBe(false));
    await act(async () => { old.resolve({ task: task() }); await old.promise; });
    expect(f.root.textContent).not.toContain(BODY);
    expect(f.root.textContent).not.toContain(otherBody);
    expect(f.detail).toHaveBeenCalledTimes(1);
    expect(f.reads.find(r => r.path === DETAIL)?.init?.signal?.aborted).toBe(true);
    await f.click("Read report");
    await vi.waitFor(() => expect(f.root.textContent).toContain(otherBody));
    expect(f.root.textContent).not.toContain(BODY);
    expect(f.reads.filter(r => r.path === DETAIL).map(r => [r.account, r.init?.cache])).toEqual([
      [ACCOUNT, "no-store"], [otherAccount, "no-store"],
    ]);
  } finally { old.resolve(undefined); await f.close(); }
});

it.each(["same-text replacement", "wrong body digest", "other project", "read refused"] as const)(
  "does not show a nonmatching fresh held-report response: %s", async reason => {
    const f = fixture();
    if (reason === "same-text replacement") f.detail.mockResolvedValueOnce({ task: task({ run: "run:fixture-b" }) });
    if (reason === "wrong body digest") f.detail.mockResolvedValueOnce({ task: task({ body: WRONG, digest: sha256Hex(BODY) }) });
    if (reason === "other project") f.detail.mockResolvedValueOnce({ task: task({ projectId: "other" }) });
    if (reason === "read refused") f.detail.mockRejectedValueOnce(Object.assign(new Error(WRONG), { status: 403 }));
    try {
      await f.openPage();
      await vi.waitFor(() => expect(f.button("Read report")).toBeDefined());
      await f.click("Read report");
      await vi.waitFor(() => expect(f.reports().textContent).toContain("Couldn’t confirm this report."));
      expect(f.reports().textContent).not.toContain(BODY);
      expect(f.root.textContent).not.toContain(WRONG);
      expect(f.detail).toHaveBeenCalledTimes(1);
    } finally { await f.close(); }
  },
);

it.each(["context away and back", "read access removed", "different account", "report replaced on refresh"] as const)(
  "retires an outstanding held report before a late reply: %s", async reason => {
    const f = fixture(), old = heldReply();
    f.detail.mockReturnValueOnce(old.promise);
    try {
      await f.openPage();
      await vi.waitFor(() => expect(f.button("Read report")).toBeDefined());
      await f.click("Read report");
      await vi.waitFor(() => expect(f.reports().textContent).toContain("Checking this report…"));
      if (reason === "context away and back") {
        await act(async () => {
          f.setScope({ project: "different-project" }); f.emit("context"); f.emit("scope");
          f.setScope(); f.emit("context"); f.emit("scope");
        });
      } else if (reason === "report replaced on refresh") {
        f.queue.mockResolvedValue({ tasks: [task({ run: "run:fixture-b" })] });
        await f.click("Check reports");
      } else {
        await act(async () => {
          f.setScope(reason === "different account" ? { account: "other-acct", owner: "other-owner" } : { canRead: false });
          f.emit("context"); f.emit("scope");
        });
      }
      await act(async () => { old.resolve({ task: task() }); await old.promise; });
      expect(f.root.textContent).not.toContain(BODY);
      expect(f.detail).toHaveBeenCalledTimes(1);
      expect(f.reads.find(r => r.path === DETAIL)?.init?.signal?.aborted).toBe(true);
      if (reason === "report replaced on refresh" || reason === "context away and back") {
        if (reason === "report replaced on refresh") f.detail.mockResolvedValue({ task: task({ run: "run:fixture-b" }) });
        await vi.waitFor(() => expect(f.button("Read report")?.disabled).toBe(false));
        await f.click("Read report");
        await vi.waitFor(() => expect(f.reports().textContent).toContain(BODY));
        expect(f.detail).toHaveBeenCalledTimes(2);
      }
    } finally { old.resolve(undefined); await f.close(); }
  },
);

it("distinguishes an incomplete report list from confirmed empty without retaining report data", async () => {
  const f = fixture();
  f.queue.mockResolvedValueOnce({}).mockResolvedValueOnce({ tasks: [
    task({ body: WRONG, digest: sha256Hex(BODY) }),
  ] }).mockResolvedValueOnce({ tasks: [{ ...task(), projectId: undefined }] }).mockResolvedValueOnce({ tasks: [] });
  try {
    await f.openPage();
    await vi.waitFor(() => expect(f.reports().textContent).toContain("Couldn’t check for reports."));
    expect(f.reports().textContent).not.toContain("No held reports");
    await f.click("Check reports");
    await vi.waitFor(() => expect(f.queue).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(f.reports().textContent).toContain("Couldn’t check for reports."));
    expect(f.root.textContent).not.toContain(WRONG);
    await f.click("Check reports");
    await vi.waitFor(() => expect(f.queue).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(f.reports().textContent).toContain("Couldn’t check for reports."));
    await f.click("Check reports");
    await vi.waitFor(() => expect(f.reports().textContent).toContain("No held reports"));
    expect(f.detail).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
