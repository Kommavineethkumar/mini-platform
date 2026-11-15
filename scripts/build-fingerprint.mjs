// Content identity for run-demo.sh; generated build outputs must never feed this stamp.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";

const target = resolve(process.env.CARGO_TARGET_DIR || "target");
const paths = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { maxBuffer: 32 * 1024 * 1024 }).toString().split("\0");
const hash = createHash("sha256");
hash.update("mini-build-inputs-v1\0");
for (const path of [...new Set(paths)].sort()) {
  if (!path || path.split("/").some(part => ["node_modules", "target", "dist", ".git"].includes(part))) continue;
  const absolute = resolve(path);
  if (absolute === target || absolute.startsWith(target + sep)) continue;
  // All source-tree inputs, plus root manifests, lockfiles, configuration and embedded notices.
  if (!/^(crates|sdk|ui|apps|tools|scripts|assets|\.cargo)\//.test(path) &&
      !/^[^/]+$/.test(path)) continue;
  if (!path.includes("/") && !/^(Cargo\.(toml|lock)|package\.json|pnpm-.*\.(yaml|yml)|.*\.(json|toml)|\..*rc.*|\.gitignore|rust-toolchain.*|LICENSE|NOTICE)$/.test(path)) continue;
  let content;
  try {
    content = readFileSync(path);
  } catch (error) {
    // Deleted tracked files remain in ls-files; omitting them changes the fingerprint.
    if (error.code === "ENOENT") continue;
    throw error;
  }
  hash.update(JSON.stringify([path, content.length]));
  hash.update(content);
}
console.log(hash.digest("hex"));
