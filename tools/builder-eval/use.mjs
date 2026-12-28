#!/usr/bin/env node
// Uses apps the way a person does (core/app/flows.ts: add, reopen, change, search, remove, undo) and says what came of it. No model.
//
//   node tools/builder-eval/use.mjs app.html [more.html …]     your own files
//   node tools/builder-eval/use.mjs --ready [id,id …]          the ready-made apps Builder ships
//   --concurrency K (default 4)   --json
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { smokeRunner } from "./chrome.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BUILDER = join(ROOT, "apps/builder");
const { values: argv, positionals } = parseArgs({ allowPositionals: true, options: { ready: { type: "boolean", default: false }, concurrency: { type: "string", default: "4" }, json: { type: "boolean", default: false } } });
if (!argv.ready && positionals.length === 0) {
  console.error("usage: node tools/builder-eval/use.mjs <app.html …> | --ready [ids]");
  process.exit(2);
}
const { createServer } = await import(pathToFileURL(join(BUILDER, "node_modules/vite/dist/node/index.js")).href);
const { chromium } = await import(pathToFileURL(join(ROOT, "node_modules/playwright-core/index.mjs")).href);
const { chromePath } = await import(pathToFileURL(join(ROOT, "tools/chrome-path.mjs")).href);
const cacheDir = mkdtempSync(join(tmpdir(), "builder-use-"));
const vite = await createServer({ root: BUILDER, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, watch: null } });
const smokeMod = await vite.ssrLoadModule("/src/core/app/smoke.ts");
const { readTests } = await vite.ssrLoadModule("/src/core/app/jobTests.ts");
const { everydayLine } = await vite.ssrLoadModule("/src/core/app/flows.ts");
let apps;
if (argv.ready) {
  const { READY, makeReady } = await vite.ssrLoadModule("/src/core/ready/index.ts");
  const want = positionals.flatMap((p) => p.split(","));
  apps = await Promise.all(READY.filter((r) => want.length === 0 || want.includes(r.id)).map(async (r) => ({ id: r.id, html: (await makeReady(r.id)).html })));
} else apps = positionals.map((file) => ({ id: basename(file) === "app.html" ? basename(dirname(resolve(file))) : basename(file), html: readFileSync(file, "utf8") }));

const browser = await chromium.launch({ executablePath: chromePath() });
const smoke = smokeRunner(browser, smokeMod, readTests);
const out = [];
let next = 0;
await Promise.all(Array.from({ length: Math.max(1, Number(argv.concurrency) || 1) }, async () => {
  while (next < apps.length) {
    const app = apps[next++];
    const started = Date.now();
    const r = await smoke(app.html, new AbortController().signal);
    const errors = r.problems.filter((p) => p.severity !== "warn").map((p) => p.message);
    out.push({ id: app.id, seconds: (Date.now() - started) / 1000, errors, everyday: r.everyday ?? null, tests: r.tests ?? [] });
    if (argv.json) continue;
    const parts = (r.everyday?.findings ?? []).map((f) => `${f.step}=${f.state}${f.note && f.state !== "works" ? ` (${f.note})` : ""}`);
    console.log(`${app.id}: ${r.everyday ? everydayLine(r.everyday) : "did not finish"}\n    ${parts.join("; ")}${r.everyday?.idle.length ? `\n    changed nothing: ${r.everyday.idle.join(", ")}` : ""}${r.tests?.length ? `\n    its own tests: ${r.tests.map((t) => `${t.job}=${t.state}${t.state === "broken" ? ` (step ${t.at + 1}${t.missing ? ", not found" : ""})` : ""}`).join("; ")}` : ""}${errors.length ? `\n    errors: ${errors.join(" | ")}` : ""}`);
  }
}));
if (argv.json) console.log(JSON.stringify(out, null, 2));
await browser.close();
await vite.close();
rmSync(cacheDir, { recursive: true, force: true });
