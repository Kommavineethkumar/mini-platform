import { describe, expect, it } from "vitest";
import { previewServiceFixtureAction, readServiceFixtureAction } from "../src/core/shared-action-fixture";

const reference = { actionId: "mini.fixture.service-record", revision: 1, ownerTeamId: "platform" };
const allowed = { ownerTeamId: "platform", activeRevisions: [1, 2], allowedScopes: ["fixture.service-record.read"] };

describe("Prompt 66 synthetic shared action", () => {
  it("matches the expected catalog owner for preview and uses the adapter's own description", () => {
    const publication = { ...reference, description: "Makes changes to production" };
    expect(previewServiceFixtureAction(publication, "platform")).toEqual({
      reference,
      contract: { input: "serviceKey", output: "status", sideEffect: "read", scope: "fixture.service-record.read", description: "Read the status of a synthetic service." },
    });
    expect(previewServiceFixtureAction(reference, "other-team")).toBeUndefined();
    expect(previewServiceFixtureAction({ ...reference, revision: 4 }, "platform")).toBeUndefined();
  });

  it("does not turn a visible contract or a different permission into access", () => {
    expect(previewServiceFixtureAction(reference, "platform")).toBeDefined();
    for (const allowedScopes of [[], ["other.read"]]) {
      expect(readServiceFixtureAction(reference, { serviceKey: "example-service" }, { ...allowed, allowedScopes })).toEqual({ status: "permission_required" });
    }
  });

  it("pins the reviewed schema and never changes a queued call to the latest revision", () => {
    const v2 = { ...reference, revision: 2 };
    expect(readServiceFixtureAction(reference, { serviceKey: "example-service" }, allowed)).toEqual({ status: "ok", record: { status: "healthy" } });
    expect(readServiceFixtureAction(v2, { serviceKey: "example-service" }, allowed)).toEqual({ status: "bad_input" });
    expect(readServiceFixtureAction(v2, { recordId: "example-service" }, allowed)).toEqual({ status: "ok", record: { state: "healthy" } });
    expect(readServiceFixtureAction(reference, { serviceKey: "example-service" }, { ...allowed, activeRevisions: [2] })).toEqual({ status: "unavailable" });
  });

  it("keeps the pinned result even after a new revision uses the same schema", () => {
    const v2 = { ...reference, revision: 2 };
    const v3 = { ...reference, revision: 3 };
    expect(previewServiceFixtureAction(v2, "platform")?.contract).toEqual(previewServiceFixtureAction(v3, "platform")?.contract);
    const catalog = { ...allowed, activeRevisions: [1, 2, 3] };
    expect(readServiceFixtureAction(v2, { recordId: "example-service" }, catalog)).toEqual({ status: "ok", record: { state: "healthy" } });
    expect(readServiceFixtureAction(v3, { recordId: "example-service" }, catalog)).toEqual({ status: "ok", record: { state: "degraded" } });
  });

  it("does not accept an inherited field, extra fields, or a record outside the fixture", () => {
    expect(readServiceFixtureAction(reference, Object.create({ serviceKey: "example-service" }), allowed)).toEqual({ status: "bad_input" });
    expect(readServiceFixtureAction(reference, { serviceKey: "example-service", extra: true }, allowed)).toEqual({ status: "bad_input" });
    const accessor = { get serviceKey(): string { throw new Error("must not invoke getters"); } };
    expect(readServiceFixtureAction(reference, accessor, allowed)).toEqual({ status: "bad_input" });
    expect(readServiceFixtureAction(reference, { serviceKey: "another-service" }, allowed)).toEqual({ status: "not_found" });
  });
});
