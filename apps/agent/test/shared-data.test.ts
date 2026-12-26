// Shared live data feeds (developer/shared-data.md) offered by Agent:
// verifies manifest field parity and confirms private/hidden setup work never leaks.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { K } from "../src/core/store";

describe("Agent sharedData feeds", () => {
  it("offers setups and non-private setup work matching manifest.sharedData fields", async () => {
    const host = createTestHost();
    // Seed one visible setup work chat and one private (closed) setup work chat.
    await host.kv.set(K.conv("c-open"), {
      id: "c-open",
      title: "Launch checklist",
      setup: { id: "own:plan", name: "Plan" },
      createdAt: 1000,
      updatedAt: 2000,
      lastStatus: "done",
      messages: [{ role: "user", content: "Top secret message body", at: 1000 }],
    });
    await host.kv.set(K.conv("c-priv"), {
      id: "c-priv",
      title: "Private tax notes",
      setup: { id: "own:plan", name: "Plan" },
      createdAt: 1000,
      updatedAt: 3000,
      lastStatus: "done",
    });
    await host.kv.set(K.convIndex, [
      { id: "c-open", title: "Launch checklist", setup: { id: "own:plan", name: "Plan" }, createdAt: 1000, updatedAt: 2000, lastStatus: "done" },
      { id: "c-priv", title: "Private tax notes", setup: { id: "own:plan", name: "Plan" }, createdAt: 1000, updatedAt: 3000, lastStatus: "done" },
    ]);
    await host.kv.set(K.harness("c-priv"), { v: 1, setup: "own:plan", closed: true, fill: {}, targets: [], notes: [], went: [] });

    const setupsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "setups" });
    expect(setupsRes.rows.length).toBeGreaterThan(0);
    const setupsManifest = manifest.sharedData.find((s) => s.id === "setups");
    expect(Object.keys(setupsRes.rows[0] ?? {})).toEqual(setupsManifest?.fields.map((f) => f.id));

    const workRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "work" });
    const workManifest = manifest.sharedData.find((s) => s.id === "work");
    expect(workRes.rows.map((r) => r.id)).toEqual(["c-open"]);
    expect(Object.keys(workRes.rows[0] ?? {})).toEqual(workManifest?.fields.map((f) => f.id));
    expect(JSON.stringify(workRes.rows)).not.toContain("Top secret message body");
    expect(JSON.stringify(workRes.rows)).not.toContain("Private tax notes");

    await expect(host.run(worker, OFFER_CALL, { set: "unknown" })).rejects.toMatchObject({ code: "not_found" });
  });
});
