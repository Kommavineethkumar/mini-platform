// Regression tests for incremental JS builds (tools/build-js.mjs) and byte-preserving packing (tools/pack-apps.mjs).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { build } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs without types
import { buildJs } from "../../../tools/build-js.mjs";
// @ts-expect-error plain .mjs without types
import { packAll, packDir } from "../../../tools/pack-apps.mjs";
import { defineMiniApp } from "../src/vite";

const tmp: string[] = [];
const mk = () => {
  const d = mkdtempSync(join(tmpdir(), "mini-build-js-"));
  tmp.push(d);
  return d;
};
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

const OLD_TIME = new Date("2022-01-01T00:00:00Z");

function makeManifest(id: string, extra: Record<string, unknown> = {}) {
  return {
    schema: "mini.app/v1",
    id,
    name: id,
    version: "1.0.0",
    publisher: { id: "test", name: "Test" },
    entry: { ui: "ui/index.html" },
    icon: "icon.svg",
    views: [],
    actions: [],
    capabilities: [],
    ...extra,
  };
}

function writeJson(file: string, value: unknown) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function makeWorkspace() {
  const root = mk();
  writeJson(join(root, "package.json"), { name: "fixture", private: true });
  writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - sdk/*\n  - ui/*\n  - apps/*\n");
  writeJson(join(root, "tsconfig.base.json"), { compilerOptions: { strict: true } });

  // sdk/types
  writeJson(join(root, "sdk/types/package.json"), { name: "@mini/types", scripts: { build: "echo types-only" } });
  mkdirSync(join(root, "sdk/types"), { recursive: true });
  writeFileSync(join(root, "sdk/types/index.ts"), "export type Id = string;\n");

  // sdk/js
  writeJson(join(root, "sdk/js/package.json"), {
    name: "@mini/sdk",
    scripts: { build: "build" },
    dependencies: { "@mini/types": "workspace:*" },
  });
  mkdirSync(join(root, "sdk/js/src"), { recursive: true });
  writeFileSync(join(root, "sdk/js/src/index.ts"), "export const sdk = 1;\n");

  // ui/kit
  writeJson(join(root, "ui/kit/package.json"), { name: "@mini/kit", scripts: { build: "tsc --noEmit" } });
  mkdirSync(join(root, "ui/kit/src"), { recursive: true });
  writeFileSync(join(root, "ui/kit/src/index.ts"), "export const kit = 1;\n");

  // ui/shell (cross-package relative import into apps/remote, mirroring real repo)
  writeJson(join(root, "ui/shell/package.json"), {
    name: "@mini/shell",
    scripts: { build: "vite build" },
    dependencies: { "@mini/kit": "workspace:*", "@mini/sdk": "workspace:*", "@mini/types": "workspace:*" },
  });
  mkdirSync(join(root, "ui/shell/src"), { recursive: true });
  writeFileSync(join(root, "ui/shell/src/main.ts"), 'import { proto } from "../../../apps/remote/src/protocol";\nexport const s = proto;\n');

  // apps/notes and apps/remote
  for (const [folder, id] of [["notes", "dev.test.notes"], ["remote", "dev.test.remote"]]) {
    const dir = join(root, "apps", folder);
    writeJson(join(dir, "package.json"), {
      name: `@mini-app/${folder}`,
      scripts: { build: "vite build" },
      dependencies: { "@mini/kit": "workspace:*", "@mini/sdk": "workspace:*", "@mini/types": "workspace:*" },
    });
    writeJson(join(dir, "manifest.json"), makeManifest(id));
    writeFileSync(join(dir, "icon.svg"), "<svg/>");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src/protocol.ts"), `export const proto = "${folder}-v1";\n`);
  }

  return root;
}

/** Stub builder that emits deterministic dist/ files reflecting current source content. */
function makeStubBuilder(root: string, calls: string[][], failOn?: Set<string>) {
  return (_root: string, selected: Array<{ relDir: string; dir: string; group: string }>) => {
    calls.push(selected.map((p) => p.relDir));
    for (const pkg of selected) {
      if (failOn?.has(pkg.relDir)) throw new Error(`simulated build failure in ${pkg.relDir}`);
      if (pkg.relDir === "sdk/js") {
        mkdirSync(join(pkg.dir, "dist"), { recursive: true });
        writeFileSync(join(pkg.dir, "dist/layout-edit.iife.js"), readFileSync(join(pkg.dir, "src/index.ts")));
      } else if (pkg.relDir === "ui/shell") {
        mkdirSync(join(pkg.dir, "dist"), { recursive: true });
        const body = readFileSync(join(pkg.dir, "src/main.ts"), "utf8") + readFileSync(join(root, "apps/remote/src/protocol.ts"), "utf8");
        writeFileSync(join(pkg.dir, "dist/index.html"), `<html>${body}</html>`);
      } else if (pkg.group === "apps") {
        mkdirSync(join(pkg.dir, "dist/ui"), { recursive: true });
        writeFileSync(join(pkg.dir, "dist/manifest.json"), readFileSync(join(pkg.dir, "manifest.json")));
        writeFileSync(join(pkg.dir, "dist/icon.svg"), readFileSync(join(pkg.dir, "icon.svg")));
        writeFileSync(join(pkg.dir, "dist/ui/index.html"), readFileSync(join(pkg.dir, "src/protocol.ts")));
      }
    }
  };
}

describe("pack-apps byte-preserving writes", () => {
  it("preserves mtime of unchanged .minipkg and catalog.json while updating changed apps", () => {
    const apps = mk();
    const out = mk();
    for (const [name, id] of [["one", "dev.test.one"], ["two", "dev.test.two"]]) {
      const dist = join(apps, name, "dist");
      mkdirSync(join(dist, "ui"), { recursive: true });
      writeJson(join(dist, "manifest.json"), makeManifest(id));
      writeFileSync(join(dist, "icon.svg"), "<svg/>");
      writeFileSync(join(dist, "ui/index.html"), `<h1>${name}</h1>`);
    }

    packAll({ appsDir: apps, outDir: out, quiet: true });
    const pkgOne = join(out, "dev.test.one.minipkg");
    const pkgTwo = join(out, "dev.test.two.minipkg");
    const catalog = join(out, "catalog.json");
    for (const f of [pkgOne, pkgTwo, catalog]) utimesSync(f, OLD_TIME, OLD_TIME);

    // Repeat pack with identical inputs: zero writes, mtimes unchanged.
    packAll({ appsDir: apps, outDir: out, quiet: true });
    expect(statSync(pkgOne).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(pkgTwo).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(catalog).mtimeMs).toBe(OLD_TIME.getTime());

    // Change only app "one": pkgOne and catalog update; pkgTwo mtime stays untouched.
    writeFileSync(join(apps, "one/dist/ui/index.html"), "<h1>one-updated</h1>");
    packAll({ appsDir: apps, outDir: out, quiet: true });
    expect(statSync(pkgOne).mtimeMs).toBeGreaterThan(OLD_TIME.getTime());
    expect(statSync(catalog).mtimeMs).toBeGreaterThan(OLD_TIME.getTime());
    expect(statSync(pkgTwo).mtimeMs).toBe(OLD_TIME.getTime());
  });

  it("preserves other packages on an explicit subset pack and prunes them on a full pack", () => {
    const apps = mk();
    const out = mk();
    const one = join(apps, "one/dist");
    writeJson(join(one, "manifest.json"), makeManifest("dev.test.one", { entry: {}, icon: undefined }));
    writeJson(join(apps, "two/dist/manifest.json"), makeManifest("dev.test.two", { entry: {}, icon: undefined }));
    const opts = { appsDir: apps, outDir: out, quiet: true };
    const other = join(out, "dev.test.two.minipkg");
    packAll(opts);
    rmSync(join(apps, "two"), { recursive: true });

    packAll({ ...opts, only: ["one"] });
    expect(existsSync(other)).toBe(true);
    const full = packAll(opts);
    expect(full.catalog).toMatchObject([{ packageId: "dev.test.one" }]);
    expect(existsSync(other)).toBe(false);
  });
});

it("produces identical clean and warm packages after deleting a static asset", async () => {
  const warm = realpathSync(mk());
  const clean = realpathSync(mk());
  for (const root of [warm, clean]) {
    writeJson(join(root, "manifest.json"), makeManifest("dev.test.screen", {
      skills: "skills/", views: [{ id: "main", slots: ["full-page"] }],
    }));
    writeFileSync(join(root, "index.html"), "<html><body>Fixture</body></html>");
    writeFileSync(join(root, "icon.svg"), "<svg/>");
  }
  const asset = "skills/example/SKILL.md";
  mkdirSync(join(warm, "static/skills/example"), { recursive: true });
  writeFileSync(join(warm, "static", asset), "An obsolete skill");
  async function pack(root: string) {
    await build({ ...defineMiniApp({ root }), configFile: false, logLevel: "silent" });
    return Buffer.from(packDir(join(root, "dist")).bytes);
  }
  expect(unzipSync(await pack(warm))).toHaveProperty([asset]);
  rmSync(join(warm, "static"), { recursive: true });
  const rebuilt = await pack(warm);
  expect(unzipSync(rebuilt)).not.toHaveProperty([asset]);
  expect(rebuilt.equals(await pack(clean))).toBe(true);
});

describe("build-js incremental orchestration", () => {
  it("skips all builds and packing on warm no-op, leaving outputs untouched", () => {
    const root = makeWorkspace();
    let checkCaseRuns = 0;
    const calls: string[][] = [];
    const run = (opts: Record<string, unknown> = {}) =>
      buildJs({
        root,
        quiet: true,
        runCheckCase: () => { checkCaseRuns += 1; },
        runBuild: makeStubBuilder(root, calls),
        ...opts,
      });

    const first = run();
    expect(checkCaseRuns).toBe(1);
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
    expect(first.packed.sort()).toEqual(["notes", "remote"]);

    const shellOut = join(root, "ui/shell/dist/index.html");
    const notesPkg = join(root, "packages/dev.test.notes.minipkg");
    const cat = join(root, "packages/catalog.json");
    for (const f of [shellOut, notesPkg, cat]) utimesSync(f, OLD_TIME, OLD_TIME);

    calls.length = 0;
    const second = run();
    expect(checkCaseRuns).toBe(2); // check-case always runs
    expect(calls).toEqual([]);
    expect(second.skippedAll).toBe(true);
    expect(statSync(shellOut).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(notesPkg).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(cat).mtimeMs).toBe(OLD_TIME.getTime());
  });

  it("prunes old IDs and removed apps without repacking unchanged apps", () => {
    const warm = makeWorkspace();
    const cold = makeWorkspace();
    const run = (root: string) => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, []) });
    const notes = join(warm, "apps/notes");
    const packages = join(warm, "packages");
    const remote = join(packages, "dev.test.remote.minipkg");
    run(warm);
    utimesSync(remote, OLD_TIME, OLD_TIME);

    writeJson(join(notes, "manifest.json"), makeManifest("dev.test.renamed"));
    expect(run(warm).packed).toEqual(["notes"]);
    expect(existsSync(join(packages, "dev.test.notes.minipkg"))).toBe(false);
    expect(existsSync(join(packages, "dev.test.renamed.minipkg"))).toBe(true);

    // A removed app may leave its ignored dist directory in a warm checkout.
    rmSync(join(notes, "package.json"));
    expect(run(warm)).toMatchObject({ packed: [], rebuilt: [], skippedAll: false });
    expect(existsSync(join(notes, "dist/manifest.json"))).toBe(true);
    expect(existsSync(join(packages, "dev.test.renamed.minipkg"))).toBe(false);
    expect(statSync(remote).mtimeMs).toBe(OLD_TIME.getTime());
    expect(run(warm).skippedAll).toBe(true);

    rmSync(join(cold, "apps/notes"), { recursive: true });
    run(cold);
    expect(readFileSync(join(packages, "catalog.json"))).toEqual(readFileSync(join(cold, "packages/catalog.json")));
  });

  it("rebuilds and repacks only the edited app, and invalidates cross-package importers", () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    run();

    // Edit apps/notes -> only apps/notes rebuilds and repacks.
    calls.length = 0;
    writeFileSync(join(root, "apps/notes/src/protocol.ts"), 'export const proto = "notes-v2";\n');
    const rNotes = run();
    expect(calls).toEqual([["apps/notes"]]);
    expect(rNotes.packed).toEqual(["notes"]);

    // Edit apps/remote -> apps/remote AND ui/shell (cross-package relative import) rebuild together in the leaf wave; apps/notes stays cached.
    calls.length = 0;
    writeFileSync(join(root, "apps/remote/src/protocol.ts"), 'export const proto = "remote-v2";\n');
    const rRemote = run();
    expect(calls).toEqual([["ui/shell", "apps/remote"]]);
    expect(rRemote.packed).toEqual(["remote"]);
    expect(readFileSync(join(root, "ui/shell/dist/index.html"), "utf8")).toContain("remote-v2");
  });

  it("invalidates dependents on shared workspace dep or root config edits, and recovers from missing outputs", () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = (opts: Record<string, unknown> = {}) =>
      buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls), ...opts });
    run();

    // Edit ui/kit -> ui/kit (prereq wave), then ui/shell + apps/notes + apps/remote (leaf wave); sdk/js and sdk/types stay cached.
    calls.length = 0;
    writeFileSync(join(root, "ui/kit/src/index.ts"), "export const kit = 2;\n");
    run();
    expect(calls).toEqual([["ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);

    // Delete one .minipkg -> repacks only that app without rebuilding Vite dist/.
    calls.length = 0;
    rmSync(join(root, "packages/dev.test.notes.minipkg"));
    const rMissingPkg = run();
    expect(calls).toEqual([]);
    expect(rMissingPkg.packed).toEqual(["notes"]);

    // Delete ui/shell/dist -> rebuilds only ui/shell, skips apps and pack.
    calls.length = 0;
    rmSync(join(root, "ui/shell/dist"), { recursive: true, force: true });
    const rMissingShell = run();
    expect(calls).toEqual([["ui/shell"]]);
    expect(rMissingShell.packed).toEqual([]);

    // Delete catalog.json -> rebuilds catalog without rebuilding or re-zipping apps.
    calls.length = 0;
    rmSync(join(root, "packages/catalog.json"));
    const rMissingCat = run();
    expect(calls).toEqual([]);
    expect(rMissingCat.packed).toEqual([]);
    expect(JSON.parse(readFileSync(join(root, "packages/catalog.json"), "utf8")).map((e: { packageId: string }) => e.packageId)).toEqual([
      "dev.test.notes",
      "dev.test.remote",
    ]);

    // Edit apps/notes/listing/listing.json -> repacks notes without rebuilding Vite dist/.
    calls.length = 0;
    writeJson(join(root, "apps/notes/listing/listing.json"), { summary: "Updated summary", keywords: ["notes"] });
    const rListing = run();
    expect(calls).toEqual([]);
    expect(rListing.packed).toEqual(["notes"]);

    // Edit tsconfig.base.json -> invalidates all packages.
    calls.length = 0;
    writeJson(join(root, "tsconfig.base.json"), { compilerOptions: { strict: true, target: "ES2023" } });
    run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);

    // Corrupt cache -> recovers cleanly.
    calls.length = 0;
    writeFileSync(join(root, "node_modules/.cache/mini-build.json"), "{broken json");
    run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
  });

  it("invalidates warm output when Vite build environment changes", () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    vi.stubEnv("VITE_MINI_RELEASE_REPO", "example/first");
    run();
    calls.length = 0;
    expect(run().skippedAll).toBe(true);
    vi.stubEnv("VITE_MINI_RELEASE_REPO", "example/second");
    run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
    expect(run().skippedAll).toBe(true);
  });

  it("skips retired builds while preserving source dependencies and cleaning stale packages", () => {
    const root = makeWorkspace();
    const retiredDir = join(root, "apps/voice-island");
    writeJson(join(retiredDir, "package.json"), { name: "@mini-app/voice-island", scripts: { build: "vite build" } });
    writeJson(join(retiredDir, "manifest.json"), makeManifest("dev.mini.voice-island"));
    const retiredSource = join(retiredDir, "src/shared.ts");
    mkdirSync(join(retiredDir, "src"), { recursive: true });
    writeFileSync(retiredSource, "export const shared = 1;\n");
    writeFileSync(join(root, "ui/shell/src/main.ts"), 'export { shared } from "../../../apps/voice-island/src/shared";\n');
    mkdirSync(join(root, "packages"), { recursive: true });
    const staleRetired = join(root, "packages/dev.mini.voice-island.minipkg");
    writeFileSync(staleRetired, "stale");

    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    const res = run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
    expect(res.packed.sort()).toEqual(["notes", "remote"]);
    expect(existsSync(staleRetired)).toBe(false);

    calls.length = 0;
    writeFileSync(retiredSource, "export const shared = 2;\n");
    expect(run().rebuilt).toEqual(["ui/shell"]);
    expect(calls).toEqual([["ui/shell"]]);
  });

  it("does not cache failed builds and supports --force rebuilds", () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const failOn = new Set(["apps/notes"]);
    expect(() =>
      buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls, failOn) }),
    ).toThrow(/simulated build failure/);

    // Wave 1 (prereqs) succeeded and was cached; Wave 2 (leaves) failed and must retry.
    calls.length = 0;
    const retry = buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    expect(calls).toEqual([["ui/shell", "apps/notes", "apps/remote"]]);
    expect(retry.packed.sort()).toEqual(["notes", "remote"]);

    // Force rebuild ignores cache.
    calls.length = 0;
    buildJs({ root, force: true, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
  });
});
