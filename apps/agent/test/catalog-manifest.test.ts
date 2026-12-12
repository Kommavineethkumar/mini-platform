// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// packages/catalog.json is generated (tools/pack-apps.mjs, run by `pnpm build:apps`) and holds a
// copy of every app's manifest, so a host that reads it shows the same switches and consent text.
// A settings change that is not followed by a rebuild shows up here.

interface Setting {
  key: string;
  type: string;
  default: unknown;
}
interface Capability {
  id: string;
  reason?: string;
}
interface Manifest {
  settings: Setting[];
  capabilities: Capability[];
}

const read = (url: URL): unknown => JSON.parse(readFileSync(url, "utf8"));
const manifest = read(new URL("../manifest.json", import.meta.url)) as Manifest;
const catalog = read(new URL("../../../packages/catalog.json", import.meta.url)) as {
  packageId: string;
  version?: string;
  manifest: Manifest;
}[];
const entry = catalog.find((e) => e.packageId === "dev.mini.agent");

describe("the committed catalog entry for the agent", () => {
  it("has an entry", () => {
    expect(entry).toBeDefined();
  });

  it("carries every setting of the manifest, with the same type and default", () => {
    const copy = new Map((entry?.manifest.settings ?? []).map((s) => [s.key, s]));
    const missing = manifest.settings.filter((s) => !copy.has(s.key)).map((s) => s.key);
    expect(missing).toEqual([]);
    const drifted = manifest.settings
      .filter((s) => {
        const c = copy.get(s.key);
        return c !== undefined && (c.type !== s.type || c.default !== s.default);
      })
      .map((s) => s.key);
    expect(drifted).toEqual([]);
  });

  it("carries the notify reason the manifest asks consent with", () => {
    const reason = (m: Manifest | undefined) => m?.capabilities.find((c) => c.id === "notify")?.reason;
    expect(reason(manifest)).toBeTruthy();
    expect(reason(entry?.manifest)).toBe(reason(manifest));
  });

  it("is a copy of the manifest, whole, so a change to either one cannot pass alone", () => {
    expect(entry?.manifest as unknown).toEqual(manifest as unknown);
    expect((entry as { version?: string } | undefined)?.version).toBe((manifest as unknown as { version: string }).version);
  });
});
