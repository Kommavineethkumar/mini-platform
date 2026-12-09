// Runs from any directory (paths resolve from this file): node ui/shell/src/frame/topband.browser.mjs
// The top band's title and right group, laid out by the real stylesheets:
//   a lone view's long title ends in an ellipsis inside its slot instead of running past it under the centred island;
//   in a phone-width window the band's right group leaves the island room (Edit layout steps aside unless it is on).
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = (await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/styles.css', 'ui/shell/src/frame/voice/voice.css'].map((p) => readFile(new URL(`../../../../${p}`, import.meta.url), 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const long = 'A very long note title that keeps going and going well past any sensible width of a top bar';
const band = (title, editOn = false) => `<div class="shell"><header class="topband"><div class="tb-lead"><button class="ib" aria-label="Hide sidebar">S</button>
  <div class="tb-title solo"><div class="phead tb-crumb"><span class="ico">I</span><span class="app">Notes</span><span class="sep">/</span><span class="ttl">${title}</span><span class="sub">0 notes</span></div></div></div>
  <div class="tb-center nodrag idle"><div class="island-slot" style="width:142px;height:30px"></div></div>
  <span class="window-drag-space"></span>
  <div class="tb-right"><button class="ib" aria-label="Inbox">I</button><button class="ib tb-edit" aria-label="Edit layout" aria-pressed="${editOn}">E</button><button class="ib" aria-label="Open agent panel">A</button></div></header></div>`;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 300 } });
  await page.setContent(`<style>${css}</style>${band(long)}`);
  const m = await page.evaluate(() => {
    const box = document.querySelector('.tb-title.solo').getBoundingClientRect(), crumb = document.querySelector('.tb-crumb').getBoundingClientRect();
    const ttl = document.querySelector('.ttl'), slot = document.querySelector('.island-slot').getBoundingClientRect();
    return { boxR: box.right, crumbR: crumb.right, truncated: ttl.scrollWidth > ttl.clientWidth, ellipsis: getComputedStyle(ttl).textOverflow, slotL: slot.left };
  });
  assert.ok(m.crumbR <= m.boxR + 0.5, `the lone view's title runs ${Math.round(m.crumbR - m.boxR)}px past its slot`);
  assert.ok(m.truncated && m.ellipsis === 'ellipsis', 'an 90-character title should be cut short with an ellipsis');
  assert.ok(m.crumbR < m.slotL, `the title ends at ${Math.round(m.crumbR)}px, under the island that starts at ${Math.round(m.slotL)}px`);
  console.log('ok   top band: a long lone-view title ends in an ellipsis before the island');

  for (const [width, editOn, shown] of [[390, false, false], [390, true, true], [1440, false, true]]) {
    await page.setViewportSize({ width, height: 300 });
    await page.setContent(`<style>${css}</style>${band('Plan', editOn)}`);
    const shownNow = await page.$eval('.tb-edit', (e) => getComputedStyle(e).display !== 'none');
    assert.equal(shownNow, shown, `${width}px, editing ${editOn}: Edit layout ${shownNow ? 'shown' : 'hidden'}`);
  }
  console.log('ok   top band: Edit layout steps aside in a 390px window unless it is on');

  // The Themes desk covers the shell (Frame.tsx marks it .is-covered): the resting island goes with the chrome it belongs to; a live voice session stays.
  for (const [covered, mode, hidden] of [[true, 'rest', true], [false, 'rest', false], [true, 'listening', false]]) {
    await page.setContent(`<style>${css}</style><div class="shell${covered ? ' is-covered' : ''}"><div class="vi-host" data-box="band" data-mode="${mode}" style="left:100px;top:8px;width:140px;height:30px"><iframe></iframe></div></div>`);
    const vis = await page.$eval('.vi-host', (e) => getComputedStyle(e).visibility);
    assert.equal(vis === 'hidden', hidden, `covered ${covered}, island mode ${mode}: visibility ${vis}`);
  }
  console.log('ok   Themes desk: the resting island is hidden while the desk covers the shell; a live voice session stays');
} finally {
  await browser.close();
}
