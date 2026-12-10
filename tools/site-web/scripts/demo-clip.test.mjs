import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIP_BUDGET_BYTES, ffmpegPlans, checkClips } from "./demo-clip.mjs";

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
