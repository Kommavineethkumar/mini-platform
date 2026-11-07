// Tests for tools/pack-apps.mjs and tools/create-app.mjs (they live here because @mini/sdk owns the fflate devDependency).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs without types
import { buildCatalog, listFiles, packAll, packDir } from "../../../tools/pack-apps.mjs";
// @ts-expect-error plain .mjs without types
import { scaffold, validate } from "../../../tools/create-app.mjs";

const { unzipSync } = createRequire(import.meta.url)("fflate");
const tmp: string[] = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "mini-tools-")); tmp.push(d); return d; };
afterEach(() => { tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

const manifest = { schema: "mini.app/v1", id: "dev.test.demo", name: "Demo", version: "1.2.3", publisher: { id: "t", name: "T" }, entry: { ui: "ui/index.html", worker: "worker.js" }, icon: "icon.svg", views: [], actions: [], capabilities: [] };
function fakeApp(apps: string, name: string, m: any = manifest) {
  const dist = join(apps, name, "dist");
  mkdirSync(join(dist, "ui/assets"), { recursive: true });
  writeFileSync(join(dist, "manifest.json"), JSON.stringify(m));
  writeFileSync(join(dist, "icon.svg"), "<svg/>");
  writeFileSync(join(dist, "worker.js"), "export default {};");
  writeFileSync(join(dist, "ui/index.html"), "<html></html>");
  writeFileSync(join(dist, "ui/assets/b.js"), "b");
  writeFileSync(join(dist, "ui/assets/a.js"), "a");
  return dist;
}

describe("pack-apps", () => {
  it("zips dist/ deterministically with sorted entries and writes the catalog", () => {
    const apps = mk(), out1 = mk(), out2 = mk();
    const dist = fakeApp(apps, "demo");
    const a = packDir(dist).bytes, b = packDir(dist).bytes;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const files = unzipSync(a);
    expect(Object.keys(files)).toEqual(["icon.svg", "manifest.json", "ui/assets/a.js", "ui/assets/b.js", "ui/index.html", "worker.js"]);

    packAll({ appsDir: apps, outDir: out1, quiet: true });
    packAll({ appsDir: apps, outDir: out2, quiet: true });
    const p1 = readFileSync(join(out1, "dev.test.demo.minipkg")), p2 = readFileSync(join(out2, "dev.test.demo.minipkg"));
    expect(p1.equals(p2)).toBe(true);
    const cat = JSON.parse(readFileSync(join(out1, "catalog.json"), "utf8"));
    expect(cat).toEqual([{ packageId: "dev.test.demo", version: "1.2.3", sha256: createHash("sha256").update(p1).digest("hex"), size: p1.length, manifest }]);
  });

  it("is independent of the time zone (fixed DOS timestamps)", () => {
    const apps = mk();
    const dist = fakeApp(apps, "demo");
    const script = `import { packDir } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "../../../tools/pack-apps.mjs")).href)}; import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url"; process.stdout.write(createHash("sha256").update(packDir(${JSON.stringify(dist)}).bytes).digest("hex"));`;
    const sha = (tz: string) => execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TZ: tz }, encoding: "utf8" });
    const utc = sha("UTC");
    expect(utc).toMatch(/^[0-9a-f]{64}$/);
    expect(sha("Asia/Kolkata")).toBe(utc);
    expect(sha("America/Los_Angeles")).toBe(utc);
  });

  it("rebuilds the catalog from what is in the output folder, and skips apps without a dist", () => {
    const apps = mk(), out = mk();
    fakeApp(apps, "one");
    fakeApp(apps, "two", { ...manifest, id: "dev.test.two" });
    mkdirSync(join(apps, "unbuilt"));
    packAll({ appsDir: apps, outDir: out, quiet: true });
    packAll({ appsDir: apps, outDir: out, only: ["one"], quiet: true }); // a subset run keeps the other entry
    expect(buildCatalog(out).map((e: any) => e.packageId)).toEqual(["dev.test.demo", "dev.test.two"]);
    expect(readdirSync(out).sort()).toEqual(["catalog.json", "dev.test.demo.minipkg", "dev.test.two.minipkg"]);
  });

  it("refuses broken packages with a readable reason", () => {
    const apps = mk();
    expect(() => packDir(fakeApp(apps, "a", { ...manifest, id: "X" }))).toThrow(/bad app id/);
    expect(() => packDir(fakeApp(apps, "b", { ...manifest, entry: { ui: "ui/missing.html" } }))).toThrow(/entry.ui/);
    expect(() => packDir(fakeApp(apps, "c", { ...manifest, version: "one" }))).toThrow(/bad version/);
    const d = fakeApp(apps, "d");
    symlinkSync("/etc/passwd", join(d, "ui/link"));
    expect(() => listFiles(d)).toThrow(/symlink/);
  });
});

describe("create-app", () => {
  it("scaffolds a runnable app skeleton with substituted names", () => {
    const parent = mk();
    const r = scaffold({ name: "my-app", id: "dev.acme.myapp", title: "My App", publisherId: "acme", publisherName: "Acme Inc", parent });
    expect(r.files).toEqual(["icon.svg", "index.html", "manifest.json", "package.json", "src/main.tsx", "src/worker.ts", "test/worker.test.ts", "tsconfig.json", "vite.config.ts"]);
    const m = JSON.parse(readFileSync(join(r.target, "manifest.json"), "utf8"));
    expect(m).toMatchObject({ id: "dev.acme.myapp", name: "My App", publisher: { id: "acme", name: "Acme Inc" } });
    expect(m.actions[0].id).toBe("myapp.greet.v1");
    expect(JSON.parse(readFileSync(join(r.target, "package.json"), "utf8")).name).toBe("@mini-app/my-app");
    for (const f of r.files) expect(readFileSync(join(r.target, f), "utf8")).not.toMatch(/__[A-Z_]+__/);
    expect(() => scaffold({ name: "my-app", id: "dev.acme.myapp", title: "x", publisherId: "a", publisherName: "A", parent })).toThrow(/already exists/);
  });
  it("validates names and ids", () => {
    expect(validate({ name: "ok-name", id: "dev.x.ok" })).toBeNull();
    expect(validate({ name: "Bad", id: "dev.x.ok" })).toMatch(/lowercase/);
    expect(validate({ name: "ok-name", id: "nodots" })).toMatch(/reverse-DNS/);
    expect(validate({ name: "a", id: "dev.x.ok" })).toMatch(/lowercase/);
  });
});
