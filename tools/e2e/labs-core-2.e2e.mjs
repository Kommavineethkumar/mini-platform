// Live checks for ten core Labs flags (tide, tideline, copycall, hyper, cairn, journal, receipt, pair,
// talkpoint, mise) in a real `mini serve` host with the built shell and headless Chrome. Each flag is
// switched through the real Settings > Labs page, and checked both on and off.
//
//   pnpm build:ui
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_E2E_BINARY=target/release/mini node tools/e2e/labs-core-2.e2e.mjs [script ...]
//
// With no arguments every script runs, one after another, each on its own throwaway profile. Screenshots
// go to MINI_SHOTS (default: a folder in the system temp directory). CHROME picks the browser; see
// labs-core-2/lib.mjs for why the managed Google Chrome in /Applications is refused.
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "labs-core-2");
// tide.mjs covers tideline too; the rest are one flag each.
const ALL = ["tide", "copycall", "hyper", "cairn", "journal", "receipt", "pair", "tabs", "talkpoint", "mise"];
// `--binary path` and `--packages-dir path` say the same as MINI_E2E_BINARY and PKGDIR, as in the other scripts.
const asked = process.argv.slice(2);
for (const [flag, name] of [["--binary", "MINI_E2E_BINARY"], ["--packages-dir", "PKGDIR"]]) {
  const i = asked.indexOf(flag);
  if (i >= 0) process.env[name] = resolve(asked.splice(i, 2)[1] ?? "");
}
const unknown = asked.filter((name) => !ALL.includes(name));
if (unknown.length) {
  console.error(`unknown script: ${unknown.join(", ")} (known: ${ALL.join(", ")})`);
  process.exit(2);
}

// Some scripts print FAIL lines without setting an exit code, so the output is read as well.
const SAYS_FAILED = /(^|[\s:>])(FAIL|FAILED|ERR)\b|\b[1-9]\d* failed\b/;

const runOne = (name) =>
  new Promise((ok) => {
    const child = spawn(process.execPath, [join(here, `${name}.mjs`)], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const take = (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("close", (code) => ok(code === 0 && !out.split("\n").some((line) => SAYS_FAILED.test(line))));
  });

const failed = [];
for (const name of asked.length ? asked : ALL) {
  console.log(`\n=== ${name} ===`);
  if (!(await runOne(name))) failed.push(name);
}
console.log(failed.length ? `\nlabs-core-2: FAILED in ${failed.join(", ")}` : "\nlabs-core-2: all live checks passed");
process.exit(failed.length ? 1 : 0);
