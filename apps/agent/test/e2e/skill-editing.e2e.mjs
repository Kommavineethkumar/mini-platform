#!/usr/bin/env node
// Skill editing against a real Mini host (on demand; not part of the gate and not run by the package tests).
//   MINI_HOST_BIN=/path/to/headless/mini CHROME=/path/to/chrome node apps/agent/test/e2e/skill-editing.e2e.mjs
// Opens the Agent's Skills sheet, changes a step of the starter skill "summarize-page", saves it, and checks the evidence
// outside the page: the person's own copy in <profile>/skills/summarize-page/SKILL.md, and the host's skill list and reader
// (GET /api/v1/skills, /skills/read) answering with the new text, not the starter's. Then it goes back to Mini's version and
// checks the folder is gone and the starter text is what the host reads again. KEEP=1 keeps the profile for inspection.
// Not covered here: typing /summarize-page in the composer and seeing the expanded prompt (the host reader is the same text).
import { spawn, execFileSync } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const NAME = "summarize-page";
const NEW_STEP = "6. End with the single most useful next step, in one sentence.";

const work = mkdtempSync(join(tmpdir(), "mini-skill-editing-e2e-"));
const profile = join(work, "profile");
const copyFile = join(profile, "skills", NAME, "SKILL.md");
const log = (...a) => console.log("[skill-editing]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`assertion failed: ${m}`);
};
const until = async (what, fn, timeoutMs = 20_000) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};

const port = await new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => r(p));
  });
});
const host = `http://127.0.0.1:${port}`;
let proc, browser, page, frame, shellToken;

async function startHost() {
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" },
    stdio: "ignore",
  });
  await until("host", async () => {
    try {
      return !!(await fetch(`${host}/api/v1/status`));
    } catch {
      return false;
    }
  });
  shellToken = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
}
async function api(path, method = "GET", body) {
  const r = await fetch(`${host}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${shellToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(v)}`);
  return v;
}
const listed = async () => (await api("/skills?context=current")).skills.filter((s) => s.name === NAME);
/** The text the host reads for the name: the person's copy when there is one, else the starter's. */
const bodyOf = async () => {
  const all = await listed();
  const first = all.find((s) => !s.shadowed);
  assert(first, `the host lists ${NAME} (saw ${JSON.stringify(all)})`);
  return { source: first.source, body: (await api(`/skills/read?id=${encodeURIComponent(first.id)}`)).body };
};

async function openAgent() {
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.on("pageerror", (e) => log("PAGEERROR", String(e)));
  await page.goto(host);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 15_000 });
  const agentFrame = () => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes("/apps/dev.mini.agent/")).at(-1);
  if (!agentFrame()) {
    const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Agent", exact: true });
    if (await fav.count()) await fav.click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Agent", exact: true }).first().click();
    }
  }
  frame = await until("Agent frame", agentFrame);
  await frame.locator("#ag-input").waitFor({ timeout: 15_000 });
}
async function openSkillsSheet() {
  await frame.getByRole("button", { name: /^Search/ }).first().click();
  await frame.getByRole("combobox").fill("Browse skills");
  await frame.getByRole("option", { name: /Browse skills/ }).first().click();
  await frame.getByRole("dialog", { name: "Agent skills" }).waitFor({ timeout: 10_000 });
}

try {
  await startHost();
  log("host up on", host);
  // The starter skills come with the Agent app: pack it from this tree and install it with the grants it asks for.
  const pkgs = join(work, "pkgs");
  execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent", "--out", pkgs, "--quiet"], { stdio: "inherit" });
  let r = await api("/apps/install", "POST", { source: { kind: "file", path: join(pkgs, "dev.mini.agent.minipkg") }, scope: { kind: "user" } });
  if (r?.status === "review") {
    const rv = r.review;
    const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : c.id ?? c.capability));
    r = await api("/apps/install/confirm", "POST", { reviewId: rv.id ?? rv.reviewId, grants });
  }
  await openAgent();
  const before = await until(`${NAME} in the host's skill list`, async () => ((await listed()).length ? await bodyOf() : null));
  assert(before.source !== "profile", `the starter skill is what the host reads at first (saw ${before.source})`);
  assert(!existsSync(copyFile), "no copy of the skill in the profile yet");
  await openSkillsSheet();
  const row = frame.getByRole("dialog", { name: "Agent skills" });
  const more = async (what) => { await row.getByRole("button", { name: `More for /${NAME}` }).click(); await frame.getByRole("menuitem", { name: what }).click(); };
  await more("Edit");
  const editor = row.getByRole("group", { name: `Change /${NAME}` });
  await editor.getByText("This is one of Mini's starter skills").waitFor({ timeout: 10_000 });
  const steps = editor.getByLabel("Steps");
  const text = await steps.inputValue();
  assert(/^6\. /m.test(text), "the starter's sixth step is in the editor");
  await steps.fill(text.replace(/^6\. .*$/m, NEW_STEP));
  await editor.getByRole("button", { name: "Save" }).click();
  await until("the copy on disk", () => existsSync(copyFile));
  assert(readFileSync(copyFile, "utf8").includes(NEW_STEP), "the saved SKILL.md has the changed step");
  const edited = await bodyOf();
  assert(edited.source === "profile" && edited.body.includes(NEW_STEP), `the host now reads the person's copy (saw ${edited.source})`);
  assert(edited.body.includes("1. Use the page the person mentioned"), "the other steps are kept");
  log("saved: the copy is on disk and the host reads it");

  // Going back: the folder goes, the starter's text returns, and the starter itself was never touched.
  await more("Reset to original");
  await row.getByRole("button", { name: "Go back to Mini's version" }).click();
  await until("the copy to be gone", () => !existsSync(join(profile, "skills", NAME)));
  const reset = await bodyOf();
  assert(reset.source !== "profile" && !reset.body.includes(NEW_STEP), "the host reads the starter text again");
  assert(reset.body === before.body, "the starter text is what it was before");
  log("PASS");
} catch (e) {
  log("FAIL", e?.stack || e);
  process.exitCode = 1;
  if (page) await page.screenshot({ path: join(work, "failure.png") }).then(() => log("screenshot", join(work, "failure.png"))).catch(() => undefined);
} finally {
  await browser?.close().catch(() => undefined);
  proc?.kill("SIGKILL");
  if (!process.env.KEEP && process.exitCode !== 1) rmSync(work, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
