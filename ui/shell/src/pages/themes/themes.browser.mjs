// The Themes gallery in a real browser (node tools run it through apps/editor/test/run-browser.mjs).
//   FramePreview: each pack loads in its own iframe at the window's size, scaled down, and writes nothing to storage.
//   The gallery: opened from Settings, tabs in the list's order, arrows and Use, the info block under the row; screenshots go to FRAME_SHOTS.
// Prints `ok ...` / `FAIL ...` per check and `unit <name>: <n> seconds` per unit; the runner kills this file after 90 s.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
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
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? {} : []) });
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

const SHOTS = process.env.FRAME_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The gallery itself, reached the way a person reaches it: Settings, Appearance, Open the gallery. */
async function galleryUnit(width, height) {
  const started = Date.now();
  const { context, page } = await newPage(browser, width, height);
  try {
    // The band lab is the shell's own page frame (settings and the gallery's iframes load from it); the packs come from the themes lab.
    const packs = await (async () => { await openLab(page); return page.evaluate(() => window.__themes.packs); })();
    await page.goto(`${BASE}/lab/band/index.html`);
    await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 });
    await page.evaluate(async () => {
      await (await import('/src/api/client.ts')).bootstrap();
      window.__lab.store.navigate('settings');
    });
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('button', { name: 'Open the gallery' }).click();
    await page.getByRole('tablist', { name: 'Themes' }).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('[data-preview-box][data-offset="0"] iframe')?.contentDocument?.getElementById('mini-pack-preview'), undefined, { timeout: 15000 });
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => ({ name: t.textContent, tabindex: t.tabIndex, selected: t.getAttribute('aria-selected') })));
    // The lab's pack list starts with Mini (no pack), then the ten packs that ship (eleven tabs in all); the gallery lists the same.
    const want = packs.map((p) => p.name);
    const next = packs[1];
    check(`${width}px gallery tabs follow the list`, JSON.stringify(tabs.map((t) => t.name)) === JSON.stringify(want), () => `tabs ${tabs.map((t) => t.name)}, list ${want}`);
    check(`${width}px gallery has one tab stop`, tabs.filter((t) => t.tabindex === 0).length === 1 && tabs[0].selected === 'true', () => JSON.stringify(tabs));
    // The header holds Light/Dark/System, Strength and Done in one row at every window size, with nothing pushed past the edge.
    // Mini's own look has nothing to tint, so the group is not there; with a theme in use it is, and it fits.
    check(`${width}px Strength is not offered for Mini's own look`, await page.evaluate(() => document.querySelector('fieldset[aria-label="Strength"]') === null), () => 'the group is shown with no theme in use');
    await page.evaluate(async () => { (await import('/src/state/themePack.ts')).themePackPref.value = 'night'; });
    await page.waitForSelector('fieldset[aria-label="Strength"]', { timeout: 5000 });
    const header = await page.evaluate(() => {
      const edge = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; };
      const strength = document.querySelector('fieldset[aria-label="Strength"]');
      return { labels: [...strength.querySelectorAll('button')].map((b) => b.textContent), width: window.innerWidth, strength: edge(strength), done: edge([...document.querySelectorAll('.th-top button')].find((b) => b.textContent === 'Done')) };
    });
    check(`${width}px Strength offers Low, Medium and High inside the window`, JSON.stringify(header.labels) === '["Low","Medium","High"]' && header.strength.left >= 0 && header.done.right <= header.width, () => JSON.stringify(header));
    await page.evaluate(async () => { (await import('/src/state/themePack.ts')).themePackPref.value = null; });
    const frameOf = () => page.evaluate(() => {
      const f = document.querySelector('[data-preview-box][data-offset="0"] iframe');
      return { frame: f.contentDocument.documentElement.dataset.frame ?? 'classic', pack: document.querySelector('[data-preview-box][data-offset="0"]').dataset.pack };
    });
    // Arrow keys move the middle window to the next pack.
    await page.locator('[role=tab][aria-selected=true]').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((id) => document.querySelector('[data-preview-box][data-offset="0"]')?.dataset.pack === id, next.id, { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => document.querySelector('[data-preview-box][data-offset="0"] iframe')?.contentDocument?.getElementById('mini-pack-preview'), undefined, { timeout: 15000 });
    const moved = await frameOf();
    check(`${width}px ArrowRight shows the next pack in the middle`, moved.pack === next.id && moved.frame === next.frame, () => JSON.stringify(moved));
    const focused = await page.evaluate(() => `${document.activeElement?.getAttribute('role')}:${document.activeElement?.textContent}`);
    check(`${width}px focus follows the arrow`, focused === `tab:${next.name}`, () => focused);
    // The info block starts where the page says: under the header and the scaled window.
    const geo = await page.evaluate(() => {
      const desk = document.querySelector('.th-desk');
      return { below: parseFloat(desk.style.getPropertyValue('--below')), top: document.querySelector('.th-info').getBoundingClientRect().top - desk.getBoundingClientRect().top };
    });
    check(`${width}px the info block sits under the row`, Math.abs(geo.top - geo.below) <= 2, () => `top ${geo.top}, below ${geo.below}`);
    const cover = await page.evaluate(() => { const r = document.querySelector('.th-desk').getBoundingClientRect(); return [r.left, r.top, r.width, r.height, window.innerWidth, window.innerHeight]; });
    check(`${width}px the desk covers the whole window`, cover[0] === 0 && cover[1] === 0 && cover[2] === cover[4] && cover[3] === cover[5], () => `left, top, width, height, window: ${cover}`);
    // Negative control: a key that is no arrow leaves the middle window alone.
    await page.keyboard.press('x');
    check(`${width}px negative control: a letter moves nothing`, (await frameOf()).pack === next.id, () => 'the middle pack changed');
    // Use puts the pack on the page itself.
    await page.getByRole('button', { name: `Use ${next.name}` }).click();
    await page.waitForFunction((f) => (document.documentElement.dataset.frame ?? 'classic') === f, next.frame, { timeout: 5000 }).catch(() => {});
    const used = await page.evaluate(() => ({ frame: document.documentElement.dataset.frame ?? 'classic', btn: document.querySelector('.th-use').textContent, disabled: document.querySelector('.th-use').disabled }));
    check(`${width}px Use gives the page the pack's frame`, used.frame === next.frame && used.btn === 'In use' && used.disabled, () => JSON.stringify(used));
    // Back to Mini for the shots, so both modes show the same first view.
    await page.locator('[role=tab]').first().click();
    for (const mode of ['light', 'dark']) {
      await page.getByRole('button', { name: mode === 'light' ? 'Light' : 'Dark', exact: true }).click();
      await page.waitForFunction((m) => document.documentElement.classList.contains('dark') === (m === 'dark'), mode, { timeout: 5000 });
      await page.waitForFunction((m) => [...document.querySelectorAll('[data-preview-box] iframe')].every((f) => f.contentDocument?.documentElement.classList.contains('dark') === (m === 'dark')), mode, { timeout: 15000 }).catch(() => {});
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `themes-gallery-${width}-${mode}.png`), animations: 'disabled' });
    }
  } catch (e) {
    fail(`${width}px gallery`, e.message.split('\n')[0]);
  } finally {
    await context.close().catch(() => {});
  }
  console.log(`unit themes gallery ${width}: ${((Date.now() - started) / 1000).toFixed(1)} seconds`);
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
      check(`${width}px the shell ships eleven packs`, packs.length === 11, () => `found ${packs.length}`);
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
      // A strength change is a message too: the same document redraws the pack's surfaces, Medium draws the pack as written again.
      const night = packs.find((p) => p.id === 'night');
      if (night) {
        const rest = await showPack(page, night, 'light', scale);
        if (rest.timedOut) fail(`${width}px strength: night preview draws`, 'its page never drew the pack in 15 s');
        else {
          const strength = await page.evaluate(async () => {
            const frame = document.querySelector('#root iframe');
            frame.contentWindow.__kept = true;
            const css = () => frame.contentDocument.getElementById('mini-pack-preview')?.textContent ?? '';
            const written = css();
            const until = async (want, strengthName) => {
              const start = Date.now();
              while (want(css())) {
                frame.contentWindow.postMessage({ type: 'mini-preview-strength', strength: strengthName }, window.location.origin);
                if (Date.now() - start > 5000) return false;
                await new Promise((r) => setTimeout(r, 25));
              }
              return true;
            };
            const low = await until((c) => c === written, 'low');
            const lowCss = css();
            const back = await until((c) => c !== written, 'medium');
            return { low, back, differs: lowCss !== written, kept: frame.contentWindow.__kept === true };
          });
          check(`${width}px a strength message redraws the same document, and Medium restores the written colours`, strength.low && strength.back && strength.differs && strength.kept, () => JSON.stringify(strength));
        }
      }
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
  for (const [width, height] of SIZES) await galleryUnit(width, height);
} finally {
  await browser.close();
}

if (failures.length) { console.log(`\n${failures.length} problem(s):\n${failures.join('\n')}`); process.exitCode = 1; } else console.log('\nthemes gallery: no FAIL');
