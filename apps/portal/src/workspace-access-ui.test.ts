// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceAccessRequests } from "./sections/WorkspaceAccessRequests";
import { ConfirmHost, ToastHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";
import { approverWords, normWorkspaceAccess, pendingWords, sentWords } from "./workspaceAccess";

const state = vi.hoisted(() => ({ waiting: [] as unknown[], posts: [] as { path: string; body: unknown }[], fail: false, listStatus: 200, reads: 0, holdList: undefined as Promise<void> | undefined, holdRetry: undefined as Promise<void> | undefined, holdDecision: undefined as Promise<void> | undefined, attempts: 0, decisionUnavailable: false, queueReply: undefined as object | undefined, decisionReply: undefined as object | undefined }));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return {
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
          if (path === "/me") return { user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "admin", workspaces: [] }] };
          if (method === "GET" && path === "/orgs/acme/workspace-access") {
            state.reads++;
            if (state.posts.length && state.holdList) await state.holdList;
            if (state.holdRetry) await state.holdRetry;
            if (state.listStatus !== 200) throw { status: state.listStatus, message: "fixture approval list unavailable" };
            return state.queueReply ?? { available: [], toDecide: state.waiting };
          }
          if (method === "POST") {
            const pending = (state.waiting as { id: string; workspaceId: string; createdAt: number }[]).find(r =>
              path === `/workspaces/${r.workspaceId}/access-requests/${r.id}/decision`);
            state.attempts++;
            if (state.holdDecision) await state.holdDecision;
            if (state.decisionUnavailable) throw { status: 503, message: "Decision connection failed" };
            if (state.fail) throw { status: 409, message: "This request was already approved." };
            if (!pending) throw new Error("Fixture expected a decision on an existing exact request.");
            state.posts.push({ path, body });
            if (state.decisionReply !== undefined) return state.decisionReply;
            state.waiting = state.waiting.filter(r => r !== pending);
            const { id, workspaceId, createdAt } = pending;
            const status = (body as { decision: string }).decision === "approve" ? "approved" : "denied";
            return { request: { id, workspaceId, createdAt, status, decidedAt: Date.now() } };
          }
          return {};
        },
      },
    },
  };
});

const root = document.createElement("div");
const findText = (t: string) => vi.waitFor(() => expect(root.textContent).toContain(t));
const press = (label: string) => act(() => { [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent === label).at(-1)?.click(); });
function Harness({ open = true }: { open?: boolean }) {
  const { boot } = useBoot("acct", "acme", { section: "approvals", params: {} }, () => {});
  if (boot.state !== "ready") return null;
  return h(SessionProvider, { session: boot.session }, open ? h(WorkspaceAccessRequests, { org: "acme" }) : h("p", {}, "Another Portal view"), h(ConfirmHost, {}), h(ToastHost, {}));
}
const waiting = () => [{ id: "war_1", workspaceId: "ws_platform", workspaceName: "Platform", status: "pending", createdAt: Date.now() - 60_000,
  requester: { userId: "u_ines", name: "Ines Ferreira", email: "ines@acme.test" } }];
beforeEach(() => { state.waiting = waiting(); state.posts.length = 0; state.fail = false; state.listStatus = 200; state.reads = 0; state.holdList = undefined; state.holdRetry = undefined; state.holdDecision = undefined; state.attempts = 0; state.decisionUnavailable = false; state.queueReply = undefined; state.decisionReply = undefined; document.body.append(root); });
afterEach(() => { press("Cancel"); act(() => render(null, root)); root.remove(); });
const mount = () => act(() => render(h(Harness, { open: true }), root));

it("lists who is asking to join which workspace", async () => {
  mount();
  await findText("Ines Ferreira wants to join Platform");
  expect(root.textContent).toContain("Workspace access");
});

it("keeps Approve and Deny visible without hover: the row is marked and the stylesheet shows its actions", async () => {
  mount();
  await findText("Ines Ferreira wants to join Platform");
  expect(root.querySelector(".mini-lr.decide-row")).not.toBeNull();
  const css = readFileSync(join(process.cwd(), "src/portal.css"), "utf8");
  expect(css).toMatch(/\.portal-list \.decide-row \.mini-lr-actions\s*\{\s*opacity:\s*1;/);
});

it("renders nothing when no request is waiting", async () => {
  state.waiting = [];
  mount();
  await new Promise((r) => setTimeout(r, 30));
  expect(root.textContent).not.toContain("Workspace access");
});

it("retires only the confirmed workspace access row while waiting for refresh", async () => {
  state.waiting.push({ ...waiting()[0], id: "war_2", requester: { userId: "u_dana", name: "Dana", email: "dana@acme.test" } });
  let release!: () => void;
  state.holdList = new Promise<void>(resolve => { release = resolve; });
  mount();
  try {
    await findText("Ines Ferreira wants to join Platform");
    const oldApprove = [...root.querySelectorAll("button")].find(b => b.textContent === "Approve");
    expect(oldApprove).toBeDefined();
    await act(() => oldApprove?.click());
    await findText("Add Ines Ferreira to Platform?");
    expect(state.posts).toHaveLength(0);
    press("Approve");
    await findText("Ines Ferreira added to Platform");
    expect(state.posts).toEqual([{ path: "/workspaces/ws_platform/access-requests/war_1/decision", body: { decision: "approve" } }]);
    expect(root.textContent).not.toContain("Ines Ferreira wants to join Platform");
    expect(root.textContent).toContain("Dana wants to join Platform");
    act(() => oldApprove?.click());
    expect(root.textContent).not.toContain("Add Ines Ferreira to Platform?");
    expect(state.posts).toHaveLength(1);
  } finally { release(); }
  await vi.waitFor(() => expect(root.textContent).not.toContain("Ines Ferreira wants to join Platform"));
  expect(root.textContent).toContain("Dana wants to join Platform");
});

it("denies after a confirmation, and Cancel decides nothing", async () => {
  mount();
  await findText("Ines Ferreira wants to join Platform");
  press("Deny");
  await findText("Deny Ines Ferreira's request?");
  press("Cancel");
  await new Promise((r) => setTimeout(r, 20));
  expect(state.posts).toHaveLength(0);
  press("Deny");
  press("Deny");
  await findText("Request from Ines Ferreira denied");
  expect(state.posts[0].body).toEqual({ decision: "deny" });
});

it("says why a decision was refused and keeps the request", async () => {
  state.fail = true;
  mount();
  await findText("Ines Ferreira wants to join Platform");
  press("Approve");
  press("Approve");
  await findText("This request was already approved.");
  expect(root.textContent).toContain("wants to join Platform");
});

it.each(["success", "refusal"])("does not announce a workspace approval %s on the next view", async outcome => {
  let release = () => {};
  state.holdDecision = new Promise<void>(resolve => { release = resolve; });
  state.fail = outcome === "refusal";
  mount();
  try {
    await findText("Ines Ferreira wants to join Platform");
    act(() => {
      for (const b of [...root.querySelectorAll("button")]) if (b.textContent === "Dismiss") b.click();
    });
    press("Approve");
    await findText("Add Ines Ferreira to Platform?");
    press("Approve");
    await vi.waitFor(() => expect(state.attempts).toBe(1));
    act(() => { render(h(Harness, { open: false }), root); });
    await findText("Another Portal view");
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(root.textContent).not.toContain("Ines Ferreira added to Platform");
    expect(root.textContent).not.toContain("This request was already approved.");
    expect(state.attempts).toBe(1);
    expect(state.posts).toHaveLength(outcome === "success" ? 1 : 0);
  } finally { release(); }
});

it.each(["still pending", "not in the queue"])("checks without resending an unconfirmed workspace decision (%s)", async outcome => {
  state.decisionUnavailable = true;
  mount();
  await findText("Ines Ferreira wants to join Platform");
  press("Approve");
  await findText("Add Ines Ferreira to Platform?");
  press("Approve");
  await findText("Portal did not confirm this decision");
  expect(state.attempts).toBe(1);
  press("Approve");
  expect(root.textContent).not.toContain("Add Ines Ferreira to Platform?");
  if (outcome === "not in the queue") state.waiting = [{ ...waiting()[0], id: "war_new" }];
  const reads = state.reads;
  press("Check pending request");
  if (outcome === "not in the queue") {
    await findText("The original request is not in the pending list");
    press("Approve");
    expect(root.textContent).not.toContain("Add Ines Ferreira to Platform?");
  } else {
    await findText("This exact request is still pending");
    state.decisionUnavailable = false;
    press("Approve");
    await findText("Add Ines Ferreira to Platform?");
    expect(state.attempts).toBe(1);
    press("Approve");
    await vi.waitFor(() => expect(state.attempts).toBe(2));
  }
  expect(state.reads).toBeGreaterThanOrEqual(reads + 1);
  expect(state.posts).toHaveLength(outcome === "still pending" ? 1 : 0);
});

const incompleteQueues = ["missing list", "incomplete row"] as const;
const incompleteQueue = (kind: typeof incompleteQueues[number]) => kind === "missing list" ? { available: [] } :
  { available: [], toDecide: [{ ...waiting()[0], requester: { name: "Incomplete requester" } }] };

it.each(incompleteQueues)("P3747 offers recovery rather than an empty approval list for a %s", async kind => {
  state.queueReply = incompleteQueue(kind);
  mount();
  await vi.waitFor(() => expect(root.textContent, "Incomplete workspace approval data is unavailable, not empty").toContain("Could not check workspace access requests."));
  expect(root.textContent).not.toContain("wants to join");
  expect(state.reads).toBe(1);
  state.queueReply = { toDecide: [] };
  press("Retry workspace requests");
  await vi.waitFor(() => {
    expect(state.reads).toBe(2);
    expect(root.textContent).not.toContain("Workspace access");
  });
  expect(state.attempts).toBe(0);
});

it.each(incompleteQueues)("P3747 does not treat a %s as a missing exact request after a lost decision", async kind => {
  state.decisionUnavailable = true;
  mount();
  await findText("Ines Ferreira wants to join Platform");
  press("Approve");
  await findText("Add Ines Ferreira to Platform?");
  press("Approve");
  await findText("Portal did not confirm this decision");
  expect(state.attempts).toBe(1);

  state.queueReply = incompleteQueue(kind);
  press("Check pending request");
  await vi.waitFor(() => expect(root.textContent, "Incomplete workspace approval data is unavailable, not empty").toContain("Could not check whether the original request is still pending."));
  expect(root.textContent).not.toContain("The original request is not in the pending list");
  const control = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".decide-row button")].find(b => b.textContent === label);
  expect(control("Approve")?.disabled).toBe(true);
  expect(control("Deny")?.disabled).toBe(true);
  expect(control("Check pending request")?.disabled).toBe(false);

  state.queueReply = { toDecide: [] };
  press("Check pending request");
  await findText("The original request is not in the pending list as reviewed.");
  expect(root.textContent).toContain("This does not confirm how it was decided.");
  expect(control("Approve")?.disabled).toBe(true);
  expect(control("Deny")?.disabled).toBe(true);
  expect(state.attempts).toBe(1);

  state.queueReply = undefined;
  press("Check pending request");
  await findText("This exact request is still pending.");
  expect(control("Approve")?.disabled).toBe(false);
  expect(control("Deny")?.disabled).toBe(false);
  expect(state.reads).toBe(4);
  expect(state.attempts).toBe(1);
  expect(state.posts).toEqual([]);
});

it.each(["in flight", "unconfirmed"] as const)("keeps the same workspace decision fenced through a failed list refresh (%s)", async phase => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  state.decisionUnavailable = true;
  if (phase === "in flight") state.holdDecision = pending;
  mount();
  try {
    await findText("Ines Ferreira wants to join Platform");
    press("Approve");
    await findText("Add Ines Ferreira to Platform?");
    press("Approve");
    await vi.waitFor(() => expect(state.attempts).toBe(1));
    if (phase === "unconfirmed") await findText("Portal did not confirm this decision");
    state.listStatus = 503;
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await findText("Could not check workspace access requests.");
    expect(root.textContent).not.toContain("Ines Ferreira wants to join Platform");
    state.waiting.unshift({ ...waiting()[0], id: "war_2", requester: { userId: "u_dana", name: "Dana" } });
    state.listStatus = 200;
    press("Retry workspace requests");
    await findText("Ines Ferreira wants to join Platform");
    await findText("Dana wants to join Platform");
    const approve = (name = "Ines Ferreira") => [...root.querySelectorAll(".decide-row")]
      .find(row => row.textContent?.includes(name))?.querySelectorAll("button");
    const approvalButton = (name?: string) => [...approve(name) ?? []].find(button => button.textContent === "Approve");
    expect(approvalButton()?.disabled).toBe(true);
    expect(approvalButton("Dana")?.disabled).toBe(false);
    if (phase === "in flight") await act(async () => { release(); await pending; });
    await findText("Portal did not confirm this decision");
    press("Approve");
    expect(root.textContent).not.toContain("Add Ines Ferreira to Platform?");
    expect(state.attempts).toBe(1);
    press("Check pending request");
    await findText("This exact request is still pending");
    expect(approvalButton()?.disabled).toBe(false);
    expect(state.attempts).toBe(1);
    expect(state.posts).toEqual([]);
  } finally { release(); }
});

type DecisionReply = { id: string; workspaceId: string; createdAt: number; status: string; decidedAt: number };
const unconfirmedReplies: [string, (r: DecisionReply) => object][] = [
  ["missing decision receipt", () => ({})],
  ["empty request receipt", () => ({ request: {} })],
  ["different request", r => ({ request: { ...r, id: "war_2" } })],
  ["different same-named workspace", r => ({ request: { ...r, workspaceId: "ws_other_platform" } })],
  ["different creation time", r => ({ request: { ...r, createdAt: r.createdAt - 1 } })],
  ["opposite decision", r => ({ request: { ...r, status: "denied" } })],
  ["still pending", r => ({ request: { ...r, status: "pending" } })],
  ["invalid decision time", r => ({ request: { ...r, decidedAt: 0 } })],
];

it.each(unconfirmedReplies)("keeps this approved workspace request ready to check after a %s", async (kind, reply) => {
  const { id, workspaceId, createdAt } = state.waiting[0] as DecisionReply;
  state.waiting.push({ ...(state.waiting[0] as object), id: "war_2", workspaceId: "ws_other_platform",
    requester: { userId: "u_dana", name: "Dana" } });
  state.decisionReply = reply({ id, workspaceId, createdAt, status: "approved", decidedAt: Date.now() });
  mount();
  await findText("Ines Ferreira wants to join Platform");
  await act(async () => {
    for (const button of root.querySelectorAll("button")) if (button.textContent === "Dismiss") button.click();
  });
  const button = (name: string, label: string) => {
    const row = [...root.querySelectorAll(".decide-row")].find(candidate => candidate.textContent?.includes(name));
    return [...row?.querySelectorAll<HTMLButtonElement>("button") ?? []].find(b => b.textContent === label);
  };
  act(() => button("Ines Ferreira", "Approve")?.click());
  await findText("Add Ines Ferreira to Platform?");
  press("Approve");
  const success = "Ines Ferreira added to Platform";
  const uncertain = "Portal did not confirm this decision";
  await vi.waitFor(() => expect(root.textContent?.includes(success) || root.textContent?.includes(uncertain)).toBe(true));
  expect(root.textContent).not.toContain(success);
  expect(root.textContent).toContain(uncertain);
  expect(root.textContent).toContain("Ines Ferreira wants to join Platform");
  expect(button("Ines Ferreira", "Approve")?.disabled).toBe(true);
  expect(button("Ines Ferreira", "Deny")?.disabled).toBe(true);
  expect(button("Dana", "Approve")?.disabled).toBe(false);
  expect(state.reads).toBe(1);
  expect(state.posts).toEqual([{ path: "/workspaces/ws_platform/access-requests/war_1/decision", body: { decision: "approve" } }]);
  if (kind === "missing decision receipt") {
    press("Check pending request");
    await findText("This exact request is still pending.");
    expect(button("Ines Ferreira", "Approve")?.disabled).toBe(false);
    expect(state.reads).toBe(2);
    expect(state.attempts).toBe(1);
  }
});

it("words who the request goes to, and copes with a portal that does not know the endpoint", () => {
  expect(approverWords(["Priya Nair"])).toBe("Request goes to Priya Nair");
  expect(approverWords(["A", "B", "C"])).toBe("Request goes to A, B and C");
  expect(approverWords([])).toBe("Ask a workspace admin to add you");
  expect(sentWords(["Priya Nair", "B"])).toBe("Request sent to Priya Nair");
  expect(normWorkspaceAccess({})).toEqual({ available: [], mine: [], toDecide: [] });
});

it("words a pending request and keeps the request id Withdraw needs", () => {
  expect(pendingWords(["Priya Nair"])).toBe("Pending with Priya Nair");
  expect(pendingWords(["A", "B", "C"])).toBe("Pending with A, B or C");
  expect(pendingWords([])).toBe("Pending with a workspace admin");
  const { available } = normWorkspaceAccess({ available: [
    { workspaceId: "platform", name: "Platform", approvers: ["Priya Nair"], request: { id: "war_1", status: "pending" } },
    { workspaceId: "finance", name: "Finance", approvers: [], request: { status: "pending" } },
    { workspaceId: "ops", name: "Ops", approvers: [], request: { id: "war_9", status: "denied" } },
    { workspaceId: "legal", name: "Legal", approvers: [], request: null },
  ] });
  expect(available.map((a) => [a.workspaceId, a.requested, a.requestId])).toEqual([
    ["platform", true, "war_1"], ["finance", true, undefined], ["ops", false, undefined], ["legal", false, undefined],
  ]);
  expect(available.map((a) => "requestId" in a)).toEqual([true, false, false, false]);
});

it("offers approval-list recovery without recording a decision", async () => {
  state.listStatus = 503;
  mount();
  await findText("Could not check workspace access requests.");
  expect(root.textContent).not.toContain("wants to join");
  expect(state.reads).toBe(1);
  state.listStatus = 200;
  let finish!: () => void;
  state.holdRetry = new Promise<void>(resolve => { finish = resolve; });
  try {
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry workspace requests");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    expect(root.textContent, "Do not hide the workspace queue while retrying").toContain("Checking workspace access requests…");
    expect(root.textContent).not.toContain("wants to join");
    expect(state.reads).toBe(2);
  } finally { await act(async () => { finish(); }); }
  await findText("Ines Ferreira wants to join Platform");
  expect(root.textContent).not.toContain("Checking workspace access requests");
  expect(state.reads).toBe(2);
  expect(state.attempts).toBe(0);
  expect(state.posts).toHaveLength(0);
});

it("keeps the approval section hidden when an older Portal lacks the route", async () => {
  state.listStatus = 404;
  mount();
  await vi.waitFor(() => expect(state.reads).toBe(1));
  expect(root.textContent).not.toContain("Workspace access");
});

it.each(["withdrawn", "changed"] as const)("dismisses the old approval once the reviewed row is %s", async (change) => {
  mount();
  await findText("Ines Ferreira wants to join Platform");
  press("Approve");
  await findText("Add Ines Ferreira to Platform?");
  const oldConfirm = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent === "Approve").at(-1)!;
  state.waiting = change === "withdrawn" ? [] : [{ ...waiting()[0], workspaceName: "Renamed Platform" }];
  act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Add Ines Ferreira to Platform?"));
  act(() => oldConfirm.click());
  expect(state.posts).toHaveLength(0);
  if (change === "changed") {
    await findText("Ines Ferreira wants to join Renamed Platform");
    press("Approve");
    await findText("Add Ines Ferreira to Renamed Platform?");
    press("Approve");
    await findText("Ines Ferreira added to Renamed Platform");
    expect(state.posts).toHaveLength(1);
  }
});
