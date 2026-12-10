#!/usr/bin/env node
// Turns a screen recording of the real native Mini window into the three files the homepage ships:
// an H.264 mp4 and a WebM (both silent, 30 fps, 1600 px wide) plus a JPEG poster, in public/vendor/demo.
//   node tools/site-web/scripts/demo-clip.mjs encode <recording> <name> [--crop w:h:x:y] [--poster-at <seconds>]
//   node tools/site-web/scripts/demo-clip.mjs check
// Recording itself is a manual, local release step (Screen Recording permission): docs/marketing/demo-capture.md.
// `check` is also run by check.mjs, so a clip that is too heavy or lacks its WebM or poster fails the site check.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLIP_DIR = join(dirname(fileURLToPath(import.meta.url)), "../public/vendor/demo");
/** Per-file ceiling. The homepage budget is a few MB for the whole page, so a clip stays well under it. */
export const CLIP_BUDGET_BYTES = 3 * 1024 * 1024;
export const CLIP_WIDTH = 1600;
export const CLIP_FPS = 30;

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const CROP = /^\d+:\d+:\d+:\d+$/;
const SECONDS = /^\d+(\.\d+)?$/;

/** The ffmpeg argument lists for one recording: mp4, webm and poster (a frame `posterAt` seconds in, default the first). No audio track. */
export function ffmpegPlans(src, name, { crop = null, posterAt = null, dir = CLIP_DIR } = {}) {
  if (!NAME.test(name)) throw new Error(`clip name "${name}" must be lowercase letters, digits and dashes`);
  if (crop !== null && !CROP.test(crop)) throw new Error(`crop "${crop}" must look like width:height:x:y`);
  if (posterAt !== null && !SECONDS.test(posterAt)) throw new Error(`poster time "${posterAt}" must be a number of seconds`);
  const filters = [...(crop ? [`crop=${crop}`] : []), `fps=${CLIP_FPS}`, `scale=${CLIP_WIDTH}:-2:flags=lanczos`].join(",");
  const base = ["-y", "-i", src, "-an", "-vf", filters];
  return [
    { file: join(dir, `${name}.mp4`), args: [...base, "-c:v", "libx264", "-crf", "28", "-preset", "slow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(dir, `${name}.mp4`)] },
    { file: join(dir, `${name}.webm`), args: [...base, "-c:v", "libvpx-vp9", "-crf", "36", "-b:v", "0", join(dir, `${name}.webm`)] },
    { file: join(dir, `${name}.jpg`), args: ["-y", ...(posterAt === null ? [] : ["-ss", posterAt]), "-i", src, "-vf", filters, "-frames:v", "1", "-q:v", "4", join(dir, `${name}.jpg`)] },
  ];
}

/** Problems with the clips in `files` (a Map of file name to byte size): weight, and the WebM and poster beside every mp4. */
export function checkClips(files, budget = CLIP_BUDGET_BYTES) {
  const problems = [];
  const names = new Set();
  for (const [file, bytes] of files) {
    const [, stem, ext] = file.match(/^(.+)\.(mp4|webm|jpg)$/) ?? [];
    if (!stem) { problems.push(`demo/${file} is not an mp4, webm or jpg`); continue; }
    names.add(stem);
    if (ext !== "jpg" && bytes > budget) problems.push(`demo/${file} is ${bytes.toLocaleString("en-US")} bytes, over the ${budget.toLocaleString("en-US")} byte clip budget`);
  }
  for (const stem of names) {
    for (const ext of ["mp4", "webm", "jpg"]) if (!files.has(`${stem}.${ext}`)) problems.push(`demo/${stem}.${ext} is missing: every clip ships as mp4, webm and poster`);
  }
  return problems;
}

export function readClips(dir = CLIP_DIR) {
  if (!existsSync(dir)) return new Map();
  return new Map(readdirSync(dir).filter((f) => !f.startsWith(".")).map((f) => [f, statSync(join(dir, f)).size]));
}

/**
 * Encodes into a scratch directory and moves the three files into `dir` only when all of them succeeded, so a failed or
 * interrupted run never leaves a truncated clip or a new mp4 beside an old WebM.
 * Returns { code: 0 } or { code, message } with the exit code to use.
 */
export function encodeClip(src, name, { crop = null, posterAt = null, ffmpeg = "ffmpeg", dir = CLIP_DIR } = {}) {
  let plans;
  try { plans = ffmpegPlans(src, name, { crop, posterAt, dir }); } catch (err) { return { code: 2, message: err.message }; }
  if (!existsSync(src)) return { code: 2, message: `There is no recording at ${basename(src)}. Record the window first (docs/marketing/demo-capture.md).` };
  mkdirSync(dir, { recursive: true });
  const scratch = mkdtempSync(join(dir, ".encode-"));
  try {
    for (const { file, args } of ffmpegPlans(src, name, { crop, posterAt, dir: scratch })) {
      const run = spawnSync(ffmpeg, args, { stdio: "inherit" });
      if (run.error) return { code: 2, message: "ffmpeg is not installed. Install it (brew install ffmpeg) and run this again." };
      if (run.status !== 0 || !existsSync(file)) return { code: run.status || 1, message: `ffmpeg failed on ${basename(file)}; nothing was written to the demo folder.` };
    }
    for (const { file } of plans) renameSync(join(scratch, basename(file)), file);
    return { code: 0 };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "check") {
    const problems = checkClips(readClips());
    if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join("\n")); process.exit(1); }
    console.log(`ok: ${new Set([...readClips().keys()].map((f) => f.replace(/\.[^.]+$/, ""))).size} demo clips within budget`);
    return;
  }
  if (cmd === "encode") {
    const options = {};
    const positional = [];
    for (let i = 0; i < rest.length; i++) {
      const flag = { "--crop": "crop", "--poster-at": "posterAt" }[rest[i]];
      if (!flag) { positional.push(rest[i]); continue; }
      const value = rest[++i];
      if (value === undefined || value.startsWith("--")) { console.error(`${rest[i - 1]} needs a value. usage: demo-clip.mjs encode <recording> <name> [--crop w:h:x:y] [--poster-at <seconds>]`); process.exit(2); }
      options[flag] = value;
    }
    const [src, name] = positional;
    if (!src || !name) { console.error("usage: demo-clip.mjs encode <recording> <name> [--crop w:h:x:y] [--poster-at <seconds>]"); process.exit(2); }
    const done = encodeClip(src, name, options);
    if (done.code !== 0) { console.error(done.message); process.exit(done.code); }
    const problems = checkClips(readClips());
    if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join("\n")); process.exit(1); }
    console.log(`encoded ${name}: mp4, webm and poster in tools/site-web/public/vendor/demo`);
    return;
  }
  console.error("usage: demo-clip.mjs encode <recording> <name> [--crop w:h:x:y] [--poster-at <seconds>] | check");
  process.exit(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
