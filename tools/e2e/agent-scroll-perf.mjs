// Agent thread scroll cost with and without backdrop blur (I08). Run from the repository root with the built shell and packages:
//   MINI_KEYSTORE=keyfile MINI_HOME="$(mktemp -d)" MINI_DEV_UI=$PWD/ui/shell/dist node tools/e2e/agent-scroll-perf.mjs --binary target/debug/mini [--turns 80] [--repeats 5] [--headed] [--out FILE.json]
// It starts the real host on a temporary profile, seeds one long conversation (no model), opens it in the real shell and scrolls
// the thread from end to end with requestAnimationFrame for each variant: "glass" (Reduce transparency forced off, so the header
// and composer blur) and "solid" (data-transparency="reduced", every blur token is none). The Agent look is set to the forest backdrop, the only one that blurs. The variants alternate, so a drifting
// machine does not favour one. It reports frame intervals and long animations, the GPU Chrome picked, and the blur it measured
// on the header and composer, so a "solid" run that still blurs is an error rather than a number.
// This is Chrome for Testing on this computer's GPU, not the macOS WKWebView the app ships in: it shows what blur costs in
// Blink's compositor, and an owner can run it headed on a real Mac, but the WKWebView figure needs a run of the app itself.
import assert from "node:assert/strict";
import { realpathSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { startRealHost } from "./lib.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const TURNS = Number(arg("--turns", 80)), REPEATS = Number(arg("--repeats", 5)), HEADED = process.argv.includes("--headed");
const OUT = arg("--out", "");
// --compare blur (default, I08): glass vs solid. --compare mask (I16): the thread's top-edge fade mask on vs forced off, blur left as shipped.
const COMPARE = arg("--compare", "blur");
assert.ok(["blur", "mask"].includes(COMPARE), "--compare is blur or mask");
const binary = arg("--binary", process.env.MINI_E2E_BINARY);
assert.ok(binary, "Pass --binary target/debug/mini");
const agent = "dev.mini.agent";
const conversationId = "i08-scroll-perf-chat";

const host = await startRealHost(realpathSync(binary));
let browser;
const post = async (endpoint, body, token = host.shellToken) => {
  const res = await fetch(host.url + endpoint, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  assert.ok(res.ok, `${endpoint} ${res.status}: ${JSON.stringify(data)}`);
  return data;
};
const answer = (n) => [`Turn ${n}: the thread keeps long answers readable.`, "", "- one point about the change", "- a second point with `inline code` in it", "", "```ts", "export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);", "```", "", "A closing paragraph that wraps over a couple of lines so every message has real height to scroll past."].join("\n");

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const summarise = (runs) => {
  const frames = runs.flatMap((r) => r.frames);
  const long = runs.reduce((n, r) => n + r.long, 0);
  return { runs: runs.length, frames: frames.length, medianMs: +pct(frames, 0.5).toFixed(2), p95Ms: +pct(frames, 0.95).toFixed(2), p99Ms: +pct(frames, 0.99).toFixed(2),
    over20ms: frames.filter((f) => f > 20).length, over33ms: frames.filter((f) => f > 33.4).length, longAnimationFrames: long };
};

try {
  await host.install(agent);
  const { token } = await post(`/api/v1/apps/${agent}/token`, {});
  const at = Date.now() - TURNS * 60000;
  const items = [];
  for (let n = 0; n < TURNS; n++) {
    const t = at + n * 60000, runId = `i08-run-${n}`;
    items.push({ kind: "user", id: `i08-prompt-${n}`, at: t, text: `Question ${n}: how does this part work?` }, { kind: "run", id: `i08-turn-${n}`, at: t + 1, runId });
    await post("/api/v1/cap/storage.kv/set", { key: `run:${runId}`, value: { id: runId, conversationId, title: `Question ${n}`, prompt: `Question ${n}`, status: "done", startedAt: t + 1, endedAt: t + 2000,
      mode: "ask", origin: "ui", research: false, maxSteps: 4, steps: [], segments: [{ type: "text", text: answer(n) }], grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 } } }, token);
  }
  await post("/api/v1/cap/storage.kv/set", { key: `conv:${conversationId}`, value: { id: conversationId, title: "Scroll cost", createdAt: at, updatedAt: Date.now(), history: [], items } }, token);

  browser = await chromium.launch({ executablePath: chromePath(), headless: !HEADED, args: ["--no-sandbox", "--no-proxy-server", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  // The blurred header and composer belong to the forest backdrop (`.ag-art-thread`); the default look is plain and blurs nothing.
  const saved = await fetch(`${host.url}/api/v1/apps/${agent}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ lookBackdrop: "forest" }) });
  assert.ok(saved.ok, `settings ${saved.status}`);
  await page.goto(host.url);
  await page.locator("aside.sidebar").waitFor();
  await post("/api/v1/views/open", { appId: agent, viewId: "main", slot: "full-page", params: { conversationId } });
  const handle = await page.locator(`.fl-host:not([data-hidden]) iframe[data-item][src*="/apps/${agent}/"][src*="?view=main&"]`).elementHandle();
  const app = await handle.contentFrame();
  await app.locator(".ag-scroll").getByText(`Question ${TURNS - 1}: how does this part work?`, { exact: true }).waitFor();

  const gpu = await page.evaluate(() => { const gl = document.createElement("canvas").getContext("webgl"); const x = gl?.getExtension("WEBGL_debug_renderer_info"); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : "unavailable"; });
  const setTransparency = (value) => app.evaluate((v) => document.documentElement.setAttribute("data-transparency", v), value);
  const blurOf = (selector) => app.evaluate((s) => { const el = document.querySelector(s); return el ? getComputedStyle(el).backdropFilter : "missing"; }, selector);

  const scrollOnce = () => app.evaluate(() => new Promise((done) => {
    const el = document.querySelector(".ag-scroll");
    const frames = []; let long = 0, last = performance.now(), dir = 1;
    const po = new PerformanceObserver((l) => { long += l.getEntries().length; });
    try { po.observe({ type: "long-animation-frame", buffered: false }); } catch { /* not offered: long stays 0 */ }
    el.scrollTop = 0;
    const end = last + 4000;
    const step = (now) => {
      frames.push(now - last); last = now;
      el.scrollTop += dir * 40;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) dir = -1; else if (el.scrollTop <= 0) dir = 1;
      if (now < end) requestAnimationFrame(step); else { po.disconnect(); done({ frames: frames.slice(5), long, scrolled: el.scrollHeight - el.clientHeight }); }
    };
    requestAnimationFrame(step);
  }));

  const maskOf = () => app.evaluate(() => { const el = document.querySelector(".ag-scroll"); return { more: el.dataset.more ?? "", mask: getComputedStyle(el).maskImage }; });
  const setMask = (on) => app.evaluate((v) => {
    let tag = document.getElementById("i16-mask-off");
    if (!tag) { tag = document.createElement("style"); tag.id = "i16-mask-off"; document.head.append(tag); }
    tag.textContent = v ? "" : ".ag-scroll { -webkit-mask-image: none !important; mask-image: none !important; }";
  }, on);
  const compare = COMPARE === "mask"
    ? { names: ["masked", "bare"], apply: (name) => setMask(name === "masked") }
    : { names: ["glass", "solid"], apply: (name) => setTransparency(name === "glass" ? "full" : "reduced") };
  const [first, second] = compare.names;
  const runs = { [first]: [], [second]: [] }, blur = {}, mask = {};
  for (let r = 0; r < REPEATS; r++) {
    for (const name of r % 2 ? [second, first] : [first, second]) {
      await compare.apply(name);
      await page.waitForTimeout(400);
      blur[name] = { header: await blurOf(".ag-head"), composer: await blurOf(".composer:not(.hero)") };
      // A hidden frame can stop receiving animation callbacks altogether.
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Scroll stalled in ${name} run ${r + 1}`)), 15000);
      });
      const run = await Promise.race([scrollOnce(), timeout]).finally(() => clearTimeout(timer));
      // The thread is mid-scroll on the last frame, so the fade is in force whenever content is hidden above.
      if (COMPARE === "mask") mask[name] = await maskOf();
      runs[name].push(run);
    }
  }
  assert.ok(runs[first][0].scrolled > 2000, `the thread must be long enough to scroll (scrolled ${runs[first][0].scrolled}px)`);
  if (COMPARE === "blur") {
    assert.notEqual(blur.glass.header, "none", "glass variant: the header must blur");
    assert.equal(blur.solid.header, "none", "solid variant: the header must not blur");
    assert.equal(blur.solid.composer, "none", "solid variant: the composer must not blur");
  } else {
    assert.match(mask.masked.more, /above|both/, "masked variant: the thread must have content hidden above");
    assert.notEqual(mask.masked.mask, "none", "masked variant: the fade mask must be in force");
    assert.equal(mask.bare.mask, "none", "bare variant: the mask must be off");
  }
  const report = { compare: COMPARE, gpu, headed: HEADED, turns: TURNS, repeats: REPEATS, scrolledPx: runs[first][0].scrolled, blur, ...(COMPARE === "mask" ? { mask } : {}), [first]: summarise(runs[first]), [second]: summarise(runs[second]) };
  console.log(JSON.stringify(report, null, 2));
  if (OUT) writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
} finally {
  try { await browser?.close(); } finally { await host.close(); }
}
