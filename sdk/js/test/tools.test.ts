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
import { kindProblems, effectiveKind } from "@mini/types/kinds";
import { checkManifest } from "../src/vite";
import { validRange } from "../src/link";

const { unzipSync } = createRequire(import.meta.url)("fflate");
const tmp: string[] = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "mini-tools-")); tmp.push(d); return d; };
afterEach(() => { tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

const manifest = { schema: "mini.app/v1", id: "dev.test.demo", name: "Demo", version: "1.2.3", publisher: { id: "t", name: "T" }, entry: { ui: "ui/index.html", worker: "worker.js" }, icon: "icon.svg", views: [], actions: [], capabilities: [] };
function fakeApp(apps: string, name: string, m: unknown = manifest) {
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
    expect(r.files).toEqual(["README.md", "icon.svg", "icon/1-back.svg", "icon/2-body.svg", "icon/3-detail.svg", "index.html", "manifest.json", "package.json", "src/main.tsx", "src/worker.ts", "test/worker.test.ts", "tsconfig.json", "vite.config.ts"]);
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

describe("create-app: one template per kind (AK14)", () => {
  const base = { id: "dev.acme.thing", title: "Thing", publisherId: "acme", publisherName: "Acme Inc" };
  const make = (extra: Record<string, unknown>) => {
    const parent = mk();
    const r = scaffold({ name: "thing", ...base, parent, ...extra });
    return { ...r, manifest: JSON.parse(readFileSync(join(r.target, "manifest.json"), "utf8")), read: (f: string) => readFileSync(join(r.target, f), "utf8") };
  };
  const cases: [string, Record<string, unknown>, string][] = [
    ["app", {}, "app"],
    ["app with a widget and a status item", { surfaces: ["widget", "status"] }, "app"],
    ["plugin", { kind: "plugin", host: "dev.mini.editor" }, "plugin"],
    ["service", { kind: "service" }, "service"],
    ["service with a widget", { kind: "service", surfaces: ["widget"] }, "service"],
    ["language pack", { kind: "pack", host: "dev.mini.editor" }, "pack"],
    ["theme pack", { kind: "pack", host: "dev.mini.shell", packType: "theme" }, "pack"],
    ["skills pack", { kind: "pack", host: "dev.mini.agent", packType: "skills" }, "pack"],
    ["extension", { kind: "extension" }, "extension"],
  ];
  for (const [label, extra, kind] of cases) {
    it(`${label}: scaffolds a manifest that derives as ${kind}, with nothing left to fill in`, () => {
      const t = make(extra);
      expect(kindProblems(t.manifest, { validRange })).toEqual([]);
      expect(checkManifest(t.manifest)).toEqual([]);
      expect(effectiveKind(t.manifest)).toBe(kind);
      expect(t.manifest.kind).toBe(kind);
      for (const f of t.files) expect(t.read(f), f).not.toMatch(/__[A-Z_]+__/);
      JSON.parse(t.read("package.json"));
    });
  }

  it("the plugin extends the host it was made for, at a point it names", () => {
    const t = make({ kind: "plugin", host: "dev.mini.editor", point: "editor.keymap" });
    expect(t.manifest.extends).toEqual([{ app: "dev.mini.editor", point: "editor.keymap", range: "^1.0.0" }]);
    expect(Object.keys(t.manifest.contributes)).toEqual(["editor.keymap"]);
    expect(t.manifest.views).toBeUndefined();
    expect(make({ kind: "plugin", host: "dev.mini.editor" }).manifest.extends[0].point).toBe("editor.command");
  });

  it("a pack has no worker and carries its block; a skills pack carries a skill", () => {
    const lang = make({ kind: "pack", host: "dev.mini.editor" });
    expect(lang.manifest.entry).toBeUndefined();
    expect(lang.manifest.pack.type).toBe("language");
    expect(lang.files).not.toContain("src/worker.ts");
    const skills = make({ kind: "pack", host: "dev.mini.agent", packType: "skills" });
    expect(skills.manifest).toMatchObject({ skills: "skills/", pack: { type: "skills" } });
    expect(skills.files).toContain("static/skills/thing/SKILL.md");
  });

  it("surfaces add a widget action and a status action to the manifest and the worker", () => {
    const t = make({ surfaces: ["widget", "status"] });
    expect(t.manifest.widgets[0]).toMatchObject({ action: "thing.widget.v1" });
    expect(t.manifest.actions.map((a: any) => a.id)).toEqual(["thing.greet.v1", "thing.widget.v1", "thing.status.v1"]);
    expect(t.manifest.capabilities.map((c: any) => c.id)).toEqual(["storage.kv", "notify"]);
    expect(t.read("src/worker.ts")).toContain('"thing.widget.v1"');
    expect(t.manifest.actions.find((a: any) => a.id === "thing.widget.v1").sideEffect).toBe("none");
  });

  it("refuses options that do not fit the kind", () => {
    const parent = mk();
    const bad = (extra: Record<string, unknown>) => () => scaffold({ name: "thing", ...base, parent, ...extra });
    expect(bad({ kind: "plugin" })).toThrow(/--for/);
    expect(bad({ kind: "app", host: "dev.mini.editor" })).toThrow(/only plugins and packs/);
    expect(bad({ kind: "pack", host: "dev.mini.editor", surfaces: ["widget"] })).toThrow(/does not apply to a pack/);
    expect(bad({ surfaces: ["sidebar"] })).toThrow(/unknown surface/);
    expect(bad({ kind: "widgetz" })).toThrow(/must be one of/);
    expect(bad({ kind: "pack", host: "dev.mini.editor", packType: "engine" })).toThrow(/unknown pack type/);
    expect(bad({ kind: "plugin", host: "Editor" })).toThrow(/id of the host app/);
    expect(bad({ title: 'Say "hi"' })).toThrow(/quotes/);
  });
});

