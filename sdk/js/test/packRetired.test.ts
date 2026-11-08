// PL-21: retired apps (Voice Island) are neither packed nor kept in the catalog. Separate file from tools.test.ts (new, additive).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs without types
import { RETIRED, packAll } from "../../../tools/pack-apps.mjs";

const tmp: string[] = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "mini-retired-")); tmp.push(d); return d; };
afterEach(() => { tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

function app(apps: string, folder: string, id: string) {
  const dist = join(apps, folder, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "manifest.json"), JSON.stringify({ schema: "mini.app/v1", id, version: "1.0.0" }));
}

describe("pack-apps retired apps", () => {
  it("lists voice-island as retired", () => {
    expect(RETIRED["voice-island"]).toBe("dev.mini.voice-island");
  });

  it("skips a retired app even when it is built, and removes its stale package and catalog entry", () => {
    const apps = mk(), out = mk();
    app(apps, "voice", "dev.mini.voice");
    app(apps, "voice-island", "dev.mini.voice-island");
    writeFileSync(join(out, "dev.mini.voice-island.minipkg"), "stale");
    const r = packAll({ appsDir: apps, outDir: out, quiet: true });
    expect(r.packed.map((p: any) => p.id)).toEqual(["dev.mini.voice"]);
    expect(r.catalog.map((c: any) => c.packageId)).toEqual(["dev.mini.voice"]);
    expect(readdirSync(out).sort()).toEqual(["catalog.json", "dev.mini.voice.minipkg"]);
  });
});
