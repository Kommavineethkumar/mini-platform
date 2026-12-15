// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentSendChecks } from "../src/ui/AssignedTaskPlan";

const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const ref = { account: "test", hostWorkspace: "test/work", orgId: "org", workspaceId: "work", projectId: "proj",
  boardId: "board", taskId: "plan-a", assigneeId: "alice", reviewedRevision: "a".repeat(64) };
const other = { ...ref, taskId: "plan-b" };
const row = (assignment: typeof ref) => ({ id: hash(assignment), at: 1000, ref: assignment, tracked: true });
const a = row(ref), b = row(other);
const index = `assigned-review-checks.v1.${hash([ref.account, ref.orgId, ref.hostWorkspace, ref.projectId, ref.assigneeId])}`;
const journal = `assigned-plan.v1.${a.id}`, sibling = `assigned-plan.v1.${b.id}`;
const receipt = { admissionId: "admission-a", resultId: "result-a", reviewerId: "teammate", reviewColumn: "review",
  previewDigest: "c".repeat(64), workflowRevision: "workflow" };
const pending = { v: 1, operationId: "d54f97e8-7414-4fae-9c99-e2e6bd40ce86",
  intentDigest: "a".repeat(64), planSave: { admissionId: "admission-a", digest: "b".repeat(64) }, reviewSend: receipt };
const otherPending = { ...pending, operationId: "e54f97e8-7414-4fae-9c99-e2e6bd40ce86", reviewSend: { ...receipt, resultId: "result-b" } };
const path = `/tasks/${ref.taskId}/assigned-agent/admissions/${pending.operationId}/review`;

type Keys = string[];
type Batch = { checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown>; expectedWorkspace: string };
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const buttons = (label: string) => [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === label);
const actOn = (label: string) => act(async () => { buttons(label)[0]?.click(); });
const confirmed = () => vi.waitFor(() => expect(root.textContent).toContain("Sent to Review · saved check not cleared"));
const gone = () => vi.waitFor(() => expect(root.querySelectorAll("li")).toHaveLength(1));

function fixture() {
  const saved = new Map<string, unknown>([[index, [a, b]], [journal, pending], [sibling, otherPending]]);
  const request = vi.fn(async (_account: string, method: string, route: string) => {
    if (method === "GET" && route === "/me") return { user: { id: ref.assigneeId } };
    if (method === "GET" && route === path) return { receipt };
    throw new Error("Unexpected Portal fixture request");
  });
  const scope = { account: ref.account, org: `${ref.account}/${ref.orgId}`, workspace: ref.hostWorkspace, project: `${ref.account}/${ref.projectId}` };
  let context = scope;
  let changed = () => {};
  const read = vi.fn(async (keys: Keys) => ({ values: Object.fromEntries(keys.filter(k => saved.has(k)).map(k => [k, structuredClone(saved.get(k))])) }));
  const apply = async (batch: Batch) => {
    if (!Object.entries(batch.checks).every(([k, v]) => v.present === saved.has(k) && JSON.stringify(v.value) === JSON.stringify(saved.get(k)))) return { swapped: false };
    for (const [k, v] of Object.entries(batch.entries)) saved.set(k, structuredClone(v));
    return { swapped: true };
  };
  const swap = vi.fn(apply);
  const single = vi.fn(async () => { throw new Error("An unguarded index write must not run"); });
  const model = vi.fn();
  const mini = {
    get context() { return context; }, portal: { request },
    kv: { get: async (k: string) => structuredClone(saved.get(k)), compareExchange: single }, model: { complete: model },
    on: (_event: string, callback: () => void) => { changed = callback; return () => {}; },
    cap: async (cap: string, op: string, args: { keys: Keys; expectedWorkspace: string } & Batch) => {
      expect(cap).toBe("storage.kv");
      expect(args.expectedWorkspace).toBe(ref.hostWorkspace);
      if (op === "getMany") { expect(args.keys).toEqual([index, journal]); return read(args.keys); }
      if (op === "compareExchangeMany") return swap(args);
      throw new Error("Unexpected local fixture capability");
    },
  } as unknown as Parameters<typeof AgentSendChecks>[0]["mini"];
  const mount = async () => { await act(async () => render(<AgentSendChecks mini={mini} />, root)); await vi.waitFor(() => expect(buttons("Check Agent send")).toHaveLength(2)); };
  const onlyOriginalReads = () => {
    expect(request.mock.calls).toEqual([[ref.account, "GET", "/me"], [ref.account, "GET", "/me"], [ref.account, "GET", path]]);
    expect(single).not.toHaveBeenCalled(); expect(model).not.toHaveBeenCalled();
  };
  return { saved, mini, request, read, swap, apply, mount, onlyOriginalReads,
    leave: () => { context = { ...scope, project: "test/other" }; changed(); } };
}

it("keeps a confirmed check on a local refusal, then clears only it with a local Retry", async () => {
  const f = fixture();
  f.swap.mockResolvedValueOnce({ swapped: false });
  await f.mount();
  await actOn("Check Agent send");
  await confirmed();
  expect(buttons("Check Agent send")).toHaveLength(1);
  expect(f.saved.get(index)).toEqual([a, b]);
  const retry = need(buttons("Retry local cleanup")[0], "Retry local cleanup button");
  await act(async () => { retry.click(); retry.click(); });
  await gone();
  expect(f.swap).toHaveBeenCalledTimes(2);
  expect(f.swap.mock.lastCall?.[0]).toEqual({ expectedWorkspace: ref.hostWorkspace,
    checks: { [index]: { present: true, value: [a, b] }, [journal]: { present: true, value: pending } }, entries: { [index]: [b] }, agentReviewFact: { author: ref.assigneeId, project: ref.projectId, pending: true } });
  expect(f.saved.get(index)).toEqual([b]);
  expect(f.saved.get(journal)).toEqual(pending);
  expect(f.saved.get(sibling)).toEqual(otherPending);
  f.onlyOriginalReads();
});

it("rechecks exact local absence after a committed cleanup loses its response", async () => {
  const f = fixture();
  f.swap.mockImplementationOnce(async args => { await f.apply(args); throw new Error("Lost local reply"); });
  await f.mount();
  await actOn("Check Agent send");
  await gone();
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.swap).toHaveBeenCalledTimes(1);
  expect(f.saved.get(index)).toEqual([b]);
  expect(f.saved.get(journal)).toEqual(pending);
  f.onlyOriginalReads();
});

it.each(["row", "journal"] as const)("does not clear a replacement %s after Portal confirms the old send", async (target) => {
  const f = fixture();
  f.swap.mockResolvedValueOnce({ swapped: false });
  await f.mount(); await actOn("Check Agent send"); await confirmed();
  const replacement = target === "row" ? [{ ...a, at: a.at + 1 }, b] : { ...pending, operationId: otherPending.operationId };
  f.saved.set(target === "row" ? index : journal, replacement);
  await actOn("Retry local cleanup");
  await vi.waitFor(() => expect(buttons("Retry local cleanup")[0]?.disabled).toBe(false));
  expect(f.saved.get(target === "row" ? index : journal)).toEqual(replacement);
  expect(f.swap).toHaveBeenCalledTimes(1);
  f.onlyOriginalReads();
});

it("leaves a replacement admission inserted between the fresh read and the atomic clear", async () => {
  const f = fixture();
  const replacement = { ...pending, operationId: otherPending.operationId };
  f.swap.mockImplementationOnce(args => { f.saved.set(journal, replacement); return f.apply(args); });
  await f.mount(); await actOn("Check Agent send"); await confirmed();
  expect(f.swap).toHaveBeenCalledTimes(1);
  expect(f.saved.get(index)).toEqual([a, b]);
  expect(f.saved.get(journal)).toEqual(replacement);
  expect(f.saved.get(sibling)).toEqual(otherPending);
  f.onlyOriginalReads();
});

it("does not write when the project changes while the local retry snapshot is pending", async () => {
  const f = fixture();
  f.swap.mockResolvedValueOnce({ swapped: false });
  await f.mount(); await actOn("Check Agent send"); await confirmed();
  let finish!: () => void;
  f.read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ values: { [index]: [a, b], [journal]: pending } }); }));
  await actOn("Retry local cleanup");
  await vi.waitFor(() => expect(finish).toBeDefined());
  await act(async () => { f.leave(); finish(); });
  expect(root.querySelectorAll("li")).toHaveLength(0);
  expect(f.saved.get(index)).toEqual([a, b]);
  expect(f.swap).toHaveBeenCalledTimes(1);
  f.onlyOriginalReads();
});

it("leaves an unreadable local snapshot and a mismatched Portal receipt unresolved", async () => {
  const f = fixture();
  f.read.mockResolvedValueOnce({ values: { [journal]: pending } });
  await f.mount(); await actOn("Check Agent send"); await confirmed();
  expect(f.swap).not.toHaveBeenCalled();
  expect(f.saved.get(index)).toEqual([a, b]);
  f.onlyOriginalReads();
  render(null, root);
  const otherFixture = fixture();
  otherFixture.request.mockImplementation(async (_account, _method, route) => route === "/me"
    ? { user: { id: ref.assigneeId } } : { receipt: { ...receipt, resultId: "replacement" } });
  await otherFixture.mount(); await actOn("Check Agent send");
  await vi.waitFor(() => expect(root.textContent).toContain("Agent could not confirm this send."));
  expect(buttons("Retry local cleanup")).toHaveLength(0);
  expect(otherFixture.read).not.toHaveBeenCalled(); expect(otherFixture.swap).not.toHaveBeenCalled();
  otherFixture.onlyOriginalReads();
});
