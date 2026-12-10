import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { CLIP_BUDGET_BYTES, ffmpegPlans, checkClips, encodeClip } from "./demo-clip.mjs";

const MB = 1024 * 1024;

test("every plan drops audio and the mp4 can start before it has fully loaded", () => {
  const plans = ffmpegPlans("in.mov", "hero", { dir: "/out" });
  assert.deepEqual(plans.map((p) => p.file), ["/out/hero.mp4", "/out/hero.webm", "/out/hero.jpg"]);
  for (const { args } of plans.slice(0, 2)) assert.ok(args.includes("-an"));
  assert.ok(plans[0].args.includes("+faststart"));
  assert.equal(plans[2].args[plans[2].args.indexOf("-frames:v") + 1], "1");
});

test("a crop runs before the scale so the wallpaper margin is removed at full resolution", () => {
  const [mp4] = ffmpegPlans("in.mov", "hero", { crop: "3344:2160:60:40", dir: "/out" });
  const filter = mp4.args[mp4.args.indexOf("-vf") + 1];
  assert.match(filter, /^crop=3344:2160:60:40,fps=30,scale=1600:-2/);
});

test("a bad name or crop is refused with a plain sentence", () => {
  assert.throws(() => ffmpegPlans("in.mov", "../hero"), /lowercase letters, digits and dashes/);
  assert.throws(() => ffmpegPlans("in.mov", "hero", { crop: "big" }), /width:height:x:y/);
});

test("a complete, light clip passes", () => {
  assert.deepEqual(checkClips(new Map([["hero.mp4", 2 * MB], ["hero.webm", MB], ["hero.jpg", 90_000]])), []);
});

test("a clip over budget is named with both sizes", () => {
  const problems = checkClips(new Map([["hero.mp4", CLIP_BUDGET_BYTES + 1], ["hero.webm", MB], ["hero.jpg", 1]]));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /demo\/hero\.mp4 is 3,145,729 bytes, over the 3,145,728 byte clip budget/);
});

test("an mp4 without its webm or poster is reported", () => {
  assert.deepEqual(checkClips(new Map([["hero.mp4", MB]])), [
    "demo/hero.webm is missing: every clip ships as mp4, webm and poster",
    "demo/hero.jpg is missing: every clip ships as mp4, webm and poster",
  ]);
});

test("stray files and an empty folder", () => {
  assert.deepEqual(checkClips(new Map()), []);
  assert.match(checkClips(new Map([["raw.mov", 10]]))[0], /not an mp4, webm or jpg/);
});

test("the poster can be taken from a later frame, and the time must be a number", () => {
  const [, , jpg] = ffmpegPlans("in.mov", "hero", { posterAt: "2.5", dir: "/out" });
  assert.deepEqual(jpg.args.slice(0, 4), ["-y", "-ss", "2.5", "-i"]);
  assert.ok(!ffmpegPlans("in.mov", "hero", { dir: "/out" })[2].args.includes("-ss"));
  assert.throws(() => ffmpegPlans("in.mov", "hero", { posterAt: "soon" }), /number of seconds/);
});

// A stand-in ffmpeg: writes its last argument as the output file; fails on the webm when FAIL_WEBM is set.
function stub() {
  const root = mkdtempSync(join(tmpdir(), "demo-clip-"));
  const bin = join(root, "ffmpeg");
  writeFileSync(bin, '#!/bin/sh\nfor last; do :; done\ncase "$last" in *.webm) [ -n "$FAIL_WEBM" ] && exit 3;; esac\necho clip > "$last"\n');
  chmodSync(bin, 0o755);
  writeFileSync(join(root, "in.mov"), "x");
  return { root, bin, src: join(root, "in.mov"), dir: join(root, "demo") };
}

test("encode moves all three files into place and leaves no scratch directory", () => {
  const t = stub();
  assert.deepEqual(encodeClip(t.src, "hero", { ffmpeg: t.bin, dir: t.dir }), { code: 0 });
  assert.deepEqual(readdirSync(t.dir).sort(), ["hero.jpg", "hero.mp4", "hero.webm"]);
});

test("a failed encode leaves the existing clip untouched and nothing half-written", () => {
  const t = stub();
  encodeClip(t.src, "hero", { ffmpeg: t.bin, dir: t.dir });
  process.env.FAIL_WEBM = "1";
  try {
    const done = encodeClip(t.src, "hero", { ffmpeg: t.bin, dir: t.dir });
    assert.equal(done.code, 3);
    assert.match(done.message, /nothing was written/);
  } finally { delete process.env.FAIL_WEBM; }
  assert.deepEqual(readdirSync(t.dir).sort(), ["hero.jpg", "hero.mp4", "hero.webm"]);
  const fresh = stub();
  process.env.FAIL_WEBM = "1";
  try { encodeClip(fresh.src, "hero", { ffmpeg: fresh.bin, dir: fresh.dir }); } finally { delete process.env.FAIL_WEBM; }
  assert.deepEqual(readdirSync(fresh.dir), []);
});

test("a missing ffmpeg, recording or bad name returns a plain sentence", () => {
  const t = stub();
  assert.match(encodeClip(t.src, "hero", { ffmpeg: join(t.root, "nope"), dir: t.dir }).message, /ffmpeg is not installed/);
  assert.match(encodeClip(join(t.root, "gone.mov"), "hero", { ffmpeg: t.bin, dir: t.dir }).message, /no recording at gone\.mov/);
  assert.deepEqual(encodeClip(t.src, "Hero", { ffmpeg: t.bin, dir: t.dir }).code, 2);
});

test("the CLI reports a bad name or a flag without a value as a usage error, not a stack trace", () => {
  const cli = fileURLToPath(new URL("./demo-clip.mjs", import.meta.url));
  for (const args of [["encode", "x.mov", "Hero"], ["encode", "x.mov", "hero", "--crop"]]) {
    const run = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.doesNotMatch(run.stderr, /\n\s+at /);
  }
});
