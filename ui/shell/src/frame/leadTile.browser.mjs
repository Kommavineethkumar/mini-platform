// Runs from any directory (paths resolve from this file): node ui/shell/src/frame/leadTile.browser.mjs (or pnpm test:browser)
// The accent tile on the lead of an entry-point row, computed by a real browser from the real stylesheets (kit tokens.css + leadTile.css):
//   no look, a look with only `tile` set, and a look whose pack-wide reset ran (data-contrast="more", forced colours: every --c-* is `initial`)
//   draw `.lead-tile > .mini-tile` exactly as a bare `.mini-tile`, in light and dark;
//   a look that sets `tile-accent` draws its fill, its foot shadow and an ink that reads on it at 3:1 or better, in light and dark;
//   the wrapper takes no box, and a tile a caller styled inline keeps its inline paint.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = (await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/frame/leadTile.css'].map((p) => readFile(new URL(`../../../../${p}`, import.meta.url), 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });

// What compileLook emits for Mist's tile-accent row ($accent@8 fill, $foot elevation) with accent #2f6bd0 (ui/shell/src/themes/mist/mist.look.test.ts).
const MIST = {
  light: { '--accent': '#2f6bd0', '--c-tilea-c': '#eff3fb', '--c-tilea-sh': 'inset 0px -2px 0px 0px #2f6bd047' },
  dark: { '--accent': '#2f6bd0', '--c-tilea-c': '#1c1f25', '--c-tilea-sh': 'inset 0px -2px 0px 0px #2f6bd047' },
};
const TILE_ONLY = { '--c-tile-c': '#123456', '--c-tile-sh': '0 1px 2px #00000040' };
const RESET = { '--c-tilea-c': 'initial', '--c-tilea-sh': 'initial', '--c-tile-c': 'initial', '--c-tile-sh': 'initial' };

const html = (mode, vars, inline = '') => `<html class="${mode === 'dark' ? 'dark' : ''}" style="${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}"><head><style>${css}</style></head>
<body><div id="row" style="display:flex"><span class="lead-tile"><span class="mini-tile" id="lead" style="width:24px;height:24px;${inline}">G</span></span><span class="mini-tile" id="bare" style="width:24px;height:24px">G</span></div></body></html>`;

const paint = (page, id) => page.$eval(`#${id}`, (e) => {
  const s = getComputedStyle(e);
  const px = (c) => { const k = document.createElement('canvas'); k.width = k.height = 1; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  return { background: s.backgroundColor, shadow: s.boxShadow, color: s.color, radius: s.borderRadius, bg: px(s.backgroundColor), fg: px(s.color) };
});
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

try {
  const page = await browser.newPage({ viewport: { width: 400, height: 100 } });
  for (const mode of ['light', 'dark']) {
    for (const [name, vars] of [['no look', {}], ['a look with only tile set', TILE_ONLY], ['the look reset (contrast more, forced colours)', { ...MIST[mode], ...TILE_ONLY, ...RESET }]]) {
      await page.setContent(html(mode, vars));
      const [lead, bare] = [await paint(page, 'lead'), await paint(page, 'bare')];
      assert.deepEqual(lead, bare, `${mode}, ${name}: the lead tile must compute what a bare .mini-tile computes`);
    }
    console.log(`ok   ${mode}: no look, a tile-only look and a reset look draw the lead tile exactly as a bare .mini-tile`);

    await page.setContent(html(mode, MIST[mode]));
    const [lead, bare] = [await paint(page, 'lead'), await paint(page, 'bare')];
    const want = await (async () => { await page.setContent(html(mode, MIST[mode]).replace('class="mini-tile" id="bare"', 'class="mini-tile" data-tone="accent" id="bare"')); return paint(page, 'bare'); })();
    assert.equal(lead.background, want.background, `${mode}: the lead tile takes the accent tile's fill`);
    assert.equal(lead.shadow, want.shadow, `${mode}: the lead tile takes the accent tile's foot shadow`);
    assert.notEqual(lead.shadow, 'none', `${mode}: the foot shadow is drawn`);
    assert.notEqual(lead.background, bare.background, `${mode}: the accent fill differs from the plain tile's`);
    assert.equal(lead.radius, bare.radius, `${mode}: the radius is the tile's own`);
    const r = ratio(lead.fg, lead.bg);
    assert.ok(r >= 3, `${mode}: glyph ink ${lead.color} on ${lead.background} is ${r.toFixed(2)}:1, under 3:1`);
    console.log(`ok   ${mode}: a tile-accent look draws the accent fill and foot shadow, the glyph reads ${r.toFixed(2)}:1 on it`);
  }

  await page.setContent(html('light', MIST.light, 'background:#abcdef;color:#102030;border-radius:50%'));
  const inline = await paint(page, 'lead');
  assert.equal(inline.background, 'rgb(171, 205, 239)', 'an inline background keeps winning');
  assert.equal(inline.color, 'rgb(16, 32, 48)', 'an inline colour keeps winning');
  assert.equal(inline.radius, '50%', 'an inline radius keeps winning');
  const box = await page.$eval('#row', (e) => { const l = document.querySelector('.lead-tile'); return { display: getComputedStyle(l).display, tileLeft: document.querySelector('#lead').getBoundingClientRect().left, rowLeft: e.getBoundingClientRect().left }; });
  assert.equal(box.display, 'contents', 'the wrapper takes no box');
  assert.equal(box.tileLeft, box.rowLeft, 'the tile sits where it would without the wrapper');
  console.log('ok   inline paint still wins; the wrapper takes no box');
} finally {
  await browser.close();
}
