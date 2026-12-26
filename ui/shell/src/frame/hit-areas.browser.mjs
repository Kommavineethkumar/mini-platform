// Runs from any directory (paths resolve from this file): node ui/shell/src/frame/hit-areas.browser.mjs
// Hit areas the visual gate measured too small, checked by pointing at the page the way a pointer does (elementFromPoint):
//   the Browser band's text chips ("Profile: Personal", the tab count) are drawn 22px tall but must take a press anywhere in a 24px box
//   centred on them, without taking presses from the buttons beside them;
//   the sidebar's "N loose tabs" button fills its row, so it is at least 24px tall in every density;
//   a pane resize grip (11px track) takes a press over 25px, before and after the pointer is on it, even when a theme draws its own
//   handle on the grip's ::after while it is hovered (Tint), and a drag from the strip resizes.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = (await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css', 'ui/shell/src/frame/browserBand.css', 'ui/shell/src/frame/sidebar/thread.css', 'ui/shell/src/frame/frames/frames.css', 'ui/shell/src/styles.css'].map((p) => readFile(new URL(`../../../../${p}`, import.meta.url), 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 300 } });
  const band = `<div class="bb-right" style="position:absolute;left:40px;top:40px">
    <span class="bb-it"><button class="ib bb-btn" aria-label="Back">B</button></span>
    <span class="bb-it"><button class="ib bb-btn chip" aria-label="Profile: Personal">Personal</button></span>
    <span class="bb-it"><button class="ib bb-btn" aria-label="Bookmark">S</button></span></div>`;
  await page.setContent(`<style>${css}</style>${band}`);
  const m = await page.evaluate(() => {
    const chip = document.querySelector('.chip'), r = chip.getBoundingClientRect(), mid = r.top + r.height / 2;
    const who = (x, y) => { const e = document.elementFromPoint(x, y); return e && (e.closest('button')?.getAttribute('aria-label') ?? e.className); };
    const out = { h: r.height, topIn: who(r.left + r.width / 2, mid - 12 + 1), botIn: who(r.left + r.width / 2, mid + 12 - 1), left: who(r.left + 1, mid), right: who(r.right - 1, mid) };
    for (const b of document.querySelectorAll('.bb-btn:not(.chip)')) {
      const q = b.getBoundingClientRect(), qmid = q.top + q.height / 2;
      out[b.getAttribute('aria-label')] = [who(q.left + q.width / 2, qmid), who(q.left + 1, qmid - 8), who(q.right - 1, qmid + 8)];
    }
    return out;
  });
  assert.equal(m.topIn, 'Profile: Personal', `a press 1px inside the top of the chip's 24px box went to ${m.topIn}`);
  assert.equal(m.botIn, 'Profile: Personal', `a press 1px inside the bottom of the chip's 24px box went to ${m.botIn}`);
  assert.equal(m.left, 'Profile: Personal');
  assert.equal(m.right, 'Profile: Personal');
  for (const n of ['Back', 'Bookmark']) assert.deepEqual(m[n], [n, n, n], `the chip's hit strip took a press from ${n}: ${JSON.stringify(m[n])}`);
  console.log(`ok   browser band: the ${Math.round(m.h)}px chip takes presses over a 24px box and leaves its neighbours alone`);

  for (const row of ['28px', '24px', '40px']) {
    await page.setContent(`<style>${css} :root { --row: ${row}; }</style><aside class="sidebar" style="width:240px"><div class="sb-loose"><span class="sb-fstack"></span>
      <button type="button" class="t">1 loose tab</button><button type="button" class="sb-tidy">Tidy</button></div></aside>`);
    const r = await page.evaluate(() => ['.sb-loose .t', '.sb-tidy'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { s, w: b.width, h: b.height }; }));
    for (const b of r) assert.ok(b.h >= 24, `--row ${row}: ${b.s} is ${b.h}px tall, under the 24px hit target`);
  }
  console.log('ok   sidebar: the loose-tabs button and Tidy are at least 24px tall in every row density');

  await page.setViewportSize({ width: 900, height: 400 });
  const grips = (cls) => `<style>${css} .grip:is(:hover,:focus-visible,.on)::after { content: ""; position: absolute; left: 50%; top: 50%; width: 4px; height: 36px; margin: -18px 0 0 -2px; background: #888; }</style>
    <div class="shell"><div class="main" style="position:absolute;inset:0"><div class="panes" style="display:grid;grid-template-columns:1fr 1px 1fr;height:300px"><div class="pane" style="background:#eee"></div>
    <div class="grip ${cls}" role="separator" tabindex="0"><span class="grip-hit" aria-hidden="true"></span></div><div class="pane" style="background:#ddd"></div></div></div></div>`;
  await page.setContent(grips('v'));
  const probe = () => page.evaluate(() => {
    const g = document.querySelector('.grip'), r = g.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2;
    const hits = []; for (let dx = -20; dx <= 20; dx++) { const e = document.elementFromPoint(mx + dx, my); if (e && (e === g || g.contains(e))) hits.push(dx); }
    return { track: r.width, wide: hits.length ? Math.max(...hits) - Math.min(...hits) + 1 : 0, mx, my };
  });
  let m2 = await probe();
  assert.ok(m2.wide >= 24, `grip hit area at rest is ${m2.wide}px, under 24px`);
  await page.mouse.move(m2.mx, m2.my);
  m2 = await probe();
  assert.ok(m2.wide >= 24, `grip hit area while hovered (a theme's own ::after handle showing) is ${m2.wide}px, under 24px`);
  // a real pointer drag that starts in the strip, outside the 11px track, reaches the grip
  await page.mouse.move(m2.mx - 10, m2.my);
  await page.evaluate(() => { window.__d = 0; document.querySelector('.grip').addEventListener('pointerdown', () => { window.__d++; }); });
  await page.mouse.down(); await page.mouse.up();
  assert.equal(await page.evaluate(() => window.__d), 1, 'a press 10px left of the grip centre should reach the grip');
  console.log(`ok   panes: the ${Math.round(m2.track)}px grip takes a ${m2.wide}px press area at rest and while hovered; a press in the strip reaches it`);

  // The sidebar's split map: a pane given a sliver of the weight still draws a cell a finger can hit.
  {
    const pg = await browser.newPage({ viewport: { width: 400, height: 300 } });
    await pg.setContent(`<style>${css}</style><div style="width:216px"><div class="th-map" role="toolbar" style="grid-template-columns:1fr 1fr 12fr"><button class="th-cell"><span class="t">Notes</span></button><button class="th-cell"><span class="t">Files</span></button><button class="th-cell"><span class="t">Browser</span></button></div></div>`);
    const ws = await pg.$$eval('.th-cell', (els) => els.map((e) => e.getBoundingClientRect().width));
    assert.ok(ws.every((w) => w >= 23.99), `a split-map cell is ${Math.min(...ws).toFixed(1)}px wide (< 24)`);
    await pg.close();
    console.log('ok   sidebar: every cell of the split map is at least 24px wide, even with a sliver of the weight');
  }

  // A framed shell's group of panes is rounded while its panes are square: the group clips them, so no square corner pokes out.
  {
    const pg = await browser.newPage({ viewport: { width: 600, height: 300 } });
    await pg.setContent(`<style>${css}</style><div class="shell"><div class="panes" data-cols="2"><section class="pane">A</section><section class="pane">B</section></div></div>`);
    await pg.evaluate(() => document.documentElement.setAttribute('data-frame', 'lamp'));
    const o = await pg.$eval('.panes', (e) => ({ ov: getComputedStyle(e).overflow, r: getComputedStyle(e).borderTopLeftRadius }));
    assert.ok(parseFloat(o.r) > 0, `the group of panes is not rounded (${o.r})`);
    assert.equal(o.ov, 'clip', `a rounded group of panes under a frame does not clip its square panes (overflow ${o.ov})`);
    await pg.close();
    console.log('ok   panes: under a frame the rounded group clips its square panes');
  }

  // Native browser pages intercept presses above the shell, even above its grips. Model that ordering
  // with raised frame hosts and exercise the real resize handlers on both sides of the divider.
  if (process.env.TEST_BASE_URL) {
    const pg = await browser.newPage({ viewport: { width: 1440, height: 800 } });
    await pg.route('**/api/v1/**', route => route.fulfill({ json: { token: 'test', status: { state: 'stopped' } } }));
    await pg.route('**/apps/dev.mini.browser/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Page</p>' }));
    await pg.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
    await pg.waitForFunction(() => !!window.__lab);
    await pg.addStyleTag({ content: '.fl-host { z-index: 999 !important; }' });
    await pg.evaluate(async () => {
      const { bootstrap } = await import('/src/api/client.ts');
      await bootstrap();
      const { store } = window.__lab;
      const appId = 'dev.mini.browser';
      store.apps.value = store.apps.value.map(app => app.id === appId
        ? { ...app, manifest: { ...app.manifest, capabilities: [{ id: 'host.webview' }] } } : app);
      store.layout.value = { mode: 1, items: [{ id: 'a', appId, viewId: 'main', slot: 'pane' }] };
    });
    await pg.waitForSelector('.fl-host:not([data-hidden])');
    await pg.evaluate(() => window.__lab.store.setMode(2));
    await pg.locator('.slot-empty').getByRole('button', { name: 'Browser' }).click();
    assert.deepEqual(await pg.evaluate(() => window.__lab.store.layout.value.items.find(item => item.id !== 'a')?.params), { fresh: true });
    const grip = pg.locator('.grip.v');
    await pg.waitForFunction(() => document.querySelectorAll('.fl-host:not([data-hidden])').length === 2);
    // A let-go grip glides on to its resting place, so each drag starts from where it has come to rest.
    const rested = async () => { let was = await grip.boundingBox(); for (;;) { await pg.waitForTimeout(120); const now = await grip.boundingBox(); if (now.x === was.x) return now; was = now; } };
    for (const side of [-1, 1]) {
      const r = await rested();
      const x = r.x + r.width / 2 + side * 5, y = r.y + r.height / 2;
      await pg.mouse.move(x, y);
      await pg.mouse.down();
      await pg.mouse.move(x - side * 100, y, { steps: 8 });
      await pg.mouse.up();
      const end = await grip.boundingBox();
      assert.ok((r.x - end.x) * side > 80, `native page intercepted the drag at offset ${side * 5}`);
    }
    await pg.close();
    console.log('ok   panes: a browser split resizes from either side with raised pages');
  }
} finally {
  await browser.close();
}
