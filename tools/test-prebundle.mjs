// Fast content-hashed native Node ESM pre-bundler for shared workspace libraries (`@mini/types`, `@mini/sdk`, `@mini/kit`).
//
// Why this exists:
// - Downstream apps and `ui/shell` import `@mini/types`, `@mini/sdk`, and `@mini/kit` across ~7,600 test files.
// - Without pre-bundling, Vitest's Vite server resolves, esbuild-transforms, `ssrTransform`-parses, and ships 350+
//   individual `.ts`/`.tsx`/`.css` modules over RPC for every package and re-evaluates them on every isolated test file.
// - Pre-bundling these three workspace barrels ONCE with esbuild (~320ms, cached by workspace inputHash) into native
//   Node ESM files (sharing the exact pnpm `preact/*.mjs` ESM singletons) cuts downstream Vitest `transform` and
//   `collect` time by ~50% with zero behavioral change and full `vi.mock()` compatibility.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

const PREBUNDLE_SCHEMA = "prebundle-v2";
const PREBUNDLED_PKGS = new Set(["sdk/types", "sdk/js", "ui/kit"]);

/** True when a package is one of the pre-bundled core libraries itself (must test its raw sources directly). */
export function isCorePrebundledPackage(relDir) {
  return PREBUNDLED_PKGS.has(relDir);
}

function resolvePreactNodeEsm(root) {
  const kitReq = createRequire(join(root, "ui/kit/package.json"));
  const preactPkgPath = kitReq.resolve("preact/package.json");
  const preactRoot = dirname(preactPkgPath);
  const preactPkg = JSON.parse(readFileSync(preactPkgPath, "utf8"));
  const esmOf = (sub) => {
    const entry = preactPkg.exports?.[sub];
    const rel = typeof entry === "string" ? entry : (entry?.import?.default || entry?.import || entry?.default);
    if (!rel) throw new Error(`Cannot resolve preact ESM entry for ${sub}`);
    return resolve(preactRoot, rel);
  };
  const sigDist = dirname(kitReq.resolve("@preact/signals"));
  return {
    preact: esmOf("."),
    "preact/hooks": esmOf("./hooks"),
    "preact/jsx-runtime": esmOf("./jsx-runtime"),
    "preact/jsx-dev-runtime": esmOf("./jsx-runtime"),
    "preact/compat": esmOf("./compat"),
    "preact/test-utils": esmOf("./test-utils"),
    "@preact/signals": resolve(sigDist, "signals.mjs"),
  };
}

/**
 * Ensures content-hashed native ESM bundles (`types.mjs`, `sdk.mjs`, `kit.mjs`) exist under
 * `node_modules/.cache/mini-test-bundles/<hash>/` and returns that directory path (or `""` on fallback).
 */
export async function ensureTestPrebundles(root, allPkgs) {
  try {
    const typesPkg = allPkgs.find((p) => p.relDir === "sdk/types");
    const sdkPkg = allPkgs.find((p) => p.relDir === "sdk/js");
    const kitPkg = allPkgs.find((p) => p.relDir === "ui/kit");
    if (!typesPkg || !sdkPkg || !kitPkg) return "";

    const hash = createHash("sha256")
      .update(`${PREBUNDLE_SCHEMA}\0${process.versions.node}\0${typesPkg.inputHash}\0${sdkPkg.inputHash}\0${kitPkg.inputHash}`)
      .digest("hex")
      .slice(0, 20);

    const cacheParent = join(root, "node_modules", ".cache", "mini-test-bundles");
    const outDir = join(cacheParent, hash);
    const readyFile = join(outDir, ".ready");
    if (existsSync(readyFile) && existsSync(join(outDir, "kit.mjs"))) {
      return outDir;
    }

    const req = createRequire(join(root, "package.json"));
    const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
    const sdkReq = createRequire(join(root, "sdk/js/package.json"));
    const fflatePath = sdkReq.resolve("fflate");
    const preactPaths = resolvePreactNodeEsm(root);

    mkdirSync(cacheParent, { recursive: true });
    const stageDir = join(cacheParent, `.stage-${hash}-${process.pid}-${Date.now()}`);
    mkdirSync(stageDir, { recursive: true });

    const cssStub = {
      name: "mini-test-stub-css",
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      },
    };
    const rewriteNative = {
      name: "mini-test-rewrite-native",
      setup(build) {
        build.onResolve({ filter: /^@mini\/types$/ }, () => ({ path: "./types.mjs", external: true }));
        build.onResolve({ filter: /^@mini\/sdk$/ }, () => ({ path: "./sdk.mjs", external: true }));
        build.onResolve({ filter: /^@mini\/types\/(.+)$/ }, (args) => {
          const sub = args.path.slice("@mini/types/".length);
          const candidate = resolve(root, "sdk/types", sub.endsWith(".ts") || sub.endsWith(".json") ? sub : `${sub}.ts`);
          return existsSync(candidate) ? { path: candidate } : undefined;
        });
        build.onResolve({ filter: /^(?:preact(?:\/.*)?|@preact\/signals)$/ }, (args) => {
          const target = preactPaths[args.path];
          if (!target) return undefined;
          const rel = relative(outDir, target).split("\\").join("/");
          return { path: rel.startsWith(".") ? rel : target, external: true };
        });
      },
    };

    try {
      await Promise.all([
        esbuild.build({
          entryPoints: [join(root, "sdk/types/index.ts")],
          bundle: true,
          format: "esm",
          platform: "neutral",
          target: "node22",
          outfile: join(stageDir, "types.mjs"),
          packages: "external",
          logLevel: "silent",
        }),
        esbuild.build({
          entryPoints: [join(root, "sdk/js/src/index.ts")],
          bundle: true,
          format: "esm",
          platform: "neutral",
          target: "node22",
          outfile: join(stageDir, "sdk.mjs"),
          alias: { fflate: fflatePath },
          jsx: "automatic",
          jsxImportSource: "preact",
          plugins: [cssStub, rewriteNative],
          logLevel: "silent",
        }),
        esbuild.build({
          entryPoints: [join(root, "ui/kit/src/index.ts")],
          bundle: true,
          format: "esm",
          platform: "neutral",
          target: "node22",
          outfile: join(stageDir, "kit.mjs"),
          jsx: "automatic",
          jsxImportSource: "preact",
          plugins: [cssStub, rewriteNative],
          logLevel: "silent",
        }),
      ]);
      writeFileSync(join(stageDir, ".ready"), `${hash}\n`);
      try {
        renameSync(stageDir, outDir);
      } catch {
        // Another concurrent runner may have won the race and created outDir already.
        rmSync(stageDir, { recursive: true, force: true });
      }
      // Keep only the current bundle hash on disk (O(1) storage).
      for (const entry of readdirSync(cacheParent)) {
        if (entry !== hash && !entry.startsWith(".stage-")) {
          try { rmSync(join(cacheParent, entry), { recursive: true, force: true }); } catch {}
        }
      }
      return existsSync(readyFile) ? outDir : "";
    } catch {
      rmSync(stageDir, { recursive: true, force: true });
      return "";
    }
  } catch {
    return "";
  }
}
