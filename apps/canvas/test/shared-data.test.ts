// Shared live data feeds (developer/shared-data.md) offered by Canvas:
// verifies manifest field parity for personal boards and board kits, and confirms team workspaces stay private.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

describe("Canvas sharedData feeds", () => {
  it("offers personal boards and board kits matching manifest.sharedData fields, and hides team boards", async () => {
    const host = createTestHost();
    await host.kv.set("collab/v1/p/canvas/e/s1", { value: { id: "s1", type: "rect", x: 0, y: 0, w: 100, h: 60 }, seq: 1, by: "me", at: 1700000000000 });
    await host.run(worker, "canvas.kit.save.v1", { kit: { v: 1, id: "k-studio", name: "Studio kit" }, use: true });

    const boardsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "boards" });
    const boardsManifest = manifest.sharedData.find((s) => s.id === "boards");
    expect(boardsRes.rows).toHaveLength(1);
    expect(Object.keys(boardsRes.rows[0] ?? {})).toEqual(boardsManifest?.fields.map((f) => f.id));
    expect(boardsRes.rows[0]).toMatchObject({ id: "main", title: "Main board", shapes: 1, frames: 0 });

    const kitsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "kits" });
    const kitsManifest = manifest.sharedData.find((s) => s.id === "kits");
    expect(kitsRes.rows).toHaveLength(1);
    expect(Object.keys(kitsRes.rows[0] ?? {})).toEqual(kitsManifest?.fields.map((f) => f.id));
    expect(kitsRes.rows[0]).toMatchObject({ id: "k-studio", name: "Studio kit", active: true, objects: 0, scenes: 0 });

    // Team context must never leak board list via sharedData.
    const teamBoards = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "boards" }, { context: { account: "acc_1", workspace: "ws_1" } });
    expect(teamBoards.rows).toEqual([]);
  });
});
