// Pictures of the preview in a real browser: node apps/articles/lab/shots.mjs preview.html outdir   (CHROME=<path> to name one)
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromePath } from "../../../tools/chrome-path.mjs";
const { chromium } = createRequire(join(import.meta.dirname, "../../../package.json"))("playwright-core");
const [file, out] = process.argv.slice(2);
if (!file || !out) { console.error("node apps/articles/lab/shots.mjs preview.html outdir"); process.exit(2); }
const row = (id) => (p) => p.locator(`[data-row="${id}"]`).click();
const look = (name) => async (p) => { await p.getByRole("button", { name: "Layout" }).click(); await p.getByRole("menuitem", { name }).click(); };
const SCENES = {
  new: {}, front: { act: look("Front page") }, cards: { act: look("Cards") }, article: { act: row("post:tidepoolnotes:limpet") }, code: { act: row("post:slowcompiler:second") }, tamil: { act: row("post:mazhai:kudai") }, partial: { act: row("post:harbourledger:ledger-0") },
  saved: { params: { tab: "saved" } }, reading: { params: { page: "bread" } }, sites: { params: { tab: "sites" } }, add: { params: { add: "fernandink.example" } }, first: { scene: "first" }, quiet: { scene: "quiet" },
};
const browser = await chromium.launch({ executablePath: chromePath() });
const trouble = [];
for (const width of [300, 380, 520, 900, 1400]) for (const dark of ["", "1"]) for (const [name, s] of Object.entries(SCENES)) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => trouble.push(`${name} ${width}: ${e.message}`));
  const q = new URLSearchParams({ bar: "0", ...(dark ? { dark } : {}), ...(s.scene ? { scene: s.scene } : {}), ...(s.params ? { params: JSON.stringify(s.params) } : {}) });
  await page.goto(`${pathToFileURL(resolve(file)).href}#${q}`);
  await page.waitForTimeout(900);
  if (s.act) { await s.act(page); await page.waitForTimeout(900); }
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll(".scroll")].some((e) => e.scrollWidth > e.clientWidth))) trouble.push(`${name} ${width}: scrolls sideways`);
  await page.screenshot({ path: join(resolve(out), `${name}-${width}${dark ? "-dark" : ""}.png`) });
  await page.close();
}
await browser.close();
console.log(trouble.length ? trouble.join("\n") : "No errors, and nothing scrolls sideways.");
process.exit(trouble.length ? 1 : 0);
