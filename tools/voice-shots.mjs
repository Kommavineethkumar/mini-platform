// Voice end to end on the real shell served by the real binary: the top bar at rest, a voice session started from the
// Island, and the session closed again, with a screenshot of each.
//
//   node tools/voice-shots.mjs [path/to/mini]      (default target/debug/mini)
//   env: SHOTS=/tmp/mini-voice-shots  CHROME=/usr/bin/google-chrome  THEME=light|dark
//
// Installs Notes, the Agent, the Island and Voice from the catalogue embedded in the binary (the shell mounts the Island and
// the Voice session only for first-party apps, and only that catalogue is first party), so the binary must be built after the
// apps were packed (`scripts/build.sh`). Headless Chrome on macOS never answers `getUserMedia` for its fake microphone, so the
// shell page gets a WebAudio tone instead; nothing after the capture changes.
//
// What it guards, each of which was broken once:
//   - the session reaches "Listening" (Voice's frame is 1px and gets no animation frames; its state must still be published)
//   - while Voice owns the band, the bar underneath is inert, hidden, and never takes focus or a click
//   - the first-run choice stands in for the empty pane instead of being drawn on top of it
// Fails on a broken check or a console error.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const SHOTS = process.env.SHOTS ?? "/tmp/mini-voice-shots";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const THEME = process.env.THEME ?? "light";
const APPS = ["dev.mini.notes", "dev.mini.agent", "dev.mini.island", "dev.mini.voice"];
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((ok) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });

let failures = 0;
const check = (cond, what, detail) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (cond) return;
  failures++;
  if (detail !== undefined) console.log("     " + JSON.stringify(detail).slice(0, 600));
};

const tmp = mkdtempSync(join(tmpdir(), "mini-voice-shots-"));
const hport = await freePort();
const H = `http://127.0.0.1:${hport}`;
const host = spawn(BIN, ["serve", "--port", String(hport), "--profile", join(tmp, "home"), "--dev"], {
  env: { ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_KEYSTORE: "keyfile" },
  stdio: "ignore",
});

let browser;
try {
  let up = false;
  for (let i = 0; i < 150 && !up; i++) {
    try {
      await fetch(H + "/api/v1/status");
      up = true;
    } catch {
      await sleep(100);
    }
  }
  if (!up) throw new Error(`the host did not answer on ${H} (is ${BIN} built?)`);

  const { token } = await (await fetch(H + "/api/v1/dev/shell-token")).json();
  const api = async (method, path, body) => {
    const r = await fetch(H + path, {
      method,
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text.slice(0, 200);
    }
    return { status: r.status, body: parsed };
  };

  for (const id of APPS) {
    let r = await api("POST", "/api/v1/apps/install", {
      source: { kind: "catalog", from: "local", packageId: id },
      scope: { kind: "user" },
    });
    if (r.body?.status === "review") {
      const rev = r.body.review;
      const grants = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
      r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants });
    }
    const got = await api("GET", `/api/v1/apps/${id}`);
    check(r.body?.status === "installed" && got.body?.firstParty === true, `${id} installs as a first-party app`, r.body);
  }

  browser = await chromium.launch({
    executablePath: CHROME,
    args: [
      "--no-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: THEME,
    permissions: ["microphone"],
  });
  const page = await ctx.newPage();
  // The shell records the microphone for Voice, so only the shell page needs the tone.
  await page.addInitScript(() => {
    if (window !== window.top || !navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const out = audio.createMediaStreamDestination();
      tone.frequency.value = 220;
      gain.gain.value = 0.5;
      tone.connect(gain).connect(out);
      tone.start();
      return out.stream;
    };
  });
  const errors = [];
  page.on("console", (m) => {
    // Chrome logs this for every sandboxed app frame that asks for focus before a click; it is not a fault.
    if (m.type() === "error" && !/focus-without-user-activation/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  const snap = async (name, clip) => {
    await page.screenshot({ path: join(SHOTS, `${name}.png`), clip });
    console.log(`     shot ${name}.png`);
  };
  const BAR = { x: 0, y: 0, width: 1440, height: 96 };
  const frameOf = (re) => page.frames().find((f) => re.test(f.url()));
  /** What the top bar is doing right now, read from the page the way a person and a screen reader meet it. */
  const bar = () =>
    page.evaluate(() => {
      const band = document.querySelector("header.topband");
      const sidebar = band?.querySelector('button[aria-label="Hide sidebar"], button[aria-label="Show sidebar"]');
      const lead = band?.querySelector(".tb-lead");
      const r = sidebar?.getBoundingClientRect();
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      return {
        voice: band?.getAttribute("data-voice") ?? null,
        inert: band?.hasAttribute("inert") ?? null,
        ariaHidden: band?.getAttribute("aria-hidden") ?? null,
        leadVisibility: lead ? getComputedStyle(lead).visibility : null,
        sidebarButton: Boolean(sidebar),
        clickLandsInBar: Boolean(hit?.closest("header.topband")),
        box: document.querySelector(".vi-host")?.getAttribute("data-box") ?? null,
      };
    });

  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector(".vi-host iframe"), null, { timeout: 15000 }).catch(() => {});
  await sleep(1500);

  // --- at rest: the bar is the shell's, and a fresh profile offers the first-run choice in place of the empty pane
  const rest = await bar();
  check(rest.voice === null && rest.inert === false, "at rest the top bar is live", rest);
  check(rest.sidebarButton && rest.clickLandsInBar, "at rest a click on the sidebar button reaches it", rest);
  const firstRun = await page.evaluate(() => ({
    choice: document.querySelectorAll(".first-run").length,
    emptyPanes: document.querySelectorAll(".slot-empty").length,
  }));
  check(firstRun.choice === 1, "a fresh profile offers the first-run choice", firstRun);
  check(firstRun.emptyPanes === 0, "the empty pane steps aside for the first-run choice", firstRun);
  await snap("01-rest-bar", BAR);
  await snap("02-rest-full");

  // --- start a session from the Island, as a person would
  const island = frameOf(/\/apps\/dev\.mini\.island\//);
  check(Boolean(island), "the Island is mounted in the top bar");
  const start = island?.locator('button[aria-label="Start voice"]').first();
  const hasStart = Boolean(start && (await start.count()));
  check(hasStart, "the Island offers a Start voice button");
  if (hasStart) await start.click();

  await page.waitForFunction(() => document.querySelector("header.topband")?.getAttribute("data-voice") === "up", null, { timeout: 8000 }).catch(() => {});
  // The Island shows what Voice publishes; "Listening" only arrives if the session frame's state got out.
  const listening = island
    ? await island.waitForFunction(() => /Listening/.test(document.body.innerText), null, { timeout: 10000 }).then(() => true, () => false)
    : false;
  const islandText = island ? (await island.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 160) : "";
  check(listening, "the session reaches Listening and the Island says so", islandText);
  check(Boolean(frameOf(/\/apps\/dev\.mini\.voice\/.*view=session/)), "the Voice session frame is mounted");
  await sleep(600); // the bar's fade

  const live = await bar();
  check(live.voice === "up", "the top bar knows Voice owns the band", live);
  check(live.inert === true && live.ariaHidden === "true", "the bar under Voice is inert and unread", live);
  check(live.leadVisibility === "hidden", "the bar under Voice is hidden, not ghosting through", live);
  check(!live.clickLandsInBar, "a click where the sidebar button was does not reach it", live);
  await snap("03-voice-up-bar", BAR);
  await snap("04-voice-up-full");

  // Keyboard: nothing in the covered bar may take focus.
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.focus();
  });
  const stopsInBar = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const a = document.activeElement;
      return a?.closest?.("header.topband") ? (a.getAttribute("aria-label") ?? a.tagName) : null;
    });
    if (at) stopsInBar.push(at);
  }
  check(stopsInBar.length === 0, "Tab never lands in the covered bar", stopsInBar);

  // --- close it again
  await island?.locator("body").click({ position: { x: 4, y: 4 } }).catch(() => {});
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("header.topband")?.hasAttribute("data-voice"), null, { timeout: 8000 }).catch(() => {});
  await sleep(600);
  const after = await bar();
  check(after.voice === null && after.inert === false, "Escape ends the session and the bar comes back", after);
  check(after.leadVisibility === "visible" && after.clickLandsInBar, "the sidebar button is back and clickable", after);
  await snap("05-after-escape-bar", BAR);

  check(errors.length === 0, "no console errors", errors.slice(0, 5));
} finally {
  await browser?.close().catch(() => {});
  host.kill();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : `\nall checks passed, screenshots in ${SHOTS}`);
process.exit(failures ? 1 : 0);
