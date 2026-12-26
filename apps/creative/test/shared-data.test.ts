// Shared live data feeds (developer/shared-data.md) offered by Creative:
// verifies manifest field parity for personal sessions and outcomes, and confirms team workspaces stay empty.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

describe("Creative sharedData feeds", () => {
  it("offers personal sessions and outcomes matching manifest.sharedData fields, and never exposes team rooms", async () => {
    const host = createTestHost();
    await host.run(
      worker,
      "creative.session.start.v1",
      {
        title: "Q3 roadmap",
        kind: "brainstorm",
        cards: [
          { text: "Ship shared data feeds", lane: "decided", label: "action" },
          { text: "Explore canvas sync", lane: "ideas", label: "idea" },
        ],
      },
      { actor: { kind: "user" } },
    );

    const sessionsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "sessions" });
    const sessionsManifest = manifest.sharedData.find((s) => s.id === "sessions");
    expect(sessionsRes.rows).toHaveLength(1);
    expect(Object.keys(sessionsRes.rows[0] ?? {})).toEqual(sessionsManifest?.fields.map((f) => f.id));
    expect(sessionsRes.rows[0]).toMatchObject({ title: "Q3 roadmap", kind: "brainstorm", archived: false });

    const outcomesRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "outcomes" });
    const outcomesManifest = manifest.sharedData.find((s) => s.id === "outcomes");
    expect(outcomesRes.rows.length).toBeGreaterThanOrEqual(1);
    expect(Object.keys(outcomesRes.rows[0] ?? {})).toEqual(outcomesManifest?.fields.map((f) => f.id));
    expect(outcomesRes.rows[0]).toMatchObject({ title: "Q3 roadmap", text: "Ship shared data feeds" });

    // Team context returns empty rows so shared rooms never leak across apps.
    const teamSessions = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "sessions" }, { context: { account: "acc_1", workspace: "ws_1" } });
    const teamOutcomes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "outcomes" }, { context: { account: "acc_1", workspace: "ws_1" } });
    expect(teamSessions.rows).toEqual([]);
    expect(teamOutcomes.rows).toEqual([]);
  });
});
