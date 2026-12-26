// Shared live data feeds (developer/shared-data.md) offered by Tables from live Portal team rooms.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

describe("Tables team collab sharedData feeds", () => {
  it("offers live team-tables and team-rows from Portal collab rooms and stays empty in personal workspaces", async () => {
    const rooms: Record<string, unknown[]> = {
      tables: [
        {
          id: "t:abcd12",
          seq: 2,
          by: "usr_1",
          at: 1700000001000,
          value: {
            name: "Q1 Roadmap",
            columns: [{ id: "c1", name: "Item" }, { id: "c2", name: "Owner" }],
            by: { id: "usr_1", name: "Asha" },
            at: 1700000001000,
            rows: 1,
          },
        },
      ],
      "table-abcd12": [
        {
          id: "r:row001",
          seq: 3,
          by: "usr_2",
          at: 1700000002000,
          value: { o: "0a", c1: "Ship live collab", c2: "Sam" },
        },
      ],
    };
    const host = createTestHost({
      caps: {
        "collab.room": (op, args) => {
          if (op !== "read") throw new Error(`unexpected op ${op}`);
          const room = String((args as { room?: string }).room ?? "");
          return { live: true, room, head: 3, entries: rooms[room] ?? [], arrangement: {} };
        },
      },
    });
    const teamCtx = { context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" } };

    // Personal workspace exposes no team tables or rows.
    const personal = await host.run<{ rows: unknown[] }>(worker, OFFER_CALL, { set: "team-tables" });
    expect(personal.rows).toEqual([]);

    const tablesRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "team-tables" }, teamCtx);
    const tablesManifest = manifest.sharedData.find((s) => s.id === "team-tables");
    expect(tablesRes.rows).toHaveLength(1);
    expect(Object.keys(tablesRes.rows[0] ?? {})).toEqual(tablesManifest?.fields.map((f) => f.id));
    expect(tablesRes.rows[0]).toMatchObject({ id: "abcd12", name: "Q1 Roadmap", columns: "Item, Owner", rows: 1 });

    const rowsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "team-rows" }, teamCtx);
    const rowsManifest = manifest.sharedData.find((s) => s.id === "team-rows");
    expect(rowsRes.rows).toHaveLength(1);
    expect(Object.keys(rowsRes.rows[0] ?? {})).toEqual(rowsManifest?.fields.map((f) => f.id));
    expect(rowsRes.rows[0]).toMatchObject({
      tableId: "abcd12",
      tableName: "Q1 Roadmap",
      rowId: "row001",
      summary: "Item: Ship live collab · Owner: Sam",
    });
  });
});
