import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { MAX_SECONDS, OPENING_SKIP_SECONDS, chromeArgs, parseArgs, trimArgs } from "./record-demo.mjs";

const root = "/repo";

test("the clip is named hero and uses the debug binary unless told otherwise", () => {
  assert.deepEqual(parseArgs([], root), { name: "hero", bin: join(root, "target/debug/mini") });
});

test("a name and a binary path are read, and the path is made absolute", () => {
  assert.deepEqual(parseArgs(["tour", "--bin", "out/mini"], root), { name: "tour", bin: resolve("out/mini") });
  assert.deepEqual(parseArgs(["--bin", "/x/mini", "tour"], root), { name: "tour", bin: "/x/mini" });
});

test("bad arguments are refused with a plain sentence", () => {
  assert.match(parseArgs(["--bin"], root).error, /needs a path/);
  assert.match(parseArgs(["--bin", "--other"], root).error, /needs a path/);
  assert.match(parseArgs(["--wat"], root).error, /Unknown option --wat/);
  assert.match(parseArgs(["a", "b"], root).error, /usage:/);
});

test("the film is cut after the opening hold, silent, and no longer than the limit", () => {
  const args = trimArgs("raw.webm", "cut.mp4", OPENING_SKIP_SECONDS + 3);
  assert.deepEqual(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 2), ["-ss", "3.50"]);
  assert.equal(args[args.indexOf("-t") + 1], String(MAX_SECONDS));
  assert.ok(args.includes("-an"));
  assert.equal(args.at(-1), "cut.mp4");
  assert.equal(args[args.indexOf("-i") + 1], "raw.webm");
});

test("Chrome keeps its sandbox unless the script runs as root", () => {
  assert.deepEqual(chromeArgs(501), []);
  assert.deepEqual(chromeArgs(0), ["--no-sandbox"]);
});
