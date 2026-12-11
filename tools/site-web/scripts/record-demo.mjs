#!/usr/bin/env node
// Records the homepage hero clip from the real Mini binary, with no screen-recording permission and no human.
//
//   node tools/site-web/scripts/record-demo.mjs [name] [--bin path/to/mini]      (name defaults to "hero")
//   env: CHROME=<path> (default: see tools/chrome-path.mjs)
//
// It starts the headless host (`mini serve`) on a throwaway profile, installs a few apps, seeds three notes through the
// public host API, then drives the shell in Chrome like a person: Notes, Terminal (a real command, a real result),
// and back to Notes so the loop closes on the frame it opened with. Playwright films the page; the film is
// trimmed to start once the shell is loaded and then encoded by demo-clip.mjs (silent, 30 fps, MP4 + WebM + poster).
//
// What this is, and is not: it is the real shell and the real apps served by the real binary, rendered in a browser
// window. It is not the native desktop window; docs/marketing/demo-capture.md covers recording that by hand.
// Pacing is honest: every step waits for the result it shows, and nothing is sped up.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../../chrome-path.mjs";
import { CLIP_DIR, encodeClip } from "./demo-clip.mjs";

export const VIEWPORT = { width: 1600, height: 1000 };
/** The shell holds still on Notes for this long before the first action; the clip starts a little after it settles. */
export const OPENING_HOLD_MS = 3000;
export const OPENING_SKIP_SECONDS = 0.5;
/** Where in the clip the poster is taken: the settled Notes view. */
export const POSTER_SECONDS = 1;
/** The longest the whole clip may run. */
export const MAX_SECONDS = 14;

/** Reads `[name] [--bin path]`; returns { name, bin } or { error }. */
export function parseArgs(argv, root) {
  let name = "hero";
  let bin = join(root, "target/debug/mini");
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--bin") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) return { error: "--bin needs a path to the mini binary." };
      bin = resolve(value);
    } else if (argv[i].startsWith("--")) {
      return { error: `Unknown option ${argv[i]}. usage: record-demo.mjs [name] [--bin path/to/mini]` };
    } else positional.push(argv[i]);
  }
  if (positional.length > 1) return { error: "usage: record-demo.mjs [name] [--bin path/to/mini]" };
  if (positional.length === 1) name = positional[0];
  return { name, bin };
}

/** The ffmpeg arguments that cut a raw Playwright film to the part worth keeping, as H.264 for the encoder. */
export function trimArgs(src, out, startSeconds, maxSeconds = MAX_SECONDS) {
  return ["-y", "-ss", startSeconds.toFixed(2), "-i", src, "-t", String(maxSeconds), "-an", "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", out];
}

/** Chrome's sandbox stays on; it is switched off only when the script runs as root, where Chrome refuses to start with it. */
export function chromeArgs(uid = process.getuid?.()) {
  return uid === 0 ? ["--no-sandbox"] : [];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((ok) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

async function waitUp(url) {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`The host did not answer at ${url} within ten seconds.`);
}

async function record({ name, bin }) {
  // realpath: on macOS tmpdir() is a symlink, and a shell whose home is behind a symlink prints the long path, not "~".
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), "mini-demo-"));
  const procs = [];
  let browser;
  try {
    const hport = await freePort();
    const H = `http://127.0.0.1:${hport}`;
    // The terminal runs a real shell, so the film would show whoever recorded it: user name, host and home folder.
    // The host runs as "demo" in an empty home with a plain prompt instead.
    const demoHome = join(tmp, "demo-home");
    mkdirSync(demoHome);
    writeFileSync(join(demoHome, ".zshrc"), "PROMPT='demo@mini %~ %# '\n");
    const env = { ...process.env, MINI_HOME: join(tmp, "home"), HOME: demoHome, ZDOTDIR: demoHome, SHELL: "/bin/zsh", USER: "demo", LOGNAME: "demo", RUST_LOG: "warn", MINI_KEYSTORE: "keyfile" };
    procs.push(spawn(bin, ["serve", "--port", String(hport), "--profile", join(tmp, "home"), "--dev"], { env, stdio: "ignore" }));
    await waitUp(`${H}/api/v1/status`);
    await sleep(300);

    const { token } = await (await fetch(`${H}/api/v1/dev/shell-token`)).json();
    const api = async (path, body) => {
      const r = await fetch(H + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    };
    for (const packageId of ["dev.mini.notes", "dev.mini.terminal", "dev.mini.editor"]) {
      let r = await api("/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId }, scope: { kind: "user" } });
      if (r.body?.status === "review") {
        const rev = r.body.review;
        const grants = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
        r = await api("/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants });
      }
      if (r.body?.status !== "installed") throw new Error(`Could not install ${packageId}: ${JSON.stringify(r.body)}`);
    }
    for (const text of ["Launch checklist\n- installers built\n- release notes written", "Ideas\nTemplates per project", "Groceries\noat milk, coffee"]) {
      await api("/api/v1/actions/invoke", { action: "notes.create.v1", input: { text } });
    }

    const filmDir = join(tmp, "film");
    mkdirSync(filmDir);
    browser = await chromium.launch({ executablePath: chromePath(), headless: !process.env.HEADED, args: chromeArgs() });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: "light", recordVideo: { dir: filmDir, size: VIEWPORT } });
    const page = await context.newPage();
    const filmStart = Date.now();
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} @ ${m.location()?.url ?? "?"}`));
    page.on("pageerror", (e) => errors.push(e.message));

    const appFrame = (id) => page.frames().find((f) => f.url().includes(`/apps/${id}/`));
    const frameText = (id) => appFrame(id)?.evaluate(() => document.body.textContent).catch(() => "") ?? "";
    const until = async (what, probe) => {
      for (let i = 0; i < 80; i++) {
        if (await probe()) return;
        await sleep(100);
      }
      throw new Error(`Timed out waiting for ${what}.`);
    };
    // Clicks the app in the sidebar and waits until the shell has brought it to the front, not just loaded it.
    const openApp = async (label, id) => {
      await page.click(`button.app-btn[aria-label="${label}"]`);
      await page.waitForSelector(`[data-testid="topbar-actions"][data-app="${id}"]`, { timeout: 8000 });
    };

    await page.goto(`${H}/`);
    await page.waitForSelector("aside.sidebar", { timeout: 10000 });
    await openApp("Notes", "dev.mini.notes");
    await until("the notes to appear", async () => (await frameText("dev.mini.notes")).includes("Launch checklist"));
    // Reload so the film's opening seconds are the shell settled on Notes, the same picture the clip closes on.
    await page.reload();
    await page.waitForSelector(`[data-testid="topbar-actions"][data-app="dev.mini.notes"]`, { timeout: 10000 });
    await until("the notes to appear again", async () => (await frameText("dev.mini.notes")).includes("Launch checklist"));
    // A reload brings up the shell's "Restored 1 pane" notice; the clip is about the work, so turn that notice off.
    await page.getByText(/Don.t show this/).click({ timeout: 5000 });
    await page.getByText(/Don.t show this/).waitFor({ state: "detached", timeout: 5000 });
    const readyAt = (Date.now() - filmStart) / 1000;
    await sleep(OPENING_HOLD_MS);
    const startAt = readyAt + OPENING_SKIP_SECONDS;

    await openApp("Terminal", "dev.mini.terminal");
    await until("the terminal to open", async () => appFrame("dev.mini.terminal") !== undefined);
    await sleep(1500);
    // The terminal draws into WebGL, so its text is not in the page. The line below the prompt is empty until the
    // command has run; wait for that strip of pixels to change.
    const resultRow = { x: 260, y: 110, width: 1000, height: 20 };
    const blankRow = await page.screenshot({ clip: resultRow });
    await page.keyboard.type("echo hello from mini", { delay: 70 });
    await page.keyboard.press("Enter");
    await until("the terminal to answer", async () => !(await page.screenshot({ clip: resultRow })).equals(blankRow));
    await sleep(2200);

    await openApp("Notes", "dev.mini.notes");
    await until("the notes to return", async () => (await frameText("dev.mini.notes")).includes("Launch checklist"));
    await sleep(2000);

    await context.close();
    const raw = await page.video().path();
    await browser.close();
    browser = undefined;
    if (errors.length) throw new Error(`The shell logged errors while recording, so the film was not kept: ${errors.slice(0, 3).join(" | ")}`);

    const trimmed = join(tmp, "trimmed.mp4");
    const cut = spawnSync("ffmpeg", trimArgs(raw, trimmed, Math.max(0, startAt)), { stdio: "inherit" });
    if (cut.error?.code === "ENOENT") throw new Error("ffmpeg is not installed. Install it (brew install ffmpeg) and try again.");
    if (cut.status !== 0) throw new Error("ffmpeg could not trim the recording.");
    const done = encodeClip(trimmed, name, { posterAt: POSTER_SECONDS });
    if (done.code !== 0) throw new Error(done.message);
    console.log(done.message ?? `wrote ${name}.mp4, ${name}.webm and ${name}.jpg to ${CLIP_DIR}`);
  } finally {
    await browser?.close().catch(() => {});
    for (const p of procs) p.kill("SIGTERM");
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const args = parseArgs(process.argv.slice(2), root);
  if (args.error) {
    console.error(args.error);
    process.exit(2);
  }
  record(args).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
