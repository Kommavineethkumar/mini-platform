import { describe, expect, it, vi } from "vitest";
import { checkReceipt, postReceipt, probeReceipt, receiptScope, wasRefused, type CheckinPayload } from "../src/checkinReceipt";
import type { Client } from "../src/service";

const operation = "fixture-operation-0001";
const ctx = { account: "account1", org: "p/a/org1", workspace: "p/a/ws1", project: "p/a/project1" };
const scope = receiptScope(ctx, "author1")!;
const path = `projects/project1/check-in-operations/${operation}`;
const ref = { operationId: operation, orgId: "org1", workspaceId: "ws1", projectId: "project1" };
const payload: CheckinPayload = { health: "on_track", body: "Fixture text" };
const update = { id: "first_update", projectId: "project1", ...payload, createdAt: 100, author: { id: "author1", name: "Fixture", email: "hidden@example.test" } };
function fixture(value: unknown, reject = false) {
  const request = vi.fn();
  if (reject) request.mockRejectedValue(value);
  else request.mockResolvedValue(value);
  return { request, client: { request: request as Client["request"] } };
}

describe("exact project check-in receipts", () => {
  it("binds a project receipt to Portal account, workspace and signed-in author", () => {
    expect(scope).toEqual({ account: "account1", org: "org1", workspace: ctx.workspace, project: "project1", author: "author1" });
    expect(receiptScope({ ...ctx, workspace: "local:one" }, "author1")).toBeUndefined();
    expect(receiptScope({ ...ctx, project: undefined }, "author1")).toBeUndefined();
    expect(receiptScope(ctx, "")).toBeUndefined();
  });

  it("reads the exact operation and strips unused author details", async () => {
    const { client, request } = fixture({ ...ref, state: "recorded", update });
    expect(await checkReceipt(client, scope, operation)).toEqual({
      state: "recorded", update: { id: update.id, ...payload, createdAt: 100, author: { name: "Fixture" } },
    });
    expect(request.mock.calls).toEqual([["GET", path]]);
  });

  it.each([
    { ...ref, operationId: "other", state: "recorded", update },
    { ...ref, orgId: "neighbor", state: "recorded", update },
    { ...ref, workspaceId: "neighbor", state: "recorded", update },
    { ...ref, projectId: "neighbor", state: "recorded", update },
    { ...ref, state: "recorded", update: { ...update, projectId: "neighbor" } },
    { ...ref, state: "recorded", update: { ...update, author: { ...update.author, id: "neighbor" } } },
    { ...ref, state: "removed", update },
  ])("does not accept mismatched or malformed receipts", async value => {
    const { client } = fixture(value);
    await expect(checkReceipt(client, scope, operation)).rejects.toThrow("did not return a receipt");
  });

  it("distinguishes genuine absence, a removed update and an older route", async () => {
    expect(await probeReceipt(fixture({ ...ref, state: "not_recorded" }).client, scope, operation)).toEqual({ state: "not_recorded" });
    expect(await checkReceipt(fixture({ ...ref, state: "removed" }).client, scope, operation)).toEqual({ state: "removed" });
    expect(await probeReceipt(fixture({ code: "not_found", message: "No such endpoint." }, true).client, scope, operation)).toEqual({ state: "unsupported" });
    const missingProject = { code: "not_found", message: "Project not found." };
    await expect(probeReceipt(fixture(missingProject, true).client, scope, operation)).rejects.toBe(missingProject);
  });

  it("never falls back or retries a submission after a missing reply", async () => {
    const { client, request } = fixture(new Error("Lost reply"), true);
    await expect(postReceipt(client, scope, operation, payload)).rejects.toThrow("Lost reply");
    expect(request.mock.calls).toEqual([["POST", path, { ...payload, expectedAuthorId: "author1", expectedOrgId: "org1", expectedWorkspaceId: "ws1" }]]);
  });

  it("does not accept a response that confirms different text", async () => {
    const { client } = fixture({ ...ref, state: "recorded", update: { ...update, body: "Other text" } });
    await expect(postReceipt(client, scope, operation, payload)).rejects.toThrow("did not confirm");
  });
});

describe("whether a post was turned down for certain", () => {
  it("says so when the Portal or this Mini refused it, and never after a lost or broken answer", () => {
    for (const e of [{ code: "invalid_input", detail: { portalStatus: 400 } }, { code: "forbidden", status: 403 }, { code: "upstream_error", detail: { portalStatus: 413 } }, { code: "rate_limited" }]) expect(wasRefused(e)).toBe(true);
    for (const e of [new Error("Reply was lost"), { code: "network_error" }, { code: "timeout", status: 504 }, { code: "upstream_error", detail: { portalStatus: 502 } }, { code: "timeout", detail: { portalStatus: 408 } }, null]) expect(wasRefused(e)).toBe(false);
  });
});
