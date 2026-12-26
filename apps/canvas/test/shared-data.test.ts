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

    // Team context must never leak board list via personal boards sharedData.
    const teamBoards = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "boards" }, { context: { account: "acc_1", workspace: "ws_1" } });
    expect(teamBoards.rows).toEqual([]);
  });

  it("offers live team-boards from Portal collab rooms in team workspaces and stays empty personally", async () => {
    const rooms: Record<string, unknown[]> = {
      canvas: [
        { id: "s1", seq: 1, by: "u1", at: 1700000010000, value: { id: "s1", kind: "rect", x: 0, y: 0, w: 80, h: 40 } },
        { id: "f1", seq: 2, by: "u1", at: 1700000011000, value: { id: "f1", kind: "frame", x: 0, y: 0, w: 300, h: 200 } },
      ],
      "canvas.boards": [
        { id: "canvas.team.arch01", seq: 1, by: "u1", at: 1700000012000, value: { title: "Architecture", at: 1700000012000 } },
      ],
      "canvas.team.arch01": [
        { id: "s2", seq: 1, by: "u2", at: 1700000013000, value: { id: "s2", kind: "sticky", x: 10, y: 10, w: 120, h: 90 } },
      ],
    };
    const host = createTestHost({
      caps: {
        "collab.room": (op, args) => {
          if (op !== "read") throw new Error(`unexpected op ${op}`);
          const room = String((args as { room?: string }).room ?? "");
          return { live: true, room, head: 2, entries: rooms[room] ?? [], arrangement: {} };
        },
      },
    });
    expect((await host.run<{ rows: unknown[] }>(worker, OFFER_CALL, { set: "team-boards" })).rows).toEqual([]);

    const res = await host.run<{ rows: Record<string, unknown>[] }>(
      worker,
      OFFER_CALL,
      { set: "team-boards" },
      { context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" } },
    );
    const teamManifest = manifest.sharedData.find((s) => s.id === "team-boards");
    expect(res.rows).toHaveLength(2);
    expect(Object.keys(res.rows[0] ?? {})).toEqual(teamManifest?.fields.map((f) => f.id));
    expect(res.rows[0]).toMatchObject({ id: "canvas", title: "Team board", shapes: 2, frames: 1 });
    expect(res.rows[1]).toMatchObject({ id: "canvas.team.arch01", title: "Architecture", shapes: 1, frames: 0 });
  });
});
