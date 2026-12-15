// @vitest-environment happy-dom
import { execFile } from "node:child_process";
import { request } from "node:http";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { findOwnedPacketCheck, finishOwnedPacketCheck } from "../../browser/src/packetChecks";
import { makePacketDraft, readPacketDraft, replacePacketDraft, reservePacketDraftSend } from "../../browser/src/packetDraftJournal";
import { publishPacket } from "../../browser/src/portalShare";
import { MiniApiError } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSendChecks, AssignedTaskPlan } from "../src/ui/AssignedTaskPlan";
import { AssignedPlanRevision } from "../src/ui/AssignedPlanRevision";
import type { Mini } from "@mini/sdk";

const root = document.createElement("div");
const otherRoot = document.createElement("div");
document.body.append(root, otherRoot);
afterEach(() => { act(() => { render(null, root); render(null, otherRoot); }); });

const seed = { account: "fixture", hostWorkspace: "fixture/work", orgId: "org", workspaceId: "work",
  projectId: null, boardId: "board", taskId: "task", assigneeId: "alice", reviewedRevision: "a".repeat(64) };
type Assignment = Omit<typeof seed, "projectId"> & { projectId: string | null };
type MiniBridge = Pick<Mini, "context" | "portal" | "model" | "on" | "onViewParams" | "kv"> & Partial<Pick<Mini, "cap">>;
const fixture = (assignment: Assignment, portal: ReturnType<typeof vi.fn>) => {
  let ctx = { account: assignment.account, org: `${assignment.account}/${assignment.orgId}`, workspace: assignment.hostWorkspace,
    project: assignment.projectId ? `${assignment.account}/${assignment.projectId}` : undefined };
  let onCtx = () => {};
  const complete = vi.fn(async function* () { yield { type: "text", text: "Verified fixture plan" }; yield { type: "done", stopReason: "stop" }; });
  const journal = new Map<string, unknown>();
  const mini = { get context() { return ctx; }, portal: { request: portal }, kv: {
    get: async (k: string) => structuredClone(journal.get(k)),
    compareExchange: async (k: string, before: unknown, next: unknown) => {
      if (JSON.stringify(journal.get(k)) !== JSON.stringify(before)) return false;
      journal.set(k, structuredClone(next)); return true;
    },
  }, model: { complete, catalog: vi.fn(async () => ({
    textOnlyOnce: true, models: [{ provider: "fixture", kind: "openai_compatible", id: "fixture-model", name: "Fixture model" }],
  })) }, on: (_event: string, cb: () => void) => { onCtx = cb; return () => {}; }, onViewParams: () => () => {} } as unknown as MiniBridge;
  return { mini, complete, journal, switchWorkspace: () => { ctx = { ...ctx, workspace: "fixture/other" }; onCtx(); } };
};
const mount = (mini: MiniBridge, assignment: Assignment, container = root) =>
  act(async () => render(h(AssignedTaskPlan, { mini, params: { assignment } }), container));
const waitText = (s: string, container = root) => vi.waitFor(() => expect(container.textContent).toContain(s));
const choose = () => act(async () => {
  const select = need(root.querySelector("select"), "select");
  select.value = "0"; select.dispatchEvent(new Event("change", { bubbles: true }));
});
const instructions = (value: string) => act(async () => {
  const field = need(root.querySelector("textarea"), "textarea");
  field.value = value; field.dispatchEvent(new Event("input", { bubbles: true }));
});
const start = () => act(async () => {
  const b = [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === "Draft plan");
  expect(b).toBeDefined(); b?.click();
});

describe("initial assigned-plan recovery", () => {
  const preflight = "/tasks/task/assigned-agent/preflight";
  const readCard = "/tasks/task";
  const reply = { reviewedRevision: seed.reviewedRevision, task: {
    id: seed.taskId, orgId: seed.orgId, workspaceId: seed.workspaceId, projectId: seed.projectId, boardId: seed.boardId,
    assignee: "user:alice", title: "Recovered reviewed card", notes: "Original task notes",
  } };
  const retry = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry assignment check");
  const expectedProof = { orgId: seed.orgId, workspaceId: seed.workspaceId, projectId: seed.projectId,
    boardId: seed.boardId, assigneeId: seed.assigneeId, reviewedRevision: seed.reviewedRevision };
  const requestShape = (portal: ReturnType<typeof vi.fn>) => portal.mock.calls.map(([account, method, path]) => [account, method, path]);

  it.each(["preflight", "task read"] as const)("can retry a transient %s without changing the reviewed assignment", async where => {
    let failed = false;
    const portal = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
      if (!failed && path === (where === "preflight" ? preflight : readCard)) {
        failed = true;
        throw where === "preflight" ? new MiniApiError("network_error", "Fixture cannot connect")
          : new MiniApiError("internal", "Fixture temporarily unavailable", 503);
      }
      if (method === "POST" && path === preflight) return { verified: true };
      if (method === "GET" && path === readCard) return reply;
      throw new Error("Unexpected fixture operation");
    });
    const f = fixture(seed, portal);
    await mount(f.mini, seed);
    await waitText("Assignment unavailable");
    expect(retry(), "a recoverable failed check has a retry").toBeDefined();
    expect(root.textContent).not.toContain(reply.task.notes);
    expect(root.textContent).not.toContain("Draft plan");
    expect(f.mini.model.catalog).not.toHaveBeenCalled();
    const button = need(retry(), "retry");
    await act(async () => { button.click(); button.click(); });
    await waitText(reply.task.title);
    await waitText("Fixture model (fixture)");
    expect(retry()).toBeUndefined();
    const pre = ["fixture", "POST", preflight], get = ["fixture", "GET", readCard];
    expect(requestShape(portal)).toEqual(where === "preflight" ? [pre, pre, get] : [pre, get, pre, get]);
    expect(portal.mock.calls.filter(([, , path]) => path === preflight).map(([, , , body]) => body)).toEqual([expectedProof, expectedProof]);
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.journal.size).toBe(0);
  });

  it("does not offer the old retry after permission was denied or the reviewed revision changed", async () => {
    for (const changed of [false, true]) {
      const portal = vi.fn(async (_account: string, method: string) => {
        if (method === "POST" && !changed) throw new MiniApiError("forbidden", "Fixture refused", 403);
        if (method === "POST") return { verified: true };
        return { ...reply, reviewedRevision: "b".repeat(64) };
      });
      const f = fixture(seed, portal);
      await mount(f.mini, seed);
      await waitText("Assignment unavailable");
      expect(retry()).toBeUndefined();
      expect(root.textContent).not.toContain(reply.task.notes);
      expect(f.mini.model.catalog).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.journal.size).toBe(0);
    }
  });

  it("does not read a task after a pending assignment retry leaves its workspace", async () => {
    let finish!: (value: { verified: true }) => void;
    const pending = new Promise<{ verified: true }>(resolve => { finish = resolve; });
    const portal = vi.fn().mockRejectedValueOnce(new MiniApiError("timeout", "Fixture timed out")).mockReturnValueOnce(pending);
    const f = fixture(seed, portal);
    try {
      await mount(f.mini, seed);
      await waitText("Assignment unavailable");
      await act(async () => { need(retry(), "retry").click(); });
      await vi.waitFor(() => expect(portal).toHaveBeenCalledTimes(2));
      await act(async () => { f.switchWorkspace(); finish({ verified: true }); await pending; });
      expect(root.textContent).toContain("Assignment unavailable");
      expect(retry()).toBeUndefined();
      expect(requestShape(portal)).toEqual([["fixture", "POST", preflight], ["fixture", "POST", preflight]]);
      expect(f.mini.model.catalog).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.journal.size).toBe(0);
    } finally { finish({ verified: true }); }
  });
});

it("keeps the verified assignment and private instructions when retrying the model list", async () => {
  const portal = vi.fn(async (_account: string, method: string, path: string) => {
    if (method === "POST" && path.endsWith("/preflight")) return { verified: true };
    return { reviewedRevision: seed.reviewedRevision, task: {
      id: seed.taskId, orgId: seed.orgId, workspaceId: seed.workspaceId, projectId: seed.projectId,
      boardId: seed.boardId, assignee: `user:${seed.assigneeId}`, title: "Confirmed card", notes: "Card notes",
    } };
  });
  const f = fixture(seed, portal);
  const catalog = vi.mocked(f.mini.model.catalog);
  catalog.mockRejectedValueOnce(new Error("Temporary catalog outage"));
  await mount(f.mini, seed);
  await waitText("Mini could not load text models");
  expect(root.textContent).toContain("Confirmed card");
  const button = (name: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  expect(button("Draft plan").disabled).toBe(true);
  await instructions("Keep my private notes");
  const retry = button("Retry models");
  await act(async () => { retry.click(); retry.click(); });
  await waitText("Fixture model (fixture)");
  expect(root.querySelector("textarea")?.value).toBe("Keep my private notes");
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(portal).toHaveBeenCalledTimes(2);
  expect(f.complete).not.toHaveBeenCalled();
});

it("ignores a late model retry after the workspace changes", async () => {
  const portal = vi.fn(async (_account: string, method: string) => method === "POST" ? { verified: true } : {
    reviewedRevision: seed.reviewedRevision, task: {
      id: seed.taskId, orgId: seed.orgId, workspaceId: seed.workspaceId, projectId: seed.projectId,
      boardId: seed.boardId, assignee: `user:${seed.assigneeId}`, title: "Confirmed card", notes: "Card notes",
    },
  });
  const f = fixture(seed, portal);
  const catalog = vi.mocked(f.mini.model.catalog);
  let finish!: (value: Awaited<ReturnType<typeof catalog>>) => void;
  catalog.mockRejectedValueOnce(new Error("Temporary catalog outage"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount(f.mini, seed);
  await waitText("Mini could not load text models");
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry models"), "Retry models");
  await act(async () => { retry.click(); f.switchWorkspace(); finish({ textOnlyOnce: true, models: [], providers: [] }); });
  expect(root.textContent).toContain("Assignment unavailable");
  expect(root.textContent).not.toContain("Confirmed card");
  expect(root.textContent).not.toContain("No supported text model");
  expect(f.complete).not.toHaveBeenCalled();
});

it.each(["finished composition", "latest model"] as const)("drafts the assigned plan using its exact reviewed inputs: %s", async scenario => {
  const portal = vi.fn(async (_account: string, method: string, path: string, body?: { operationId?: string; intentDigest?: string }) => {
    if (path.endsWith("/preflight")) return { verified: true };
    if (method === "POST" && path.endsWith("/admissions")) return { newAdmission: true, admission: {
      id: "admitted", taskId: seed.taskId, assigneeId: seed.assigneeId, reviewedRevision: seed.reviewedRevision,
      operationId: body?.operationId, intentDigest: body?.intentDigest,
    } };
    if (method !== "GET") throw Error("Unexpected fixture write");
    return { reviewedRevision: seed.reviewedRevision, task: { id: seed.taskId, orgId: seed.orgId, workspaceId: seed.workspaceId,
      projectId: seed.projectId, boardId: seed.boardId, assignee: "user:alice", title: "Reviewed task", notes: "Reviewed task notes" } };
  });
  const f = fixture(seed, portal);
  vi.mocked(f.mini.model.catalog).mockResolvedValue({ textOnlyOnce: true, providers: [], models: [
    { provider: "first-provider", kind: "openai_compatible", id: "first-model" },
    { provider: "second-provider", kind: "openai_compatible", id: "second-model" },
  ] });
  const complete = vi.spyOn(f.mini.model, "complete");
  await mount(f.mini, seed);
  await waitText("second-model (second-provider)");
  await choose();
  await instructions("Earlier instructions that must not be used.");
  const draft = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Draft plan"), "Draft plan");
  const field = need(root.querySelector("textarea"), "planning instructions");
  const input = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const admitted = () => portal.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/admissions"));
  const final = "確認済みの手順をまとめる";
  if (scenario === "finished composition") {
    const oldDraft = draft();
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input("確認中");
      oldDraft.click();
    });
    expect(root.textContent, "composition must not begin the plan").not.toContain("Working on the current request");
    expect(admitted()).toEqual([]);
    expect(f.journal.size).toBe(0);
    expect(complete).not.toHaveBeenCalled();
    expect(draft().disabled).toBe(true);
    await act(() => { field.value = final; field.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await act(() => { draft().click(); draft().click(); });
  } else {
    const choice = need(root.querySelector("select"), "model select");
    await act(() => {
      choice.value = "1";
      choice.dispatchEvent(new Event("change", { bubbles: true }));
      input(final);
      draft().click(); draft().click();
    });
  }
  await waitText("Verified fixture plan");
  expect(admitted()).toHaveLength(1);
  expect(complete).toHaveBeenCalledTimes(1);
  const call = need(complete.mock.calls[0]?.[0], "reviewed fixture model request");
  expect(call).toMatchObject({ textOnly: true, tools: [],
    provider: scenario === "latest model" ? "second-provider" : "first-provider",
    model: scenario === "latest model" ? "second-model" : "first-model" });
  expect(JSON.parse(String(call.messages[0]?.content))).toEqual({
    instruction: final, card: { title: "Reviewed task", notes: "Reviewed task notes" },
  });
  const recorded = need(admitted()[0]?.[3], "admission binding");
  expect(recorded.intentDigest).toBe(createHash("sha256").update(JSON.stringify([recorded.operationId, call])).digest("hex"));
  expect(portal.mock.calls.filter(([, , path]) => /\/(result|review)$/.test(path))).toEqual([]);
});

it("retries private revision records without saving or publishing", async () => {
  const source = { account: seed.account, hostWorkspace: seed.hostWorkspace, projectId: null, ownerId: "alice",
    taskId: "task", admissionId: "admission", originalResultId: "result", planDigest: "b".repeat(64),
    reviewerId: "reviewer", workflowRevision: "workflow", reviewedRevision: seed.reviewedRevision,
    feedbackRecordedAt: 1, path: "/fixture-plan" };
  const portal = vi.fn();
  const f = fixture(seed, portal);
  const scope = [source.account, source.hostWorkspace, source.projectId, source.ownerId, source.taskId, source.admissionId,
    source.originalResultId, source.reviewedRevision, source.feedbackRecordedAt];
  const address = `assigned-plan-revision:${createHash("sha256").update(JSON.stringify(scope)).digest("hex")}`;
  const publication = { id: "saved-revision", digest: "d".repeat(64), previewDigest: "e".repeat(64) };
  f.journal.set(`${address}:publication`, publication);
  const original = f.mini.kv.get;
  let publicationReads = 0;
  let finish!: (value: typeof publication) => void;
  const read = vi.fn(((k: string) => {
    if (k === `${address}:publication`) {
      if (++publicationReads === 1) return Promise.reject(new Error("Unavailable"));
      return new Promise<typeof publication>(resolve => { finish = resolve; });
    }
    return original(k);
  }) as typeof original);
  f.mini.kv.get = read as typeof original;
  await act(async () => render(h(AssignedPlanRevision, { mini: f.mini, source, current: () => true }), root));
  await waitText("Mini could not read the private revision check.");
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  expect(button("Write revised plan")?.disabled).toBe(true);
  const retry = need(button("Retry private revision check"), "retry");
  await act(() => { retry.click(); retry.click(); });
  try {
    await vi.waitFor(() => expect(publicationReads).toBe(2));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking private revision records…");
    expect(root.textContent).not.toContain("Mini could not read the private revision check.");
    expect(button("Write revised plan")?.disabled).toBe(true);
    expect(button("Check revision publication")).toBeUndefined();
  } finally {
    await act(async () => { finish(publication); });
  }
  await vi.waitFor(() => expect(button("Check revision publication")?.disabled).toBe(false));
  expect(root.textContent).not.toContain("Checking private revision records…");
  expect(read.mock.calls.filter(([k]) => k === `${address}:publication`)).toHaveLength(2);
  expect(f.journal.get(`${address}:publication`)).toEqual(publication);
  expect(portal).not.toHaveBeenCalled();
  expect(f.complete).not.toHaveBeenCalled();
});

it("requires a fresh private plan preview after editing just before Save", async () => {
  const source = { account: seed.account, hostWorkspace: seed.hostWorkspace, projectId: null, ownerId: "alice",
    taskId: "task", admissionId: "admission", originalResultId: "result", planDigest: "b".repeat(64),
    reviewerId: "reviewer", workflowRevision: "workflow", reviewedRevision: seed.reviewedRevision,
    feedbackRecordedAt: 1, path: "/fixture-plan" };
  const previewDigest = "c".repeat(64);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const portal = vi.fn(async (_account: string, method: string, path: string, body?: { replacementDigest?: string; output?: string }) => {
    if (path === "/me") return { user: { id: "alice" } };
    if (path.endsWith("/revision-preview")) return { previewDigest, preview: { ...source,
      originalPlanDigest: source.planDigest, replacementDigest: body?.replacementDigest, reviewer: { id: "reviewer", name: "Reviewer" },
    } };
    if (method === "POST" && path.endsWith("/revision-draft") && body?.output) return { receipt: {
      id: "revision", admissionId: source.admissionId, originalResultId: source.originalResultId,
      digest: sha(body.output), previewDigest, savedAt: 1,
    }, draft: { output: body.output } };
    if (method === "POST" && path.endsWith("/revision-publication")) return {
      kind: "text-plan-revision-published", receipt: { ...source, draftId: "revision",
        digest: sha("Fresh unreviewed text"), publishedAt: 1 },
    };
    throw new Error("Unexpected fixture request");
  });
  const f = fixture(seed, portal);
  await act(async () => { render(h(AssignedPlanRevision, { mini: f.mini, source, current: () => true }), root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const click = async (name: string) => {
    await vi.waitFor(() => expect(button(name)?.disabled, `Waiting for ${name}: ${root.textContent}`).toBe(false));
    await act(async () => { button(name)?.click(); });
  };
  await click("Write revised plan");
  const field = need(root.querySelector("textarea"), "revision field");
  const edit = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => edit("Old reviewed text"));
  await click("Preview private revision");
  await waitText("This revision is intended for Reviewer");
  const stale = need(button("Save revised plan privately"), "old Save");
  await act(() => { edit("Fresh unreviewed text"); stale.click(); });
  await vi.waitFor(() => expect(button("Preview private revision")?.disabled).toBe(false));
  const saves = () => portal.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/revision-draft"));
  expect(saves()).toEqual([]);
  expect(f.journal.size).toBe(0);
  const previewReads = () => portal.mock.calls.filter(([, , path]) => path.endsWith("/revision-preview"));
  const beforeComposition = previewReads().length;
  await act(async () => {
    field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    edit("Fresh unreviewed");
    need(button("Preview private revision"), "Preview").click();
  });
  await vi.waitFor(() => expect(button("Preview private revision")?.disabled, "Preview action should remain idle while composing").toBe(false));
  expect(previewReads()).toHaveLength(beforeComposition);
  expect(saves()).toEqual([]);
  await act(async () => {
    field.value = "Fresh unreviewed text";
    field.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await click("Preview private revision");
  await click("Save revised plan privately");
  await waitText("Revised plan saved privately");
  expect(saves()).toHaveLength(1);
  expect(saves()[0]?.[3]).toMatchObject({ output: "Fresh unreviewed text" });
  await click("Review publication");
  await waitText("Publish this exact revised plan to Reviewer");
  const beforeCancel = [...f.journal];
  const cancelledConfirm = need(button("Confirm publish revised plan"), "cancelled Confirm");
  await act(() => { need(button("Cancel publication"), "Cancel").click(); cancelledConfirm.click(); });
  await vi.waitFor(() => expect(button("Review publication")?.disabled === false ||
    root.textContent?.includes("Revised plan published for fresh review")).toBe(true));
  const publications = () => portal.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/revision-publication"));
  expect(publications()).toEqual([]);
  expect([...f.journal]).toEqual(beforeCancel);

  await click("Review publication");
  await waitText("Publish this exact revised plan to Reviewer");
  await click("Confirm publish revised plan");
  await waitText("Revised plan published for fresh review");
  expect(publications()).toHaveLength(1);
  expect(publications()[0]?.[3]).toMatchObject({ draftId: "revision", previewDigest });
  expect(f.complete).not.toHaveBeenCalled();
});

it("does not dispatch after a changed context while checking the assignment", async () => {
  let release!: (v: unknown) => void;
  let preflights = 0;
  const portal = vi.fn(async (_account, method) => {
    if (method === "POST") return ++preflights === 1 ? { verified: true } : new Promise(resolve => { release = resolve; });
    return { reviewedRevision: seed.reviewedRevision, task: {
      id: seed.taskId, orgId: seed.orgId, workspaceId: seed.workspaceId, projectId: seed.projectId, boardId: seed.boardId,
      assignee: "user:alice", title: "Release work", notes: "Private test card",
    } };
  });
  const f = fixture(seed, portal);
  await mount(f.mini, seed);
  await waitText("Release work");
  await choose();
  await instructions("Alice's private edited request");
  await start();
  await vi.waitFor(() => expect(release).toBeDefined());
  await act(async () => { f.switchWorkspace(); release({ verified: true }); });
  await waitText("Assignment unavailable");
  expect(root.textContent).not.toContain("Release work");
  expect(root.querySelector("textarea")).toBeNull();
  expect(f.complete).not.toHaveBeenCalled();
});

it("does not call the model if assignment changes after the first admission reply", async () => {
  let preflights = 0;
  const portal = vi.fn(async (_account, method, route, body) => {
    if (route.endsWith("/preflight")) {
      if (++preflights === 3) throw new Error("Assignment changed");
      return { verified: true };
    }
    if (method === "POST" && route.endsWith("/admissions")) return { newAdmission: true, admission: {
      id: "recorded", taskId: seed.taskId, assigneeId: seed.assigneeId, reviewedRevision: seed.reviewedRevision,
      operationId: body.operationId, intentDigest: body.intentDigest,
    } };
    return { reviewedRevision: seed.reviewedRevision, task: { id: seed.taskId, orgId: seed.orgId,
      workspaceId: seed.workspaceId, projectId: seed.projectId, boardId: seed.boardId, assignee: "user:alice",
      title: "Reviewed task", notes: "Approved note" } };
  });
  const f = fixture(seed, portal);
  await mount(f.mini, seed);
  await waitText("Reviewed task");
  await choose();
  await start();
  await waitText("Your text is still here");
  expect(preflights).toBe(3);
  expect(f.complete).not.toHaveBeenCalled();
  expect(f.journal.size).toBe(1);
});

it("keeps the original Agent plan private when cancelling its reviewer preview", async () => {
  const output = "Private plan fixture";
  const digest = createHash("sha256").update(output).digest("hex");
  const admissionId = "admitted", id = "result", taskTitle = "Reviewed task";
  const receipt = { admissionId, resultId: id, previewDigest: "b".repeat(64), reviewerId: "bob",
    workflowRevision: "workflow", reviewColumn: "review" };
  const portal = vi.fn(async (_account: string, method: string, path: string) => {
    if (path.endsWith("/preflight")) return { verified: true };
    if (path.endsWith("/result")) return { result: { id, admissionId, digest, output } };
    if (path.endsWith("/review-preview")) return { previewDigest: receipt.previewDigest, preview: {
      taskId: seed.taskId, taskTitle, ownerId: seed.assigneeId, reviewedRevision: seed.reviewedRevision,
      resultId: id, resultDigest: digest, admissionId, workflowRevision: receipt.workflowRevision,
      reviewer: { id: receipt.reviewerId, name: "Bob" }, reviewColumn: { id: receipt.reviewColumn, name: "Review" },
    } };
    if (method === "POST" && path.endsWith("/review")) return { receipt };
    return { reviewedRevision: seed.reviewedRevision, task: { id: seed.taskId, orgId: seed.orgId,
      workspaceId: seed.workspaceId, projectId: seed.projectId, boardId: seed.boardId, assignee: "user:alice",
      title: taskTitle, notes: "" } };
  });
  const f = fixture(seed, portal);
  const key = `assigned-plan.v1.${createHash("sha256").update(JSON.stringify(seed)).digest("hex")}`;
  f.journal.set(key, { v: 1, operationId: "d54f97e8-7414-4bad-9b06-49b017b225bb",
    intentDigest: "a".repeat(64), planSave: { admissionId, digest } });
  await mount(f.mini, seed);
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const click = async (name: string) => {
    await vi.waitFor(() => expect(button(name)?.disabled).toBe(false));
    await act(async () => { button(name)?.click(); });
  };
  await click("Check saved plan");
  await click("Preview for review");
  const oldSend = need(button("Send to Bob"), "old Send");
  const before = [...f.journal];
  await act(async () => { need(button("Cancel preview"), "Cancel").click(); oldSend.click(); });
  await vi.waitFor(() => expect(button("Preview for review")?.disabled === false ||
    root.textContent?.includes("Portal recorded this plan’s send to Review")).toBe(true));
  const sends = () => portal.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/review"));
  expect(sends()).toHaveLength(0);
  expect([...f.journal]).toEqual(before);

  await click("Preview for review");
  await click("Send to Bob");
  await waitText("Portal recorded this plan’s send to Review");
  expect(sends()).toHaveLength(1);
  expect(f.complete).not.toHaveBeenCalled();
});

describe("historical assigned plan recovery", () => {
  const output = "Retain the original verification notes.\nThen check the existing draft.";
  const digest = createHash("sha256").update(output).digest("hex");
  const operationId = "d54f97e8-7414-4bad-9b06-49b017b225bb";
  const admissionId = "admitted";
  const path = `/tasks/${seed.taskId}/assigned-agent/admissions/${operationId}/result`;
  const journalKey = `assigned-plan.v1.${createHash("sha256").update(JSON.stringify(seed)).digest("hex")}`;
  const record = { v: 1, operationId, intentDigest: "a".repeat(64), planSave: { admissionId, digest } };
  const result = { result: { id: "original", admissionId, digest, output } };
  const task = { reviewedRevision: "d".repeat(64), task: { id: seed.taskId, orgId: seed.orgId,
    workspaceId: seed.workspaceId, projectId: seed.projectId, boardId: seed.boardId, assignee: "user:alice",
    title: "Changed card", notes: "These are not part of the saved plan." } };
  const clickCheck = async () => {
    const button = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check saved plan"), "Check saved plan");
    await act(() => button.click());
  };

  it.each(["reassigned", "edited"] as const)("can check the exact private plan read-only after the task was %s", async (change) => {
    const portal = vi.fn(async (_account: string, method: string, route: string) => {
      if (method === "POST" && route.endsWith("/preflight")) {
        if (change === "reassigned") throw new MiniApiError("conflict", "The assignment changed.", 409);
        return { verified: true };
      }
      if (method === "GET" && route === `/tasks/${seed.taskId}`) return task;
      if (method === "GET" && route === path) return result;
      throw new Error("Unexpected call");
    });
    const f = fixture(seed, portal);
    f.journal.set(journalKey, record);
    await mount(f.mini, seed);
    await waitText("Recover saved private plan");
    expect(portal.mock.calls.filter(([, , route]) => route === path)).toHaveLength(0);
    await clickCheck();
    await waitText(output);
    expect(root.textContent).toContain("Read-only");
    expect(root.textContent).not.toMatch(/Preview for review|Draft plan|Changed card/);
    expect(root.querySelector("textarea")).toBeNull();
    expect(portal.mock.calls.filter(([, , route]) => route === path)).toEqual([[seed.account, "GET", path]]);
    expect(portal.mock.calls.filter(([, method]) => method === "POST").every(([, , route]) => route.endsWith("/preflight"))).toBe(true);
    expect(f.journal.get(journalKey)).toEqual(record);
    expect(f.complete).not.toHaveBeenCalled();
  });

  it("does not show a wrong result or one returned after leaving the workspace during private recovery", async () => {
    let resolved!: (reply: unknown) => void;
    let reads = 0;
    const portal = vi.fn(async (_account: string, method: string, route: string) => {
      if (method === "POST" && route.endsWith("/preflight")) return { verified: false };
      if (method === "GET" && route === path) {
        if (++reads === 1) return { result: { ...result.result, output: "Not the saved plan" } };
        return new Promise(resolve => { resolved = resolve; });
      }
      throw new Error("Unexpected call");
    });
    const f = fixture(seed, portal);
    f.journal.set(journalKey, record);
    await mount(f.mini, seed);
    await waitText("Recover saved private plan");
    await clickCheck();
    await waitText("Portal did not confirm the saved plan");
    expect(root.textContent).not.toContain("Not the saved plan");
    await clickCheck();
    await vi.waitFor(() => expect(resolved).toBeDefined());
    await act(async () => { f.switchWorkspace(); resolved(result); });
    await waitText("Assignment unavailable");
    expect(root.textContent).not.toContain(output);
    expect(root.textContent).not.toContain("Check saved plan");
    expect(f.journal.get(journalKey)).toEqual(record);
    expect(f.complete).not.toHaveBeenCalled();
  });
});

it.each(["retry", "outside"] as const)("recovers the private Agent send list with intentional %s focus", async focus => {
  const calls = vi.fn(async (_account, method, path) => {
    expect([method, path]).toEqual(["GET", "/me"]);
    return { user: { id: seed.assigneeId } };
  });
  const f = fixture(seed, calls);
  const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const item = hash(seed);
  const index = `assigned-review-checks.v1.${hash([seed.account, seed.orgId, seed.hostWorkspace, seed.projectId, seed.assigneeId])}`;
  f.journal.set(index, [{ id: item, at: Date.now(), ref: seed }]);
  f.journal.set(`assigned-plan.v1.${item}`, { v: 1, operationId: "d54f97e8-7414-4fae-9c99-e2e6bd40ce86",
    intentDigest: "a".repeat(64), planSave: { admissionId: "held", digest: "b".repeat(64) },
    reviewSend: { admissionId: "held", resultId: "result", reviewerId: "reviewer", reviewColumn: "review",
      previewDigest: "c".repeat(64), workflowRevision: "workflow" } });
  const original = f.mini.kv.get;
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  const read = vi.fn(original).mockRejectedValueOnce(new Error("Fixture check list unavailable")).mockImplementationOnce(async (...args) => {
    await pending;
    return original(...args);
  });
  f.mini.kv.get = read as typeof original;
  await act(async () => render(h(AgentSendChecks, { mini: f.mini }), root));
  await waitText("Agent could not load your checks.");
  expect(root.textContent).not.toContain("No saved Agent sends to check here.");
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry Agent send list"), "Retry Agent send list");
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    retry.focus();
    await act(() => { retry.click(); retry.click(); });
    await waitText("Looking for saved checks…");
    if (focus === "outside") outside.focus();
    else {
      expect(retry.isConnected).toBe(true);
      expect(document.activeElement).toBe(retry);
    }
    await act(async () => { release(); await pending; });
    await waitText("Agent plan send ·");
    const recovered = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Check Agent send");
    expect(document.activeElement).toBe(focus === "retry" ? recovered : outside);
  } finally { release(); outside.remove(); }
  expect(read.mock.calls.filter(([key]) => key === index)).toHaveLength(2);
  expect(calls.mock.calls).toEqual(Array.from({ length: 2 }, () => [seed.account, "GET", "/me"]));
  expect(f.complete).not.toHaveBeenCalled();
});

it.each(["first row unreadable", "second row unreadable", "all fail", "workspace changes"] as const)(
  "keeps independently verified send checks (%s)", async scenario => {
    const marker = "fixture-private-journal-error";
    const portal = vi.fn(async (_account, method, route) => {
      expect([method, route]).toEqual(["GET", "/me"]);
      return { user: { id: seed.assigneeId } };
    });
    const f = fixture(seed, portal);
    const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const index = `assigned-review-checks.v1.${hash([seed.account, seed.orgId, seed.hostWorkspace, seed.projectId, seed.assigneeId])}`;
    const refs = [seed, { ...seed, taskId: "other-task" }, { ...seed, taskId: "foreign-task", assigneeId: "other-author" }];
    const entries = refs.map((ref, i) => ({ id: hash(ref), at: 1000 + i, ref }));
    const keys = entries.map(row => `assigned-plan.v1.${row.id}`);
    f.journal.set(index, entries);
    keys.forEach((key, i) => f.journal.set(key, { v: 1, operationId: "d54f97e8-7414-4fae-9c99-e2e6bd40ce86",
      intentDigest: "a".repeat(64), planSave: { admissionId: "held", digest: "b".repeat(64) },
      reviewSend: { admissionId: "held", resultId: `result-${i}`, reviewerId: "reviewer", reviewColumn: "review",
        previewDigest: "c".repeat(64), workflowRevision: "workflow" } }));
    const before = structuredClone([...f.journal]);
    const original = f.mini.kv.get;
    const writes = vi.spyOn(f.mini.kv, "compareExchange");
    let finish = () => {};
    const held = new Promise<void>(resolve => { finish = resolve; });
    const partialLoad = scenario === "first row unreadable" || scenario === "second row unreadable";
    const failingKeys = scenario === "all fail" ? keys.slice(0, 2) : [keys[scenario === "first row unreadable" ? 0 : 1]];
    const failed = new Set<string>();
    let failReads = true;
    const read = vi.fn(async (key: string, workspace?: string) => {
      if (failReads && failingKeys.includes(key)) {
        failed.add(key);
        if (scenario === "workspace changes") await held;
        throw new Error(marker);
      }
      return original(key, workspace);
    });
    f.mini.kv.get = read as typeof original;
    const checks = () => [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Check Agent send");
    const retry = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry Agent send list");
    const partial = "Some saved checks could not be read. You can still check the ones shown.";
    try {
      await act(async () => render(h(AgentSendChecks, { mini: f.mini }), root));
      if (scenario === "workspace changes") {
        await vi.waitFor(() => expect(failed.has(keys[1])).toBe(true));
        await act(async () => { f.switchWorkspace(); finish(); await held; });
        await waitText("The workspace changed. Reopen Agent send checks.");
        expect(checks()).toHaveLength(0);
        expect(root.textContent).not.toContain(partial);
        expect(retry()).toBeUndefined();
      } else {
        await waitText(partialLoad ? partial : "Agent could not load your checks.");
        expect(checks()).toHaveLength(partialLoad ? 1 : 0);
        if (partialLoad) {
          expect(checks()[0]?.disabled).toBe(false);
          expect(read.mock.calls.map(([key]) => key)).toEqual([index, keys[0], keys[1]]);
        }
        failReads = false;
        const completedReads = read.mock.calls.length;
        expect(root.textContent).not.toContain("No saved Agent sends to check here.");
        const button = need(retry(), "Retry Agent send list");
        await act(() => { button.click(); button.click(); });
        await vi.waitFor(() => expect(checks()).toHaveLength(2));
        expect(read.mock.calls.slice(completedReads).map(([key]) => key)).toEqual([index, keys[0], keys[1]]);
        expect(root.textContent).not.toContain(partial);
        expect(root.textContent).not.toContain("Agent could not load your checks.");
        expect(retry()).toBeUndefined();
      }
      expect(root.textContent).not.toContain(marker);
      expect(root.textContent).not.toContain("foreign-task");
      const visits = scenario === "workspace changes" ? 1 : 2;
      expect(read.mock.calls.filter(([key]) => key === index)).toHaveLength(visits);
      expect(read.mock.calls.some(([key]) => key === keys[2])).toBe(false);
      expect(portal.mock.calls).toEqual(Array.from({ length: visits }, () => [seed.account, "GET", "/me"]));
      expect(writes).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.mini.model.catalog).not.toHaveBeenCalled();
      expect([...f.journal]).toEqual(before);
    } finally { finish(); }
  },
);

it("hides the private send checks immediately when the Agent workspace changes", async () => {
  const calls = vi.fn(async (_account, method, path) => {
    expect(method).toBe("GET");
    if (path === "/me") return { user: { id: seed.assigneeId } };
    throw new Error("Opening this list must not check a send.");
  });
  const f = fixture(seed, calls);
  const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const item = hash(seed);
  const workspace = hash([seed.account, seed.orgId, seed.hostWorkspace, seed.projectId, seed.assigneeId]);
  f.journal.set(`assigned-review-checks.v1.${workspace}`, [{ id: item, at: Date.now(), ref: seed }]);
  f.journal.set(`assigned-plan.v1.${item}`, { v: 1, operationId: "d54f97e8-7414-4fae-9c99-e2e6bd40ce86",
    intentDigest: "a".repeat(64), planSave: { admissionId: "held", digest: "b".repeat(64) },
    reviewSend: { admissionId: "held", resultId: "result", reviewerId: "reviewer", reviewColumn: "review",
      previewDigest: "c".repeat(64), workflowRevision: "workflow" } });
  await act(async () => render(h(AgentSendChecks, { mini: f.mini }), root));
  await waitText("Agent plan send");
  await act(async () => f.switchWorkspace());
  await waitText("The workspace changed. Reopen Agent send checks.");
  expect(root.textContent).not.toContain("Agent plan send ·");
  expect(calls.mock.calls).toEqual([[seed.account, "GET", "/me"]]);
  expect(f.complete).not.toHaveBeenCalled();
});

if (process.env.MINI_P110_PORTAL) it("blocks Alice's stale draft on a real Portal even after assignment returns, then allows a fresh plan", async () => {
  const base = new URL(need(process.env.MINI_P110_PORTAL, "MINI_P110_PORTAL"));
  const { MINI_P110_ALLOCATOR: allocator, MINI_P110_ALICE: alice, MINI_P110_BOB: bob, MINI_P110_ALICE_ID: aliceId,
    MINI_P110_BOB_ID: bobId, MINI_P110_TASK: taskId } = process.env;
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || !allocator || !alice || !bob || !aliceId || !bobId || !taskId) {
    throw new Error("Not a disposable test Portal");
  }
  const http = (token: string, method: string, route: string, body?: unknown) => new Promise<PortalReply>((resolve, reject) => {
    const input = body === undefined ? "" : JSON.stringify(body);
    const req = request(base.href.replace(/\/$/, "") + route, { method, headers: { authorization: `Bearer ${token}`,
      ...(input ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(input) } : {}) } }, resp => {
      let raw = ""; resp.setEncoding("utf8"); resp.on("data", part => { raw += part; });
      resp.on("end", () => {
        try {
          const body = JSON.parse(raw);
          resp.statusCode === 200 ? resolve(body) : reject(new Error(body.error?.message ?? "Portal check refused"));
        } catch (err) { reject(err); }
      });
    });
    req.on("error", reject); req.setTimeout(2000, () => req.destroy(new Error("Fixture request timed out"))); req.end(input);
  });
  const path = `/tasks/${taskId}`;
  const load = async (): Promise<Assignment> => {
    const { task, reviewedRevision } = await http(alice, "GET", path);
    return { ...seed, taskId, orgId: task.orgId, workspaceId: task.workspaceId, projectId: task.projectId, boardId: task.boardId,
      hostWorkspace: `${seed.account}/${task.workspaceId}`, reviewedRevision, assigneeId: aliceId };
  };
  const original = await load();
  let loseReply = false, admissions = 0, savePosts = 0, hideSaveReply = false, wrongRead = false;
  let reviewPosts = 0, wrongReceipt = false;
  const a = fixture(original, vi.fn(async (account, method, route, body) => {
    expect(account).toBe(original.account);
    const response = await http(alice, method, route, body);
    if (method === "POST" && route.endsWith("/admissions")) {
      admissions++;
      if (loseReply) throw new Error("Dropped committed admission reply");
    }
    if (method === "POST" && route.endsWith("/result")) {
      savePosts++;
      if (hideSaveReply) throw new Error("Dropped committed private save reply");
    }
    if (method === "GET" && route.endsWith("/result") && wrongRead) return {
      ...response, result: { ...response.result, output: "Different result must never appear" },
    };
    if (method === "POST" && route.endsWith("/review")) {
      reviewPosts++;
      throw new Error("Dropped committed plan publication reply");
    }
    if (method === "GET" && route.endsWith("/review") && wrongReceipt) return {
      ...response, receipt: { ...response.receipt, reviewerId: aliceId },
    };
    return response;
  }));
  await mount(a.mini, original);
  await waitText("Plan an assigned task");
  await choose();
  await instructions("Alice's in-progress private draft");
  if (process.env.MINI_P110_MID_RUN === "1") {
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    a.complete.mockImplementationOnce(async function* () {
      await gate;
      yield { type: "text", text: "Alice late private model result" };
      yield { type: "done", stopReason: "stop" };
    });
    await start();
    await vi.waitFor(() => expect(a.complete).toHaveBeenCalledTimes(1));
    expect(admissions).toBe(1);
    await http(allocator, "PATCH", path, { assignee: `user:${bobId}` });
    const assigned = await http(bob, "GET", path);
    expect(assigned.task.assignee).toBe(`user:${bobId}`);
    finish();
    await waitText("Alice late private model result");
    await waitText("The assignment could not be confirmed after this plan finished.");
    expect(root.querySelector("textarea")?.value).toBe("Alice's in-progress private draft");
    expect([...root.querySelectorAll("button")].some(b => b.textContent === "Save private plan")).toBe(false);
    await act(async () => { [...root.querySelectorAll("button")].find(b => b.textContent === "Recheck assignment")?.click(); });
    await waitText("Mini still could not verify this assignment.");
    expect([...root.querySelectorAll("button")].some(b => b.textContent === "Save private plan")).toBe(false);
    expect(savePosts).toBe(0);
    expect(reviewPosts).toBe(0);
    expect(await http(bob, "GET", path)).toEqual(assigned);
    const bobAssignment = { ...original, assigneeId: bobId, reviewedRevision: assigned.reviewedRevision };
    const b = fixture(bobAssignment, vi.fn((_account, method, route, body) => http(bob, method, route, body)));
    await mount(b.mini, bobAssignment, otherRoot);
    await waitText("Plan an assigned task", otherRoot);
    expect(otherRoot.textContent).not.toContain("Alice late private model result");
    expect(b.complete).not.toHaveBeenCalled();
    await act(async () => render(null, root));
    await mount(a.mini, original);
    await waitText("Assignment unavailable");
    expect(root.textContent).not.toContain("Alice late private model result");
    expect(a.complete).toHaveBeenCalledTimes(1);
    expect(admissions).toBe(1);
    expect(savePosts).toBe(0);
    expect(reviewPosts).toBe(0);
    return;
  }
  await http(allocator, "PATCH", path, { assignee: `user:${bobId}` });
  const b = fixture(original, vi.fn((_account, method, route, body) => http(bob, method, route, body)));
  await mount(b.mini, original, otherRoot);
  await waitText("Assignment unavailable", otherRoot);
  expect(otherRoot.querySelector("textarea")).toBeNull();
  expect(b.complete).not.toHaveBeenCalled();
  await http(allocator, "PATCH", path, { assignee: `user:${aliceId}` });
  await start();
  await waitText("Your text is still here");
  expect(root.querySelector("textarea")?.value).toBe("Alice's in-progress private draft");
  expect(a.complete).not.toHaveBeenCalled();

  const fresh = await load();
  expect(fresh.reviewedRevision).not.toBe(original.reviewedRevision);
  await act(async () => render(null, root));
  await mount(a.mini, fresh);
  await waitText("Plan an assigned task");
  await choose();
  await start();
  await waitText("Verified fixture plan");
  expect(a.complete).toHaveBeenCalledTimes(1);
  expect(a.complete).toHaveBeenCalledWith(expect.objectContaining({ tools: [], textOnly: true, provider: "fixture", model: "fixture-model" }));
  const unchanged = await load();
  expect(unchanged.reviewedRevision).toBe(fresh.reviewedRevision);
  expect(admissions).toBe(1);
  expect(savePosts).toBe(0);
  const click = (label: string) => act(async () => {
    const button = [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === label);
    expect(button).toBeDefined(); button?.click();
  });
  hideSaveReply = true;
  await click("Save private plan");
  await waitText("Portal did not confirm the private save");
  expect(savePosts).toBe(1);
  expect(root.textContent).toContain("Verified fixture plan");
  expect(JSON.stringify([...a.journal.values()])).not.toContain("Verified fixture plan");
  await act(async () => render(null, root));
  await mount(a.mini, fresh);
  await waitText("Check the saved plan without generating it again.");
  expect(root.textContent).not.toContain("Verified fixture plan");
  wrongRead = true;
  await click("Check saved plan");
  await waitText("Portal did not confirm the saved plan.");
  expect(root.textContent).not.toContain("Different result must never appear");
  wrongRead = false;
  await click("Check saved plan");
  await waitText("Saved privately to Portal.");
  await waitText("Verified fixture plan");
  expect(savePosts).toBe(1);
  expect(a.complete).toHaveBeenCalledTimes(1);
  const teammateView = await http(bob, "GET", path);
  expect(teammateView.task.column).toBe("todo");
  expect(JSON.stringify(teammateView)).not.toContain("Verified fixture plan");

  await http(allocator, "PATCH", path, { notes: "A distinct reviewed plan" });
  const later = await load();
  await act(async () => render(null, root));
  await mount(a.mini, later);
  await waitText("A distinct reviewed plan");
  await choose();
  await instructions("Private second planning instruction");
  loseReply = true;
  await start();
  await waitText("Your text is still here");
  expect(a.complete).toHaveBeenCalledTimes(1);
  expect(admissions).toBe(2);
  expect(JSON.stringify([...a.journal.values()])).not.toContain("Private second planning instruction");
  await act(async () => render(null, root));
  await mount(a.mini, later);
  await waitText("A saved start can be checked");
  await act(async () => {
    const check = [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === "Check saved start");
    expect(check).toBeDefined(); check?.click();
  });
  await waitText("Portal recorded permission to start, but the model outcome is not confirmed.");
  expect(a.complete).toHaveBeenCalledTimes(1);
  expect(admissions).toBe(2);

  const project = `/projects/${later.projectId}`;
  const { board } = await http(allocator, "GET", `${project}/board`);
  await http(allocator, "PUT", `${project}/apps/dev.mini.teamboard/config`, { values: {
    columns: board.columns, reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: bobId, requireExactReview: true },
  } });
  const { user: reviewer } = await http(bob, "GET", "/me");
  await http(allocator, "PATCH", path, { notes: "A plan to share with the reviewer" });
  const shareable = await load();
  loseReply = false;
  hideSaveReply = false;
  await act(async () => render(null, root));
  await mount(a.mini, shareable);
  await waitText("A plan to share with the reviewer");
  await choose();
  await start();
  await waitText("Verified fixture plan");
  await click("Save private plan");
  await waitText("Saved privately to Portal.");
  await click("Preview for review");
  await waitText(`Send to ${reviewer.name}`);
  expect(root.querySelector('[aria-label="Confirm plan review"]')?.textContent).toContain(reviewer.id);
  await click("Cancel preview");
  expect(root.querySelector('[aria-label="Confirm plan review"]')).toBeNull();
  expect(reviewPosts).toBe(0);
  expect((await http(bob, "GET", path)).task.column).toBe("todo");
  const unsupported = vi.fn(async () => { throw new MiniApiError("not_found", "Atomic batch unavailable", 404); });
  a.mini.cap = unsupported;
  await click("Preview for review");
  await waitText(`Send to ${reviewer.name}`);
  await click(`Send to ${reviewer.name}`);
  await waitText("Portal did not confirm the send.");
  expect(unsupported).toHaveBeenCalledTimes(1);
  expect(reviewPosts).toBe(1);
  expect((await http(bob, "GET", path)).task.column).toBe("review");
  const exposed = await http(bob, "GET", `${path}/assigned-agent/review-plan`);
  expect(exposed.plan.output).toBe("Verified fixture plan");
  expect(JSON.stringify([...a.journal.values()])).not.toContain("Verified fixture plan");

  await act(async () => render(null, root));
  await mount(a.mini, shareable);
  await waitText("Plan review receipt");
  expect(root.textContent).not.toContain("Verified fixture plan");
  wrongReceipt = true;
  await click("Check sent plan");
  await waitText("Portal did not confirm this exact send.");
  wrongReceipt = false;
  await click("Check sent plan");
  await waitText("Portal recorded this plan’s send to Review.");
  expect(reviewPosts).toBe(1);
  expect(savePosts).toBe(2);
  expect(a.complete).toHaveBeenCalledTimes(2);
}, 10000);


if (process.env.MINI_P110_AGENT_HOST) it("recovers an Agent send receipt after restarting a private packaged Mini", async () => {
  const { MINI_P110_PORTAL: portal, MINI_P110_TASK: taskId, MINI_P110_ORG: org, MINI_P110_WORKSPACE: workspace,
    MINI_P110_PROJECT: project, MINI_P110_ALLOCATOR: allocator, MINI_P110_ALICE_ID: authorId, MINI_P110_BOB_ID: reviewerId,
    MINI_P110_AGENT_HOST: binary, MINI_P110_AGENT_HOST_SHA256: hostHash, MINI_P110_AGENT_SHA256: packageHash, MINI_P114_BROWSER_SHA256: browserHash, MINI_P114_DASHBOARD_SHA256: dashboardHash } = process.env;
  const url = new URL(portal ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !taskId || !org || !workspace || !project ||
    !allocator || !authorId || !reviewerId || !binary || !/^[0-9a-f]{64}$/.test(packageHash ?? "") ||
    createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash) throw new Error("Expected pinned disposable fixtures.");
  const app = "dev.mini.agent";
  const make = () => guardedHostFixture(binary, app, (code, message, status) => new MiniApiError(code as MiniApiError["code"], message, status));
  const authorFixture = await make(), reviewerFixture = await make();
  type Running = Awaited<ReturnType<typeof authorFixture.open>>;
  const verify = async (host: Running) => expect(await host.shell("GET", `/apps/${app}`))
    .toMatchObject({ id: app, sha256: packageHash, firstParty: true, enabled: true });
  const connect = async (fixture: typeof authorFixture, email: string) => {
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const active = { account, org, workspace: `${account}/${workspace}` };
    await host.shell("PUT", "/contexts/active", active);
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && ["portal.api", "storage.kv"].includes(c.id)).map((c: { id: string }) => c.id) });
    await verify(host);
    return { host, active };
  };
  // Optional mixed-state rehearsal needs the pinned Browser catalog package in the same host.
  const browser = "dev.mini.browser";
  const verifyBrowser = async (host: Running) => expect(await host.shell("GET", `/apps/${browser}`))
    .toMatchObject({ id: browser, sha256: browserHash, firstParty: true, enabled: true });
  const installBrowser = async (host: Running) => {
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: browser }, trustFirstParty: true });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && ["portal.api", "storage.kv"].includes(c.id)).map((c: { id: string }) => c.id) });
    await verifyBrowser(host);
  };
  const path = `/tasks/${taskId}`;
  const admin = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(`${url.origin}/portal/v1${route}`, { method, signal: AbortSignal.timeout(2500),
      headers: { Authorization: `Bearer ${allocator}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) throw new Error(`Fixture setup returned ${res.status}.`);
    return res.json();
  };
  const click = async (label: string) => {
    const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(async () => button()?.click());
  };
  try {
    const author = await connect(authorFixture, "rahul@acme.test"), reviewer = await connect(reviewerFixture, "bob@acme.test");
    const dashboard = "dev.mini.dashboard";
    const installDashboard = async (host: Running) => {
      const installed = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: dashboard }, trustFirstParty: true });
      if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id, grants: ["shell.views"] });
      expect(await host.shell("GET", `/apps/${dashboard}`)).toMatchObject({ sha256: dashboardHash, firstParty: true });
    };
    const status = (profile: typeof author, op: "readAgentCheck" | "readPacketCheck", from = dashboard) =>
      profile.host.appRequest("POST", `/cap/shell.views/${op}`, { expectedContext: { ...profile.active, project } }, from);
    const call = <T,>(profile: typeof author, method: string, route: string, body?: unknown) =>
      profile.host.appRequest<T>(method, `/portal/${profile.active.account}${route}`, body);
    const projectPath = `/projects/${project}`;
    const board = (await admin("GET", `${projectPath}/board`)).board;
    await admin("PUT", `${projectPath}/apps/dev.mini.teamboard/config`, { values: {
      columns: board.columns, reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId, requireExactReview: true },
    } });
    const opened = await call<{ task: { boardId: string }; reviewedRevision: string }>(author, "GET", path);
    const assignment: Assignment = { account: author.active.account, hostWorkspace: author.active.workspace, orgId: org,
      workspaceId: workspace, projectId: project, boardId: opened.task.boardId, taskId, assigneeId: authorId, reviewedRevision: opened.reviewedRevision };
    let vault = await author.host.appKv();
    let key: string | undefined, indexKey: string | undefined, ownResult: string | undefined;
    let admissionWrites = 0, saves = 0, sends = 0, agentChecks = 0;
    let badReceipt = false;
    let feedbackReads = 0, replaceFeedback = false, delayFeedback = false;
    let revisionKey: string | undefined, savedRevisionRoute: string | undefined;
    let revisionWrites = 0, revisionReads = 0, wrongRevision = false;
    const saveRetry = process.env.MINI_P134_SAVE_RETRY;
    let droppedSave: {route:string; body:unknown} | undefined;
    let changeRetryPreview = false, previews = 0;
    let publicationWrites = 0, publicationReads = 0, wrongPublication = false, publicationKey: string | undefined;
    const publishRetry = process.env.MINI_P134_PUBLISH_RETRY;
    let droppedPublication: {route:string; body:unknown} | undefined;
    let wrongPrivateDraftId = false;
    let decisionReads = 0, wrongDecision = false, delayDecision = false;
    let successorKey: string | undefined, successorRoute: string | undefined;
    let successorWrites = 0, successorReads = 0, wrongSuccessor = false;
    let successorPubKey: string | undefined, successorPubWrites = 0, successorPubReads = 0, wrongSuccessorPub = false;
    let successorDecisionReads = 0, wrongSuccessorDecision = false;
    const third = "Private version 3: bring in the named test owner before resuming.";
    let releaseDecision: (() => void) | undefined;
    const revision = "Private revision: name the teammate who can restore the fixture.";
    let releaseFeedback: (() => void) | undefined;
    const f = fixture(assignment, vi.fn(async (account, method, route, body) => {
      expect(account).toBe(author.active.account);
      if (route.includes("/successor/") && route.endsWith("/decision")) {
        expect(method).toBe("GET");
        expect(body).toBeUndefined();
        successorDecisionReads++;
        const result = await call<{parentId:string}>(author,method,route);
        return wrongSuccessorDecision ? {...result,parentId:"wrong-parent"} : result;
      }
      if (route.includes("/published-revision/") && route.endsWith("/decision")) {
        expect(method).toBe("GET");
        expect(body).toBeUndefined();
        decisionReads++;
        const result = await call<{receipt:{planDigest:string}}>(author,method,route);
        if (delayDecision) await new Promise<void>(resolve => { releaseDecision = resolve; });
        return wrongDecision ? {...result,receipt:{...result.receipt,planDigest:"c".repeat(64)}} : result;
      }
      if (saveRetry && !droppedSave && method === "POST" && route.endsWith("/revision-draft")) {
        droppedSave = {route,body};
        throw new Error("Fixture dropped the private save before it reached Portal.");
      }
      if (publishRetry && !droppedPublication && method === "POST" && route.endsWith("/revision-publication")) {
        droppedPublication = {route,body};
        throw new Error("Fixture dropped the publication before it reached Portal.");
      }
      if (route.endsWith("/successor-preview")) {
        expect(method).toBe("POST");
        expect(body).not.toHaveProperty("output");
        expect(JSON.stringify(body)).not.toContain(third);
      }
      if (route.includes("/successor-drafts/") && route.endsWith("/publication")) {
        if (method === "GET") successorPubReads++;
        const result = await call<{receipt:{parentId:string}}>(author,method,route,body);
        if (method === "POST") {
          successorPubWrites++;
          expect(body).toHaveProperty("acknowledgment","publish-text-successor-only");
          expect(body).not.toHaveProperty("output");
          expect(await vault.get(need(successorPubKey, "successorPubKey"),assignment.hostWorkspace)).toEqual({
            id:expect.any(String),digest:expect.stringMatching(/^[a-f0-9]{64}$/),previewDigest:expect.stringMatching(/^[a-f0-9]{64}$/),
          });
          throw new Error("Fixture dropped the committed successor publication.");
        }
        return wrongSuccessorPub ? {...result,receipt:{...result.receipt,parentId:"wrong-parent"}} : result;
      }
      if (route.includes("/successor-drafts/")) {
        const result = await call<{receipt:{parentId:string}}>(author,method,route,body);
        if (method === "POST") {
          successorWrites++; successorRoute = route;
          expect(await vault.get(need(successorKey, "successorKey"),assignment.hostWorkspace)).toEqual({
            digest:expect.stringMatching(/^[a-f0-9]{64}$/),previewDigest:expect.stringMatching(/^[a-f0-9]{64}$/),
          });
          expect(body).toHaveProperty("acknowledgment","save-private-successor-only");
          throw new Error("Fixture dropped the committed successor save.");
        }
        successorReads++;
        return wrongSuccessor ? {...result,receipt:{...result.receipt,parentId:"wrong-parent"}} : result;
      }
      if (method === "GET" && route.endsWith("/revision-draft")) revisionReads++;
      if (method === "GET" && route.endsWith("/revision-publication")) publicationReads++;
      const result = await call(author, method, route, body);
      if (method === "POST" && route.endsWith("/admissions")) admissionWrites++;
      if (method === "POST" && route.endsWith("/result")) {
        saves++; ownResult = route;
        throw new Error("Fixture dropped the committed save response.");
      }
      if (method === "POST" && route.endsWith("/review")) {
        sends++;
        throw new Error("Fixture dropped the committed send response.");
      }
      if (route.endsWith("/revision-preview")) {
        expect(body).not.toHaveProperty("output");
        expect(JSON.stringify(body)).not.toContain(revision);
        previews++;
        if (changeRetryPreview) return {...(result as object),previewDigest:"d".repeat(64)};
      }
      if (route.endsWith("/revision-publication")) {
        if (method === "POST") {
          publicationWrites++;
          expect(JSON.stringify(await vault.get(need(publicationKey, "publicationKey"), assignment.hostWorkspace))).not.toContain(revision);
          expect(body).not.toHaveProperty("output");
          if (!publishRetry) throw new Error("Fixture dropped the committed publication reply.");
        }
        if (wrongPublication) {
          const real = result as {receipt:{draftId:string}};
          return {...real,receipt:{...real.receipt,draftId:"wrong-draft"}};
        }
      }
      if (route.endsWith("/revision-draft")) {
        if (method === "POST") {
          revisionWrites++;
          savedRevisionRoute = route;
          expect(JSON.stringify(await vault.get(need(revisionKey, "revisionKey"), assignment.hostWorkspace))).not.toContain(revision);
          if (!saveRetry) throw new Error("Fixture dropped the committed private revision save.");
        }
        if (wrongPrivateDraftId) {
          const real = result as {receipt:{id:string}};
          return {...real,receipt:{...real.receipt,id:"wrong-private-draft"}};
        }
        if (wrongRevision) {
          const real = result as {receipt:{previewDigest:string}};
          return {...real,receipt:{...real.receipt,previewDigest:"b".repeat(64)}};
        }
      }
      if (method === "GET" && route.endsWith("/request-changes")) {
        feedbackReads++;
        if (delayFeedback) await new Promise<void>(resolve => { releaseFeedback = resolve; });
        if (replaceFeedback) {
          const recognized = result as { receipt: { resultId: string } };
          return { ...recognized, receipt: { ...recognized.receipt, resultId: "different-plan" } };
        }
      }
      if (method === "GET" && route.endsWith("/review")) {
        agentChecks++;
        if (badReceipt) return {};
      }
      return result;
    }));
    // Only the local model output is scripted. Portal writes and guarded app storage go through the installed app token.
    f.mini.kv = { get: (k: string, ws?: string) => vault.get(k, ws),
      compareExchange: (k: string, old: unknown, next: unknown, ws?: string) => {
        if (k.startsWith("assigned-review-checks.v1.")) indexKey = k;
        else if (k.startsWith("assigned-plan-revision:") && k.endsWith(":publication")) publicationKey = k;
        else if (k.startsWith("assigned-plan-revision:")) revisionKey = k;
        else if (k.startsWith("assigned-plan-successor:") && k.endsWith(":publication")) successorPubKey = k;
        else if (k.startsWith("assigned-plan-successor:")) successorKey = k;
        else key = k;
        return vault.compareExchange(k, old, next, ws);
      },
    } as MiniBridge["kv"];
    const journal = () => vault.get(need(key, "key"), assignment.hostWorkspace);
    const atomicCalls: string[][] = [];
    let injectCollision = true;
    f.mini.cap = async <T,>(capability: string, op: string, args: unknown) => {
      const entries = (args as { entries?: Record<string, unknown> }).entries;
      const keys = Object.keys(entries ?? {});
      indexKey = keys.find(k => k.startsWith("assigned-review-checks.v1."));
      atomicCalls.push(keys);
      const dispatch = () => author.host.appRequest<T>("POST", `/cap/${capability}/${op}`, args);
      if (!injectCollision || !indexKey) return dispatch();
      injectCollision = false;
      const competing = [{ id: "a".repeat(64), at: 1, ref: { ...assignment, taskId: "independent-fixture" } }];
      expect(await vault.compareExchange(indexKey, undefined, competing, assignment.hostWorkspace)).toBe(true);
      const result = await dispatch();
      expect(result).toMatchObject({ swapped: false });
      expect(await journal()).toEqual(privateHold);
      expect(await vault.get(indexKey, assignment.hostWorkspace)).toEqual(competing);
      expect(sends).toBe(0);
      expect(await vault.compareExchange(indexKey, competing, undefined, assignment.hostWorkspace)).toBe(true);
      return result;
    };
    const restart = async (openPlan = true) => {
      await act(async () => render(null, root));
      const pid = author.host.pid;
      author.host = await authorFixture.restart();
      expect(author.host.pid).not.toBe(pid);
      expect((await author.host.shell("GET", "/contexts")).active).toMatchObject(author.active);
      await verify(author.host);
      vault = await author.host.appKv();
      if (openPlan) await mount(f.mini, assignment);
    };
    const receiverPath = `${path}/assigned-agent/review-plan`;
    await mount(f.mini, assignment);
    await waitText("Plan an assigned task");
    await vi.waitFor(() => expect(root.querySelector("select")?.options.length).toBeGreaterThan(1));
    await choose();
    await instructions("A private instruction that must not reach storage");
    await start();
    await waitText("Verified fixture plan");
    await click("Save private plan");
    await waitText("Portal did not confirm the private save");
    const privateHold = await journal();
    expect(privateHold).toBeDefined();
    expect(JSON.stringify(privateHold)).not.toMatch(/Verified fixture plan|private instruction/);
    await expect(call(reviewer, "GET", receiverPath)).rejects.toMatchObject({ status: 404 });
    await expect(call(reviewer, "GET", need(ownResult, "ownResult"))).rejects.toMatchObject({ status: 404 });

    await restart();
    expect(await journal()).toEqual(privateHold);
    await waitText("Check the saved plan without generating it again.");
    await click("Check saved plan");
    await waitText("Saved privately to Portal.");
    await click("Preview for review");
    const who = await call<{ user: { id: string; name: string } }>(reviewer, "GET", "/me");
    expect(who.user.id).toBe(reviewerId);
    const index = `assigned-review-checks.v1.${createHash("sha256").update(JSON.stringify([
      assignment.account, assignment.orgId, assignment.hostWorkspace, assignment.projectId, assignment.assigneeId,
    ])).digest("hex")}`;
    const filled = Array.from({ length: 24 }, (_, n) => ({
      id: createHash("sha256").update(String(n)).digest("hex"), at: n + 1, ref: { ...assignment, taskId: `fixture-saved-${n}` },
    }));
    expect(await vault.compareExchange(index, undefined, filled, assignment.hostWorkspace)).toBe(true);
    await click(`Send to ${who.user.name}`);
    await waitText("Agent send checks are full.");
    expect(sends).toBe(0);
    expect(await journal()).toEqual(privateHold);
    expect(await vault.get(index, assignment.hostWorkspace)).toEqual(filled);
    // Remove only the synthetic full-list seed. The real attempt now reserves both records before it leaves Mini.
    expect(await vault.compareExchange(index, filled, undefined, assignment.hostWorkspace)).toBe(true);
    await click(`Send to ${who.user.name}`);
    await waitText("Portal did not confirm the send.");
    expect(atomicCalls).toEqual([[key, index], [key, index]]);
    const sentHold = await journal();
    expect(sentHold).toMatchObject({ reviewSend: { reviewerId } });
    expect(JSON.stringify(sentHold)).not.toMatch(/Verified fixture plan|private instruction/);
    const visible = await call<{
      plan: { id: string; digest: string; output: string }; workflowRevision: string; reviewedRevision: string;
    }>(reviewer, "GET", receiverPath);
    expect(visible.plan.output).toBe("Verified fixture plan");

    expect(indexKey).toBeDefined();
    const queue = await vault.get(need(indexKey, "indexKey"), assignment.hostWorkspace);
    expect(queue).toEqual([expect.objectContaining({ id: expect.stringMatching(/^[a-f0-9]{64}$/), ref: assignment })]);
    expect(JSON.stringify(queue)).not.toMatch(/Verified fixture plan|private instruction/);
    const reviewerKv = await reviewer.host.appKv();
    expect(await reviewerKv.get(need(indexKey, "indexKey"), reviewer.active.workspace)).toBeUndefined();
    const reviewerMini = fixture({ ...assignment, account: reviewer.active.account, hostWorkspace: reviewer.active.workspace, assigneeId: reviewerId },
      vi.fn((_account, method, route, body) => call(reviewer, method, route, body))).mini;
    reviewerMini.kv = reviewerKv as MiniBridge["kv"];
    await act(async () => render(h(AgentSendChecks, { mini: reviewerMini }), otherRoot));
    await waitText("No saved Agent sends to check here.", otherRoot);
    expect(otherRoot.textContent).not.toContain("Agent plan send ·");
    await act(async () => render(null, otherRoot));
    const scope = { account: author.active.account, workspace: author.active.workspace };
    const binding = { ...scope, author: authorId, projectId: project, base: null };
    const browserReads: string[] = [];
    const browserBridge = async (profile: typeof author, readOnly = false) => {
      const kv = await profile.host.appKv(browser);
      return {
        kv: kv as Mini["kv"] & typeof kv,
        cap: <T,>(cap: string, op: string, args: unknown) =>
          profile.host.appRequest<T>("POST", `/cap/${cap}/${op}`, args, browser),
        portal: { request: <T,>(account: string, method: string, route: string, body?: unknown) => {
          expect(account).toBe(profile.active.account);
          if (readOnly) {
            expect(method).toBe("GET");
            if (profile === author) browserReads.push(route);
          }
          return profile.host.appRequest<T>(method, `/portal/${account}${route}`, body, browser);
        } } as Mini["portal"],
      };
    };
    const pages = [{ url: "https://docs.example.org/atlas", note: "Original reviewed note" }];
    const address = { projectId: project, packetId: randomUUID(), submissionId: randomUUID(), baseRevision: 0 };
    const browserSend = async () => {
      if (!browserHash) return;
      await installBrowser(author.host);
      await installBrowser(reviewer.host);
      const port = await browserBridge(author);
      const draft = await makePacketDraft(binding, "Reviewed packet fixture", pages);
      expect(await replacePacketDraft(port.kv, binding, undefined, draft)).toBe(true);
      expect(await reservePacketDraftSend(port, binding, draft, address)).toBe(true);
      const saved = await publishPacket(port.portal, scope.account, address, {
        title: "Reviewed packet fixture", entries: [{ ...pages[0], title: "Atlas", addedAt: 1 }],
      });
      // The sender never applies this receipt; save newer notes while the original is still held.
      const newer = await makePacketDraft(binding, "New private notes fixture", [{ ...pages[0], note: "New unsent note" }]);
      expect(await replacePacketDraft(port.kv, binding, draft, newer)).toBe(true);
      return { saved, newer };
    };
    const packet = await browserSend();
    if (dashboardHash) {
      await installDashboard(author.host);
      await installDashboard(reviewer.host);
      await author.host.shell("PUT", "/contexts/active", { ...author.active, project });
      await reviewer.host.shell("PUT", "/contexts/active", { ...reviewer.active, project });
    }
    const agentChecksBefore = agentChecks;
    await restart(false);
    if (dashboardHash) {
      expect(await status(author, "readAgentCheck")).toEqual({ status: "pending" });
      expect(await status(reviewer, "readAgentCheck")).toEqual({ status: "unknown" });
      await expect(status(author, "readAgentCheck", app)).rejects.toMatchObject({ status: 403 });
      if (packet) {
        expect(await status(author, "readPacketCheck")).toEqual({ status: "pending" });
        expect(await status(reviewer, "readPacketCheck")).toEqual({ status: "unknown" });
      }
      expect(browserReads).toEqual([]);
      expect(agentChecks).toBe(agentChecksBefore);
    }
    if (dashboardHash && packet) {
      // Both signed-in identities now share one Mini process and local app storage.
      const { id: account } = await author.host.shell("POST", "/accounts", {
        portalUrl: url.origin, email: "bob@acme.test", password: "correct horse",
      });
      const alternate = { host: author.host, active: { account, org, workspace: `${account}/${workspace}` } };
      const oldContext = { ...author.active, project };
      const nextContext = { ...alternate.active, project };
      expect(account).not.toBe(author.active.account);
      await author.host.shell("PUT", "/contexts/active", nextContext);
      expect((await author.host.shell("GET", "/contexts")).active).toEqual(nextContext);
      expect(await call(alternate, "GET", "/me")).toMatchObject({ user: { id: reviewerId } });
      for (const op of ["readAgentCheck", "readPacketCheck"] as const) {
        expect(await status(alternate, op)).toEqual({ status: "unknown" });
        expect(await status(author, op)).toEqual({ status: "unavailable" });
      }
      for (const [appId, viewId] of [[app, "agent-send-checks"], [browser, "packet-send-checks"]]) {
        await expect(author.host.appRequest("POST", "/cap/shell.views/openHere", {
          appId, viewId, expectedContext: oldContext,
        }, dashboard)).rejects.toMatchObject({ status: 403 });
      }
      const otherBrowser = await browserBridge(alternate, true);
      expect(await findOwnedPacketCheck(otherBrowser, { account, workspace: alternate.active.workspace }, () => true)).toBeUndefined();
      const otherAgent = fixture({ ...assignment, account, hostWorkspace: alternate.active.workspace, assigneeId: reviewerId },
        vi.fn((_account, method, route, body) => {
          expect([method, route]).toEqual(["GET", "/me"]);
          return call(alternate, method, route, body);
        })).mini;
      otherAgent.kv = (await author.host.appKv()) as MiniBridge["kv"];
      await act(async () => render(h(AgentSendChecks, { mini: otherAgent }), otherRoot));
      await waitText("No saved Agent sends to check here.", otherRoot);
      await act(async () => render(null, otherRoot));
      await author.host.shell("PUT", "/contexts/active", oldContext);
      expect(await status(author, "readAgentCheck")).toEqual({ status: "pending" });
      expect(await status(author, "readPacketCheck")).toEqual({ status: "pending" });
      expect(browserReads).toEqual([]);
      expect(agentChecks).toBe(agentChecksBefore);
    }
    if (packet) {
      await verifyBrowser(author.host);
      const sender = await browserBridge(author, true), teammate = await browserBridge(reviewer, true);
      const peerScope = { account: reviewer.active.account, workspace: reviewer.active.workspace };
      expect(await findOwnedPacketCheck(teammate, peerScope, () => true)).toBeUndefined();
      const before = await teammate.portal.request(peerScope.account, "GET", `/projects/${project}/research-packets/${address.packetId}`);
      expect(before).toMatchObject({ revisions: [expect.objectContaining({ revision: 1 })] });
      const found = await findOwnedPacketCheck(sender, scope, () => true);
      expect(found).toEqual({ address, author: authorId });
      expect(browserReads).toEqual(["/me"]);
      if (!found) throw new Error("The restarted Browser lost the exact check.");
      expect(await finishOwnedPacketCheck(sender, scope, found, () => true)).toEqual(packet.saved);
      expect(browserReads.filter(route => route !== "/me")).toEqual([
        `/projects/${project}/research-packets/${address.packetId}/submissions/${address.submissionId}`,
      ]);
      expect(await findOwnedPacketCheck(sender, scope, () => true)).toBeUndefined();
      expect(await readPacketDraft(sender.kv, binding)).toEqual(packet.newer);
      if (dashboardHash) {
        expect(await status(author, "readPacketCheck")).toEqual({ status: "clear" });
        expect(await status(author, "readAgentCheck")).toEqual({ status: "pending" });
      }
      expect(await teammate.portal.request(peerScope.account, "GET", `/projects/${project}/research-packets/${address.packetId}`)).toEqual(before);
      expect(agentChecks).toBe(agentChecksBefore);
      expect(f.complete).toHaveBeenCalledTimes(1);
    }
    expect(await journal()).toEqual(sentHold);
    expect(await vault.get(need(indexKey, "indexKey"), assignment.hostWorkspace)).toEqual(queue);
    // Start in the private checks view, with no task assignment parameters or saved pane.
    await act(async () => render(h(AgentSendChecks, { mini: f.mini }), root));
    await waitText("Agent plan send");
    expect(root.textContent).not.toContain("Verified fixture plan");
    expect(root.textContent).not.toContain("Assigned plan fixture");
    badReceipt = true;
    await click("Check Agent send");
    await waitText("Agent could not confirm this send.");
    expect(await vault.get(need(indexKey, "indexKey"), assignment.hostWorkspace)).toEqual(queue);
    if (dashboardHash) expect(await status(author, "readAgentCheck")).toEqual({ status: "pending" });
    badReceipt = false;
    [...root.querySelectorAll("button")].find(b => b.textContent === "Check Agent send")?.focus();
    await click("Check Agent send");
    await waitText("Portal recorded this plan’s send to Review.");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("No saved Agent sends to check here."));
    expect(await vault.get(need(indexKey, "indexKey"), assignment.hostWorkspace)).toEqual([]);
    if (dashboardHash) expect(await status(author, "readAgentCheck")).toEqual({ status: "unknown" });
    expect([admissionWrites, saves, sends]).toEqual([1, 1, 1]);
    expect(f.complete).toHaveBeenCalledTimes(1);
    expect(f.complete).toHaveBeenCalledWith(expect.objectContaining({ tools: [], textOnly: true }));
    expect(await call(reviewer, "GET", receiverPath)).toEqual(visible);
    const card = await call<{ task: { id: string; column: string } }>(reviewer, "GET", path);
    expect(card.task).toMatchObject({ id: taskId, column: "review" });

    if (process.env.MINI_P133_AUTHOR === "1") {
      const feedbackPath = `${receiverPath}/${visible.plan.id}/request-changes`;
      const note = "Explain which teammate can restore the fixture on rollback.";
      await call(reviewer,"POST",feedbackPath, { planDigest:visible.plan.digest, workflowRevision:visible.workflowRevision,
        reviewedRevision:visible.reviewedRevision, acknowledgment:"text-plan-changes", feedback:note });
      const unrelated = await fetch(`${url.origin}/portal/v1${feedbackPath}`,{
        headers:{Authorization:`Bearer ${process.env.MINI_P110_OTHER ?? ""}`},
      });
      expect(unrelated.status).toBe(404);
      await restart();
      expect(feedbackReads).toBe(0);
      expect(root.textContent).not.toContain(note);
      await click("Check sent plan");
      await waitText("Portal recorded this plan’s send to Review.");
      expect(feedbackReads).toBe(0);
      replaceFeedback = true;
      await click("Check reviewer feedback");
      await waitText("Mini could not verify reviewer feedback for this exact plan.");
      expect(root.textContent).not.toContain(note);
      replaceFeedback = false;
      await click("Check reviewer feedback");
      await waitText(note);
      expect(JSON.stringify(await journal())).not.toContain(note);
      expect(await call(reviewer,"GET",path)).toEqual({
        ...card,assignedPlanCompletion:{status:"awaiting-publication"},
      });
      expect([admissionWrites,saves,sends,feedbackReads]).toEqual([1,1,1,2]);
      expect(f.complete).toHaveBeenCalledTimes(1);
      await click("Write revised plan");
      const enter = async (value: string) => {
        const editor = root.querySelector<HTMLTextAreaElement>('[aria-label="Revised plan text"]') ??
          need([...root.querySelectorAll("textarea")].at(-1), "textarea");
        await act(async () => { editor.value = value; editor.dispatchEvent(new Event("input",{bubbles:true})); });
      };
      await enter(revision);
      await click("Preview private revision");
      await waitText("Saving keeps it private and does not send it for review.");
      expect(revisionWrites).toBe(0);
      await click("Save revised plan privately");
      await waitText("Mini could not verify the saved revision.");
      expect(revisionWrites).toBe(saveRetry ? 0 : 1);
      expect(await vault.get(need(revisionKey, "revisionKey"),assignment.hostWorkspace)).toEqual({
        digest:expect.stringMatching(/^[a-f0-9]{64}$/),previewDigest:expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      await expect(call(reviewer,"GET",savedRevisionRoute ?? need(droppedSave, "droppedSave").route)).rejects.toMatchObject({status:404});
      expect(await call(reviewer,"GET",receiverPath)).toEqual(visible);
      await restart();
      await click("Check sent plan");
      await click("Check reviewer feedback");
      await waitText("A private revision save needs checking");
      expect(revisionReads).toBe(0);
      expect(root.textContent).not.toContain(revision);
      if (saveRetry) {
        const previewsBefore = previews;
        await click("Check saved revision");
        await waitText("No saved revision was found. Mini did not resend it.");
        expect([revisionWrites,revisionReads,previews]).toEqual([0,1,previewsBefore]);
        await enter("Different private text.");
        await click("Review private save retry");
        await waitText("Enter the exact text of the original private save");
        expect([revisionWrites,previews]).toEqual([0,previewsBefore]);
        await enter(revision);
        await click("Review private save retry");
        await waitText("Saving keeps it private");
        expect(revisionWrites).toBe(0);
        changeRetryPreview = true;
        await click("Confirm private save retry");
        await waitText("Mini could not verify the saved revision.");
        expect(revisionWrites).toBe(0);
        changeRetryPreview = false;
        await click("Check saved revision");
        await waitText("No saved revision was found.");
        await click("Review private save retry");
        await waitText("Saving keeps it private");
        const late = saveRetry === "late"
          ? await call<{receipt:{id:string}}>(author,"POST",need(droppedSave, "droppedSave").route,need(droppedSave, "droppedSave").body) : undefined;
        await click("Confirm private save retry");
        await waitText("Revised plan saved privately.");
        expect([revisionWrites,revisionReads]).toEqual([1,2]);
        if (late) expect(await call(author,"GET",need(droppedSave, "droppedSave").route)).toEqual(late);
        await expect(call(reviewer,"GET",need(droppedSave, "droppedSave").route)).rejects.toMatchObject({status:404});
      } else {
        wrongRevision = true;
        await click("Check saved revision");
        await waitText("Mini could not verify the saved revision.");
        expect(root.textContent).not.toContain(revision);
        wrongRevision = false;
        await click("Check saved revision");
        await waitText("Revised plan saved privately.");
        expect([revisionWrites,revisionReads]).toEqual([1,2]);
      }
      await waitText(revision);
      expect(await vault.get(need(revisionKey, "revisionKey"),assignment.hostWorkspace)).toBeUndefined();
      expect(root.textContent).not.toContain("Publish revised plan");
      if (process.env.MINI_P133_PUBLISH === "1") {
        const reviewerRoute = `${receiverPath}/${visible.plan.id}/published-revision`;
        await expect(call(reviewer,"GET",reviewerRoute)).rejects.toMatchObject({status:404});
        await click("Review publication");
        await waitText("Publish this exact revised plan to");
        expect(publicationWrites).toBe(0);
        await click("Confirm publish revised plan");
        await waitText("Mini could not verify publication.");
        expect(publicationWrites).toBe(publishRetry ? 0 : 1);
        expect(await vault.get(need(publicationKey, "publicationKey"),assignment.hostWorkspace)).toEqual({
          id:expect.any(String),digest:expect.stringMatching(/^[a-f0-9]{64}$/),previewDigest:expect.stringMatching(/^[a-f0-9]{64}$/),
        });
        if (publishRetry) await expect(call(reviewer,"GET",reviewerRoute)).rejects.toMatchObject({status:404});
        await restart();
        await click("Check sent plan");
        await click("Check reviewer feedback");
        await waitText("A revision publication needs checking");
        expect(publicationReads).toBe(0);
        if (publishRetry) {
          const counts = [publicationWrites,revisionWrites,revisionReads,previews];
          await click("Check revision publication");
          await waitText("No publication receipt was found. Mini did not resend the revision.");
          expect([publicationWrites,revisionWrites,revisionReads,previews]).toEqual(counts);
          expect(root.textContent).not.toContain(revision);
          wrongPrivateDraftId = true;
          await click("Open exact saved revision");
          await waitText("Mini could not verify the saved revision.");
          expect(root.textContent).not.toContain(revision);
          wrongPrivateDraftId = false;
          await click("Open exact saved revision");
          await waitText(revision);
          await click("Review publication retry");
          await waitText("Publish this exact revised plan to");
          expect(publicationWrites).toBe(0);
          changeRetryPreview = true;
          await click("Confirm publication retry");
          await waitText("Mini could not verify publication.");
          expect(publicationWrites).toBe(0);
          await expect(call(reviewer,"GET",reviewerRoute)).rejects.toMatchObject({status:404});
          changeRetryPreview = false;
          await click("Check revision publication");
          await waitText("No publication receipt was found.");
          await click("Review publication retry");
          await waitText("Publish this exact revised plan to");
          const late = publishRetry === "late"
            ? await call(author,"POST",need(droppedPublication, "droppedPublication").route,need(droppedPublication, "droppedPublication").body) : undefined;
          await click("Confirm publication retry");
          await waitText("Revised plan published for fresh review.");
          if (late) expect(await call(author,"GET",need(droppedPublication, "droppedPublication").route)).toEqual(late);
        } else {
          wrongPublication = true;
          await click("Check revision publication");
          await waitText("Mini could not verify publication.");
          expect(await vault.get(need(publicationKey, "publicationKey"),assignment.hostWorkspace)).toBeDefined();
          wrongPublication = false;
          await click("Check revision publication");
          await waitText("Revised plan published for fresh review.");
        }
        const revised = await call<{version:number; plan:{id:string; digest:string; output:string}}>(reviewer,"GET",reviewerRoute);
        expect(revised).toMatchObject({version:2,plan:{output:revision}});
        expect([publicationWrites,publicationReads,revisionWrites]).toEqual([1,2,1]);
        expect(await vault.get(need(publicationKey, "publicationKey"),assignment.hostWorkspace)).toBeUndefined();
        if (process.env.MINI_P133_DECISION_READ === "1") {
          expect(decisionReads).toBe(0);
          await click("Check revised decision");
          await waitText("No decision on the revised plan was found.");
          const outcomeRoute = `${reviewerRoute}/${revised.plan.id}/decision`;
          const secondNote = "Keep the restored fixture read-only until its owner confirms.";
          await call(reviewer,"POST",outcomeRoute, {planDigest:revised.plan.digest,reviewedRevision:visible.reviewedRevision,
            workflowRevision:visible.workflowRevision, decision:"changes-requested", acknowledgment:"revised-text-plan-changes", feedback:secondNote});
          wrongDecision = true;
          await click("Check revised decision");
          await waitText("Mini could not verify the decision for this exact revised plan.");
          expect(root.textContent).not.toContain(secondNote);
          wrongDecision = false;
          await click("Check revised decision");
          await waitText(secondNote);
          expect(root.querySelector('[aria-label="Version 2 decision"]')?.textContent).toContain(secondNote);
          expect(root.querySelector('[aria-label="Version 2 decision"]')?.textContent).not.toContain(note);
          expect(root.textContent).toContain(note);
          expect(decisionReads).toBe(3);
          if (process.env.MINI_P137_AGENT_PRIVATE === "1") {
            const successorPanel = () => root.querySelector('[aria-label="Private version 3 draft"]');
            await click("Write version 3");
            const editor = need(successorPanel()?.querySelector("textarea"), "editor");
            await act(async () => { editor.value = third; editor.dispatchEvent(new Event("input",{bubbles:true})); });
            await click("Preview private version 3");
            expect(successorWrites).toBe(0);
            await click("Save version 3 privately");
            await waitText("Mini could not verify the saved revision.");
            expect(successorWrites).toBe(1);
            expect(await vault.get(need(successorKey, "successorKey"),assignment.hostWorkspace)).toEqual({
              digest:expect.stringMatching(/^[a-f0-9]{64}$/),previewDigest:expect.stringMatching(/^[a-f0-9]{64}$/),
            });
            await expect(call(reviewer,"GET",need(successorRoute, "successorRoute"))).rejects.toMatchObject({status:404});
            await expect(call(reviewer,"GET",`${reviewerRoute}/${revised.plan.id}/successor`)).rejects.toMatchObject({status:404});
            await restart();
            await click("Check sent plan");
            await click("Check reviewer feedback");
            await click("Check saved revision");
            await click("Check revision publication");
            await click("Check revised decision");
            await waitText("A private revision save needs checking");
            expect(successorReads).toBe(0);
            expect(root.textContent).not.toContain(third);
            wrongSuccessor = true;
            await click("Check saved version 3");
            await waitText("Mini could not verify the saved revision.");
            expect(root.textContent).not.toContain(third);
            wrongSuccessor = false;
            await click("Check saved version 3");
            await waitText(third);
            expect(successorPanel()?.textContent).toContain("Version 3 saved privately.");
            expect([successorWrites,successorReads]).toEqual([1,2]);
            expect(await vault.get(need(successorKey, "successorKey"),assignment.hostWorkspace)).toBeUndefined();
            if (process.env.MINI_P137_AGENT_PUBLISH === "1") {
              await click("Review version 3 publication");
              await waitText("Publish this exact version 3 plan to");
              expect(successorPubWrites).toBe(0);
              await click("Confirm publish version 3");
              await waitText("Mini could not verify publication.");
              const v3Route = `${reviewerRoute}/${revised.plan.id}/successor`;
              const v3 = await call<{version:number; plan:{id:string; digest:string; output:string}}>(reviewer,"GET",v3Route);
              expect(v3).toMatchObject({version:3,plan:{output:third}});
              await restart();
              await click("Check sent plan");
              await click("Check reviewer feedback");
              await click("Check saved revision");
              await click("Check revision publication");
              await click("Check revised decision");
              await waitText("A revision publication needs checking");
              expect(successorPubReads).toBe(0);
              wrongSuccessorPub = true;
              await click("Check version 3 publication");
              await waitText("Mini could not verify publication.");
              expect(await vault.get(need(successorPubKey, "successorPubKey"),assignment.hostWorkspace)).toBeDefined();
              wrongSuccessorPub = false;
              await click("Check version 3 publication");
              await waitText("Version 3 published for fresh review.");
              expect([successorPubWrites,successorPubReads]).toEqual([1,2]);
              expect(await vault.get(need(successorPubKey, "successorPubKey"),assignment.hostWorkspace)).toBeUndefined();
              expect(successorDecisionReads).toBe(0);
              await click("Check version 3 decision");
              await waitText("No decision on the revised plan was found.");
              const thirdNote = "Third review: keep the verification checklist with the release.";
              await call(reviewer,"POST",`${v3Route}/${v3.plan.id}/decision`, {planDigest:v3.plan.digest,
                reviewedRevision:visible.reviewedRevision,workflowRevision:visible.workflowRevision,
                decision:"changes-requested",acknowledgment:"successor-text-plan-changes",feedback:thirdNote});
              wrongSuccessorDecision = true;
              await click("Check version 3 decision");
              await waitText("Mini could not verify the decision for this exact revised plan.");
              expect(root.textContent).not.toContain(thirdNote);
              wrongSuccessorDecision = false;
              await click("Check version 3 decision");
              await waitText(thirdNote);
              expect(root.querySelector('[aria-label="Version 3 decision"]')?.textContent).toContain(thirdNote);
              expect(root.querySelector('[aria-label="Version 2 decision"]')?.textContent).toContain(secondNote);
              expect(root.querySelector('[aria-label="Version 2 decision"]')?.textContent).not.toContain(thirdNote);
              expect(root.textContent).not.toContain("Write version 4");
              expect(successorDecisionReads).toBe(3);
            }
            expect(f.complete).toHaveBeenCalledTimes(1);
          }
          delayDecision = true;
          await click("Check revised decision");
          await vi.waitFor(() => expect(releaseDecision).toBeDefined());
        }
        expect(await call(reviewer,"GET",path)).toEqual({
          ...card,assignedPlanCompletion:{status:process.env.MINI_P133_DECISION_READ === "1" ? "changes-requested" : "awaiting-decision"},
        });
        expect(await call(reviewer,"GET",receiverPath)).toEqual(visible);
        expect(f.complete).toHaveBeenCalledTimes(1);
      }
      delayFeedback = true;
      await click("Check reviewer feedback");
      await vi.waitFor(() => expect(releaseFeedback).toBeDefined());
      await act(async () => { f.switchWorkspace(); need(releaseFeedback, "releaseFeedback")(); releaseDecision?.(); });
      expect(root.querySelector('[aria-label="Version 2 decision"]')).toBeNull();
      expect(root.textContent).not.toContain(note);
      expect(root.textContent).not.toContain("Check reviewer feedback");
      expect([admissionWrites,saves,sends,feedbackReads]).toEqual([1,1,1,process.env.MINI_P133_PUBLISH === "1" ? (process.env.MINI_P137_AGENT_PRIVATE === "1" ? (process.env.MINI_P137_AGENT_PUBLISH === "1" ? 7 : 6) : 5) : 4]);
      expect(f.complete).toHaveBeenCalledTimes(1);
    }

    if (process.env.MINI_P110_JOINED_REVIEW === "1") {
      const { MINI_P110_BOB: reviewerToken, MINI_P110_OTHER: otherToken, MINI_P110_HOST: teamboardHost,
        MINI_P110_HOST_SHA256: teamboardHostHash, MINI_P110_TEAMBOARD_SHA256: teamboardHash } = process.env;
      if (!reviewerToken || !otherToken || !teamboardHost || !teamboardHostHash || !teamboardHash) {
        throw new Error("Expected pinned Team Board and disposable review identities.");
      }
      const fixture = { base: portal, org, workspace, project, reviewerToken, otherToken, allocatorToken: allocator,
        reviewerEmail: "bob@acme.test", reviewerId, task: card.task, plan: visible.plan, mode: "recover",
        workflowRevision: visible.workflowRevision, reviewedRevision: visible.reviewedRevision };
      // Use the same board, card and plan published above, not a server-seeded substitute.
      const { stdout } = await promisify(execFile)("corepack",
        ["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run", "test/collab-ui.test.ts",
          "-t", "reviews an Agent plan on a real Portal"],
        { cwd: resolve(process.cwd(), "../.."), timeout: 25000,
          env: { ...process.env, MINI_P110_TEAMBOARD_FIXTURE: JSON.stringify(fixture) } });
      expect(stdout).toMatch(/Tests\s+1 passed/);
      const signoff = await call(reviewer, "GET", `${receiverPath}/${visible.plan.id}/sign-off`);
      expect(signoff).toMatchObject({ kind: "text-plan-only", receipt: { taskId, resultId: visible.plan.id,
        planDigest: visible.plan.digest, reviewerId, reviewedRevision: visible.reviewedRevision } });
      expect(await call(reviewer, "GET", path)).toEqual(card);
      expect(f.complete).toHaveBeenCalledTimes(1);
    }
  } finally {
    await act(async () => render(null, root));
    await Promise.all([authorFixture.close(), reviewerFixture.close()]);
  }
}, process.env.MINI_P110_JOINED_REVIEW === "1" ? 45000 : 28000);

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** The shape of the disposable Portal replies this test reads; the Portal checks the values, the test reads only these fields. */
type PortalReply = {
  task: { orgId: string; workspaceId: string; projectId: string; boardId: string; column: string; assignee?: string };
  reviewedRevision: string;
  board: { columns: unknown };
  user: { id: string; name: string };
  result: object;
  receipt: object;
  plan: { output: string };
};

it.each(["cold receipt", "previously confirmed feedback"] as const)(
  "treats a reviewer feedback 404 as unverified and keeps exact recovery: %s", async scenario => {
    const previous = scenario === "previously confirmed feedback";
    const operationId = "d54f97e8-7414-4bad-9b06-49b017b225bb";
    const digest = "a".repeat(64), reviewedTaskRevision = "b".repeat(64);
    const receipt = { admissionId: "admitted", resultId: "result", previewDigest: "c".repeat(64), reviewerId: "bob",
      workflowRevision: "workflow", reviewColumn: "review" };
    const note = "Please add a verification step.";
    const draft = "My unsent private revision.";
    const feedbackRoute = "/tasks/task/assigned-agent/review-plan/result/request-changes";
    let hidden = false;
    const portal = vi.fn(async (_account: string, method: string, route: string) => {
      if (method !== "GET") throw Error("Unexpected write");
      if (route.endsWith("/review")) return { receipt, reviewedTaskRevision };
      if (route === "/me") return { user: { id: seed.assigneeId } };
      if (route !== feedbackRoute) throw Error("Unexpected read");
      if (hidden) throw new MiniApiError("not_found", "Fixture did not expose an exact change receipt.", 404);
      return {kind:"text-plan-changes-requested", receipt:{ taskId:seed.taskId, resultId:receipt.resultId,
        reviewerId:receipt.reviewerId, planDigest:digest, workflowRevision:receipt.workflowRevision,
        reviewedRevision:reviewedTaskRevision, recordedAt:7, feedback:note }};
    });
    const f = fixture(seed, portal);
    f.journal.set("assigned-plan.v1." + createHash("sha256").update(JSON.stringify(seed)).digest("hex"),
      {v:1, operationId, intentDigest:digest, planSave:{admissionId:receipt.admissionId,digest}, reviewSend:receipt});
    await mount(f.mini, seed);
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const click = async (label: string) => {
      const control = await vi.waitFor(() => {
        const found = button(label);
        if (!found || found.disabled) throw Error("Missing " + label);
        return found;
      });
      await act(async () => { control.click(); });
    };
    await click("Check sent plan");
    const journal = structuredClone(f.journal);
    let editor: HTMLTextAreaElement | null = null;
    if (previous) {
      await click("Check reviewer feedback");
      await waitText(note);
      await click("Write revised plan");
      await instructions(draft);
      editor = root.querySelector("textarea");
    }
    hidden = true;
    await click("Check reviewer feedback");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Mini could not verify reviewer feedback for this exact plan.");
    expect(root.textContent).not.toContain("No change request was found");
    expect(root.textContent).not.toContain(note);
    expect(root.textContent).toContain("Portal recorded this plan’s send to Review.");
    expect(root.querySelector("textarea")).toBe(editor);
    if (previous) {
      expect(editor?.closest("fieldset")?.hidden).toBe(true);
      expect(editor?.closest("fieldset")?.disabled).toBe(true);
      const before = portal.mock.calls.length;
      await act(() => { button("Preview private revision")?.click(); });
      expect(portal).toHaveBeenCalledTimes(before);
    }

    hidden = false;
    await click("Check reviewer feedback");
    await waitText(note);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    if (previous) {
      expect(root.querySelector("textarea")).toBe(editor);
      expect(editor?.value).toBe(draft);
      expect(editor?.closest("fieldset")?.hidden).toBe(false);
      expect(editor?.closest("fieldset")?.disabled).toBe(false);
      hidden = true;
      await click("Check reviewer feedback");
      const retained = button("Check reviewer feedback");
      await act(() => { f.switchWorkspace(); retained?.click(); });
      expect(root.querySelector("textarea")).toBeNull();
      expect(button("Check reviewer feedback")).toBeUndefined();
    }
    const reads = portal.mock.calls.slice(1).map(([, method, route]) => [method, route]);
    expect(reads).toEqual(Array.from({ length: previous ? 4 : 2 }, () =>
      [["GET", "/me"], ["GET", feedbackRoute]]).flat());
    expect(f.journal).toEqual(journal);
    expect(f.complete).not.toHaveBeenCalled();
  },
);

it.each(["same", "changed", "failed"] as const)("guards unsent private revision text when refreshed feedback is %s", async outcome => {
  const operationId = "d54f97e8-7414-4bad-9b06-49b017b225bb";
  const digest = "a".repeat(64), reviewedTaskRevision = "b".repeat(64);
  const receipt = { admissionId: "admitted", resultId: "result", previewDigest: "c".repeat(64), reviewerId: "bob",
    workflowRevision: "workflow", reviewColumn: "review" };
  let reads = 0;
  let finish!: () => void;
  const portal = vi.fn(async (_account: string, method: string, route: string) => {
    if (method !== "GET") throw Error("Unexpected write");
    if (route.endsWith("/review")) return { receipt, reviewedTaskRevision };
    if (route === "/me") return { user: { id: seed.assigneeId } };
    if (route.endsWith("/revision-draft")) throw new MiniApiError("not_found", "No saved fixture revision", 404);
    if (route.endsWith("/request-changes")) {
      const refreshed = ++reads === 2;
      if (refreshed) {
        await new Promise<void>(resolve => { finish = resolve; });
        if (outcome === "failed") throw Error("Portal unavailable");
      }
      return {kind:"text-plan-changes-requested", receipt:{ taskId:seed.taskId, resultId:receipt.resultId,
        reviewerId:receipt.reviewerId, planDigest:digest, workflowRevision:receipt.workflowRevision,
        reviewedRevision:reviewedTaskRevision, recordedAt:7, feedback:refreshed && outcome === "changed" ? "Changed feedback" : "Please add a verification step." }};
    }
    throw Error(`Unexpected route ${route}`);
  });
  const f = fixture(seed, portal);
  f.journal.set(`assigned-plan.v1.${createHash("sha256").update(JSON.stringify(seed)).digest("hex")}`,
    {v:1, operationId, intentDigest:digest, planSave:{admissionId:receipt.admissionId,digest}, reviewSend:receipt});
  await mount(f.mini, seed);
  const click = async (name: string) => {
    const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    await act(async () => { button()?.click(); });
  };
  await click("Check sent plan");
  await click("Check reviewer feedback");
  await click("Write revised plan");
  await instructions("Unsent revision text");
  const button = (name: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  const beforeCheck = portal.mock.calls.length;
  await act(() => {
    const check = button("Check reviewer feedback"), child = button("Check saved revision");
    expect(child.disabled).toBe(false);
    check.click();
    expect(child.closest("fieldset")?.disabled).toBe(false); // the parent is synchronously running, but has not painted
    child.click();
  });
  await vi.waitFor(() => expect(reads).toBe(2));
  try {
    const during = root.querySelector("textarea");
    expect(during?.value).toBe("Unsent revision text");
    expect(during?.closest("fieldset")?.disabled).toBe(true);
    expect(portal.mock.calls.slice(beforeCheck).map(([, , route]) => route))
      .toEqual(["/me", "/tasks/task/assigned-agent/review-plan/result/request-changes"]);
  } finally { await act(async () => finish()); }
  if (outcome === "same") {
    await vi.waitFor(() => expect(root.querySelector("textarea")?.closest("fieldset")?.disabled).toBe(false));
    expect(root.querySelector("textarea")?.value).toBe("Unsent revision text");
    await click("Check saved revision");
    await waitText("No saved revision was found. Mini did not resend it.");
    expect(portal.mock.calls.filter(([, , route]) => route.endsWith("/revision-draft"))).toHaveLength(1);
    expect(root.querySelector("textarea")?.value).toBe("Unsent revision text");
  } else {
    await waitText("Mini could not verify reviewer feedback for this exact plan.");
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.textContent).not.toContain("Changed feedback");
  }
  expect(reads).toBe(2);
  expect(portal.mock.calls.every(([,method]) => method === "GET")).toBe(true);
  expect(f.complete).not.toHaveBeenCalled();
});

it.each(["same", "changed", "failed"] as const)("guards unsent version 3 text when the revised decision recheck is %s", async outcome => {
  const source = { account: seed.account, hostWorkspace: seed.hostWorkspace, projectId: null, ownerId: "alice",
    taskId: "task", admissionId: "admission", originalResultId: "result", planDigest: "b".repeat(64),
    reviewerId: "reviewer", workflowRevision: "workflow", reviewedRevision: seed.reviewedRevision,
    feedbackRecordedAt: 1, path: "/fixture-plan" };
  const publication = { id: "saved-revision", digest: "d".repeat(64), previewDigest: "e".repeat(64) };
  const decisionPath = "/tasks/task/assigned-agent/review-plan/result/published-revision/saved-revision/decision";
  let reads = 0;
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const portal = vi.fn(async (_account: string, method: string, route: string) => {
    if (method !== "GET") throw Error("Unexpected write");
    if (route === "/me") return {user:{id:source.ownerId}};
    if (route === "/fixture-plan/revision-publication") return { kind: "text-plan-revision-published", receipt: {
      ...source, draftId: publication.id, digest: publication.digest, publishedAt: 2,
    } };
    if (route === decisionPath) {
      const checkingAgain = ++reads === 2;
      if (checkingAgain) {
        await gate;
        if (outcome === "failed") throw Error("Fixture Portal unavailable");
      }
      return { kind: "revised-text-plan-decision", version: 2, receipt: {
        ...source, draftId: publication.id, planDigest: publication.digest, decision: "changes-requested", recordedAt: 3,
        feedback: checkingAgain && outcome === "changed" ? "A different review" : "Add the test result.",
      } };
    }
    throw Error("Unexpected fixture request");
  });
  const f = fixture(seed, portal);
  const scope = [source.account, source.hostWorkspace, source.projectId, source.ownerId, source.taskId, source.admissionId,
    source.originalResultId, source.reviewedRevision, source.feedbackRecordedAt];
  const address = `assigned-plan-revision:${createHash("sha256").update(JSON.stringify(scope)).digest("hex")}`;
  f.journal.set(`${address}:publication`, publication);
  await act(async () => render(h(AssignedPlanRevision, { mini: f.mini, source, current: () => true }), root));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const click = async (name: string) => {
    await vi.waitFor(() => expect(button(name)?.disabled).toBe(false));
    await act(() => need(button(name), name).click());
  };
  await click("Check revision publication");
  await click("Check revised decision");
  await click("Write version 3");
  await instructions("Unsent author evidence for version 3");
  const again = need(button("Check revised decision"), "revised decision check");
  const preview = need(button("Preview private version 3"), "private preview");
  try {
    await act(() => { again.click(); preview.click(); });
    await vi.waitFor(() => expect(reads).toBe(2));
    const during = root.querySelector("textarea");
    expect(during?.value).toBe("Unsent author evidence for version 3");
    expect(during?.closest("fieldset")?.disabled).toBe(true);
  } finally {
    await act(async () => { finish(); await gate; });
  }
  if (outcome === "same") {
    await vi.waitFor(() => expect(root.querySelector("textarea")?.closest("fieldset")?.disabled).toBe(false));
    expect(root.querySelector("textarea")?.value).toBe("Unsent author evidence for version 3");
    expect(root.textContent).toContain("Add the test result.");
  } else {
    await waitText("Mini could not verify the decision for this exact revised plan.");
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.textContent).not.toContain("A different review");
  }
  expect(portal.mock.calls.filter(([, , route]) => route === decisionPath)).toHaveLength(2);
  expect(portal.mock.calls.every(([account, method]) => account === seed.account && method === "GET")).toBe(true);
  expect(f.complete).not.toHaveBeenCalled();
});
