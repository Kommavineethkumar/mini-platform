// The Themes gallery in a real browser (node tools run it through apps/editor/test/run-browser.mjs).
//   FramePreview: each pack loads in its own iframe at the window's size, scaled down, and writes nothing to storage.
// Prints `ok ...` / `FAIL ...` per check and `unit <name>: <n> seconds` per unit; the runner kills this file after 90 s.
import { chromium } from 'playwright-core';

const BASE = process.env.TEST_BASE_URL;
/** The windows the gallery is checked at: a laptop and a phone, as [width, height]. */
const SIZES = [[1280, 800], [390, 844]];
/** The scale the gallery gives a window: it leaves 318px for the header and the info block and 200px beside. */
const scaleFor = (w, h) => Math.max(0.3, Math.min(0.64, (h - 318) / h, (w - 200) / w));
const failures = [];
const ok = (name) => console.log(`ok   ${name}`);
const fail = (name, why) => { failures.push(`${name}: ${why}`); console.log(`FAIL ${name}: ${why}`); };
const check = (name, cond, why) => (cond ? ok(name) : fail(name, why()));

async function newPage(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${page.url()} threw: ${e.message}`));
  await page.routeWebSocket('**/*', (ws) => ws.close());
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== BASE) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
    // The gallery asks for `<its own path>?preview=<id>`; the lab's path is not the shell's, so the shell answers for it.
    if (url.pathname.startsWith('/lab/') && url.searchParams.has('preview')) {
      return route.fulfill({ response: await route.fetch({ url: `${BASE}/${url.search}` }) });
    }
    return route.continue();
  });
  return { context, page };
}

/** Open the lab page, which has the shell's styles and Preact; the gallery's parts are mounted by hand. */
async function openLab(page) {
  await page.goto(`${BASE}/lab/themes/index.html`);
  await page.waitForFunction(() => window.__themes, undefined, { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
}

const storage = (page) => page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));

/** Mount `FramePreview` for one pack in the middle, wait for its page to draw the pack, and report what a person would see. */
async function showPack(page, pack, mode, scale) {
  return page.evaluate(async ({ pack, mode, scale }) => {
    window.__themes.mount(null);
    window.__themes.mount({ packId: pack.id, mode, scale, offset: 0, title: pack.name });
    const host = document.getElementById('root');
    const frame = host.querySelector('iframe');
    const start = Date.now();
    while (!frame.contentDocument?.getElementById('mini-pack-preview')) {
      if (Date.now() - start > 15000) return { timedOut: true };
      await new Promise((r) => setTimeout(r, 50));
    }
    const box = host.querySelector('[data-preview-box]').getBoundingClientRect();
    const root = frame.contentDocument.documentElement;
    return { box: { w: box.width, h: box.height }, frame: root.dataset.frame ?? 'classic', dark: root.classList.contains('dark'), innerWidth: frame.contentWindow.innerWidth, label: frame.title };
  }, { pack, mode, scale });
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  for (const [width, height] of SIZES) {
    const started = Date.now();
    const { context, page } = await newPage(browser, width, height);
    try {
      await openLab(page);
      const scale = scaleFor(width, height);
      const packs = await page.evaluate(() => window.__themes.packs);
      check(`${width}px the shell ships ten packs`, packs.length === 10, () => `found ${packs.length}`);
      const before = await storage(page);
      for (const pack of packs) {
        const r = await showPack(page, pack, 'light', scale);
        if (r.timedOut) { fail(`${width}px ${pack.id} preview draws`, 'its page never drew the pack in 15 s'); continue; }
        check(`${width}px ${pack.id} box is the window scaled`, Math.abs(r.box.w - width * scale) <= 1 && Math.abs(r.box.h - height * scale) <= 1, () => `box ${r.box.w}x${r.box.h}, want ${width * scale}x${height * scale}`);
        check(`${width}px ${pack.id} shows its own frame`, r.frame === pack.frame, () => `data-frame is ${r.frame}, the pack's frame is ${pack.frame}`);
        check(`${width}px ${pack.id} is laid out at window size`, r.innerWidth === width, () => `the page inside is ${r.innerWidth}px wide`);
        check(`${width}px ${pack.id} iframe is named`, r.label === pack.name, () => `title is "${r.label}"`);
      }
      // A mode change is a message: the same document goes dark, it does not reload.
      const swap = await page.evaluate(async () => {
        const frame = document.querySelector('#root iframe');
        frame.contentWindow.__kept = true;
        const start = Date.now();
        // The page's own load handler tells it the mode the parent holds (light); a dark message sent before that is overtaken, so send it until it holds.
        while (!frame.contentDocument.documentElement.classList.contains('dark')) {
          frame.contentWindow.postMessage({ type: 'mini-preview-mode', mode: 'dark' }, window.location.origin);
          if (Date.now() - start > 5000) return { dark: false };
          await new Promise((r) => setTimeout(r, 25));
        }
        return { dark: true, kept: frame.contentWindow.__kept === true };
      });
      check(`${width}px a mode message darkens the same document`, swap.dark && swap.kept, () => JSON.stringify(swap));
      // Take the preview away: no listener or frame is left behind.
      const gone = await page.evaluate(() => {
        window.__themes.mount(null);
        return document.querySelectorAll('iframe').length;
      });
      check(`${width}px unmounting leaves no iframe`, gone === 0, () => `${gone} left`);
      const after = await storage(page);
      check(`${width}px the previews wrote nothing to storage`, after === before, () => `before ${before}, after ${after}`);
      // Negative control: the comparison above does see a write.
      await page.evaluate(() => localStorage.setItem('themes-browser-control', '1'));
      check(`${width}px negative control: a write shows up`, (await storage(page)) !== before, () => 'a stored key went unseen');
    } catch (e) {
      fail(`${width}px visit`, e.message.split('\n')[0]);
    } finally {
      await context.close().catch(() => {});
    }
    console.log(`unit themes ${width}: ${((Date.now() - started) / 1000).toFixed(1)} seconds`);
  }
} finally {
  await browser.close();
}
if (failures.length) { console.log(`\n${failures.length} problem(s):\n${failures.join('\n')}`); process.exitCode = 1; } else console.log('\nthemes gallery: no FAIL');
