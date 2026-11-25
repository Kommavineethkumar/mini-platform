import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  for (const dark of [0, 1]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    await page.goto(`${process.env.TEST_BASE_URL}/lab/index.html?edit=1&few=6&pin=1&dark=${dark}`);
    await page.waitForFunction(() => window.__ready === true);
    await page.addStyleTag({ content: readFileSync(new URL('../../../ui/shell/src/frame/widgetView.css', import.meta.url), 'utf8') });
    await page.evaluate((dark) => {
      document.documentElement.dataset.material = 'liquid';
      const sidebar = document.createElement('div'); sidebar.className = `sw wg-themed ${dark ? 'mini' : 'dark'}`;
      sidebar.dataset.wmode = dark ? 'light' : 'dark';
      sidebar.style.setProperty(dark ? '--wgl-fill-solid' : '--wgd-fill-solid', dark ? '#f8f8f8' : '#202020');
      sidebar.style.setProperty(dark ? '--wgl-ink' : '--wgd-ink', dark ? '#111111' : '#eeeeee');
      document.body.appendChild(sidebar);
    }, dark);
    for (const mode of ['reduced', 'contrast', 'system-contrast']) {
      await page.emulateMedia({ contrast: mode === 'system-contrast' ? 'more' : 'no-preference' });
      await page.evaluate((mode) => {
        document.documentElement.dataset.transparency = mode === 'reduced' ? 'reduced' : 'full';
        document.documentElement.dataset.contrast = mode === 'contrast' ? 'more' : 'normal';
      }, mode);
      const surfaces = await page.evaluate(() => {
        const ctx = document.createElement('canvas').getContext('2d');
        return [...document.querySelectorAll('.cat, .wg, .sw')].map((el) => {
          const css = getComputedStyle(el);
          ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = css.backgroundColor; ctx.fillRect(0, 0, 1, 1);
          return { name: el.className, alpha: ctx.getImageData(0, 0, 1, 1).data[3], filter: css.backdropFilter };
        });
      });
      assert.ok(surfaces.some((s) => s.name === 'cat') && surfaces.some((s) => s.name.includes('sw ')));
      for (const s of surfaces) {
        assert.equal(s.alpha, 255, `${s.name} must be opaque in ${mode}, dark=${dark}`);
        assert.equal(s.filter, 'none', `${s.name} must not blur in ${mode}, dark=${dark}`);
      }
      const pinned = await page.evaluate(() => {
        const sidebar = getComputedStyle(document.querySelector('.sw'));
        const cards = [...document.querySelectorAll('.wg[data-wmode]')].map((el) => el.dataset.wmode);
        return { image: sidebar.backgroundImage, ink: sidebar.color, cards };
      });
      assert.match(pinned.image, dark ? /248, 248, 248/ : /32, 32, 32/);
      assert.equal(pinned.ink, dark ? 'rgb(17, 17, 17)' : 'rgb(238, 238, 238)');
      assert.ok(pinned.cards.includes(dark ? 'light' : 'dark'), 'opposite-theme dashboard card is rendered');
    }
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'more';
      document.querySelectorAll('.wg, .sw').forEach((el) => { el.style.forcedColorAdjust = 'none'; });
    });
    await page.emulateMedia({ forcedColors: 'active' });
    const colors = await page.evaluate(() => {
      return [...document.querySelectorAll('.wg, .sw')].map((el) => {
        const probe = document.createElement('div'); probe.style.background = 'Canvas'; probe.style.forcedColorAdjust = 'none'; el.appendChild(probe);
        const colors = [getComputedStyle(el).backgroundColor, getComputedStyle(probe).backgroundColor, el.className]; probe.remove(); return colors;
      });
    });
    assert.ok(colors.length > 1);
    for (const [actual, canvas, name] of colors) assert.equal(actual, canvas, `forced colors must override ${name}`);
    await page.close();
  }
  console.log('Dashboard glass accessibility checks passed');
} finally {
  await browser.close();
}
