// Surfaces and system.read (AK7, AK7b): the TypeScript side of crates/mini-contract/src/surfaces.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/surfaces.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseNeed, surfaceAllows, validateSurfaces, type SurfaceDef } from "@mini/types/surfaces";
import { check } from "./jsonSchema";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(repo(p), "utf8"));
const schema = read("sdk/types/manifest.schema.json");
const CAPS: string[] = schema.properties.capabilities.items.properties.id.enum;
const doc = read("sdk/js/contract/surfaces.cases.json") as {
  validate: { name: string; manifest: Record<string, unknown>; error: string | null }[];
  narrow: { name: string; manifest: Record<string, unknown>; surface: string; call: { capability: string; op?: string; args: unknown }; allow: boolean; reason?: string }[];
};

/** The base app the fixture's partial manifests are laid over (the same one the Rust test uses). */
const manifestOf = (part: Record<string, unknown>) => ({
  schema: "mini.app/v1", id: "dev.t.surf", name: "Surf", version: "1.0.0", publisher: { id: "t", name: "T" },
  entry: { ui: "ui/index.html", worker: "worker.js" },
  views: [{ id: "main", title: "Main", slots: ["full-page"] }],
  actions: [{ id: "surf.status.v1", title: "Status", sideEffect: "none", handler: "worker" }, { id: "surf.write.v1", title: "Write", sideEffect: "local", handler: "worker" }],
  ...part,
});

describe("surfaces: install checks, the cases the Rust side runs too", () => {
  for (const c of doc.validate) it(c.name, () => expect(validateSurfaces(manifestOf(c.manifest), CAPS)).toBe(c.error));
});

describe("surface narrowing: a surface token gets only what the surface lists", () => {
  for (const c of doc.narrow) {
    it(c.name, () => {
      const m = manifestOf(c.manifest);
      expect(validateSurfaces(m, CAPS)).toBeNull();
      const s = ((m as { surfaces?: unknown }).surfaces as SurfaceDef[]).find((x) => x.id === c.surface)!;
      const got = surfaceAllows(s, c.call.capability, c.call.op ?? "read", c.call.args, CAPS);
      expect(got).toBe(c.allow ? "ok" : c.reason);
    });
  }

  it("reads needs", () => {
    expect(parseNeed("system.read:cpu, mem", CAPS)).toEqual({ capability: "system.read", qualifier: ["cpu", "mem"] });
    expect(parseNeed("host.fs:r", CAPS)).toMatch(/cannot be narrowed/);
    expect(parseNeed("nope", CAPS)).toMatch(/does not name a capability/);
  });
});

describe("manifest.schema.json knows surfaces and system.read", () => {
  const status = { id: "status", type: "status", title: "Status", action: "surf.status.v1", needs: ["system.read:cpu"] };
  const m = manifestOf({ capabilities: [{ id: "system.read", fields: ["cpu"], reason: "x" }], surfaces: [status] });
  it("accepts a good block", () => expect(check(schema, m)).toEqual([]));
  it("underlines a bad type, a fast refresh, and a settings-page slot is a valid view slot", () => {
    expect(check(schema, { ...m, surfaces: [{ ...status, type: "banner" }] }).join()).toMatch(/type/);
    expect(check(schema, { ...m, surfaces: [{ ...status, refreshSec: 1 }] }).join()).toMatch(/refreshSec/);
    expect(check(schema, { ...m, views: [{ id: "p", title: "P", slots: ["settings-page"] }] })).toEqual([]);
    expect(check(schema, { ...m, capabilities: [{ id: "system.write" }] }).join()).toMatch(/capabilities/);
  });
});
