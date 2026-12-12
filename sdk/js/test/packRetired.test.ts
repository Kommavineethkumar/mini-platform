// PL-21: a retired package id (Voice Island, source removed) never reaches the catalog, even when an older checkout left its package behind.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs without types
import { RETIRED_PACKAGE_IDS, packAll } from "../../../tools/pack-apps.mjs";

const tmp: string[] = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "mini-retired-")); tmp.push(d); return d; };
afterEach(() => { tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

function app(apps: string, folder: string, id: string) {
  const dist = join(apps, folder, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "manifest.json"), JSON.stringify({ schema: "mini.app/v1", id, version: "1.0.0" }));
}

describe("pack-apps retired package ids", () => {
  it("lists dev.mini.voice-island as retired", () => {
    expect(RETIRED_PACKAGE_IDS).toContain("dev.mini.voice-island");
  });

  it("removes a stale retired package and its catalog entry on a full pack", () => {
    const apps = mk(), out = mk();
    app(apps, "voice", "dev.mini.voice");
    writeFileSync(join(out, "dev.mini.voice-island.minipkg"), "stale");
    const r = packAll({ appsDir: apps, outDir: out, quiet: true });
    expect(r.packed.map((p: any) => p.id)).toEqual(["dev.mini.voice"]);
    expect(r.catalog.map((c: any) => c.packageId)).toEqual(["dev.mini.voice"]);
    expect(readdirSync(out).sort()).toEqual(["catalog.json", "dev.mini.voice.minipkg"]);
  });

  it("removes it on a partial --apps pack too, which skips the general stale sweep, and does not fail when none exists", () => {
    const apps = mk(), out = mk();
    app(apps, "voice", "dev.mini.voice");
    writeFileSync(join(out, "dev.mini.voice-island.minipkg"), "stale");
    const r = packAll({ appsDir: apps, outDir: out, only: ["voice"], quiet: true });
    expect(r.problems).toEqual([]);
    expect(r.catalog.map((c: any) => c.packageId)).toEqual(["dev.mini.voice"]);
    expect(readdirSync(out).sort()).toEqual(["catalog.json", "dev.mini.voice.minipkg"]);
    expect(packAll({ appsDir: apps, outDir: out, only: ["voice"], quiet: true }).problems).toEqual([]);
  });
});
