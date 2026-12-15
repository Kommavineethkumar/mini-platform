// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Kv } from "@mini/sdk";
import { coverageHostFixture } from "./coverage-host-fixture";
import { render } from "preact";
import { afterEach, expect, it, vi } from "vitest";
import { TaskSheet } from "../src/TaskSheet";
import { proposalPending } from "../src/proposalPending";
import { AssignedAgentPlanReview } from "../src/AssignedAgentPlanReview";
import { RevisedPlanDecision } from "../src/RevisedPlanDecision";
import type { BoardData, Task } from "../src/core";
import { boardApi, type AssignedAgentReviewPlan, type PortalClient } from "../src/portal";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const sdk = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const device: {host?: Pick<Kv,"get"|"compareExchange">; lastKey?: string} = {};
  const kv = {
    get: async (key: string, workspace: string) => device.host
      ? device.host.get(key,workspace) : values.get(JSON.stringify([workspace,key])),
    compareExchange: async (key: string, expected: unknown, next: unknown, workspace: string) => {
      if (device.host) {
        if (next !== undefined) device.lastKey=key;
        if (!device.host.compareExchange) throw new Error("host has no compareExchange");
        return device.host.compareExchange(key,expected,next,workspace);
      }
      key = JSON.stringify([workspace,key]);
      if (JSON.stringify(values.get(key)) !== JSON.stringify(expected)) return false;
      if (next === undefined) values.delete(key); else values.set(key, structuredClone(next));
      return true;
    },
  };
  return { values, device, mini: { on: () => () => {}, portal: { request: vi.fn() }, kv,
    context: { account: "a", org: "a/o", project: "a/p1", workspace: "a/w1" }, ui: { openView: vi.fn() } } };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));
const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "Old checks",
  column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "p", name: "Priya" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data = (personal = false): BoardData => ({
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], ...(personal ? { personal: true } : {}) },
  can: { write: true, delete: false, columns: false }, tasks: [task], people: [],
});
const first = "a".repeat(64), second = "b".repeat(64);
const root = document.createElement("div");
document.body.append(root);
afterEach(() => {
  render(null, root); sdk.values.clear(); sdk.device.host=undefined; sdk.device.lastKey=undefined;
  Object.assign(sdk.mini.context, {account:"a",org:"a/o",project:"a/p1",workspace:"a/w1"});
});
const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
async function click(text: string) {
  await act(async () => { const b = button(text); if (!b) throw new Error(`Missing button ${text}`); b.click(); });
}
async function notes(value: string) {
  await act(async () => {
    const n = must(root.querySelector<HTMLTextAreaElement>("#ts-notes"), "notes field");
    n.value = value;
    n.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function fixture() {
  let live = { ...task, title: "Teammate checklist" };
  let revision: string | undefined = first;
  let denied = false;
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path === "/tasks/t1") return { task: { ...live }, reviewedRevision: revision };
    if (method === "PATCH" && path === "/tasks/t1") {
      if (denied) throw Object.assign(new Error("You can no longer edit this task."), { code: "forbidden" });
      if (body?.reviewedRevision !== revision) throw Object.assign(new Error("Conflict"), { code: "conflict", detail: { reason: "reviewed_task_changed" } });
      live = { ...live, ...(typeof body?.notes === "string" ? { notes: body.notes } : {}) };
      return { task: { ...live } };
    }
    if (path.endsWith("/comments")) return { comments: [] };
    if (path.endsWith("/bots/members")) return { members: [] };
    return {};
  });
  return { request, patches: () => request.mock.calls.filter(c => c[0] === "PATCH"), live: () => live, set: (notes: string, rev?: string) => {
    live = { ...live, notes }; revision = rev;
  }, deny: () => { denied = true; } };
}
async function show(request: PortalClient["request"], options: { personal?: boolean; initial?: Task; person?: string; onDeleted?: (id: string) => void; onClose?: () => void } = {}) {
  const {account, org, workspace} = sdk.mini.context;
  const api = boardApi({ request }, { account, org, workspace });
  const saved = vi.fn();
  const initial = options.initial ?? task;
  await act(async () => { render(<TaskSheet task={initial} data={{ ...data(options.personal), tasks: [initial] }} meId={options.person ?? "p"} api={api} today="2026-12-03" agents={[]}
    onClose={options.onClose ?? (() => {})} onSaved={saved} onCommented={() => {}} onDeleted={options.onDeleted ?? (() => {})} />, root); });
  return saved;
}

it("retries an unavailable original Agent plan without leaving the task or making a decision", async () => {
  const plan = { id: "original", digest: first, output: "Checked original fixture plan", supportsChangeRequests: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const read = vi.fn<() => Promise<AssignedAgentReviewPlan>>()
    .mockRejectedValueOnce(new Error("Temporary read failure")).mockResolvedValueOnce(plan);
  const signoff = vi.fn(async (_method: "GET" | "POST", _plan: AssignedAgentReviewPlan) => false);
  const changes = vi.fn(async (_method: "GET" | "POST", _plan: AssignedAgentReviewPlan) => null);
  await act(() => render(<AssignedAgentPlanReview scope={scope} current={() => true} read={read}
    signoff={signoff} changes={changes} readRevision={async () => null} decideRevision={async () => null} />, root));
  await click("Open Agent text plan");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini could not verify an Agent text plan"));
  expect(root.textContent).not.toContain(plan.output);
  const retry = must(button("Retry Agent text plan"), "visible retry action");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain(plan.output));
  expect(read).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(button("Sign off on text plan")?.disabled).toBe(false));
  expect(signoff.mock.calls).toEqual([["GET", plan]]);
  expect(changes.mock.calls).toEqual([["GET", plan]]);
  expect(sdk.values.size).toBe(0);
});

it("rechecks an absent Agent plan without leaving the exact task or making a decision", async () => {
  const plan = { id: "original", digest: first, output: "Newly published fixture plan", supportsChangeRequests: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const read = vi.fn<() => Promise<AssignedAgentReviewPlan | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce(plan);
  const signoff = vi.fn(async (_method: "GET" | "POST", _plan: AssignedAgentReviewPlan) => false);
  const changes = vi.fn(async (_method: "GET" | "POST", _plan: AssignedAgentReviewPlan) => null);
  await act(() => render(<AssignedAgentPlanReview scope={scope} current={() => true} read={read}
    signoff={signoff} changes={changes} readRevision={async () => null} decideRevision={async () => null} />, root));
  await click("Open Agent text plan");
  await vi.waitFor(() => expect(root.textContent).toContain("No Agent text plan is available for this exact task version."));
  expect(read).toHaveBeenCalledTimes(1);
  expect(signoff).not.toHaveBeenCalled();
  const retry = must(button("Check again for Agent text plan"), "recheck absent plan");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(button("Sign off on text plan")?.disabled).toBe(false));
  expect(root.textContent).toContain(plan.output);
  expect(read).toHaveBeenCalledTimes(2);
  expect(signoff.mock.calls).toEqual([["GET", plan]]);
  expect(changes.mock.calls).toEqual([["GET", plan]]);
  expect(sdk.values.size).toBe(0);
});


it("keeps cancelled feedback on the original Agent plan private", async () => {
  const plan = { id: "original", digest: first, output: "Original plan", supportsChangeRequests: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const changes = vi.fn(async (method: "GET" | "POST", _plan: AssignedAgentReviewPlan, note?: string) => method === "POST" ? note ?? null : null);
  await act(() => render(<AssignedAgentPlanReview scope={scope} current={() => true} read={async () => plan}
    signoff={async () => false} changes={changes} readRevision={async () => null} decideRevision={async () => null} />, root));
  await click("Open Agent text plan");
  await vi.waitFor(() => expect(button("Request changes to text plan")?.disabled).toBe(false));
  const type = (value: string) => {
    const field = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Plan change feedback"]'));
    field.value = value; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await click("Request changes to text plan");
  await act(() => type("Draft not ready to send."));
  await act(async () => {
    must(button("Cancel change request")).click();
    must(button("Confirm change request")).click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const writes = () => changes.mock.calls.filter(([method]) => method === "POST");
  expect(writes()).toHaveLength(0);
  expect(sdk.values.size).toBe(0);
  await click("Request changes to text plan");
  await act(() => type("An earlier reason."));
  await act(async () => { type("Include the current verification notes."); must(button("Confirm change request")).click(); });
  await vi.waitFor(() => expect(writes()).toEqual([["POST", plan, "Include the current verification notes."]]));
  await vi.waitFor(() => expect(sdk.values.size).toBe(0));
});

it("keeps unfinished original-plan feedback private until composition ends", async () => {
  const plan = { id: "original", digest: first, output: "Original plan", supportsChangeRequests: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const changes = vi.fn(async (method: "GET" | "POST", _plan: AssignedAgentReviewPlan, note?: string) => method === "POST" ? note ?? null : null);
  await act(() => render(<AssignedAgentPlanReview scope={scope} current={() => true} read={async () => plan}
    signoff={async () => false} changes={changes} readRevision={async () => null} decideRevision={async () => null} />, root));
  await click("Open Agent text plan");
  await vi.waitFor(() => expect(button("Request changes to text plan")?.disabled).toBe(false));
  await click("Request changes to text plan");
  const field = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Plan change feedback"]'));
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const writes = () => changes.mock.calls.filter(([method]) => method === "POST");
  await act(() => type("Earlier feedback."));
  await act(async () => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    type("Unfinished feedback.");
    must(button("Confirm change request")).click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(writes()).toHaveLength(0);
  expect(sdk.values.size).toBe(0);
  await act(() => {
    field.value = "Completed feedback ✓";
    field.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await click("Confirm change request");
  await vi.waitFor(() => expect(writes()).toEqual([["POST", plan, "Completed feedback ✓"]]));
});

it("does not record a cancelled revised plan decision and sends the current feedback on a fresh review", async () => {
  const original = { id: "original", digest: first, output: "Original plan" };
  const plan = { id: "revised", digest: second, output: "Revised plan", originalResultId: original.id,
    version: 2 as const, publishedAt: 1, supportsRevisionDecision: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const decide = vi.fn(async (input?: Parameters<Parameters<typeof RevisedPlanDecision>[0]["decide"]>[0]) => input ?? null);
  await act(() => render(<RevisedPlanDecision scope={scope} original={original} plan={plan} current={() => true} decide={decide} />, root));
  await vi.waitFor(() => expect(button("Review revised plan sign-off")?.disabled).toBe(false));
  await click("Review revised plan sign-off");
  await act(async () => {
    must(button("Cancel revised decision")).click();
    must(button("Confirm revised plan sign-off")).click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(decide).toHaveBeenCalledTimes(1);
  expect(sdk.values.size).toBe(0);
  await click("Request changes to revised plan");
  const field = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Revised plan feedback"]'));
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => type("An earlier reason."));
  await act(async () => { type("Keep the verification note."); must(button("Confirm revised plan changes")).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Changes requested on the revised text plan."));
  expect(decide.mock.calls).toEqual([[undefined], [{decision: "changes-requested", feedback: "Keep the verification note."}]]);
  expect(sdk.values.size).toBe(0);
});

it("does not strand an unsent version decision when its review closes while saving the check", async () => {
  const original = { id: "original", digest: first, output: "Original plan" };
  const plan = { id: "revised", digest: second, output: "Revised plan", originalResultId: original.id,
    version: 2 as const, publishedAt: 1, supportsRevisionDecision: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const decide = vi.fn(async (input?: Parameters<Parameters<typeof RevisedPlanDecision>[0]["decide"]>[0]) => input ?? null);
  const cas = sdk.mini.kv.compareExchange;
  let settle!: () => void;
  const held = new Promise<void>(resolve => { settle = resolve; });
  const save = vi.spyOn(sdk.mini.kv, "compareExchange").mockImplementation(async (...args) => {
    if (args[2] !== undefined) await held;
    return cas(...args);
  });
  const openReview = () => act(() => render(<RevisedPlanDecision scope={scope} original={original} plan={plan} current={() => true} decide={decide} />, root));
  try {
    await openReview();
    await vi.waitFor(() => expect(button("Review revised plan sign-off")).toBeTruthy());
    await click("Review revised plan sign-off");
    await click("Confirm revised plan sign-off");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await act(() => render(null, root));
    await act(async () => { settle(); await held; });
    await openReview();
    await vi.waitFor(() => expect(Boolean(button("Review revised plan sign-off") || button("Check revised decision"))).toBe(true));
    expect(button("Check revised decision")).toBeUndefined();
    expect(sdk.values.size).toBe(0);
    expect(decide.mock.calls).toEqual([[undefined], [undefined]]);
    await click("Review revised plan sign-off");
    await click("Confirm revised plan sign-off");
    await vi.waitFor(() => expect(root.textContent).toContain("Signed off on the revised text plan."));
    expect(decide.mock.calls.filter(([input]) => !!input)).toEqual([[{ decision: "signed-off" }]]);
  } finally { settle(); save.mockRestore(); }
});

it("waits for the finished text before sending revised plan feedback", async () => {
  const original = { id: "original", digest: first, output: "Original plan" };
  const plan = { id: "revised", digest: second, output: "Revised plan", originalResultId: original.id,
    version: 2 as const, publishedAt: 1, supportsRevisionDecision: true };
  const scope = { account: "a", workspace: "a/w1", reviewer: "reviewer", task: "task", workflow: "workflow", revision: first };
  const decide = vi.fn(async (input?: Parameters<Parameters<typeof RevisedPlanDecision>[0]["decide"]>[0]) => input ?? null);
  await act(() => render(<RevisedPlanDecision scope={scope} original={original} plan={plan} current={() => true} decide={decide} />, root));
  await vi.waitFor(() => expect(button("Request changes to revised plan")?.disabled).toBe(false));
  await click("Request changes to revised plan");
  const field = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Revised plan feedback"]'));
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => type("Existing feedback"));
  await act(async () => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    type("Unfinished composition");
    must(button("Confirm revised plan changes")).click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(decide.mock.calls).toEqual([[undefined]]);
  expect(sdk.values.size).toBe(0);
  await act(() => {
    field.value = "Confirm the finished text ✓";
    field.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await click("Confirm revised plan changes");
  await vi.waitFor(() => expect(decide.mock.calls).toEqual([[undefined], [{ decision: "changes-requested", feedback: "Confirm the finished text ✓" }]]));
});

it("reviews current shared deletion and refuses a teammate change without falling back", async () => {
  let reviewedDeletion = first, commentCount = 1, title = "Exact shared task";
  const deleted = vi.fn();
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (path === "/tasks/t1/deletion-review" && method === "GET") return { taskId: "t1", title, commentCount, reviewedDeletion };
    if (path === "/tasks/t1/deletion-review" && method === "POST") {
      if (body?.reviewedDeletion !== reviewedDeletion) throw Object.assign(new Error("Changed"), { code: "conflict", status: 409 });
      return { ok: true };
    }
    if (path.endsWith("/comments")) return { comments: [] };
    return { members: [] };
  });
  await show(request as PortalClient["request"], { onDeleted: deleted });
  await click("Delete");
  await vi.waitFor(() => expect(root.textContent).toContain("Exact shared task"));
  expect(root.textContent).toContain("including 1 comment");
  expect(request.mock.calls.filter(c => c[0] === "POST" || c[0] === "DELETE")).toHaveLength(0);
  reviewedDeletion = second; commentCount = 2; title = "Teammate’s newer title";
  await click("Delete task");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was deleted"));
  expect(deleted).not.toHaveBeenCalled();
  expect(button("Delete task")).toBeUndefined();
  await click("Close review");
  await click("Delete");
  await vi.waitFor(() => expect(root.textContent).toContain("Teammate’s newer title"));
  expect(root.textContent).toContain("including 2 comments");
  await click("Delete task");
  await vi.waitFor(() => expect(deleted).toHaveBeenCalledExactlyOnceWith("t1"));
  expect(request.mock.calls.filter(c => c[0] === "POST" || c[0] === "DELETE")).toEqual([
    ["POST", "/tasks/t1/deletion-review", { reviewedDeletion: first }],
    ["POST", "/tasks/t1/deletion-review", { reviewedDeletion: second }],
  ]);
});

it("drops a late deletion preview if the account or project changes", async () => {
  let finish: (value: unknown) => void = () => {};
  const request = vi.fn(async (method: string, path: string) => {
    if (path === "/tasks/t1/deletion-review" && method === "GET") return new Promise(resolve => { finish = resolve; });
    if (path.endsWith("/comments")) return { comments: [] };
    return { members: [] };
  });
  await show(request as PortalClient["request"]);
  await click("Delete");
  expect(root.textContent).toContain("Checking the current shared task");
  Object.assign(sdk.mini.context, { account: "different", project: "different/p2" });
  await act(async () => { finish({ taskId: "t1", title: "Do not show the old preview", commentCount: 3, reviewedDeletion: first }); });
  expect(root.textContent).not.toContain("Do not show the old preview");
  expect(button("Delete task")).toBeUndefined();
  expect(request.mock.calls.filter(c => c[0] === "POST" || c[0] === "DELETE")).toHaveLength(0);
});

it("does not announce a lost deletion reply as successful or replay it", async () => {
  const deleted = vi.fn();
  const request = vi.fn(async (method: string, path: string) => {
    if (path === "/tasks/t1/deletion-review" && method === "GET") return { taskId: "t1", title: "Checklist", commentCount: 0, reviewedDeletion: first };
    if (path === "/tasks/t1/deletion-review" && method === "POST") throw new Error("Lost reply.");
    if (path.endsWith("/comments")) return { comments: [] };
    return { members: [] };
  });
  await show(request as PortalClient["request"], { onDeleted: deleted });
  await click("Delete");
  await vi.waitFor(() => expect(button("Delete task")).toBeDefined());
  await click("Delete task");
  await vi.waitFor(() => expect(root.textContent).toContain("Deletion wasn’t confirmed"));
  expect(deleted).not.toHaveBeenCalled();
  expect(button("Delete task")).toBeUndefined();
  expect(request.mock.calls.filter(c => c[0] === "POST" || c[0] === "DELETE")).toHaveLength(1);
});

it("does not offer an unreviewed shared delete when Portal is older", async () => {
  const request = vi.fn(async (method: string, path: string) => {
    if (path === "/tasks/t1/deletion-review") throw Object.assign(new Error("No such route"), { code: "not_found", status: 404 });
    if (path.endsWith("/comments")) return { comments: [] };
    return { members: [] };
  });
  await show(request as PortalClient["request"]);
  await click("Delete");
  await vi.waitFor(() => expect(root.textContent).toContain("could not open a deletion review"));
  expect(button("Delete task")).toBeUndefined();
  expect(request.mock.calls.filter(c => c[0] === "POST" || c[0] === "DELETE")).toHaveLength(0);
});

if (process.env.MINI_P162_DELETE_PORTAL) it("reviews deletion through a real disposable Team Board Portal", async () => {
  const origin = new URL(process.env.MINI_P162_DELETE_PORTAL!);
  const { MINI_P162_DELETE_OWNER: owner, MINI_P162_DELETE_PEER: peer, MINI_P162_DELETE_TASK: id } = process.env;
  if (!owner || !peer || !id || !/^[a-zA-Z0-9_-]+$/.test(id) || origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port) {
    throw new Error("Expected an isolated local Portal fixture.");
  }
  const card = `/tasks/${id}`;
  const review = `${card}/deletion-review`;
  const send = (token: string, method: string, route: string, body?: unknown) => new Promise<{ status: number; value: any }>((resolve, reject) => {
    const req = httpRequest(origin.origin + origin.pathname.replace(/\/$/, "") + route, { method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } }, res => {
      let payload = "";
      res.setEncoding("utf8"); res.on("data", part => { payload += part; });
      res.on("end", () => { try { resolve({ status: res.statusCode ?? 500, value: JSON.parse(payload) }); } catch (e) { reject(e); } });
    });
    req.setTimeout(3000, () => req.destroy(new Error("Local Portal timed out.")));
    req.on("error", reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const deleted = vi.fn();
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === "GET" && path !== review && path !== `${card}/comments`) return { members: [] };
    if (method !== "GET" && (method !== "POST" || path !== review)) throw new Error("Unexpected fixture write.");
    const { status, value } = await send(owner, method, path, body);
    if (status >= 400) throw { ...value.error, status };
    return value;
  });
  const cardView = await send(owner, "GET", card);
  expect(cardView.status).toBe(200);
  await show(request as PortalClient["request"], { initial: cardView.value.task, person: cardView.value.task.createdBy.id, onDeleted: deleted });
  await click("Delete");
  await vi.waitFor(() => expect(root.textContent).toContain("including 0 comments"));
  expect((await send(peer, "POST", `${card}/comments`, { body: "This comment arrived during the review." })).status).toBe(200);
  await click("Delete task");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was deleted"));
  expect(deleted).not.toHaveBeenCalled();
  expect((await send(peer, "GET", card)).value.comments).toHaveLength(1);
  await click("Close review");
  await click("Delete");
  await vi.waitFor(() => expect(root.textContent).toContain("including 1 comment"));
  await click("Delete task");
  await vi.waitFor(() => expect(deleted).toHaveBeenCalledExactlyOnceWith(id));
  expect((await send(peer, "GET", card)).status).toBe(404);
  expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(2);
});

it("retires Apply after a fast conflict and requires a fresh Team Board review", async () => {
  const f = fixture();
  const saved = await show(f.request as PortalClient["request"]);
  await notes("Keep my draft");
  await click("Review edits");
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  const old = must(button("Apply reviewed edits"), "old Apply");
  f.set("Old checks", second);
  await act(async () => {
    old.click();
    for (let n = 0; n < 15; n++) await Promise.resolve();
    old.click();
  });
  expect(f.patches()).toEqual([["PATCH", "/tasks/t1", { notes: "Keep my draft", reviewedRevision: first }]]);
  expect(saved).not.toHaveBeenCalled();
  await click("Load latest task");
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(f.patches().at(-1)).toEqual(["PATCH", "/tasks/t1", { notes: "Keep my draft", reviewedRevision: second }]);
});

it("reviews the current task, showing a teammate title and applying only the draft notes", async () => {
  const f = fixture();
  const saved = await show(f.request as PortalClient["request"]);
  await notes("New QA notes");
  await click("Review edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Teammate edit stays."));
  expect(root.textContent).toContain("Teammate checklist");
  expect(root.textContent).toContain("New QA notes");
  expect(f.patches()).toHaveLength(0);
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(f.patches()).toEqual([["PATCH", "/tasks/t1", { notes: "New QA notes", reviewedRevision: first }]]);
  expect(f.live().title).toBe("Teammate checklist");
});

it.each(["stale title", "stale notes", "missing task", "exact"] as const)(
  "keeps reviewed task edits until the reply confirms the submitted fields (%s)", async outcome => {
    const f = fixture();
    f.set("Teammate's saved notes", first);
    const mine = { title: "My reviewed checklist", notes: "  Keep this checklist item  " };
    const confirmed = { ...f.live(), title: mine.title, notes: mine.notes.trimEnd() };
    const stale = outcome === "missing task" ? {} : {
      task: {
        ...confirmed,
        ...(outcome === "stale title" ? { title: f.live().title } : {}),
        ...(outcome === "stale notes" ? { notes: f.live().notes } : {}),
      },
    };
    let attempts = 0;
    const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === "PATCH" && path === "/tasks/t1") return attempts++ === 0 ? stale : { task: confirmed };
      return f.request(method, path, body);
    });
    const closed = vi.fn();
    const saved = await show(request as PortalClient["request"], { onClose: closed });
    await act(() => {
      const t = must(root.querySelector<HTMLInputElement>('input[aria-label="Task title"]'));
      t.value = mine.title;
      t.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await notes(mine.notes);
    await click("Review edits");
    await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed"));
    const radio = (label: string) => must([...root.querySelectorAll("label")].find(node => node.textContent?.trim() === label)
      ?.querySelector<HTMLInputElement>("input"), label);
    await act(() => { radio("Use my title").click(); radio("Use my notes").click(); });
    await click("Apply reviewed edits");

    const patches = () => request.mock.calls.filter(([method]) => method === "PATCH");
    const reads = () => request.mock.calls.filter(([method, path]) => method === "GET" && path === "/tasks/t1");
    const submitted = ["PATCH", "/tasks/t1", { ...mine, reviewedRevision: first }];
    expect(patches()).toEqual([submitted]);
    expect(reads()).toHaveLength(1);
    if (outcome === "exact") {
      expect(saved).toHaveBeenCalledExactlyOnceWith(confirmed);
      expect(closed).toHaveBeenCalledOnce();
      return;
    }

    expect(saved).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(root.textContent).toContain("could not confirm these edits");
    expect(button("Apply reviewed edits")?.disabled).toBe(true);
    expect(root.querySelector<HTMLTextAreaElement>("#ts-notes")?.value).toBe(mine.notes);
    await click("Load latest task");
    await vi.waitFor(() => expect(radio("Use my notes").checked).toBe(true));
    expect(radio("Use my title").checked).toBe(true);
    expect(reads()).toHaveLength(2);
    expect(patches()).toEqual([submitted]);

    await click("Apply reviewed edits");
    expect(patches()).toEqual([submitted, submitted]);
    expect(saved).toHaveBeenCalledExactlyOnceWith(confirmed);
    expect(closed).toHaveBeenCalledOnce();
  },
);

it.each([
  { field:"notes", saved:" Keep the  review notes", draft:" Keep the  review notes \n" },
  { field:"title", saved:"Current checklist", draft:"\u0085Current checklist\u0085" },
] as const)("recognizes canonical Portal $field after an unconfirmed reviewed save without a resend", async ({ field, saved: words, draft }) => {
  const f = fixture();
  const initial = { ...task, title:f.live().title };
  let wrote = false;
  let latest = { ...initial };
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (path === "/tasks/t1" && method === "PATCH") {
      wrote = true;
      latest = { ...latest, [field]:words };
      return {}; // Portal kept the canonical text, but this response does not confirm the save.
    }
    if (path === "/tasks/t1" && method === "GET") return { task:latest, reviewedRevision:wrote ? second : first };
    return f.request(method, path, body);
  });
  const close = vi.fn();
  const saved = await show(request as PortalClient["request"], { initial, onClose:close });
  if (field === "notes") await notes(draft);
  else {
    await act(() => {
      const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Task title"]'));
      input.value = draft;
      input.dispatchEvent(new Event("input", { bubbles:true }));
    });
  }
  const reads = () => request.mock.calls.filter(([method, path]) => method === "GET" && path === "/tasks/t1");
  const writes = () => request.mock.calls.filter(([method]) => method !== "GET");
  await click("Review edits");
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(root.textContent).toContain("could not confirm these edits"));
  expect(reads()).toHaveLength(1);
  expect(writes()).toEqual([["PATCH", "/tasks/t1", { [field]:draft, reviewedRevision:first }]]);
  expect(close).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();

  await click("Load latest task");
  await vi.waitFor(() => expect(root.textContent).toContain(words));
  expect.soft(root.textContent, "canonical saved wording must not require resolving a conflict").not.toContain("Both versions changed");
  expect.soft(root.textContent).toContain("There are no remaining edits to apply.");
  expect.soft(root.textContent).not.toContain("Teammate edit stays.");
  await click("Apply reviewed edits");
  expect(reads()).toHaveLength(2);
  expect(writes()).toHaveLength(1);
  expect(latest[field]).toBe(words);
  const finish = button("Keep saved task and close");
  expect.soft(finish).toBeDefined();
  if (finish) {
    await act(() => finish.click());
    expect(close).toHaveBeenCalledOnce();
  }
  expect(saved).not.toHaveBeenCalled();
  expect(writes()).toHaveLength(1);
});

it.each([
  ["leading", " Review the release", "Review the release"],
  ["internal", "Review the release", "Review the release"],
] as const)("preserves meaningful Unicode $0 Notes spaces during reviewed edits", async (_where, distinct, teammate) => {
  const f = fixture();
  f.set(teammate, first);
  const initial = { ...task, title:f.live().title };
  const draft = distinct + " \n";
  const echoed = { ...initial, notes:distinct };
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "PATCH" && path === "/tasks/t1") return { task:echoed };
    return f.request(method, path, body);
  });
  const saved = await show(request as PortalClient["request"], { initial });
  await notes(draft);
  await click("Review edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed."));
  expect(button("Keep saved task and close")).toBeUndefined();
  const useMine = must([...root.querySelectorAll("label")].find(label => label.textContent?.trim() === "Use my notes")?.querySelector("input"));
  await act(() => useMine.click());
  await click("Apply reviewed edits");
  expect(request.mock.calls.filter(([method]) => method === "PATCH")).toEqual([["PATCH", "/tasks/t1", { notes:draft, reviewedRevision:first }]]);
  expect(saved).toHaveBeenCalledExactlyOnceWith(echoed);
});

it("uses the current conflict choice and retires the reviewed edit when going back", async () => {
  const f = fixture();
  f.set("Teammate notes", first);
  await show(f.request as PortalClient["request"]);
  await notes("My notes");
  const radio = (label: string) => must([...root.querySelectorAll("label")].find(node => node.textContent?.trim() === label)?.querySelector("input"), label);
  const ready = async () => {
    await click("Review edits");
    await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed"));
    await act(() => radio("Use my notes").click());
    return must(button("Apply reviewed edits"), "Apply reviewed edits");
  };
  let apply = await ready();
  await act(() => { radio("Keep latest notes").click(); apply.click(); });
  expect(f.patches()).toHaveLength(0);
  await act(() => radio("Use my notes").click());
  apply = must(button("Apply reviewed edits"));
  await act(() => { must(button("Back to editing")).click(); apply.click(); });
  expect(f.patches()).toHaveLength(0);
  apply = await ready();
  await act(() => { apply.click(); apply.click(); });
  expect(f.patches()).toEqual([["PATCH", "/tasks/t1", { notes: "My notes", reviewedRevision: first }]]);
});

it("does not retry a stale Apply and makes the reviewer choose after a contradictory edit", async () => {
  const f = fixture();
  await show(f.request as PortalClient["request"]);
  await notes("Run smoke tests");
  await click("Review edits");
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  f.set("Wait for the review", second);
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was saved"));
  expect(f.patches()).toHaveLength(1);
  await click("Load latest task");
  await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed"));
  expect(button("Apply reviewed edits")?.disabled).toBe(true);
  const radio = (prefix: string) => [...root.querySelectorAll("label")].find(label => label.textContent?.trim().startsWith(prefix))?.querySelector("input") as HTMLInputElement;
  await act(async () => { radio("Keep latest notes").click(); });
  expect(button("Apply reviewed edits")?.disabled).toBe(true);
  await act(async () => { radio("Use my notes").click(); });
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  await click("Apply reviewed edits");
  expect(f.patches()[1]?.[2]).toEqual({ notes: "Run smoke tests", reviewedRevision: second });
});

it("will not fall back to an unguarded save if Portal has no review token or access is lost", async () => {
  const f = fixture();
  await show(f.request as PortalClient["request"]);
  f.set("Old checks");
  await notes("My update");
  await click("Review edits");
  await vi.waitFor(() => expect(root.textContent).toContain("does not support"));
  expect(button("Apply reviewed edits")?.disabled).toBe(true);
  expect(f.patches()).toHaveLength(0);
  f.set("Old checks", first);
  await click("Load latest task");
  await vi.waitFor(() => expect(button("Apply reviewed edits")?.disabled).toBe(false));
  f.deny();
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(root.textContent).toContain("You can no longer edit"));
  expect(f.patches()).toHaveLength(1);
  expect(button("Apply reviewed edits")?.disabled).toBe(true);
});

it("does not offer the Portal review flow on a personal board", async () => {
  const f = fixture();
  await show(f.request as PortalClient["request"], { personal: true });
  await notes("Personal draft");
  expect(button("Review edits")).toBeUndefined();
});

it("opens the Agent proposal view with only the scoped task reference", async () => {
  const f = fixture();
  sdk.mini.ui.openView.mockClear();
  await show(f.request as PortalClient["request"], { initial: { ...task, projectId: "p1" } });
  await click("Draft proposal with Agent");
  expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "task-proposal", slot: "pane",
    params: { account: "a", org: "o", project: "p1", taskId: "t1" } });
  expect(f.patches()).toHaveLength(0);
});

const liveBase = process.env.MINI_P70_LOCAL_PORTAL;
function localClient(url: string, token: string): PortalClient["request"] {
  const base = new URL(url);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("A disposable loopback Portal is required");
  return (method, path, body) => new Promise((resolve, reject) => {
    if (path !== "/me" && !/^\/(?:tasks|orgs)\//.test(path)) { reject(new Error("Not a fixture route")); return; }
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(base.origin + base.pathname.replace(/\/$/, "") + path, {
      method, headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
    }, res => {
      let json = "";
      res.setEncoding("utf8");
      res.on("data", part => { json += part; });
      res.on("end", () => {
        try {
          const result = JSON.parse(json);
          if ((res.statusCode ?? 500) >= 400) reject({...result.error,status:res.statusCode});
          else resolve(result);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out")));
    req.on("error", reject);
    req.end(payload);
  });
}
if (liveBase) it("renders the two-teammate journey against a real disposable Portal", async () => {
  const peerToken = process.env.MINI_P70_PEER_TOKEN;
  const reviewToken = process.env.MINI_P70_REVIEWER_TOKEN;
  const id = process.env.MINI_P70_TASK_ID;
  if (!peerToken || !reviewToken || !id) throw new Error("Fixture identities and task are required");
  const path = `/tasks/${encodeURIComponent(id)}`;
  const review = localClient(liveBase, reviewToken);
  const peer = localClient(liveBase, peerToken);
  const initial = (await review<{ task: Task }>("GET", path)).task;
  const saved = await show(review, { initial });
  await notes("QA evidence from the reviewer");
  await peer("PATCH", path, { title: "New title from the other teammate" });
  await click("Review edits");
  await vi.waitFor(() => expect(root.textContent).toContain("New title from the other teammate"));
  await peer("PATCH", path, { notes: "The other teammate saved first" });
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was saved"));
  expect((await peer<{ task: Task }>("GET", path)).task.notes).toBe("The other teammate saved first");
  await click("Load latest task");
  await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed"));
  const mine = [...root.querySelectorAll("label")].find(label => label.textContent?.trim().startsWith("Use my notes"))?.querySelector("input");
  await act(async () => { mine?.click(); });
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect((await peer<{ task: Task }>("GET", path)).task).toMatchObject({
    title: "New title from the other teammate", notes: "QA evidence from the reviewer",
  });
});

async function useProposal(field: string, id: string) {
  const label = [...root.querySelectorAll("label")].find(el => el.textContent?.trim() === field);
  const element = label && document.getElementById(label.htmlFor) as HTMLSelectElement | null;
  if (!element) throw new Error(`Missing ${field}`);
  await act(async () => { element.value = id; element.dispatchEvent(new Event("change", { bubbles: true })); });
}

async function resolveTitle(text: string) {
  const radio = [...root.querySelectorAll("label")].find(el => el.textContent?.includes(text))?.querySelector("input");
  if (!radio) throw new Error(`Missing choice ${text}`);
  await act(async () => { radio.click(); });
}
const resolvedText = () => root.querySelector('[aria-label="Resolved edits"]')?.textContent;

it("compares the current proposal pair and applies only its latest conflict choice", async () => {
  const a = { id: "a", createdAt: 1, createdBy: { id: "1", name: "One" } };
  const b = { id: "b", createdAt: 1, createdBy: { id: "2", name: "Two" } };
  const c = { id: "c", createdAt: 1, createdBy: { id: "3", name: "Three" } };
  const people = [a, b, c];
  const request = vi.fn(async (_m: string, path: string, body?: { leftId?: string; rightId?: string }) => {
    if (path.endsWith("/edit-proposals")) return { proposals: people };
    if (path.endsWith("/preview")) return { taskId: "t1", left: people.find(p => p.id === body?.leftId),
      right: people.find(p => p.id === body?.rightId), mergeRevision: first, safePatch: {},
      conflicts: [{ field: "title", current: task.title, left: "First title", right: "Other title" }] };
    if (path.endsWith("/apply")) return { applied: true, task: { ...task, title: "Other title" } };
    if (path.endsWith("/comments")) return { comments: [] };
    return {};
  });
  await show(request as PortalClient["request"], { initial: { ...task, projectId: "p1" } });
  await click("Compare proposals");
  await vi.waitFor(() => expect(root.querySelector('option[value="a"]')).not.toBeNull());
  await useProposal("First proposal", a.id);
  await useProposal("Second proposal", b.id);
  const label = must([...root.querySelectorAll("label")].find(el => el.textContent?.trim() === "Second proposal"));
  const select = (id: string) => {
    const picker = must(document.getElementById(label.htmlFor)) as HTMLSelectElement;
    picker.value = id;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const compare = must(button("Compare"));
  await act(() => { select(c.id); compare.click(); });
  expect(request.mock.calls.filter(call => call[1].endsWith("/preview"))).toEqual([
    ["POST", "/tasks/t1/edit-proposals/preview", { leftId: "a", rightId: "c" }],
  ]);
  await vi.waitFor(() => expect(resolvedText()).toContain("Choose a value"));
  await resolveTitle("First title");
  const apply = must(button("Apply compared edits"));
  await act(() => { select(b.id); apply.click(); });
  expect(request.mock.calls.filter(call => call[1].endsWith("/apply"))).toHaveLength(0);
  await vi.waitFor(() => expect(button("Compare")?.disabled, root.textContent ?? "").toBe(false));
  await click("Compare");
  await vi.waitFor(() => expect(resolvedText() ?? "", root.textContent ?? "").toContain("Choose a value"));
  await resolveTitle("First title");
  const other = must([...root.querySelectorAll("label")].find(el => el.textContent?.includes("Other title"))?.querySelector("input"));
  await act(() => { other.click(); must(button("Apply compared edits")).click(); });
  expect(request.mock.calls.filter(call => call[1].endsWith("/apply"))).toEqual([
    ["POST", "/tasks/t1/edit-proposals/apply", { leftId: "a", rightId: "b", mergeRevision: first, choices: { title: "right" } }],
  ]);
});

it.each(["temporary failure", "no matching current task", "no changes recorded"] as const)(
  "keeps the confirmed proposal merge outcome separate from opening current task: %s", async scenario => {
    const initial = { ...task, projectId:"p1" };
    const merged = scenario !== "no changes recorded";
    const attempt = { requestId:"fixture-merge-001", mergeRevision:first };
    const receiptPath = `/tasks/${task.id}/edit-proposals/apply-receipts/${attempt.requestId}`;
    const receipts = proposalPending(sdk.mini.kv as Pick<Kv, "get" | "compareExchange">, {
      account:"a", workspace:"a/w1", project:"p1", actor:"p", task:task.id,
    });
    expect(await receipts.save(attempt)).toBe(true);
    const currentTask = { ...initial, title:"QA checklist revised by teammate", notes:"Different, newer verification notes", updatedAt:3 };
    let resolve!: (value: { task: Task }) => void;
    let refuse!: (error: Error) => void;
    const held = new Promise<{ task: Task }>((yes, no) => { resolve = yes; refuse = no; });
    let openReads = 0;
    const request = vi.fn(async (method: string, path: string) => {
      if (method !== "GET") throw new Error("This fixture never applies or records a merge again.");
      if (path === "/tasks/t1/edit-proposals") return { proposals:[], applyReceipts:true };
      if (path === receiptPath) return { ...attempt, taskId:task.id, applied:merged, recordedAt:2 };
      if (path === "/tasks/t1") {
        if (++openReads === 1) return held;
        return { task:currentTask };
      }
      if (path.endsWith("/comments")) return { comments:[] };
      return {};
    });
    const close = vi.fn();
    const saved = await show(request as PortalClient["request"], { initial, onClose:close });
    const receiptText = "Portal recorded this exact merge.";
    try {
      await click("Compare proposals");
      await vi.waitFor(() => expect(button("Check this exact merge")?.disabled).toBe(false));
      expect(root.textContent).not.toContain(receiptText);
      await click("Check this exact merge");
      await vi.waitFor(() => expect(button("Check this exact merge")).toBeUndefined());
      expect(await receipts.read()).toBeUndefined();
      expect(openReads).toBe(0);
      expect(saved).not.toHaveBeenCalled();

      if (!merged) {
        expect(root.textContent).toContain("Portal recorded that this review made no changes.");
        expect(root.textContent).not.toContain(receiptText);
        expect(button("Open latest task")).toBeUndefined();
        expect(request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
        return;
      }

      expect(root.textContent).toContain(receiptText);
      const open = must(button("Open latest task"));
      await act(() => { open.click(); open.click(); });
      expect(openReads).toBe(1);
      expect.soft(root.textContent, "the confirmed merge remains visible during the independent current-task read").toContain(receiptText);
      expect(button("Open latest task")?.disabled).toBe(true);
      expect(saved).not.toHaveBeenCalled();
      if (scenario === "temporary failure") {
        await act(() => refuse(new Error("Current task temporarily unavailable")));
      } else {
        await act(() => resolve({ task:{ ...currentTask, id:"unrelated-task" } }));
      }
      const error = scenario === "temporary failure" ? "Current task temporarily unavailable" : "Portal did not return the latest version of this task.";
      await vi.waitFor(() => expect(root.textContent).toContain(error));
      expect.soft(root.textContent, "failure to open the current task does not retract the exact merge confirmation").toContain(receiptText);
      expect(root.textContent).not.toContain(currentTask.notes);
      expect(button("Open latest task")?.disabled).toBe(false);
      expect(saved).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();

      await click("Open latest task");
      expect(openReads).toBe(2);
      await vi.waitFor(() => expect(saved).toHaveBeenCalledExactlyOnceWith(currentTask));
      expect(close).toHaveBeenCalledOnce();
      expect(request.mock.calls.filter(([, path]) => path === receiptPath)).toEqual([["GET", receiptPath]]);
      expect(request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
      expect(await receipts.read()).toBeUndefined();
    } finally {
      resolve({ task:currentTask });
    }
  },
);

it("does not apply Team Board proposals after closing their comparison", async () => {
  const left = { id: "a", createdAt: 1, createdBy: { id: "1", name: "First" } };
  const right = { id: "b", createdAt: 1, createdBy: { id: "2", name: "Second" } };
  const request = vi.fn(async (_method: string, path: string, _body?: unknown) => {
    if (path.endsWith("/edit-proposals")) return { proposals: [left, right] };
    if (path.endsWith("/preview")) return { taskId: task.id, left, right, mergeRevision: first, safePatch: { notes: "Reviewed notes" }, conflicts: [] };
    if (path.endsWith("/apply")) return { applied: true, task: { ...task, notes: "Reviewed notes" } };
    if (path.endsWith("/comments")) return { comments: [] };
    return {};
  });
  await show(request as PortalClient["request"], { initial: { ...task, projectId: "p1" } });
  const review = async () => {
    await click("Compare proposals");
    await vi.waitFor(() => expect(root.querySelector('option[value="a"]')).not.toBeNull());
    await useProposal("First proposal", left.id);
    await useProposal("Second proposal", right.id);
    await click("Compare");
    await vi.waitFor(() => expect(resolvedText()).toContain("Reviewed notes"));
  };
  const applies = () => request.mock.calls.filter(call => call[1].endsWith("/apply"));
  await review();
  const close = must(root.querySelector<HTMLButtonElement>('[role="dialog"][aria-label="Compare task proposals"] button[aria-label="Close"]'));
  await act(() => { close.click(); must(button("Apply compared edits")).click(); });
  expect(applies()).toEqual([]);

  await review();
  const apply = must(button("Apply compared edits"));
  await act(() => { apply.click(); apply.click(); });
  expect(applies()).toEqual([["POST", "/tasks/t1/edit-proposals/apply",
    { leftId: left.id, rightId: right.id, mergeRevision: first, choices: {} }]]);
});

it("stops an apply preview being reused when its selected pair changes", async () => {
  const a = { id: "a", createdAt: 1, createdBy: { id: "1", name: "First" } };
  const b = { id: "b", createdAt: 1, createdBy: { id: "2", name: "Second" } };
  const c = { id: "c", createdAt: 1, createdBy: { id: "3", name: "Third" } };
  const request = vi.fn(async (_m: string, path: string) => {
    if (path.endsWith("/edit-proposals")) return { proposals: [a, b, c] };
    if (path.endsWith("/preview")) return { taskId: "t1", left: a, right: b, mergeRevision: first, safePatch: { notes: "Accepted notes" }, conflicts: [] };
    if (path.endsWith("/comments")) return { comments: [] };
    return {};
  });
  await show(request as PortalClient["request"], { initial: { ...task, projectId: "p1" } });
  await click("Compare proposals");
  await vi.waitFor(() => expect(root.querySelector('option[value="a"]')).not.toBeNull());
  await useProposal("First proposal", a.id);
  await useProposal("Second proposal", b.id);
  expect(button("Compare")?.disabled, root.textContent ?? "").toBe(false);
  await click("Compare");
  await vi.waitFor(() => expect(resolvedText() ?? "", root.textContent ?? "").toContain("Accepted notes"));
  expect(button("Apply compared edits")?.disabled).toBe(false);
  await useProposal("Second proposal", c.id);
  expect(button("Apply compared edits")?.disabled).toBe(true);
  expect(resolvedText()).toBeUndefined();
  expect(request.mock.calls.filter(call => call[1].endsWith("/apply"))).toHaveLength(0);
});

if (liveBase) it("shows the changed title choice and saves exactly that comparison on a real Portal", async () => {
  const peerToken = process.env.MINI_P70_PEER_TOKEN;
  const reviewToken = process.env.MINI_P70_REVIEWER_TOKEN;
  const auditToken = process.env.MINI_P70_AUDIT_TOKEN;
  const org = process.env.MINI_P70_ORG_ID;
  const id = process.env.MINI_P70_PAIR_TASK;
  if (!peerToken || !reviewToken || !auditToken || !org || !id) throw new Error("Pair and fixture identities are required");
  const peer = localClient(liveBase, peerToken);
  const review = localClient(liveBase, reviewToken);
  const path = `/tasks/${encodeURIComponent(id)}`;
  const initial = (await review<{ task: Task }>("GET", path)).task;
  const propose = async (from: PortalClient["request"], draft: { title: string; notes?: string }) => {
    const { reviewedRevision } = await from<{ reviewedRevision: string }>("GET", path);
    const { proposal } = await from<{ proposal: { id: string } }>("POST", `${path}/edit-proposals`, { reviewedRevision, ...draft });
    return proposal.id;
  };
  const a = await propose(peer, { title: "Version A" });
  const b = await propose(review, { title: "Version B", notes: "Compatible QA notes" });
  const saved = await show(review, { initial });
  await click("Compare proposals");
  await vi.waitFor(() => expect(root.querySelector(`option[value="${a}"]`)).not.toBeNull());
  await useProposal("First proposal", a);
  await useProposal("Second proposal", b);
  await click("Compare");
  await vi.waitFor(() => expect(resolvedText()).toContain("Compatible QA notes"));
  expect(button("Apply compared edits")?.disabled).toBe(true);
  await resolveTitle("Version A");
  expect(resolvedText()).toContain("Title: Version A");
  await resolveTitle("Version B");
  expect(resolvedText()).toContain("Title: Version B");
  expect(resolvedText()).not.toContain("Version A");
  expect(resolvedText()).toContain("Compatible QA notes");
  expect((await peer<{ task: Task }>("GET", path)).task.title).toBe(initial.title);
  await click("Apply compared edits");
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const final = (await peer<{ task: Task }>("GET", path)).task;
  expect(final).toMatchObject({
    title: "Version B", notes: "Compatible QA notes", labels: initial.labels, column: initial.column,
  });
  const history = await localClient(liveBase, auditToken)<{ audit: { detail: { choices: { title: string } } }[] }>(
    "GET", `/orgs/${encodeURIComponent(org)}/audit?action=task.proposals.apply`);
  expect(history.audit).toHaveLength(1);
  expect(history.audit[0]?.detail.choices.title).toBe("right");
});

if (liveBase && process.env.MINI_P109_TASK) it("recovers the exact cross-team merge after reopen without replacing the newer task", async () => {
  const peerToken = process.env.MINI_P70_PEER_TOKEN;
  const partnerToken = process.env.MINI_P109_PARTNER;
  const partnerId = process.env.MINI_P109_PARTNER_ID;
  const id = process.env.MINI_P109_TASK;
  const neighbor = process.env.MINI_P109_NEIGHBOR;
  if (!peerToken || !partnerToken || !partnerId || !id || !neighbor) throw new Error("Missing disposable fixture identities.");
  const peer = localClient(liveBase, peerToken);
  const partner = localClient(liveBase, partnerToken);
  const path = `/tasks/${encodeURIComponent(id)}`;
  const initial = (await partner<{task: Task}>("GET", path)).task;
  const other = (await partner<{task: Task}>("GET", `/tasks/${encodeURIComponent(neighbor)}`)).task;
  const propose = async (from: PortalClient["request"], notes: string) => {
    const { reviewedRevision } = await from<{reviewedRevision: string}>("GET", path);
    const { proposal } = await from<{proposal: {id: string}}>("POST", `${path}/edit-proposals`, {reviewedRevision,notes});
    return proposal.id;
  };
  const first = await propose(peer, "Engineering selected notes");
  const second = await propose(partner, "QA selected notes");
  const binary = process.env.MINI_P109_HOST;
  const digest = process.env.MINI_P109_TEAMBOARD_SHA256;
  if (binary) {
    expect(process.env.MINI_P109_HOST_SHA256).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash("sha256").update(readFileSync(binary)).digest("hex")).toBe(process.env.MINI_P109_HOST_SHA256);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
  }
  const host = binary ? await coverageHostFixture(binary) : undefined;
  let secondHost: Awaited<ReturnType<typeof coverageHostFixture>> | undefined;
  type Running = Awaited<ReturnType<NonNullable<typeof host>["open"]>>;
  type HostContext = {account: string; org: string; workspace: string};
  let running: Running | undefined;
  let context: HostContext | undefined;
  const verify = async (runtime: Running) => {
    expect(await runtime.shell("GET","/apps/dev.mini.teamboard"))
      .toMatchObject({id:"dev.mini.teamboard",firstParty:true,enabled:true,sha256:digest});
  };
  const connect = async (runtime: Running, email: string, team: string): Promise<HostContext> => {
    const { id: account } = await runtime.shell("POST","/accounts",{
      portalUrl:new URL(liveBase).origin,email,password:"correct horse",
    });
    const org = process.env.MINI_P70_ORG_ID;
    if (!org) throw new Error("MINI_P70_ORG_ID is not set");
    const active = {account,org,workspace:`${account}/${team}`};
    await runtime.shell("PUT","/contexts/active",active);
    const install = await runtime.shell("POST","/apps/install",{source:{kind:"catalog",from:"local",packageId:"dev.mini.teamboard"},trustFirstParty:true});
    if (install.status === "review") {
      await runtime.shell("POST","/apps/install/confirm",{reviewId:install.review.id,
        grants:install.review.capabilities.filter((cap:{id:string;autoGranted:boolean}) =>
          !cap.autoGranted && ["portal.api","storage.kv"].includes(cap.id)).map((cap:{id:string}) => cap.id)});
    }
    await verify(runtime);
    return active;
  };
  const switchRenderer = async (runtime: Running, active: HostContext) => {
    Object.assign(sdk.mini.context,{...active,project:`${active.account}/${initial.projectId}`});
    sdk.device.host=await runtime.appKv();
  };
  const pending = async () => sdk.device.host && sdk.device.lastKey
    ? sdk.device.host.get(sdk.device.lastKey,sdk.mini.context.workspace) : [...sdk.values.values()][0];
  let writes = 0, checks = 0, wrongReceipt = true;
  const api = (async (method: Parameters<PortalClient["request"]>[0], route: string, body?: unknown) => {
    const got = running && context
      ? await running.teamboard(method,`/portal/${context.account}${route}`,body) : await partner(method, route, body);
    if (method === "POST" && route === `${path}/edit-proposals/apply`) {
      writes++;
      expect(body).toMatchObject({requestId:expect.any(String),choices:{notes:"right"}});
      const stored = await pending();
      expect(stored).toEqual({requestId:expect.any(String),mergeRevision:expect.stringMatching(/^[a-f0-9]{64}$/)});
      expect(JSON.stringify(stored)).not.toContain("QA selected notes");
      throw new Error("The synthetic merge reply was lost.");
    }
    if (method === "GET" && route.startsWith(`${path}/edit-proposals/apply-receipts/`)) {
      checks++;
      if (wrongReceipt) return {...got as object, taskId:neighbor} as typeof got;
    }
    return got;
  }) as PortalClient["request"];
  const reopen = async (request: PortalClient["request"], selected: Task, person: string) => {
    await act(async () => { render(null, root); });
    const saved = await show(request, {initial:selected,person});
    await click("Compare proposals");
    return saved;
  };
  try {
    if (host) {
      const team = process.env.MINI_P109_PARTNER_WS;
      if (!team || !initial.projectId || !process.env.MINI_P70_ORG_ID) throw new Error("Missing fixture scope.");
      running=await host.open();
      context=await connect(running,"merge-recovery@acme.test",team);
      await switchRenderer(running,context);
    }
    await reopen(api, initial, partnerId);
    await vi.waitFor(() => expect(root.querySelector(`option[value="${first}"]`)).not.toBeNull());
    await useProposal("First proposal",first);
    await useProposal("Second proposal",second);
    await click("Compare");
    await vi.waitFor(() => expect(root.textContent).toContain("QA selected notes"));
    await act(async () => {
      const radio = [...root.querySelectorAll("label")].find(l => l.textContent?.includes("QA selected notes"))?.querySelector("input");
      must(radio,"QA notes choice").click();
    });
    await click("Apply compared edits");
    await vi.waitFor(() => expect(root.textContent).toContain("The synthetic merge reply was lost."));
    expect(writes).toBe(1);
    const initialReceipt = await pending();
    expect(initialReceipt).toBeDefined();
    expect((await peer<{task: Task}>("GET",path)).task.notes).toBe("QA selected notes");
    await peer("PATCH",path,{notes:"Newer independent edit"});

    if (host && running && context) {
      await act(async () => { render(null,root); });
      const pid=running.pid;
      running=await host.restart();
      expect(running.pid).not.toBe(pid);
      expect((await running.shell("GET","/contexts")).active).toMatchObject(context);
      await verify(running);
      await switchRenderer(running,context);
      expect(await pending()).toEqual(initialReceipt);
    }
    await reopen(api,other,partnerId);
    await vi.waitFor(() => expect(root.textContent).toContain("No current proposals for this task."));
    expect(button("Check this exact merge")).toBeUndefined();
    if (binary && running && context) {
      const team = process.env.MINI_P109_PEER_WS;
      if (!team) throw new Error("Missing the second fixture scope.");
      secondHost=await coverageHostFixture(binary);
      const colleague=await secondHost.open();
      const otherContext=await connect(colleague,"priya@acme.test",team);
      const colleagueId=(await peer<{user:{id:string}}>("GET","/me")).user.id;
      const colleagueApi = ((method,route,body) => colleague.teamboard(method,`/portal/${otherContext.account}${route}`,body)) as PortalClient["request"];
      await act(async () => { render(null,root); });
      await switchRenderer(colleague,otherContext);
      expect(await pending()).toBeUndefined();
      await reopen(colleagueApi,initial,colleagueId);
      await vi.waitFor(() => expect(root.textContent).toContain("No current proposals for this task."));
      expect(button("Check this exact merge")).toBeUndefined();
      await act(async () => { render(null,root); });
      await switchRenderer(running,context);
    } else {
      await reopen(peer,initial,"different-reviewer");
      await vi.waitFor(() => expect(root.textContent).toContain("No current proposals for this task."));
      expect(button("Check this exact merge")).toBeUndefined();
    }
    const saved = await reopen(api,initial,partnerId);
    await vi.waitFor(() => expect(button("Check this exact merge")?.disabled).toBe(false));
    await click("Check this exact merge");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm this exact merge."));
    expect(await pending()).toEqual(initialReceipt);
    wrongReceipt = false;
    await click("Check this exact merge");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal recorded this exact merge."));
    expect(await pending()).toBeUndefined();
    expect(saved).not.toHaveBeenCalled();
    await click("Open latest task");
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({id,notes:"Newer independent edit"})));
    expect(writes).toBe(1);
    expect(checks).toBe(2);
    expect((await peer<{task: Task}>("GET",path)).task.notes).toBe("Newer independent edit");
  } finally {
    sdk.device.host=undefined; sdk.device.lastKey=undefined;
    try { await secondHost?.close(); } finally { await host?.close(); }
  }
}, 30000);

it("never submits a reviewed deletion after Cancel retires the review", async () => {
  const deleted = vi.fn();
  let revision = first;
  const request = vi.fn(async (method: string, path: string, _body?: unknown) => {
    if (path === "/tasks/t1/deletion-review" && method === "GET") {
      return { taskId: "t1", title: "Shared checklist", commentCount: 0, reviewedDeletion: revision };
    }
    if (path === "/tasks/t1/deletion-review" && method === "POST") return { ok: true };
    if (path.endsWith("/comments")) return { comments: [] };
    return { members: [] };
  });
  const writes = () => request.mock.calls.filter(([verb]) => verb === "POST" || verb === "DELETE");
  await show(request as PortalClient["request"], { onDeleted: deleted });
  await click("Delete");
  await vi.waitFor(() => expect(button("Delete task")).toBeDefined());
  const retired = must(button("Delete task"));
  const cancel = must([...root.querySelectorAll<HTMLButtonElement>(".mini-dialog button")].find(b => b.textContent === "Cancel"), "delete cancellation");
  await act(() => { cancel.click(); retired.click(); });
  expect(writes()).toEqual([]);
  expect(deleted).not.toHaveBeenCalled();

  revision = second;
  await click("Delete");
  await vi.waitFor(() => expect(button("Delete task")).toBeDefined());
  await click("Delete task");
  await vi.waitFor(() => expect(deleted).toHaveBeenCalledExactlyOnceWith("t1"));
  expect(writes()).toEqual([["POST", "/tasks/t1/deletion-review", { reviewedDeletion: second }]]);
});

it.each(["only a conflicting edit", "also a nonconflicting edit"] as const)("can explicitly finish Keep latest when there is %s", async scenario => {
  const f = fixture();
  f.set("Teammate notes", first);
  const onClose = vi.fn(() => render(null, root));
  const saved = await show(f.request as PortalClient["request"], {
    // The teammate already authored the title shown when editing opened; only Notes is in conflict.
    initial: { ...task, title: f.live().title }, onClose,
  });
  await notes("My notes");
  if (scenario === "also a nonconflicting edit") {
    await act(() => {
      const title = must(root.querySelector<HTMLInputElement>('[aria-label="Task title"]'));
      title.value = "My new title";
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await click("Review edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Both versions changed"));
  const keep = must([...root.querySelectorAll("label")].find(label => label.textContent?.trim() === "Keep latest notes")?.querySelector("input"));
  await act(() => keep.click());
  if (scenario === "also a nonconflicting edit") {
    expect(button("Keep saved task and close")).toBeUndefined();
    expect(button("Apply reviewed edits")?.disabled).toBe(false);
    expect(root.textContent).toContain("My new title");
    expect(f.patches()).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    return;
  }
  expect(root.textContent).toContain("There are no remaining edits to apply.");
  expect(onClose).not.toHaveBeenCalled();
  await click("Keep saved task and close");
  expect(onClose).toHaveBeenCalledOnce();
  expect(root.querySelector('[aria-label="Task title"]')).toBeNull();
  expect(f.patches()).toHaveLength(0);
  expect(saved).not.toHaveBeenCalled();
});

it.each(["outcome", "rationale"] as const)("keeps unsent decision %s when choosing to stay in the task sheet", async field => {
  const close = vi.fn();
  const text = field === "outcome" ? "My unsent decision wording" : "判断の理由";
  const current = { taskId: task.id, version: 1, baseVersion: null, status: "approved", current: true, superseded: false,
    owner: task.createdBy, outcome: "Current decision", rationale: "", evidence: [], reviewDate: null, reviewDue: false,
    createdBy: task.createdBy, createdAt: 1, decidedBy: task.createdBy, decidedAt: 1 };
  const request = vi.fn(async (method: string, path: string, _body?: unknown) => {
    if (method === "GET" && path === "/tasks/t1/decision") return {
      decision: { taskId: task.id, title: task.title, workspaceId: task.workspaceId, projectId: null },
      current, versions: [current], reviewedWork: [], canSuggest: true,
    };
    if (path.endsWith("/comments")) return { comments: [] };
    if (path.endsWith("/bots/members")) return { members: [] };
    return {};
  });
  const writes = () => request.mock.calls.filter(([method, path]) => method === "POST" && path === "/tasks/t1/decision/versions");
  await show(request as PortalClient["request"], { initial: { ...task, labels: ["Decision"] }, onClose: close });
  await vi.waitFor(() => expect(button("Suggest a change")).toBeDefined());
  await click("Suggest a change");
  const input = must(root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#dr-${field}`), "decision draft field");
  const closeSheet = must(root.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "sheet Close");
  const form = must(input.closest("form"), "decision draft form");
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await act(() => {
    if (field === "rationale") input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = text;
    if (field === "outcome") input.dispatchEvent(new Event("input", { bubbles: true }));
    closeSheet.click();
    submit();
  });
  expect(close).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
  await click("Keep editing");
  if (field === "rationale") await act(() => {
    input.value = text;
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(input.value).toBe(text);
  await act(() => { submit(); submit(); });
  expect(writes()).toEqual([["POST", "/tasks/t1/decision/versions", expect.objectContaining({ [field]: text })]]);
});

it.each([false, true])("keeps a reviewed field choice after a connection failure only at the same revision (changed: %s)", async changed => {
  const f = fixture();
  f.set("A teammate edited notes", first);
  const original = must(f.request.getMockImplementation());
  let firstWrite = true;
  f.request.mockImplementation(async (method, path, body) => {
    if (method === "PATCH" && path === "/tasks/t1" && firstWrite) {
      firstWrite = false;
      throw new Error("Portal connection temporarily unavailable");
    }
    return original(method, path, body);
  });
  await show(f.request as PortalClient["request"]);
  await notes("My exact edited notes");
  await click("Review edits");
  const mine = () => must([...root.querySelectorAll("label")].find(label => label.textContent?.trim().startsWith("Use my notes"))?.querySelector<HTMLInputElement>("input"));
  await vi.waitFor(() => expect(root.textContent).toContain("A teammate edited notes"));
  await act(() => mine().click());
  await click("Apply reviewed edits");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal connection temporarily unavailable"));
  expect(f.patches()).toHaveLength(1);
  if (changed) f.set("The teammate edited notes again", second);

  await click("Load latest task");
  await vi.waitFor(() => expect(mine().checked).toBe(!changed));
  expect(must(button("Apply reviewed edits")).disabled).toBe(changed);
  expect(f.patches()).toHaveLength(1);
  if (changed) await act(() => mine().click());
  await click("Apply reviewed edits");
  expect(f.patches()).toHaveLength(2);
  expect(f.patches()[1]?.[2]).toMatchObject({ notes: "My exact edited notes", reviewedRevision: changed ? second : first });
});
