#!/usr/bin/env node
// Self-test: every check must catch its planted violation (fixtures/cN-planted.html) and pass the clean twin
// (fixtures/cN-clean.html), so a green gate means something. Checks 9-11 are tested on recorded-data functions.
// Usage: node tools/visual-gate/selftest.mjs [--engine webkit|chromium|both]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchBrowser } from "./lib/launch.mjs";
import { decodePng, diff } from "./lib/png.mjs";
import { contrastViolations, HIDE_INK_CSS, FREEZE_CSS } from "./lib/contrast.mjs";
import { consoleSink, consoleViolations } from "./lib/console.mjs";
import { leakage, schemeStuck } from "./lib/leakage.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INPAGE = fs.readFileSync(path.join(HERE, "checks/inpage.js"), "utf8");
const FX = (n) => pathToFileURL(path.join(HERE, "fixtures", n)).href;
const arg = process.argv.indexOf("--engine"); const which = arg > 0 ? process.argv[arg + 1] : "webkit";
const engines = which === "both" ? ["webkit", "chromium"] : [which];

// planted expectations: [rule, substring of sig or msg]
const EXPECT = {
  1: [["page-hscroll", ""], ["overlay-outside-window", "mini-menu"], ["control-cut", "Half cut"]],
  2: [["text-clipped-x", "A very long"], ["scroll-cut-no-affordance", "nav"], ["scroll-cut-no-affordance", "tablist"], ["content-wider-than-box", "Save as recipe"]],
  3: [["traffic-zone-icon", "svg"], ["traffic-zone-text", "in Dashboard"], ["traffic-zone-control", "X"]],
  4: [["contrast-text", "Grey secondary"], ["contrast-text", "Pale text"], ["contrast-icon", "svg"], ["contrast-text", "accent on dark"]],
  5: [["controls-overlap", "One"], ["text-covered", "Text under"]],
  6: [["row-centres", ""], ["row-gaps", ""], ["row-control-heights", ""], ["stack-left-edges", ""]],
  7: [["hairline-fractional", ""], ["corner-bleed", ""], ["font-fallback", "Fallback serif"], ["ua-select", ""], ["ua-details-marker", "Advanced"], ["focus-ring-clipped", "Ring"], ["focus-ring-missing", "No ring"]],
  8: [["target-under-24", "x"], ["target-under-32", "Small"]],
  12: [["running-animation", ""], ["overlay-mid-fade", "Half faded"]],
};

async function runChecks(page, c) {
  await page.evaluate(INPAGE);
  if (c === 4) {
    const f = await page.addStyleTag({ content: FREEZE_CSS });
    const A = decodePng(await page.screenshot());
    const items = await page.evaluate(() => window.__gate.collectText());
    const h = await page.addStyleTag({ content: HIDE_INK_CSS });
    const B = decodePng(await page.screenshot());
    await h.evaluate((n) => n.remove()); await f.evaluate((n) => n.remove());
    return contrastViolations(items, A, B, 1);
  }
  const res = await page.evaluate((o) => window.__gate.run(o), { checks: [c], dsf: 1, reduced: true });
  if (res.errors.length) throw new Error(res.errors.join("; "));
  let vs = res.violations;
  if (c === 7) {
    // focus: focus each button by Tab and read its ring, as the runner's focus walk does
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => window.__gate.focusState());
      if (!f || f.none) continue;
      if (f.visible && !f.hasRing) vs.push({ check: 7, rule: "focus-ring-missing", sev: "S2", sig: f.sig, msg: "" });
      else if (f.clipped > 1) vs.push({ check: 7, rule: "focus-ring-clipped", sev: "S3", sig: f.sig, msg: "" });
    }
  }
  return vs;
}

let fails = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log(`  ok   ${what}`); } else { fails++; console.log(`  FAIL ${what}`); } };

for (const engine of engines) {
  console.log(`== ${engine}`);
  const browser = await launchBrowser(engine);
  for (const c of Object.keys(EXPECT).map(Number)) {
    for (const kind of ["planted", "clean"]) {
      const ctx = await browser.newContext({ viewport: { width: 600, height: 400 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await page.goto(FX(`c${c}-${kind}.html`)); await page.waitForTimeout(150);
      let vs;
      try { vs = (await runChecks(page, c)).filter((v) => v.check === c); } catch (e) { ok(false, `check ${c} ${kind}: threw ${e.message}`); await ctx.close(); continue; }
      if (kind === "planted") {
        for (const [rule, sub] of EXPECT[c]) ok(vs.some((v) => v.rule === rule && (`${v.sig} ${v.msg}`).includes(sub)), `check ${c} catches ${rule}${sub ? ` (${sub})` : ""}`);
      } else {
        const real = vs.filter((v) => v.sev !== "info");
        ok(real.length === 0, `check ${c} passes the clean fixture${real.length ? ": " + real.map((v) => `${v.rule} ${v.sig}`).join(" | ").slice(0, 300) : ""}`);
      }
      await ctx.close();
    }
  }
  // 10: pixel diff of two captures (same page twice = equal, changed page = different)
  {
    const ctx = await browser.newContext({ viewport: { width: 600, height: 400 } }); const page = await ctx.newPage();
    await page.goto(FX("c4-clean.html")); await page.waitForTimeout(150); const a = decodePng(await page.screenshot());
    await page.reload(); await page.waitForTimeout(150); const b = decodePng(await page.screenshot());
    await page.goto(FX("c4-planted.html")); await page.waitForTimeout(150); const c = decodePng(await page.screenshot());
    ok(diff(a, b).frac < 0.001, "check 10 sees a reload of the same state as equal");
    ok(diff(a, c).frac > 0.02, "check 10 sees a different state as different");
    // 11: console errors, minus the baseline
    const sink = consoleSink(page);
    await page.evaluate(() => { console.error("boom: something failed"); console.error("Export bots as a package failed with 500"); });
    await page.waitForTimeout(100);
    const cv = consoleViolations(sink.take(), [{ re: "Export bots as a package" }]);
    ok(cv.length === 1 && cv[0].msg.includes("boom"), "check 11 reports a console error and ignores the baseline");
    await ctx.close();
  }
  await browser.close();
}
// 9: leakage on recorded data
{
  const classicTokens = { "--ground": "rgb(242, 242, 247)", "--ink": "rgb(29, 29, 31)" };
  const packTokens = { "--ground": "rgb(30, 20, 40)", "--ink": "rgb(240, 230, 250)" };
  const palette = [
    { sig: "leak", prop: "bg", color: "rgb(242, 242, 247)", area: 5000 },
    { sig: "white", prop: "bg", color: "rgb(255, 255, 255)", area: 9000 },
    { sig: "fine", prop: "bg", color: "rgb(30, 20, 40)", area: 9000 },
  ];
  const lv = leakage({ pack: "night", classicTokens, packTokens, palette });
  ok(lv.some((v) => v.sig === "leak" && v.rule === "classic-colour-in-pack"), "check 9 flags a Classic colour inside a pack");
  ok(lv.some((v) => v.sig === "white" && v.rule === "pure-panel-in-tinted-pack"), "check 9 flags a pure white panel in a tinted pack");
  ok(!lv.some((v) => v.sig === "fine"), "check 9 passes the pack's own colour");
  const sv = schemeStuck({ pack: "night", lightTokens: { "--ground": "rgb(250,250,250)" }, darkTokens: { "--ground": "rgb(20,20,20)" },
    lightPalette: [{ sig: "stuck", prop: "bg", color: "rgb(200, 10, 10)", area: 5000 }, { sig: "ok", prop: "bg", color: "rgb(250, 250, 250)", area: 5000 }],
    darkPalette: [{ sig: "stuck", prop: "bg", color: "rgb(200, 10, 10)", area: 5000 }, { sig: "ok", prop: "bg", color: "rgb(20, 20, 20)", area: 5000 }] });
  ok(sv.length === 1 && sv[0].sig === "stuck", "check 9 flags an element that ignores the scheme switch");
}
console.log(`selftest: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
