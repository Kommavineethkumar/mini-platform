// Shared live data feeds (developer/shared-data.md) offered by Builder and consumed by Builder-generated apps.
import { describe, expect, it } from "vitest";
import { OFFER_CALL } from "@mini/sdk/offerData";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { BUILDER_KITS_KEY, BUILDER_KITS_USING_KEY } from "../src/core/kitShelf";
import { calledUses, checkUses, parseUses, PREVIEW_NOTES, usesCapabilities } from "../src/core/app/uses";

describe("Builder sharedData feeds", () => {
  it("offers apps and local board kits matching manifest.sharedData fields", async () => {
    const host = createTestHost();
    await host.run(worker, "builder.draft.create.v1", { name: "Studio hub", sentence: "A dashboard for my Mini studio." });
    await host.kv.set(BUILDER_KITS_KEY, [{ v: 1, id: "b-kit", name: "Warm studio" }]);
    await host.kv.set(BUILDER_KITS_USING_KEY, "b-kit");

    const appsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "apps" });
    const appsManifest = manifest.sharedData.find((s) => s.id === "apps");
    expect(appsRes.rows).toHaveLength(1);
    expect(Object.keys(appsRes.rows[0] ?? {})).toEqual(appsManifest?.fields.map((f) => f.id));
    expect(appsRes.rows[0]).toMatchObject({ name: "Studio hub", version: 0, published: false, unpublishedChanges: false });

    const kitsRes = await host.run<{ rows: Record<string, unknown>[] }>(worker, OFFER_CALL, { set: "kits" });
    const kitsManifest = manifest.sharedData.find((s) => s.id === "kits");
    expect(kitsRes.rows).toHaveLength(1);
    expect(Object.keys(kitsRes.rows[0] ?? {})).toEqual(kitsManifest?.fields.map((f) => f.id));
    expect(kitsRes.rows[0]).toMatchObject({ id: "b-kit", name: "Warm studio", active: true, objects: 0, scenes: 0 });
  });
});

describe("Builder generated-app shared.data capability", () => {
  it("parses, detects, validates, and converts shared.data into a manifest capability", () => {
    const parsed = parseUses([{ id: "shared.data", reason: "Show live Creative session decisions." }]);
    expect(parsed.problems).toEqual([]);
    expect(parsed.uses).toEqual([{ id: "shared.data", reason: "Show live Creative session decisions." }]);
    expect(usesCapabilities(parsed.uses)).toEqual([{ id: "shared.data", reason: "Show live Creative session decisions." }]);

    const html = "<script>const sets = await mini.sharedData.list();</script>";
    expect(calledUses(html)).toEqual(["shared.data"]);
    expect(checkUses(html, parsed.uses)).toEqual([]);
    expect(checkUses(html, [])).toHaveLength(1);
    expect(PREVIEW_NOTES["shared.data"]).toContain("once the app is added to Mini");
  });
});
