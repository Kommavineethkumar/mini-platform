#!/usr/bin/env node
// The two checks built on capture and compare.
//
//   node tools/shots/run.mjs determinism [--matrix quick|full] [--out DIR]
//       captures the current tree twice and compares: every image must be identical or the harness is not deterministic.
//   node tools/shots/run.mjs vs BASE_REV [--matrix quick|full] [--out DIR]
//       captures BASE_REV (a temporary detached worktree under the system temp dir, removed afterwards) and the current
//       working tree on this machine with this browser, then compares them. Exit 1 on any difference.
//       (--head REV compares a commit instead of the working tree.)
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { REPO } from "./lib.mjs";
import { capture } from "./capture.mjs";
import { compare } from "./compare.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const git = (...a) => execFileSync("git", a, { cwd: REPO, encoding: "utf8" }).trim();

/** A detached worktree of `rev` with the installed dependencies linked in, so Vite can serve it. Remove with `drop`. */
function checkoutOf(rev, dir) {
  git("worktree", "add", "--detach", dir, rev);
  // Root node_modules is shared as is. Each package's node_modules is copied (its links are relative, so inside the new tree
  // `@mini/kit` points at that tree's own kit and not at the current checkout's).
  if (existsSync(join(REPO, "node_modules"))) symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"));
  for (const group of ["ui", "sdk", "apps"]) {
    if (!existsSync(join(REPO, group))) continue;
    for (const pkg of readdirSync(join(REPO, group))) {
      const nm = join(REPO, group, pkg, "node_modules");
      if (existsSync(nm) && existsSync(join(dir, group, pkg))) cpSync(nm, join(dir, group, pkg, "node_modules"), { recursive: true, verbatimSymlinks: true, filter: (s) => !s.includes(`${join("node_modules", ".vite")}`) });
    }
  }
  // The kit gallery is new, so an older commit does not have it: lend it the current one (it only imports the kit that tree has).
  if (!existsSync(join(dir, "ui/shell/lab/kit"))) cpSync(join(REPO, "ui/shell/lab/kit"), join(dir, "ui/shell/lab/kit"), { recursive: true });
  return () => { try { git("worktree", "remove", "--force", dir); } catch { rmSync(dir, { recursive: true, force: true }); try { git("worktree", "prune"); } catch { /* none */ } } };
}

const [cmd, rev] = process.argv.slice(2);
const kind = arg("--matrix", "full");
const work = resolve(arg("--out", join(tmpdir(), `mini-shots-${process.pid}`)));
mkdirSync(work, { recursive: true });
const t0 = Date.now();
let code = 0;
if (cmd === "determinism") {
  console.log(`determinism: two captures of the current tree (${kind})`);
  await capture({ out: join(work, "run1"), kind });
  await capture({ out: join(work, "run2"), kind });
  const r = await compare(join(work, "run1"), join(work, "run2"), { diffDir: join(work, "diff"), maxPx: Number(arg("--max-px", 64)) });
  console.log(r.different.length || r.missing.length || r.extra.length ? "NOT deterministic" : "deterministic: every image identical");
  code = r.different.length || r.missing.length || r.extra.length ? 1 : 0;
} else if (cmd === "vs" && rev) {
  const base = git("rev-parse", "--verify", `${rev}^{commit}`);
  const wt = join(tmpdir(), `mini-shots-base-${base.slice(0, 8)}-${process.pid}`);
  console.log(`vs: ${base.slice(0, 10)} (base) against ${arg("--head", "the working tree")} (${kind})`);
  let drop = () => {}, dropHead = () => {};
  try {
    drop = checkoutOf(base, wt);
    await capture({ out: join(work, "base"), root: wt, kind });
    let headRoot = REPO;
    if (arg("--head")) { const hw = `${wt}-head`; dropHead = checkoutOf(arg("--head"), hw); headRoot = hw; }
    await capture({ out: join(work, "head"), root: headRoot, kind });
  } finally { dropHead(); drop(); }
  const r = await compare(join(work, "base"), join(work, "head"), { diffDir: join(work, "diff"), maxPx: Number(arg("--max-px", 64)) });
  code = r.different.length || r.missing.length || r.extra.length ? 1 : 0;
} else {
  console.error("usage: node tools/shots/run.mjs determinism | vs BASE_REV   [--matrix quick|full] [--out DIR] [--head REV]");
  process.exit(2);
}
console.log(`output: ${work}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(code);
