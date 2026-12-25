// Build one SDK app and its catalogue in a new output directory without touching the normal build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { defineMiniApp } from "../sdk/js/src/vite.ts";
import { buildCatalog, packDir } from "./pack-apps.mjs";

const usage = "Usage: node tools/stage-app.mjs --app <name under apps/> --out <new directory>";
const [appFlag, name, outFlag, dest, ...extra] = process.argv.slice(2);
if (appFlag !== "--app" || !/^[a-z0-9][a-z0-9-]*$/.test(name ?? "") ||
    outFlag !== "--out" || !dest || dest.startsWith("-") || extra.length) {
  console.error(usage);
  process.exit(2);
}

const repo = fileURLToPath(new URL("../", import.meta.url));
const appTree = `apps/${name}`;
const root = join(repo, appTree);
const out = resolve(dest);
const buildTree = join(out, "app");
const checked = [appTree, "sdk/js", "sdk/types", "ui/kit", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", ".npmrc", "tools/pack-apps.mjs", "tools/app-version.mjs", "tools/listing.mjs"];
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const checkSource = () => {
  if (git("status", "--porcelain", "--untracked-files=all", "--", ...checked)) {
    throw new Error("Candidate app or shared build inputs have uncommitted changes");
  }
};

try {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  if (existsSync(out)) throw new Error("Candidate output already exists; use a new directory");
  const sourceCommit = git("rev-parse", "HEAD");
  checkSource();
  // No recursive creation and no overwrite: a second worker cannot claim the same output directory.
  mkdirSync(out);
  process.env.NODE_ENV = "production";
  await build({
    ...defineMiniApp({ root, packageDir: buildTree, headless: !manifest.entry?.ui }),
    configFile: false, logLevel: "warn", mode: "production",
  });
  checkSource();
  if (git("rev-parse", "HEAD") !== sourceCommit) throw new Error("The checkout changed during the build; do not use this candidate");

  const pkg = packDir(buildTree, join(root, "listing"), root);
  const archive = `${pkg.manifest.id}.minipkg`;
  const sha256 = createHash("sha256").update(pkg.bytes).digest("hex");
  writeFileSync(join(out, archive), pkg.bytes, { flag: "wx" });
  buildCatalog(out);
  const receipt = { sourceCommit, appId: pkg.manifest.id, version: pkg.manifest.version, archive, sha256, bytes: pkg.bytes.length };
  writeFileSync(join(out, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify(receipt));
} catch (error) {
  console.error(`[stage-app] ${error.message}`);
  process.exitCode = 1;
}
