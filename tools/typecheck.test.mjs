// A type check that the system stopped for lack of memory is no type error: it runs once more by itself, and only then counts.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTypecheck } from "./typecheck.mjs";

/** A workspace of one app and a stand-in for tsc that ends as `ends` says, one entry for each run. */
async function check(ends) {
  const root = mkdtempSync(join(tmpdir(), "mini-typecheck-"));
  const said = [];
  const { log, error } = console;
  const cacheDir = process.env.MINI_BUILD_CACHE_DIR;
  try {
    mkdirSync(join(root, "apps/one"), { recursive: true });
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(join(root, "apps/one/package.json"), JSON.stringify({ name: "one", scripts: { typecheck: "tsc" } }));
    writeFileSync(join(root, "apps/one/tsconfig.json"), "{}");
    const bin = join(root, "node_modules/.bin/tsc"), runs = join(root, "runs");
    writeFileSync(runs, "");
    writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs"), n = fs.readFileSync(${JSON.stringify(runs)}, "utf8").length, end = ${JSON.stringify(ends)}[n];
fs.appendFileSync(${JSON.stringify(runs)}, "x");
if (end === "killed") process.kill(process.pid, "SIGKILL");
else if (end === "wrong") { console.log("one.ts(1,1): error TS1"); process.exit(2); }
`);
    chmodSync(bin, 0o755);
    process.env.MINI_BUILD_CACHE_DIR = join(root, "cache");
    console.log = console.error = (line) => said.push(line);
    const { ok } = await runTypecheck([], root);
    return { ok, runs: readFileSync(runs, "utf8").length, said: said.join("\n") };
  } finally {
    Object.assign(console, { log, error });
    if (cacheDir === undefined) delete process.env.MINI_BUILD_CACHE_DIR;
    else process.env.MINI_BUILD_CACHE_DIR = cacheDir;
    rmSync(root, { recursive: true, force: true });
  }
}

const posix = { skip: process.platform === "win32" && "the stand-in is a shell script" };

test("a check that was killed runs again and passes", posix, async () => {
  const r = await check(["killed", "fine"]);
  assert.deepEqual([r.ok, r.runs], [true, 2]);
});

test("a check that is killed twice fails and says why", posix, async () => {
  const r = await check(["killed", "killed"]);
  assert.deepEqual([r.ok, r.runs], [false, 2]);
  assert.match(r.said, /apps\/one .*out of memory/);
});

test("a type error is not tried again", posix, async () => {
  const r = await check(["wrong", "fine"]);
  assert.deepEqual([r.ok, r.runs], [false, 1]);
  assert.match(r.said, /error TS1/);
  assert.doesNotMatch(r.said, /out of memory/);
});
