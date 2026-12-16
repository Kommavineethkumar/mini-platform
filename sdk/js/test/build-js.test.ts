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
  it("repacks only Agent when either imported automation fixture changes", async () => {
    const root = realpathSync(mk());
    const assets = join(root, "assets/automation");
    const contracts = join(assets, "shared-action-fixture-contracts.json");
    const records = join(assets, "shared-action-fixture-records.json");
    writeJson(contracts, { id: "contract-v1" });
    writeJson(records, { id: "record-v1" });
    for (const file of [contracts, records]) utimesSync(file, OLD_TIME, OLD_TIME);
    for (const name of ["agent", "other"]) {
      const dir = join(root, "apps", name);
      writeJson(join(dir, "package.json"), { name, type: "module", scripts: { build: "vite build" } });
      writeJson(join(dir, "manifest.json"), makeManifest(`dev.test.${name}`, { entry: { worker: "worker.js" } }));
      writeFileSync(join(dir, "icon.svg"), "<svg/>");
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src/worker.ts"), name === "agent" ? `
        import contracts from "../../../assets/automation/shared-action-fixture-contracts.json";
        import records from "../../../assets/automation/shared-action-fixture-records.json";
        export default { contracts, records };
      ` : "export default {};");
    }
    const run = () => buildJs({
      root, quiet: true, runCheckCase: () => {},
      runBuild: async (_root: string, selected: { dir: string }[]) => {
        for (const { dir } of selected) {
          await build({ ...defineMiniApp({ root: dir, headless: true }), configFile: false, logLevel: "silent" });
        }
      },
    });
    await run();
    writeJson(join(assets, "unrelated.json"), {});
    expect((await run()).skippedAll).toBe(true);
    for (const [file, id] of [[contracts, "contract-v2"], [records, "record-v2"]] as const) {
      writeJson(file, { id });
      utimesSync(file, OLD_TIME, OLD_TIME);
      await expect(run()).resolves.toMatchObject({ rebuilt: ["apps/agent"], packed: ["agent"] });
      const pkg = unzipSync(readFileSync(join(root, "packages/.local/dev.test.agent.minipkg")));
      expect(new TextDecoder().decode(pkg["worker.js"])).toContain(id);
    }
    expect((await run()).skippedAll).toBe(true);
  });

  it("skips all builds and packing on warm no-op, leaving outputs untouched", async () => {
    const root = makeWorkspace();
    let checkCaseRuns = 0;
    const calls: string[][] = [];
    const run = () =>
      buildJs({
        root,
        quiet: true,
        onProgress: ({ phase }: { phase: string }) => { if (phase === "check-case") checkCaseRuns += 1; },
        runBuild: makeStubBuilder(root, calls),
      });

    const first = await run();
    expect(checkCaseRuns).toBe(1);
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
    expect(first.packed.sort()).toEqual(["notes", "remote"]);

    const shellOut = join(root, "ui/shell/dist/index.html");
    const notesPkg = join(root, "packages/.local/dev.test.notes.minipkg");
    const cat = join(root, "packages/.local/catalog.json");
    for (const f of [shellOut, notesPkg, cat]) utimesSync(f, OLD_TIME, OLD_TIME);

    calls.length = 0;
    const second = await run();
    expect(checkCaseRuns).toBe(1);
    expect(calls).toEqual([]);
    expect(second.skippedAll).toBe(true);
    expect(statSync(shellOut).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(notesPkg).mtimeMs).toBe(OLD_TIME.getTime());
    expect(statSync(cat).mtimeMs).toBe(OLD_TIME.getTime());

    // A new module colliding with protocol.ts must invalidate the warm check before any build runs.
    writeFileSync(join(root, "apps/notes/src/Protocol.tsx"), "export const duplicate = true;");
    await expect(run()).rejects.toThrow(/collide on a case-insensitive filesystem/);
    expect(checkCaseRuns).toBe(2);
    expect(calls).toEqual([]);
  });

  it("prunes old IDs and removed apps without repacking unchanged apps", async () => {
    const warm = makeWorkspace();
    const cold = makeWorkspace();
    const run = (root: string) => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, []) });
    const notes = join(warm, "apps/notes");
    const packages = join(warm, "packages/.local");
    const remote = join(packages, "dev.test.remote.minipkg");
    await run(warm);
    utimesSync(remote, OLD_TIME, OLD_TIME);

    writeJson(join(notes, "manifest.json"), makeManifest("dev.test.renamed"));
    expect((await run(warm)).packed).toEqual(["notes"]);
    expect(existsSync(join(packages, "dev.test.notes.minipkg"))).toBe(false);
    expect(existsSync(join(packages, "dev.test.renamed.minipkg"))).toBe(true);

    // A removed app may leave its ignored dist directory in a warm checkout.
    rmSync(join(notes, "package.json"));
    await expect(run(warm)).resolves.toMatchObject({ packed: [], rebuilt: [], skippedAll: false });
    expect(existsSync(join(notes, "dist/manifest.json"))).toBe(true);
    expect(existsSync(join(packages, "dev.test.renamed.minipkg"))).toBe(false);
    expect(statSync(remote).mtimeMs).toBe(OLD_TIME.getTime());
    expect((await run(warm)).skippedAll).toBe(true);

    rmSync(join(cold, "apps/notes"), { recursive: true });
    await run(cold);
    expect(readFileSync(join(packages, "catalog.json"))).toEqual(readFileSync(join(cold, "packages/.local/catalog.json")));
  });

  it("rebuilds and repacks only the edited app, and invalidates cross-package importers", async () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    await run();

    // Edit apps/notes -> only apps/notes rebuilds and repacks.
    calls.length = 0;
    writeFileSync(join(root, "apps/notes/src/protocol.ts"), 'export const proto = "notes-v2";\n');
    const rNotes = await run();
    expect(calls).toEqual([["apps/notes"]]);
    expect(rNotes.packed).toEqual(["notes"]);

    // Edit apps/remote -> apps/remote AND ui/shell (cross-package relative import) rebuild together in the leaf wave; apps/notes stays cached.
    calls.length = 0;
    writeFileSync(join(root, "apps/remote/src/protocol.ts"), 'export const proto = "remote-v2";\n');
    const rRemote = await run();
    expect(calls).toEqual([["ui/shell", "apps/remote"]]);
    expect(rRemote.packed).toEqual(["remote"]);
    expect(readFileSync(join(root, "ui/shell/dist/index.html"), "utf8")).toContain("remote-v2");
  });

  it("invalidates dependents on shared workspace dep or root config edits, and recovers from missing outputs", async () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = (opts: Record<string, unknown> = {}) =>
      buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls), ...opts });
    await run();

    // Edit ui/kit -> ui/kit (prereq wave), then ui/shell + apps/notes + apps/remote (leaf wave); sdk/js and sdk/types stay cached.
    calls.length = 0;
    writeFileSync(join(root, "ui/kit/src/index.ts"), "export const kit = 2;\n");
    await run();
    expect(calls).toEqual([["ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);

    // Delete one .minipkg -> restores the identical bytes from the shared pack cache without rebuilding or re-zipping.
    calls.length = 0;
    const notesPkg = join(root, "packages/.local/dev.test.notes.minipkg");
    const notesBytes = readFileSync(notesPkg);
    rmSync(notesPkg);
    const rRestoredPkg = await run();
    expect(calls).toEqual([]);
    expect(rRestoredPkg.packed).toEqual([]);
    expect(rRestoredPkg.restored).toEqual(["notes"]);
    expect(readFileSync(notesPkg)).toEqual(notesBytes);

    // Delete it again with the shared cache off -> repacks only that app without rebuilding Vite dist/.
    rmSync(notesPkg);
    vi.stubEnv("MINI_NO_CACHE", "1");
    const rMissingPkg = await run();
    vi.unstubAllEnvs();
    expect(calls).toEqual([]);
    expect(rMissingPkg.packed).toEqual(["notes"]);
    expect(readFileSync(notesPkg)).toEqual(notesBytes);

    // Delete ui/shell/dist -> rebuilds only ui/shell, skips apps and pack.
    calls.length = 0;
    rmSync(join(root, "ui/shell/dist"), { recursive: true, force: true });
    const rMissingShell = await run();
    expect(calls).toEqual([["ui/shell"]]);
    expect(rMissingShell.packed).toEqual([]);

    // Delete catalog.json -> rebuilds catalog without rebuilding or re-zipping apps.
    calls.length = 0;
    rmSync(join(root, "packages/.local/catalog.json"));
    const rMissingCat = await run();
    expect(calls).toEqual([]);
    expect(rMissingCat.packed).toEqual([]);
    expect(JSON.parse(readFileSync(join(root, "packages/.local/catalog.json"), "utf8")).map((e: { packageId: string }) => e.packageId)).toEqual([
      "dev.test.notes",
      "dev.test.remote",
    ]);

    // Edit apps/notes/listing/listing.json -> repacks notes without rebuilding Vite dist/.
    calls.length = 0;
    writeJson(join(root, "apps/notes/listing/listing.json"), { summary: "Updated summary", keywords: ["notes"] });
    const rListing = await run();
    expect(calls).toEqual([]);
    expect(rListing.packed).toEqual(["notes"]);

    // Edit tsconfig.base.json -> invalidates all packages.
    calls.length = 0;
    writeJson(join(root, "tsconfig.base.json"), { compilerOptions: { strict: true, target: "ES2023" } });
    await run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);

    // Corrupt cache -> recovers cleanly.
    calls.length = 0;
    writeFileSync(join(root, "node_modules/.cache/mini-build.json"), "{broken json");
    await run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
  });

  it("records a shared-cache restore so the next unchanged build leaves the package alone", async () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    const notesPkg = join(root, "packages/.local/dev.test.notes.minipkg");
    await run();
    const notesBytes = readFileSync(notesPkg);

    // An empty listing/ changes the pack inputs but not the pack bytes.
    const listing = join(root, "apps/notes/listing");
    mkdirSync(listing);
    expect((await run()).packed).toEqual(["notes"]);
    expect(readFileSync(notesPkg)).toEqual(notesBytes);

    // Back to the first inputs: their pack is in the shared cache and is byte-identical to the one on disk.
    rmSync(listing, { recursive: true });
    calls.length = 0;
    await expect(run()).resolves.toMatchObject({ rebuilt: [], packed: [], restored: ["notes"] });
    expect(readFileSync(notesPkg)).toEqual(notesBytes);

    // Nothing changed since: no pack and no second restore.
    await expect(run()).resolves.toMatchObject({ rebuilt: [], packed: [], restored: [], skippedAll: true });
    expect(calls).toEqual([]);
  });

  it("invalidates warm output when Vite build environment changes", async () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const run = () => buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    vi.stubEnv("VITE_MINI_RELEASE_REPO", "example/first");
    await run();
    calls.length = 0;
    expect((await run()).skippedAll).toBe(true);
    vi.stubEnv("VITE_MINI_RELEASE_REPO", "example/second");
    await run();
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
    expect((await run()).skippedAll).toBe(true);
  });

  it("removes a retired package left by an older checkout and keeps it out of the catalog", async () => {
    const root = makeWorkspace();
    mkdirSync(join(root, "packages/.local"), { recursive: true });
    const staleRetired = join(root, "packages/.local/dev.mini.voice-island.minipkg");
    writeFileSync(staleRetired, "stale");

    const calls: string[][] = [];
    const res = await buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    expect(res.packed.sort()).toEqual(["notes", "remote"]);
    expect(existsSync(staleRetired)).toBe(false);
    const catalog = JSON.parse(readFileSync(join(root, "packages/.local/catalog.json"), "utf8"));
    expect(catalog.map((c: { packageId: string }) => c.packageId)).not.toContain("dev.mini.voice-island");
  });

  it("does not cache failed builds and supports --force rebuilds", async () => {
    const root = makeWorkspace();
    const calls: string[][] = [];
    const failOn = new Set(["apps/notes"]);
    await expect(
      buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls, failOn) }),
    ).rejects.toThrow(/simulated build failure/);

    // Wave 1 (prereqs) succeeded and was cached; Wave 2 (leaves) failed and must retry.
    calls.length = 0;
    const retry = await buildJs({ root, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    expect(calls).toEqual([["ui/shell", "apps/notes", "apps/remote"]]);
    expect(retry.packed.sort()).toEqual(["notes", "remote"]);

    // Force rebuild ignores cache.
    calls.length = 0;
    await buildJs({ root, force: true, quiet: true, runCheckCase: () => {}, runBuild: makeStubBuilder(root, calls) });
    expect(calls).toEqual([["sdk/js", "sdk/types", "ui/kit"], ["ui/shell", "apps/notes", "apps/remote"]]);
  });
});
