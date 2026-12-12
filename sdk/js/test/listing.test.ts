// AK5: the listing/ rules (screenshots, sizes, alt text) in the packer, from the same cases the host runs, plus the packer's use of them.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs without types
import { changelogTop, checkListing, describe as describeFile, synth } from "../../../tools/listing.mjs";
// @ts-expect-error plain .mjs without types
import { packAll, packDir } from "../../../tools/pack-apps.mjs";

const cases = JSON.parse(readFileSync(new URL("../contract/listing.cases.json", import.meta.url), "utf8"));
const tmp: string[] = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "mini-listing-")); tmp.push(d); return d; };
afterEach(() => { tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

describe("listing rules (shared with the host)", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const files = c.files.map((f: any) => describeFile(f.path, synth(f)));
      if (c.error === null) expect(() => checkListing(files)).not.toThrow();
      else expect(() => checkListing(files)).toThrow(c.error);
    });
  }
  it("takes the top of a changelog as what is new", () => {
    expect(changelogTop("# Changes\n\n## 1.2.0\nFaster.\n\n## 1.1.0\nOlder.\n")).toBe("Faster.");
    expect(changelogTop("nothing here")).toBeUndefined();
  });
});

const png = (w: number, h: number, size: number) => {
  const b = new Uint8Array(Math.max(size, 33));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};

function app(root: string, shots: number, bytes = 2000) {
  const dist = join(root, "dist"), listing = join(root, "listing");
  mkdirSync(dist, { recursive: true });
  mkdirSync(join(listing, "screenshots"), { recursive: true });
  writeFileSync(join(dist, "manifest.json"), JSON.stringify({ schema: "mini.app/v1", id: "dev.test.shots", name: "Shots", version: "1.0.0", publisher: { id: "t", name: "T" }, description: "d", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Shots", slots: ["pane"], default: true }], capabilities: [] }));
  mkdirSync(join(dist, "ui"), { recursive: true });
  writeFileSync(join(dist, "ui/index.html"), "<title>x</title>");
  const names = Array.from({ length: shots }, (_, i) => `s${i}.png`);
  names.forEach((n) => writeFileSync(join(listing, "screenshots", n), png(800, 500, bytes)));
  writeFileSync(join(listing, "listing.json"), JSON.stringify({ summary: "Shots.", keywords: ["shots"], screenshots: names.map((n) => ({ file: `screenshots/${n}`, alt: `Screen ${n}` })), whatsNew: "New." }));
  return { dist, listing };
}

describe("pack-apps listing", () => {
  it("adds listing/ to the package, deterministically, and refuses seven screenshots", () => {
    const r = mk();
    const { dist, listing } = app(r, 6);
    const a = packDir(dist, listing).bytes, b = packDir(dist, listing).bytes;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const names = Object.keys(unzipSync(a)).filter((n) => n.startsWith("listing/")).sort();
    expect(names).toContain("listing/listing.json");
    expect(names.filter((n) => n.startsWith("listing/screenshots/"))).toHaveLength(6);
    const seven = app(mk(), 7);
    expect(() => packDir(seven.dist, seven.listing)).toThrow(/7 screenshots; the most is 6/);
  });

  it("refuses a screenshot over 2 MB and one without alt text", () => {
    const big = app(mk(), 1, 3 * 1024 * 1024);
    expect(() => packDir(big.dist, big.listing)).toThrow(/2 MB at most/);
    const noalt = app(mk(), 1);
    writeFileSync(join(noalt.listing, "listing.json"), JSON.stringify({ summary: "S.", keywords: [], screenshots: [] }));
    expect(() => packDir(noalt.dist, noalt.listing)).toThrow(/alt text/);
  });

  it("carries the programs an app needs into the catalogue entry, and refuses a bad one", () => {
    const apps = mk(), out = mk();
    const { listing } = app(join(apps, "shots"), 0);
    writeFileSync(join(listing, "listing.json"), JSON.stringify({ summary: "S.", needs: ["python3", "npx"], screenshots: [] }));
    const r = packAll({ appsDir: apps, outDir: out, quiet: true });
    expect((r.catalog as { packageId: string; listing: { needs: string[] } }[]).find((c) => c.packageId === "dev.test.shots")?.listing.needs).toEqual(["python3", "npx"]);
    const bad = app(mk(), 0);
    writeFileSync(join(bad.listing, "listing.json"), JSON.stringify({ summary: "S.", needs: ["/usr/bin/python3"], screenshots: [] }));
    expect(() => packDir(bad.dist, bad.listing)).toThrow(/program name/);
  });

  it("puts the listing in the catalogue and leaves entries without one unchanged", () => {
    const apps = mk(), out = mk();
    const { dist } = app(join(apps, "shots"), 2);
    expect(dist).toContain("shots");
    const plain = join(apps, "plain/dist");
    mkdirSync(join(plain, "ui"), { recursive: true });
    writeFileSync(join(plain, "manifest.json"), JSON.stringify({ schema: "mini.app/v1", id: "dev.test.plain", name: "Plain", version: "1.0.0", publisher: { id: "t", name: "T" }, description: "d", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Plain", slots: ["pane"], default: true }], capabilities: [] }));
    writeFileSync(join(plain, "ui/index.html"), "<title>x</title>");
    const r = packAll({ appsDir: apps, outDir: out, quiet: true });
    expect(r.problems ?? []).toEqual([]);
    const by = Object.fromEntries(r.catalog.map((c: any) => [c.packageId, c]));
    expect(by["dev.test.shots"].listing.screenshots).toHaveLength(2);
    expect(by["dev.test.shots"].listing.screenshots[0]).toMatchObject({ file: "screenshots/s0.png", alt: "Screen s0.png" });
    expect(by["dev.test.shots"].listing.whatsNew).toBe("New.");
    expect("listing" in by["dev.test.plain"]).toBe(false);
  });
});
