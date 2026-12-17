// Runs from any directory: node ui/shell/src/frame/sidebar/tidy-offer.browser.mjs
// The quiet Tidy offer (TidyOffer.tsx) with the real sidebar and tidy styles and real key presses. The markup is static and
// mirrors what the component renders (a list of one line); it is not the Preact component, which the happy-dom tests (tidyOffer.ui.test.ts) cover.
// Checks: a line whose two buttons keep a 24px hit height and stay inside the sidebar at its narrowest, a message that is
// never cut off (it wraps rather than pushing the buttons out), Tab and Shift+Tab stopping on Tidy then Not now, a visible
// focus ring on both, Enter and Space pressing them, and no animation on the line.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css', 'ui/shell/src/frame/sidebar/tidy.css'].map((p) => readFile(new URL(`../../../../../${p}`, import.meta.url), 'utf8')));
const offer = (words) => `<ul class="tidy-offer" aria-label="Tidy untouched tabs"><li><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style="flex: 0 0 auto;"></svg><span class="words" title="${words}">${words}</span>`
  + '<button type="button" class="tidy-offer-go" aria-label="Tidy: review stacks for the untouched tabs">Tidy</button>'
  + '<button type="button" class="tidy-offer-not" aria-label="Not now, ask again in a week">Not now</button></li></ul>';
const bar = '<div class="sb-loose"><span class="t">12 loose tabs</span><button type="button" class="sb-tidy" aria-label="Tidy: review stacks for the loose tabs">Tidy</button></div>';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  await page.setContent(`<style>${css.join('\n')}</style><div class="shell"><aside class="sidebar" style="width:240px"><nav class="sb-scroll"><button id="before">before</button>`
    + `<div id="tray">${offer('12 tabs untouched for 3 days')}${bar}</div><button id="after">after</button></nav></aside></div>`);
  const name = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || document.activeElement?.tagName);

  // Layout down to the narrowest sidebar: the message is read in full and the buttons are whole, 24px tall and inside the box.
  const box = async () => page.evaluate(() => {
    const o = document.querySelector('.tidy-offer');
    const r = o.getBoundingClientRect();
    const parent = o.parentElement.getBoundingClientRect();
    return {
      height: r.height, inside: r.left >= parent.left && r.right <= parent.right,
      buttons: [...o.querySelectorAll('button')].map((b) => { const x = b.getBoundingClientRect(); return { h: x.height, right: x.right, left: x.left }; }),
      text: (() => { const t = o.querySelector('.words'); return { clipped: t.scrollWidth > t.clientWidth, overflow: getComputedStyle(t).textOverflow }; })(),
      above: o.nextElementSibling.classList.contains('sb-loose') && r.bottom <= o.nextElementSibling.getBoundingClientRect().top + 1,
    };
  });
  for (const width of [274, 240, 200]) {
    await page.evaluate((w) => { document.querySelector('.sidebar').style.width = `${w}px`; }, width);
    const b = await box();
    assert.ok(b.inside, `the line stays inside a ${width}px sidebar`);
    assert.ok(b.above, 'the line sits above the loose tabs bar');
    assert.ok(!b.text.clipped, `the whole message can be read in a ${width}px sidebar, not cut with an ellipsis`);
    for (const x of b.buttons) assert.ok(x.h >= 24, `a button is at least 24px tall (${x.h}px)`);
    assert.ok(b.buttons[1].right <= (await page.evaluate(() => document.querySelector('.tidy-offer').getBoundingClientRect().right)) + 1, 'Not now stays inside the line');
  }
  // A long count wraps onto more lines instead of being cut, and the buttons keep their size.
  await page.evaluate((html) => { document.querySelector('#tray').innerHTML = html; document.querySelector('.sidebar').style.width = '160px'; }, offer('1234 tabs untouched for 3 days, a very long line indeed') + bar);
  const long = await box();
  assert.ok(long.inside && !long.text.clipped, 'a long count wraps and is read in full');
  assert.ok(long.buttons.every((x) => x.h >= 24 && x.right - x.left >= 24), 'the buttons keep their size when the text wraps');

  // Keyboard: Tab stops on Tidy, then Not now; Shift+Tab goes back the same way.
  await page.evaluate((html) => { document.querySelector('#tray').innerHTML = html; document.querySelector('.sidebar').style.width = '240px'; }, offer('12 tabs untouched for 3 days') + bar);
  await page.focus('#before');
  const forward = [];
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); forward.push(await name()); }
  assert.deepEqual(forward, ['Tidy: review stacks for the untouched tabs', 'Not now, ask again in a week', 'Tidy: review stacks for the loose tabs'], 'Tab visits Tidy, Not now, then the loose bar');
  await page.focus('#after');
  const backward = [];
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+Tab'); backward.push(await name()); }
  assert.deepEqual(backward, ['Tidy: review stacks for the loose tabs', 'Not now, ask again in a week', 'Tidy: review stacks for the untouched tabs'], 'Shift+Tab visits the same stops in reverse');

  // The focus ring is drawn on both buttons, and a press by Enter or Space reaches them.
  await page.evaluate(() => { window.pressed = []; for (const b of document.querySelectorAll('.tidy-offer button')) b.addEventListener('click', () => window.pressed.push(b.textContent)); });
  for (const [sel, key] of [['.tidy-offer-go', 'Enter'], ['.tidy-offer-not', 'Space']]) {
    await page.focus('#before');
    await page.keyboard.press('Tab');
    if (sel === '.tidy-offer-not') await page.keyboard.press('Tab');
    const ring = await page.evaluate((s) => getComputedStyle(document.querySelector(s)).boxShadow, sel);
    assert.notEqual(ring, 'none', `${sel} shows a focus ring`);
    await page.keyboard.press(key);
  }
  assert.deepEqual(await page.evaluate(() => window.pressed), ['Tidy', 'Not now'], 'Enter presses Tidy and Space presses Not now');

  // Calm: no animation or transition on the line or its buttons.
  const motion = await page.evaluate(() => [...document.querySelectorAll('.tidy-offer, .tidy-offer *')].map((e) => { const s = getComputedStyle(e); return [s.animationName, s.transitionDuration]; }));
  assert.ok(motion.every(([a, t]) => a === 'none' && /^0s(, 0s)*$/.test(t)), 'the line does not move on appearing');
  console.log('ok   tidy offer: one calm line, whole buttons, Tab order and focus ring');
} finally { await browser.close().catch(() => {}); }
