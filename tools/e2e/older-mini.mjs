// An older Mini beside this checkout, for the tests that have people on two versions at once (tools/e2e/two-people.ts, `mini:
// "older"`). It takes the older one from git into a worktree of its own and builds its packages and its binary.
//
//   node tools/e2e/older-mini.mjs                      # main as it was a day before the commit you are on
//   node tools/e2e/older-mini.mjs 9e18526331 ../older  # this commit, there
//
// It ends with the two variables to set. Run it again to go on after something failed: what is built stays.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const [, , asked, where = "../mini-older"] = process.argv;
const at = resolve(root, where);

const dayBefore = () => {
  const now = Number(git("show", "-s", "--format=%ct", "HEAD"));
  return git("rev-list", "-1", "--first-parent", `--before=${now - 86_400}`, "HEAD");
};
const commit = git("rev-parse", "--verify", `${asked ?? dayBefore()}^{commit}`);

if (!existsSync(at)) git("worktree", "add", "--detach", at, commit);
const there = execFileSync("git", ["rev-parse", "HEAD"], { cwd: at, encoding: "utf8" }).trim();
if (there !== commit) {
  console.error(`${at} has ${there.slice(0, 10)}, not ${commit.slice(0, 10)}. Name another folder, or remove that one with \`git worktree remove\`.`);
  process.exit(1);
}

const run = (command, args) => {
  // A build folder of its own. In one shared with this checkout Cargo takes what is built from one for the other's: the crates have
  // the same names and versions, and the files of the older one are not newer.
  const { CARGO_TARGET_DIR: _shared, ...env } = process.env;
  const done = spawnSync(command, args, { cwd: at, env, stdio: "inherit", shell: process.platform === "win32" });
  if (done.status !== 0) { console.error(`${command} ${args.join(" ")} did not work in ${at}.`); process.exit(done.status ?? 1); }
};
run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["build"]);
run("cargo", ["build", "-p", "mini", "--no-default-features"]);
console.log(`\nMini as it was on ${git("show", "-s", "--format=%cs", commit)} is in ${at}. For the tests:\n  MINI_E2E_BINARY=${join(root, "target/debug/mini")}\n  MINI_E2E_OLDER=${at}`);
