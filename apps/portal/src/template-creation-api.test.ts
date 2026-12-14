import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, closeTemplateCreation, createReviewedTemplate, readTemplateCreation, type TemplateCreationScope } from "./portal";

const request = vi.hoisted(() => vi.fn());
vi.mock("./host", async (original) => ({
  ...(await original<typeof import("./host")>()),
  mini: { portal: { request } },
}));
afterEach(() => { request.mockReset(); clearPortalGetCache(); });

const scope: TemplateCreationScope = {
  account: "portal-first", actor: "usr_first", org: "org_one", operation: "operation-123456789",
  scopeKind: "workspace", scopeId: "ws_one",
};
const path = "/orgs/org_one/templates/operations/operation-123456789";
const receipt = { operationId: scope.operation, orgId: scope.org, scopeKind: scope.scopeKind, scopeId: scope.scopeId, state: "recorded", templateId: "tpl_1", createdAt: 123 };

it("uses the captured account and exact operation, with no mutation on Check", async () => {
  request.mockResolvedValue(receipt);
  const input = { name: "Fixture", items: [] };
  await expect(createReviewedTemplate(scope, input)).resolves.toEqual({ state: "recorded", templateId: "tpl_1", createdAt: 123 });
  await expect(readTemplateCreation(scope)).resolves.toEqual({ state: "recorded", templateId: "tpl_1", createdAt: 123 });
  expect(request.mock.calls).toEqual([
    [scope.account, "POST", path, { expectedActorId: scope.actor, expectedOrgId: scope.org, scopeKind: scope.scopeKind, scopeId: scope.scopeId, ...input }],
    [scope.account, "GET", path, undefined],
  ]);
});

it.each([{ scopeId: "ws_other" }, { operationId: "elsewhere" }, { orgId: "org_two" }, { createdAt: 0 }])(
  "rejects a mismatched receipt %o without retrying", async wrong => {
    request.mockResolvedValue({ ...receipt, ...wrong });
    await expect(readTemplateCreation(scope)).rejects.toThrow("did not confirm this exact template operation");
    expect(request).toHaveBeenCalledExactlyOnceWith(scope.account, "GET", path, undefined);
  },
);

it("reports an unsupported Portal without falling back to legacy creation", async () => {
  request.mockRejectedValue({ code: "not_found", message: "No such endpoint." });
  await expect(createReviewedTemplate(scope, { name: "Fixture", items: [] })).rejects.toThrow("does not support verified template creation");
  expect(request).toHaveBeenCalledTimes(1);
});

it("closes only the captured actor's operation, then verifies with a read", async () => {
  request.mockResolvedValue({ ...receipt, state: "closed" });
  await expect(closeTemplateCreation(scope)).resolves.toEqual({ state: "closed" });
  await expect(readTemplateCreation(scope)).resolves.toEqual({ state: "closed" });
  expect(request.mock.calls).toEqual([
    [scope.account, "POST", path + "/close", { expectedActorId: scope.actor, expectedOrgId: scope.org }],
    [scope.account, "GET", path, undefined],
  ]);
});
