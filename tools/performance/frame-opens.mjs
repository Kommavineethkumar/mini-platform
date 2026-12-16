// MINI_E2E_BINARY="$PWD/target/release/mini" PACKAGES="$PWD/packages" node tools/performance/frame-opens.mjs
// How long app frames take to open in the real shell, read from its own `mini:frame-open` records (ui/shell/src/state/
// frameTiming.ts, `?perf=1`). Each run starts a fresh host and profile and a fresh browser context, so nothing is restored
// and the first open of each app has an empty HTTP cache ("cold"). A second instance of the same app is then opened in that
// context, with its files already cached ("warm"). The shell keeps some apps' frames warm in the background before they are
// asked for; a first open of one of those is counted as "kept warm", not "cold".
// Opens go through `views/open`, which the shell handles with the same `openView` a click uses, so the "ask" times count
// from the moment the shell is asked, not from a mouse press. Prints medians and p95 per kind and writes every row to OUT.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { startRealHost } from "../e2e/lib.mjs";
import { CHROME } from "./browser-frame-lib.mjs";

const APPS = (process.env.APPS ?? "dev.mini.notes,dev.mini.editor,dev.mini.files,dev.mini.reader,dev.mini.dashboard").split(",");
const RUNS = Number(process.env.RUNS ?? 5);
const OUT = process.env.OUT ?? join(tmpdir(), "mini-frame-opens.json");
const BINARY = resolve(process.env.MINI_E2E_BINARY ?? "target/release/mini");
const FIELDS = ["askToShownMs", "loadMs", "readyMs", "askToReadyMs"];
// p95 budgets in milliseconds, about three times the 2026-12-16 baseline on an Apple-silicon Mac (kept warm 36/70 ask to
// shown/ready, warm 29/39; docs/PERFORMANCE-2026-11-17.md). A truly cold first open has no baseline yet, because every dock
// app is kept warm, so its budget is a ceiling, not a target. BUDGET_SCALE stretches them all on a slower machine.
const SCALE = Number(process.env.BUDGET_SCALE ?? 1);
const BUDGETS = { cold: { askToShownMs: 500, askToReadyMs: 1000 }, "kept warm": { askToShownMs: 100, askToReadyMs: 200 }, warm: { askToShownMs: 100, askToReadyMs: 150 } };

const pick = (xs, q) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null;
};

async function measureRun(browser, run) {
  const host = await startRealHost(BINARY, process.env.PACKAGES);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    for (const app of APPS) await host.install(app);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${host.url}/?perf=1`);
    await page.locator("aside.sidebar").waitFor();
    const report = async () => JSON.parse(await page.evaluate(() => window.__miniFrameOpens())).opens;
    const rows = [];
    for (const kind of ["cold", "warm"]) {
      for (const appId of APPS) {
        const earlier = await report();
        // An app already shown before its first ask (the shell brings up the dashboard by itself) is only brought to the front by
        // a first ask, which is not an open; only its warm second instance is measured.
        if (kind === "cold" && earlier.some((o) => o.app === appId && o.shownToReadyMs !== null)) continue;
        const before = new Set(earlier.map((o) => JSON.stringify(o)));
        const response = await fetch(`${host.url}/api/v1/views/open`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${host.shellToken}` },
          body: JSON.stringify({ appId, viewId: "main", slot: "full-page", newInstance: kind === "warm" }),
        });
        assert.ok(response.ok, `views/open ${appId} returned ${response.status}`);
        // The record of this open: a new or newly filled-in record of this app that saw the ask. A frame the shell had kept
        // warm in the background fills in its own record when shown, so it is found the same way and keeps `prewarmed`.
        const mine = (opens) => opens.find((o) => o.app === appId && o.askToShownMs !== null && !before.has(JSON.stringify(o)));
        await page.waitForFunction(([seen, id]) => JSON.parse(window.__miniFrameOpens()).opens.some((o) => o.app === id && o.askToShownMs !== null && !seen.includes(JSON.stringify(o))), [[...before], appId], { timeout: 30000 }).catch(async (error) => {
          const shot = join(tmpdir(), "mini-frame-opens-error.png");
          await page.screenshot({ path: shot });
          throw new Error(`${kind} open of ${appId} in run ${run} left no record (screenshot ${shot}); page errors: ${JSON.stringify(errors)}`, { cause: error });
        });
        const open = mine(await report());
        rows.push({ run, kind: kind === "cold" && open.prewarmed ? "kept warm" : kind, ...open });
      }
    }
    assert.deepEqual(errors, [], `page errors in run ${run}`);
    return rows;
  } finally {
    await context.close();
    await host.close();
  }
}

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const rows = [];
  for (let run = 0; run < RUNS; run++) rows.push(...(await measureRun(browser, run)));
  assert.deepEqual(rows.filter((r) => !r.ok), [], "every frame reached ready");
  const summary = {};
  for (const kind of ["cold", "kept warm", "warm"]) {
    const of = rows.filter((r) => r.kind === kind);
    summary[kind] = Object.fromEntries(FIELDS.map((f) => [f, { median: pick(of.map((r) => r[f]), 0.5), p95: pick(of.map((r) => r[f]), 0.95), n: of.length }]));
  }
  writeFileSync(OUT, JSON.stringify({ apps: APPS, runs: RUNS, chrome: CHROME, summary, rows }, null, 2));
  console.log(JSON.stringify(summary));
  console.log(`rows: ${OUT}`);
  const over = Object.entries(BUDGETS).flatMap(([kind, limits]) =>
    Object.entries(limits).filter(([f, ms]) => (summary[kind][f].p95 ?? 0) > ms * SCALE).map(([f, ms]) => `${kind} ${f} p95 ${summary[kind][f].p95} > ${ms * SCALE}`));
  assert.deepEqual(over, [], "frame opens within budget");
} finally {
  await browser.close();
}
