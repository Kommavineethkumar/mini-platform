#!/usr/bin/env node
// Checks the homepage against the repo without a browser:
//   - every catalog app appears with its name, id and current version, and links to its own description
//   - every in-page link has a target, and every local file the page references exists
//   - the hero offers Download and GitHub side by side, and any <video> is muted, inline, sized and has a poster
//   - every demo clip in public/vendor/demo is within its weight budget and ships with a WebM and a poster
//   - nothing the CSP would block: inline styles, inline scripts or on* handlers
//   - the Binary size figure matches the performance record it cites and the budget the build enforces;
//     `--binary <path>` also compares it with a freshly built release binary (see size-claims.mjs)
// `node tools/site-web/scripts/check.mjs` exits 1 and lists the problems when something is off.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkClips, readClips } from "./demo-clip.mjs";
import { checkBinaryClaim } from "./size-claims.mjs";
import { checkStatusClaims } from "./status-claims.mjs";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(site, "public");
const html = readFileSync(join(pub, "index.html"), "utf8");
const catalog = JSON.parse(readFileSync(join(site, "../../packages/catalog.json"), "utf8"));
const problems = [];

const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
for (const { manifest: m } of catalog) {
  const slug = m.id.replace(/^dev\.mini\./, "").replace(/\./g, "-");
  const card = html.match(new RegExp(`<a class="app-card" href="#app-${slug}">[\\s\\S]*?</a>`));
  if (!card) { problems.push(`no card for ${m.id}`); continue; }
  if (!card[0].includes(`v${m.version}<`)) problems.push(`${m.id}: card does not show v${m.version}`);
  if (!ids.has(`app-${slug}`)) problems.push(`${m.id}: no #app-${slug} description`);
  const detail = html.match(new RegExp(`id="app-${slug}">[\\s\\S]*?</article>`));
  if (detail && !(detail[0].includes(`<h4>${m.name.replace(/&/g, "&amp;")}</h4>`) && detail[0].includes(`<code>${m.id}</code> · v${m.version}`))) problems.push(`${m.id}: description has a stale name or version`);
}
const cards = (html.match(/class="app-card"/g) || []).length;
if (cards !== catalog.length) problems.push(`${cards} app cards for ${catalog.length} catalog entries`);

for (const [, frag] of html.matchAll(/href="#([^"]*)"/g)) if (frag && !ids.has(frag)) problems.push(`broken in-page link #${frag}`);
for (const [, ref] of html.matchAll(/(?:src|href)="(\/[^"#]*)(?:#[^"]*)?"/g)) if (!existsSync(join(pub, ref === "/" ? "index.html" : ref))) problems.push(`missing file ${ref}`);
const sprite = readFileSync(join(pub, "vendor/icons.svg"), "utf8");
for (const [, name] of html.matchAll(/icons\.svg#([a-z0-9-]+)"/g)) if (!sprite.includes(`id="${name}"`)) problems.push(`icon ${name} is not in the sprite`);

const heroCtas = html.match(/<div class="cta-row">[\s\S]*?<\/div>/)?.[0] ?? "";
if (!/class="btn primary lg" href="https:\/\/mini-platform-downloads\.web\.app\/"/.test(heroCtas)) problems.push("the hero has no primary Download button");
if (!/class="btn lg" href="https:\/\/github\.com\/[^"]+"/.test(heroCtas)) problems.push("the hero has no GitHub button next to Download");
for (const [tag] of html.matchAll(/<video\b[^>]*>/g)) {
  for (const need of ["muted", "playsinline", "poster=", "width=", "height=", 'preload="metadata"']) if (!tag.includes(need)) problems.push(`hero video is missing ${need}`);
}

if (/\sstyle=/.test(html) || /<style[\s>]/.test(html)) problems.push("inline style (blocked by the CSP)");
if (/<script(?![^>]*\ssrc=)[^>]*>/.test(html)) problems.push("inline script (blocked by the CSP)");
if (/\son[a-z]+=/.test(html)) problems.push("inline event handler (blocked by the CSP)");

const sizeRecord = JSON.parse(readFileSync(join(site, "..", "..", "docs", "performance", "2026-11-17", "size-budget.json"), "utf8"));
const binaryFlag = process.argv.indexOf("--binary");
const measured = binaryFlag === -1 ? null : statSync(process.argv[binaryFlag + 1]).size;
problems.push(...checkBinaryClaim(html, sizeRecord, measured));
problems.push(...checkStatusClaims(html));
problems.push(...checkClips(readClips()));

const external = [...new Set([...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]))];
if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join("\n")); process.exit(1); }
console.log(`ok: ${catalog.length} apps, ${ids.size} ids, no inline style or script\nexternal links to check by hand:\n  ${external.join("\n  ")}`);
