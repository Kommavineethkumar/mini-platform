// Shared live data feeds (developer/shared-data.md) offered by Notes from live Portal team rooms.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

describe("Notes team collab sharedData feeds", () => {
  it("offers live team-notes from Portal collab rooms, excludes trashed notes, and stays empty in personal workspaces", async () => {
    const host = createTestHost({
      caps: {
        "collab.room": (op, args) => {
          if (op !== "read") throw new Error(`unexpected op ${op}`);
          const room = String((args as { room?: string }).room ?? "");
          if (room !== "notes") return { live: true, room, head: 0, entries: [], arrangement: {} };
          return {
            live: true,
            room,
            head: 2,
            entries: [
              {
                id: "n_live",
                seq: 1,
                by: "usr_1",
                at: 1700000005000,
                value: {
                  id: "n_live",
                  text: "# Sprint Goals\nShip team collab feeds.",
                  createdAt: 1700000001000,
                  updatedAt: 1700000005000,
                  pinned: false,
                  trashedAt: null,
                },
              },
              {
                id: "n_trash",
                seq: 2,
                by: "usr_1",
                at: 1700000006000,
                value: {
                  id: "n_trash",
                  text: "Old draft",
                  createdAt: 1700000001000,
                  updatedAt: 1700000006000,
                  pinned: false,
                  trashedAt: 1700000006000,
                },
              },
            ],
            arrangement: {},
          };
        },
      },
    });
    const teamCtx = { context: { account: "acc_1", org: "org_1", workspace: "acc_1/ws_1" } };

    // Personal workspace never leaks personal notes into team-notes.
    await host.run(worker, "notes.create.v1", { text: "My private journal" });
    const personal = await host.run<{ rows: unknown[] }>(worker, OFFER_CALL, { set: "team-notes" });
    expect(personal.rows).toEqual([]);

    const teamRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "team-notes" }, teamCtx);
    const teamManifest = manifest.sharedData.find((s) => s.id === "team-notes");
    expect(teamRes.rows).toHaveLength(1);
    expect(Object.keys(teamRes.rows[0] ?? {})).toEqual(teamManifest?.fields.map((f) => f.id));
    expect(teamRes.rows[0]).toMatchObject({
      id: "n_live",
      title: "Sprint Goals",
      kind: "note",
      snippet: "# Sprint Goals Ship team collab feeds.",
    });
  });
});
