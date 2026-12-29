#!/usr/bin/env node
// Looks at apps as somebody with a keyboard, a screen reader or weak eyes meets them (core/app/ease.ts) and lists what is wrong. No model.
//
//   node tools/builder-eval/ease.mjs app.html [more.html …]     your own files
//   node tools/builder-eval/ease.mjs --ready [id,id …]          the ready-made apps Builder ships
//   --fix   also puts right what needs no model (core/app/easeFix.ts), looks again and lists what is left
//   --clear looks at the empty, waiting and failed screens instead (core/app/clear.ts)
//   --concurrency K (default 4)   --tags (where each one is in the file)   --json
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { passRunner } from "./chrome.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BUILDER = join(ROOT, "apps/builder");
const { values: argv, positionals } = parseArgs({ allowPositionals: true, options: { ready: { type: "boolean", default: false }, concurrency: { type: "string", default: "4" }, json: { type: "boolean", default: false }, fix: { type: "boolean", default: false }, clear: { type: "boolean", default: false }, tags: { type: "boolean", default: false } } });
if (!argv.ready && positionals.length === 0) {
  console.error("usage: node tools/builder-eval/ease.mjs <app.html …> | --ready [ids]");
  process.exit(2);
}
const { createServer } = await import(pathToFileURL(join(BUILDER, "node_modules/vite/dist/node/index.js")).href);
const { chromium } = await import(pathToFileURL(join(ROOT, "node_modules/playwright-core/index.mjs")).href);
const { chromePath } = await import(pathToFileURL(join(ROOT, "tools/chrome-path.mjs")).href);
const cacheDir = mkdtempSync(join(tmpdir(), "builder-ease-"));
const vite = await createServer({ root: BUILDER, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, watch: null } });
const smokeMod = await vite.ssrLoadModule("/src/core/app/smoke.ts");
const { byWeight, easeMessage } = await vite.ssrLoadModule("/src/core/app/ease.ts");
const { clearParts } = await vite.ssrLoadModule("/src/core/app/clear.ts");
const { easeByCode, easeScore } = await vite.ssrLoadModule("/src/core/app/easeFix.ts");
const { applyStyle, DEFAULT_STYLE, readStyle } = await vite.ssrLoadModule("/src/core/app/look.ts");
// Builder gives each new app a look of its own; a file written by hand gets the plain one.
const looked = (html) => (readStyle(html) ? html : applyStyle(html, DEFAULT_STYLE));
let apps;
if (argv.ready) {
  const { READY, makeReady } = await vite.ssrLoadModule("/src/core/ready/index.ts");
  const want = positionals.flatMap((p) => p.split(","));
  apps = await Promise.all(READY.filter((r) => want.length === 0 || want.includes(r.id)).map(async (r) => ({ id: r.id, html: (await makeReady(r.id)).html })));
} else apps = positionals.map((file) => ({ id: basename(file) === "app.html" ? basename(dirname(resolve(file))) : basename(file), html: looked(readFileSync(file, "utf8")) }));

const browser = await chromium.launch({ executablePath: chromePath() });
const pass = passRunner(browser, smokeMod);
const out = [];
let next = 0;
await Promise.all(Array.from({ length: Math.max(1, Number(argv.concurrency) || 1) }, async () => {
  while (next < apps.length) {
    const app = apps[next++];
    const started = Date.now();
    const once = (html, seed, mode) => pass(html, seed, AbortSignal.timeout(20_000), mode).catch((e) => ({ errors: [{ message: String(e) }] }));
    const states = async (html) => {
      let bad, screens = 0, pressed = 0;
      const { findings } = await smokeMod.lookClear(clearParts(html), async (seed, mode) => {
        const r = await once(html, seed, mode);
        if (!r.ease) bad ??= r;
        screens = Math.max(screens, r.ease?.screens ?? 0);
        pressed += r.ease?.pressed ?? 0;
        return r;
      });
      return bad ?? { errors: [], ease: { findings, screens, controls: 0, pressed, texts: 0 } };
    };
    const look = argv.clear ? states : (html) => once(html, {}, { kind: "ease" });
    let r = await look(app.html);
    if (argv.fix && r.ease?.findings.length) {
      const quick = easeByCode(app.html, r.ease.findings), now = quick.tried ? await look(quick.html) : r;
      const better = now.ease && easeScore(now.ease.findings) < easeScore(r.ease.findings);
      if (!argv.json) console.log(`${app.id}: ${r.ease.findings.length} found, ${quick.tried} changed by code${better ? "" : ", not kept"}`);
      if (better) r = now;
    }
    out.push({ id: app.id, seconds: (Date.now() - started) / 1000, ease: r.ease ?? null });
    if (argv.json) continue;
    const e = r.ease;
    console.log(`${app.id}: ${e ? `${e.findings.length} found; ${e.screens} screens, ${e.controls} controls, ${e.pressed} pressed, ${e.texts} texts` : `did not finish ${r.errors?.[0]?.message ?? ""}`} (${((Date.now() - started) / 1000).toFixed(1)} s)${(e ? byWeight(e.findings) : []).map((f) => `\n    ${f.kind}: ${easeMessage(f)}${argv.tags ? `\n        ${f.tag} [${f.sel ?? ""} ${f.reach ?? ""}] ${(f.ok ?? []).join(" ")}` : ""}`).join("")}`);
  }
}));
if (argv.json) console.log(JSON.stringify(out, null, 2));
await browser.close();
await vite.close();
rmSync(cacheDir, { recursive: true, force: true });
