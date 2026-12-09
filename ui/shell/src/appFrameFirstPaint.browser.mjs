// First paint of an app's frame (sdk/js/src/vite.ts `BOOT_SCRIPT`, the shell's `withBoot` address): an app page opened by the
// shell on `?mb={"d":0|1,"t":{token:colour}}` must paint its first frame in that scheme and pack ground, not Classic's or the
// browser's white, even while its own code and stylesheet have not arrived. For a non-Classic pack, light and dark:
//   - the root carries the dark class and the pack's tokens before anything paints;
//   - the first painted frame (a screenshot taken with the page's stylesheet and module held back) is the pack's ground.
// It fails against an SDK whose pages wait for `init`/`pack` before taking the pack's colours (the first frame is then the
// page's own fallback). Needs no host: run by the browser-test runner, pnpm --filter @mini/shell test:browser.
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { BOOT_SCRIPT, BOOT_SCRIPT_FILE } from '../../../sdk/js/src/vite.ts';
import { decodePng, px } from '../../../tools/visual-gate/lib/png.mjs';

const CASES = [
  { pack: 'dial', d: 0, ground: [244, 244, 242], hex: '#f4f4f2' },
  { pack: 'dial', d: 1, ground: [19, 19, 20], hex: '#131314' },
  { pack: 'tint', d: 1, ground: [27, 26, 33], hex: '#1b1a21' },
  { pack: 'night', d: 1, ground: [7, 8, 12], hex: '#07080c' },
];
// What the page paints without the boot script: the browser's white. The page's own stylesheet (held back) would say var(--ground).
const PAGE = `<!doctype html><html><head><script src="./${BOOT_SCRIPT_FILE}"></script><link rel="stylesheet" href="/late.css"></head><body><script type="module" src="/late.js"></script></body></html>`;
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === `/${BOOT_SCRIPT_FILE}`) { res.setHeader('content-type', 'text/javascript'); res.end(BOOT_SCRIPT); return; }
  if (path === '/late.css') { setTimeout(() => { res.setHeader('content-type', 'text/css'); res.end('html,body{background:var(--ground,#fafafb);margin:0;min-height:100vh}'); }, 700); return; }
  if (path === '/late.js') { setTimeout(() => { res.setHeader('content-type', 'text/javascript'); res.end(''); }, 700); return; }
  res.setHeader('content-type', 'text/html'); res.end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const failures = [];
const executablePath = process.env.CHROME_PATH || undefined;
const browser = await chromium.launch({ executablePath, headless: true });
try {
  for (const c of CASES) {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 300 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    const mb = encodeURIComponent(JSON.stringify({ d: c.d, t: { ground: c.hex } }));
    // The first frame, before the held-back stylesheet: the root's background is set by the page's own CSS only once that
    // arrives, so the colour on screen now must come from the script's `--ground` on a root the page's inline default paints.
    await page.route('**/late.css', async (route) => { await new Promise((r) => setTimeout(r, 900)); await route.continue(); });
    await page.goto(`${BASE}/?view=main&instance=a&mb=${mb}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => document.documentElement && document.body, null, { timeout: 5000 });
    const early = await page.evaluate(() => ({ dark: document.documentElement.classList.contains('dark'), ground: document.documentElement.style.getPropertyValue('--ground'), scheme: document.documentElement.style.colorScheme }));
    if (early.dark !== (c.d === 1)) failures.push(`${c.pack} ${c.d ? 'dark' : 'light'}: dark class is ${early.dark} before the first paint`);
    if (early.ground !== c.hex) failures.push(`${c.pack} ${c.d ? 'dark' : 'light'}: --ground is "${early.ground}" before the first paint, expected ${c.hex}`);
    if (early.scheme !== (c.d ? 'dark' : 'light')) failures.push(`${c.pack}: color-scheme is "${early.scheme}" before the first paint`);
    await page.waitForTimeout(1500);
    const settled = decodePng(await page.screenshot());
    const got = px(settled, 200, 150).slice(0, 3);
    if (got.some((v, i) => Math.abs(v - c.ground[i]) > 1)) failures.push(`${c.pack} ${c.d ? 'dark' : 'light'}: settled ground ${got} is not the pack's ${c.ground}`);
    await ctx.close();
  }
} finally { await browser.close(); server.close(); }
if (failures.length) { console.error(`${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
console.log(`ok   app frame first paint: ${CASES.length} cases`);
