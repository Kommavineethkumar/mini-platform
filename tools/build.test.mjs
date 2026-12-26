import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  cloneZeroCopy,
  detectFastLinkerEnv,
  expandReverseDependents,
  formatBytes,
  formatDuration,
  hydrateJsSeed,
  invalidateCrateFingerprints,
  isPnpmUpToDate,
  isWorkspaceArtifactName,
  pruneOldIncrementalSessions,
} from "./build.mjs";
import { raise } from "./app-version.mjs";
import { buildJs } from "./build-js.mjs";

test("local builds pair generated packages with their catalog, and pack again for a raised version", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-local-catalog-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const apps = join(root, "apps", "example");
  mkdirSync(join(apps, "dist"), { recursive: true });
  mkdirSync(join(root, "packages"), { recursive: true });
  const manifest = { schema: "mini.app/v1", id: "dev.test.example", version: "1.0.0", entry: {} };
  writeFileSync(join(apps, "package.json"), JSON.stringify({ name: "example" }));
  writeFileSync(join(apps, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(apps, "dist", "manifest.json"), JSON.stringify(manifest));
  const run = () => buildJs({ root, quiet: true, runCheckCase: () => {} });
  await run();
  const local = join(root, "packages", ".local");
  const [entry] = JSON.parse(readFileSync(join(local, "catalog.json"), "utf8"));
  const pkg = readFileSync(join(local, "dev.test.example.minipkg"));
  assert.equal(entry.sha256, createHash("sha256").update(pkg).digest("hex"));
  assert.equal((await run()).skippedAll, true);
  manifest.version = "1.0.10";
  writeFileSync(join(apps, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(apps, "dist", "manifest.json"), JSON.stringify(manifest));
  await run();
  assert.equal(JSON.parse(readFileSync(join(local, "catalog.json"), "utf8"))[0].version, manifest.version);
  // A pull can bring only a change that raises the version (tools/app-version.mjs): the app is packed again, not built again.
  raise(apps, "minor", "Something new");
  const again = await run();
  assert.deepEqual([again.rebuilt, again.packed], [[], ["example"]]);
  assert.equal(JSON.parse(readFileSync(join(local, "catalog.json"), "utf8"))[0].version, "1.1.0");
  assert.equal((await run()).skippedAll, true);
});

test("expandReverseDependents propagates workspace changes transitively without touching unrelated crates", () => {
  const fromAssets = expandReverseDependents(["mini-assets"]);
  assert.deepEqual([...fromAssets].sort(), ["mini", "mini-assets"]);
  assert.equal(fromAssets.has("mini-host"), false);
  assert.equal(fromAssets.has("mini-desktop"), false);

  const fromHost = expandReverseDependents(["mini-host"]);
  assert.deepEqual([...fromHost].sort(), ["mini", "mini-desktop", "mini-host"]);
  assert.equal(fromHost.has("mini-portal"), false);
});

test("invalidateCrateFingerprints removes exact hyphen and underscore Cargo fingerprints without prefix collisions", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-fp-test-"));
  try {
    const fp = join(dir, ".fingerprint");
    mkdirSync(join(fp, "mini-0123456789abcdef"), { recursive: true });
    mkdirSync(join(fp, "mini-9999888877776666"), { recursive: true });
    writeFileSync(join(fp, "mini-9999888877776666", "build-script-build-script-build"), "");
    mkdirSync(join(fp, "mini-assets-1111222233334444"), { recursive: true });
    mkdirSync(join(fp, "mini_assets-2222333344445555"), { recursive: true });
    mkdirSync(join(fp, "mini-host-3333444455556666"), { recursive: true });
    mkdirSync(join(fp, "tokio-4444555566667777"), { recursive: true });

    for (const entry of ["mini-0123456789abcdef", "mini-assets-1111222233334444", "mini_assets-2222333344445555", "mini-host-3333444455556666"]) {
      writeFileSync(join(fp, entry, "lib-mini"), "fresh");
    }
    const removed = invalidateCrateFingerprints(dir, new Set(["mini", "mini-assets"]));
    assert.equal(removed, 3);
    assert.equal(existsSync(join(fp, "mini-0123456789abcdef", "lib-mini")), false);
    // A concurrent Cargo process must still be able to finish writing dep-info.
    writeFileSync(join(fp, "mini-0123456789abcdef", "dep-lib-mini"), "deps");
    // Compiled build.rs binary fingerprint is preserved so Cargo only re-runs build.rs instead of recompiling it.
    assert.equal(existsSync(join(fp, "mini-9999888877776666")), true);
    assert.equal(existsSync(join(fp, "mini-assets-1111222233334444", "lib-mini")), false);
    assert.equal(existsSync(join(fp, "mini_assets-2222333344445555", "lib-mini")), false);
    assert.equal(existsSync(join(fp, "mini-host-3333444455556666", "lib-mini")), true);
    assert.equal(existsSync(join(fp, "tokio-4444555566667777")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pruneOldIncrementalSessions keeps only the newest finalized session and preserves working sessions", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-inc-test-"));
  try {
    const crateInc = join(dir, "incremental", "mini_host-abc");
    const oldSess = join(crateInc, "s-old-111-aaa");
    const newSess = join(crateInc, "s-new-222-bbb");
    const working = join(crateInc, "s-cur-333-working");
    mkdirSync(oldSess, { recursive: true });
    mkdirSync(newSess, { recursive: true });
    mkdirSync(working, { recursive: true });
    writeFileSync(join(oldSess, "dep-graph.bin"), "x".repeat(4096));
    writeFileSync(join(newSess, "dep-graph.bin"), "y".repeat(2048));
    writeFileSync(join(crateInc, "s-old-111.lock"), "");
    writeFileSync(join(crateInc, "s-new-222.lock"), "");

    const oldTime = new Date(Date.now() - 60_000);
    const newTime = new Date(Date.now());
    utimesSync(oldSess, oldTime, oldTime);
    utimesSync(newSess, newTime, newTime);

    const res = pruneOldIncrementalSessions(dir);
    assert.equal(res.removedDirs, 1);
    assert.equal(res.freedBytes, 4096);
    assert.equal(existsSync(oldSess), false);
    assert.equal(existsSync(join(crateInc, "s-old-111.lock")), false);
    assert.equal(existsSync(newSess), true);
    assert.equal(existsSync(join(crateInc, "s-new-222.lock")), true);
    assert.equal(existsSync(working), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isPnpmUpToDate detects lockfile drift and missing node_modules", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-pnpm-test-"));
  try {
    assert.equal(isPnpmUpToDate(dir), false);
    writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    mkdirSync(join(dir, "node_modules", ".pnpm"), { recursive: true });
    mkdirSync(join(dir, "sdk", "js", "node_modules"), { recursive: true });
    writeFileSync(join(dir, "node_modules", ".modules.yaml"), "hoistedDependencies: {}\n");
    writeFileSync(join(dir, "node_modules", ".pnpm", "lock.yaml"), "lockfileVersion: '9.0'\n");
    assert.equal(isPnpmUpToDate(dir), true);

    writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.1'\n");
    assert.equal(isPnpmUpToDate(dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildJs stat-accelerated cache skips unchanged builds and catches edits & deleted outputs", async () => {
  const root = mkdtempSync(join(tmpdir(), "mini-buildjs-test-"));
  try {
    mkdirSync(join(root, "ui", "shell", "src"), { recursive: true });
    mkdirSync(join(root, "packages"), { recursive: true });
    writeFileSync(join(root, "ui", "shell", "package.json"), JSON.stringify({ name: "@mini/shell", scripts: { build: "echo ok" } }));
    writeFileSync(join(root, "ui", "shell", "src", "main.ts"), "export const v = 1;\n");
    writeFileSync(join(root, "packages", "catalog.json"), "[]\n");

    let buildCalls = 0;
    const runBuild = async (_root, pkgs) => {
      buildCalls++;
      for (const pkg of pkgs) {
        mkdirSync(join(pkg.dir, "dist"), { recursive: true });
        const src = existsSync(join(pkg.dir, "src", "main.ts")) ? "built" : "empty";
        writeFileSync(join(pkg.dir, "dist", "index.html"), `<html>${src}-${buildCalls}</html>`);
      }
    };
    const runPack = ({ outDir }) => {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "catalog.json"), "[]\n");
      return { packed: [], catalog: [], problems: [] };
    };

    const opts = {
      root,
      quiet: true,
      runCheckCase: () => {},
      runBuild,
      runPack,
    };

    const first = await buildJs(opts);
    assert.deepEqual(first.rebuilt, ["ui/shell"]);
    assert.equal(buildCalls, 1);

    // Second run with no changes must skip completely.
    const second = await buildJs(opts);
    assert.equal(second.skippedAll, true);
    assert.equal(buildCalls, 1);

    // Edit source -> must rebuild.
    writeFileSync(join(root, "ui", "shell", "src", "main.ts"), "export const v = 222;\n");
    const third = await buildJs(opts);
    assert.deepEqual(third.rebuilt, ["ui/shell"]);
    assert.equal(buildCalls, 2);

    // Delete dist output -> must detect staleness and rebuild.
    rmSync(join(root, "ui", "shell", "dist"), { recursive: true, force: true });
    const fourth = await buildJs(opts);
    assert.deepEqual(fourth.rebuilt, ["ui/shell"]);
    assert.equal(buildCalls, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an edit in one app rebuilds the apps it shares a runtime with, and no others", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-buildjs-group-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "packages"), { recursive: true });
  for (const [name, mini] of [["a", { runtime: "small" }], ["b", { runtime: "small" }], ["c", undefined]]) {
    mkdirSync(join(root, "apps", name, "src"), { recursive: true });
    writeFileSync(join(root, "apps", name, "package.json"), JSON.stringify({ name: `@mini-app/${name}`, scripts: { build: "echo ok" }, mini }));
    writeFileSync(join(root, "apps", name, "manifest.json"), JSON.stringify({ id: `dev.test.${name}` }));
    writeFileSync(join(root, "apps", name, "src", "main.ts"), "export const v = 1;\n");
  }
  const opts = {
    root,
    quiet: true,
    runCheckCase: () => {},
    runBuild: async (_root, pkgs) => {
      for (const pkg of pkgs) {
        mkdirSync(join(pkg.dir, "dist"), { recursive: true });
        copyFileSync(join(pkg.dir, "manifest.json"), join(pkg.dir, "dist", "manifest.json"));
      }
    },
    runPack: ({ outDir }) => {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "catalog.json"), "[]\n");
      return { packed: [], catalog: [], problems: [] };
    },
  };
  assert.deepEqual((await buildJs(opts)).rebuilt, ["apps/a", "apps/b", "apps/c"]);
  writeFileSync(join(root, "apps", "a", "src", "main.ts"), "export const v = 22;\n");
  assert.deepEqual((await buildJs(opts)).rebuilt, ["apps/a", "apps/b"]);
  writeFileSync(join(root, "apps", "c", "src", "main.ts"), "export const v = 22;\n");
  assert.deepEqual((await buildJs(opts)).rebuilt, ["apps/c"]);
});

test("formatters render compact human-readable durations and sizes", () => {
  assert.equal(formatDuration(42), "42ms");
  assert.equal(formatDuration(1850), "1.85s");
  assert.equal(formatDuration(12400), "12.4s");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(15 * 1024 * 1024), "15.0 MB");
});

test("isWorkspaceArtifactName distinguishes workspace crates from third-party crates starting with mini", () => {
  assert.equal(isWorkspaceArtifactName("libmini_host-0123456789abcdef.rlib"), true);
  assert.equal(isWorkspaceArtifactName("mini_assets-1111222233334444"), true);
  assert.equal(isWorkspaceArtifactName("mini.exe"), true);
  assert.equal(isWorkspaceArtifactName("mini-0123456789abcdef.d"), true);
  assert.equal(isWorkspaceArtifactName("libminiz_oxide-0123456789abcdef.rlib"), false);
  assert.equal(isWorkspaceArtifactName("libminimal_lexical-0123456789abcdef.rlib"), false);
  assert.equal(isWorkspaceArtifactName("libtokio-0123456789abcdef.rlib"), false);
});

test("cloneZeroCopy clones trees cleanly without mutating source when writing mutable or workspace copies", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-clone-test-"));
  try {
    const src = join(dir, "src");
    const dst = join(dir, "dst");
    mkdirSync(join(src, "sub"), { recursive: true });
    writeFileSync(join(src, "libtokio-abc.rlib"), "tokio-bytes");
    writeFileSync(join(src, "libmini_host-abc.rlib"), "host-v1");
    writeFileSync(join(src, "sub", "data.txt"), "nested");

    assert.equal(cloneZeroCopy(src, dst, { copyWorkspace: true }), true);
    assert.equal(readFileSync(join(dst, "libtokio-abc.rlib"), "utf8"), "tokio-bytes");
    assert.equal(readFileSync(join(dst, "sub", "data.txt"), "utf8"), "nested");
    // Overwriting workspace artifact in dst must never mutate src.
    writeFileSync(join(dst, "libmini_host-abc.rlib"), "host-v2");
    assert.equal(readFileSync(join(src, "libmini_host-abc.rlib"), "utf8"), "host-v1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("detectFastLinkerEnv returns a valid linker descriptor and respects MINI_NO_LLD", () => {
  const prev = process.env.MINI_NO_LLD;
  try {
    process.env.MINI_NO_LLD = "1";
    assert.deepEqual(detectFastLinkerEnv(process.cwd()), { label: "default", env: {} });
    delete process.env.MINI_NO_LLD;
    const res = detectFastLinkerEnv(process.cwd());
    assert.equal(typeof res.label, "string");
    assert.equal(typeof res.env, "object");
  } finally {
    if (prev === undefined) delete process.env.MINI_NO_LLD;
    else process.env.MINI_NO_LLD = prev;
  }
});

test("hydration only fills missing dist directories and leaves packages and local files intact", (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-hydrate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cache = join(root, "cache");
  const seed = join(cache, "js-seed");
  for (const rel of ["packages", "ui/shell/dist", "apps/browser/dist", "other"]) {
    mkdirSync(join(seed, "tree", rel), { recursive: true });
    writeFileSync(join(seed, "tree", rel, "seed"), "cached");
    if (rel !== "apps/browser/dist") {
      mkdirSync(join(root, rel), { recursive: true });
      writeFileSync(join(root, rel, "local"), "keep");
    }
  }
  mkdirSync(join(root, "apps/browser"), { recursive: true });
  for (const pkg of ["ui/shell", "apps/browser"]) writeFileSync(join(root, pkg, "package.json"), "{}");
  writeFileSync(join(seed, "manifest.json"), JSON.stringify({ dirs: ["packages", "ui/shell/dist", "apps/browser/dist", "other"] }));
  writeFileSync(join(seed, "mini-build.json"), '{"fileStats":{"old":1}}');
  assert.equal(hydrateJsSeed(root, cache), true);
  for (const rel of ["packages", "ui/shell/dist", "other"]) {
    assert.equal(readFileSync(join(root, rel, "local"), "utf8"), "keep");
    assert.equal(existsSync(join(root, rel, "seed")), false);
  }
  assert.equal(readFileSync(join(root, "apps/browser/dist/seed"), "utf8"), "cached");
  assert.deepEqual(JSON.parse(readFileSync(join(root, "node_modules/.cache/mini-build.json"), "utf8")).fileStats, {});
});

test("every build consults Cargo and signs only a reported rebuild or a matching signature", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-cargo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, "tools");
  const target = join(root, "target");
  const bin = join(target, "release/mini");
  mkdirSync(tools);
  mkdirSync(join(target, "release"), { recursive: true });
  copyFileSync(new URL("./build.mjs", import.meta.url), join(tools, "build.mjs"));
  writeFileSync(join(tools, "local-sign.mjs"), `
    import { readFileSync, writeFileSync } from "node:fs";
    export const localIdentity = () => process.env.IDENTITY;
    export const isLocalMini = bin => readFileSync(bin, "utf8") === "signed";
    export const matchesIdentity = isLocalMini;
    export const signLocalMini = bin => writeFileSync(bin, "signed");
  `);
  writeFileSync(join(tools, "cargo"), `#!/bin/sh
    echo cargo >> calls
    echo "$ARTIFACT"
  `, { mode: 0o755 });
  writeFileSync(join(tools, "rustc"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const run = (fresh, identity = "configured", executable = bin) => spawnSync(process.execPath, ["tools/build.mjs", "--rust-only", "--verbose"], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: `${tools}:/usr/bin:/bin:/opt/homebrew/bin:/opt/homebrew/opt/rustup/bin:/usr/local/bin`,
      HOME: root, CARGO_TARGET_DIR: target, MINI_BUILD_CACHE_DIR: join(root, "cache"), IDENTITY: identity,
      ARTIFACT: JSON.stringify({ reason: "compiler-artifact", target: { name: "mini", kind: ["bin"] }, executable, fresh }),
    },
  });
  writeFileSync(bin, "compiled");
  assert.equal(run(false).status, 0);
  assert.equal(readFileSync(bin, "utf8"), "signed");
  const fp = join(target, "release/.fingerprint/mini-0123456789abcdef");
  mkdirSync(fp, { recursive: true });
  const marker = join(fp, "bin-mini");
  writeFileSync(marker, "fresh");
  assert.equal(run(true).status, 0);
  assert.equal(existsSync(marker), false, "a configured build requests a relink even after a signed build");
  assert.equal(readFileSync(join(root, "calls"), "utf8"), "cargo\ncargo\n");
  writeFileSync(marker, "fresh");
  assert.equal(run(true, "").status, 1);
  assert.equal(existsSync(marker), false, "disabling local signing requests a relink");
  writeFileSync(bin, "substituted");
  assert.equal(run(true).status, 1);
  assert.equal(run(false, "configured", null).status, 1);
  const other = join(root, "other");
  writeFileSync(other, "other");
  assert.equal(run(false, "configured", other).status, 1);
  assert.equal(readFileSync(other, "utf8"), "other");
  assert.equal(readFileSync(bin, "utf8"), "substituted");
  writeFileSync(marker, "fresh");
  assert.equal(run(true, "").status, 0);
  assert.equal(existsSync(marker), true, "unsigned builds keep normal Cargo caching");
});

test("cargo-gc keeps target disk usage strictly O(1) bounded across 1,000 incremental builds", async (t) => {
  const { dirSizeBytes, pruneProfileTarget } = await import("./cargo-gc.mjs");
  const dir = mkdtempSync(join(tmpdir(), "mini-1000-builds-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const profileDir = join(dir, "debug");
  const incDir = join(profileDir, "incremental");
  const depsDir = join(profileDir, "deps");
  const fpDir = join(profileDir, ".fingerprint");
  mkdirSync(incDir, { recursive: true });
  mkdirSync(depsDir, { recursive: true });
  mkdirSync(fpDir, { recursive: true });

  const maxIncBytes = 64 * 1024; // 64 KiB cap
  const payload4k = "a".repeat(4096);
  const payload16k = "b".repeat(16384);
  let peakBytes = 0;

  // Simulate 1,000 consecutive incremental builds that rotate crate hashes, sessions, rlibs, rmetas & test binaries.
  for (let i = 0; i < 1000; i++) {
    const hex = i.toString(16).padStart(16, "0");
    const sessDir = join(incDir, `mini_portal-${hex.slice(0, 12)}`, `s-${i}-abc-def`);
    mkdirSync(sessDir, { recursive: true });
    writeFileSync(join(sessDir, "dep-graph.bin"), payload16k);
    writeFileSync(join(sessDir, "cgu.o"), payload4k);
    writeFileSync(join(depsDir, `libmini_portal-${hex}.rlib`), payload16k);
    writeFileSync(join(depsDir, `libmini_portal-${hex}.rmeta`), payload4k);
    writeFileSync(join(depsDir, `events-${hex}`), payload16k, { mode: 0o755 });
    const fpSub = join(fpDir, `mini-portal-${hex}`);
    mkdirSync(fpSub, { recursive: true });
    writeFileSync(join(fpSub, "lib-mini_portal"), payload4k);

    const res = pruneProfileTarget(profileDir, {
      cleanWorking: true,
      keepHashesPerCrate: 1,
      keepHashesPerArtifact: 1,
      maxIncrementalBytes: maxIncBytes,
      maxTestBinaries: 2,
    });
    assert.ok(res.incremental.remainingBytes <= maxIncBytes);
    if (i === 10 || i === 100 || i === 999) {
      const sz = dirSizeBytes(profileDir);
      if (sz > peakBytes) peakBytes = sz;
    }
  }

  const finalBytes = dirSizeBytes(profileDir);
  // Without GC, 1,000 builds would have written ~60 MB; with O(1) GC it stays under 150 KB!
  assert.ok(finalBytes < 150 * 1024, `expected < 150 KiB after 1000 builds, got ${finalBytes}`);
  assert.ok(peakBytes < 150 * 1024, `expected peak < 150 KiB across 1000 builds, got ${peakBytes}`);
});

