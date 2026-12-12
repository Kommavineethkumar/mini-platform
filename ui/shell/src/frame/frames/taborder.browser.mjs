// Walks the chrome in the frames lab (lab/frames) with real Tab presses, in the classic shell and every theme pack at 1280 and
// 390 wide with the restored-session strip shown, and fails when focus lands on something a person cannot see:
//   nothing drawn      - the focused element has no box, is visibility: hidden, or it or an ancestor has no opacity.
//   inert              - it sits inside [inert] or [aria-hidden="true"].
//   cut off            - under half of its box is inside the window and the boxes that clip it (overflow other than visible).
//   covered            - something that is neither it, inside it nor around it is drawn over the middle of what shows.
// An app's frame is a stop like any other but is not judged: the lab has no host, so it shows an error panel over each frame.
// Each stop is read 150 ms after the key, so a strip that scrolls its focused item into view has done so.
//
// ALLOW lists what is known and not yet fixed, each with its reason; an entry that matched nothing prints a NOTE.
// TAB_PACKS=<id,id> walks only those ("classic" is the shell with no pack); package.json runs the walk as shards,
// taborder.<shard>.browser.mjs, because the runner gives a file 90 s. The first shard also plants a hidden button and a covered
// one in the classic shell and fails when the walk does not report them.
import { chromium } from 'playwright-core';

const STARTED = Date.now();
const BASE = process.env.TEST_BASE_URL;
const PACKS = process.env.TAB_PACKS ? process.env.TAB_PACKS.split(',').map((p) => p.trim()).filter(Boolean) : null;
const WIDTHS = [1280, 390];
const HEIGHT = 800;
const MAX_STOPS = 160;

/** @type {{ pack: string, width?: number, problem: string, name: RegExp, why: string }[]} */
const ALLOW = [];

/** Installs `window.__stop()`: what holds focus now and what is wrong with it. */
const install = () => {
  const cls = (e) => (typeof e.className === 'string' ? e.className : e.className?.baseVal || '').trim().split(/\s+/).filter(Boolean);
  window.__stop = () => {
    const e = document.activeElement;
    if (!e || e === document.body || e === document.documentElement) return { body: true };
    const r = e.getBoundingClientRect();
    const name = (e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('placeholder') || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    if (!e.dataset.stop) { window.__stops = (window.__stops || 0) + 1; e.dataset.stop = String(window.__stops); }
    const stop = { key: e.dataset.stop, name, what: `${e.tagName.toLowerCase()}${cls(e).slice(0, 3).map((c) => `.${c}`).join('')}`, at: `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`, frame: e.tagName === 'IFRAME', problems: [] };
    if (stop.frame) return stop;
    let opacity = 1, inert = false;
    let show = { l: Math.max(r.left, 0), t: Math.max(r.top, 0), r: Math.min(r.right, innerWidth), b: Math.min(r.bottom, innerHeight) };
    for (let a = e; a && a.nodeType === 1; a = a.parentElement) {
      const cs = getComputedStyle(a);
      opacity *= parseFloat(cs.opacity);
      if (a.hasAttribute('inert') || a.getAttribute('aria-hidden') === 'true') inert = true;
      if (a !== e && /hidden|clip|auto|scroll/.test(cs.overflowX + cs.overflowY)) { const q = a.getBoundingClientRect(); show = { l: Math.max(show.l, q.left), t: Math.max(show.t, q.top), r: Math.min(show.r, q.right), b: Math.min(show.b, q.bottom) }; }
    }
    const area = r.width * r.height, shown = Math.max(0, show.r - show.l) * Math.max(0, show.b - show.t);
    if (area < 1 || getComputedStyle(e).visibility === 'hidden' || opacity < 0.05) stop.problems.push('nothing drawn');
    else if (shown / area < 0.5) stop.problems.push('cut off');
    else {
      const top = document.elementFromPoint((show.l + show.r) / 2, (show.t + show.b) / 2);
      if (top && !(top === e || e.contains(top) || top.contains(e))) stop.problems.push('covered');
    }
    if (inert) stop.problems.push('inert');
    return stop;
  };
};

const failures = [];
const used = new Set();
const allowed = (pack, width, problem, name) => {
  const i = ALLOW.findIndex((a) => a.pack === pack && (!a.width || a.width === width) && a.problem === problem && a.name.test(name));
  if (i >= 0) used.add(i);
  return i >= 0;
};

const labUrl = (pack) => `${BASE}/lab/frames/index.html?${pack === 'classic' ? '' : `pack=${pack}&`}resume=1`;

/** Presses Tab until focus comes back to a stop it has been on (or the browser's own chrome twice) and returns the stops. */
async function walk(page) {
  await page.evaluate(install);
  const stops = [], seen = new Map();
  for (let i = 0; i < MAX_STOPS; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const stop = await page.evaluate(() => window.__stop());
    stops.push(stop);
    if (stop.body) { if (stops.filter((s) => s.body).length > 1) break; continue; }
    const n = (seen.get(stop.key) || 0) + 1;
    seen.set(stop.key, n);
    if (n > (stop.frame ? 2 : 1)) break;
  }
  return stops;
}

/**
 * Shift+Tab from the last stop of a forward walk must visit the same stops back to the first, in reverse: a control that is
 * only there while its row is hovered or focused (a sidebar row's Snooze and Close) is reached by Tab (the row has focus) and
 * was skipped by Shift+Tab (the row did not) when it was display: none. Returns what differs, as strings.
 */
async function reverseDiffers(page, forward) {
  const keys = forward.filter((s) => !s.body && !s.frame).map((s) => s.key);
  if (keys.length < 3) return [];
  const names = new Map(forward.filter((s) => !s.body).map((s) => [s.key, `${s.name} (${s.what})`]));
  await page.evaluate((k) => document.querySelector(`[data-stop="${k}"]`)?.focus(), keys[keys.length - 1]);
  const back = [];
  // Going back may pass stops the forward walk never met (Spine's ruler opens when focus enters its rows from below), so allow for them.
  for (let i = 0; i < keys.length + 60; i++) {
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(100);
    const k = await page.evaluate(() => { const e = document.activeElement; return e?.dataset ? e.dataset.stop || '' : ''; });
    if (k === keys[0]) { back.push(k); break; }
    back.push(k);
  }
  const want = keys.slice(0, -1).reverse();
  const got = back.filter((k) => k && !forward.find((s) => s.key === k && s.frame));
  const out = [];
  for (const k of want) if (!got.includes(k)) out.push(`Shift+Tab skipped "${names.get(k)}"`);
  for (let i = 1; i < got.length; i++) if (want.includes(got[i]) && want.indexOf(got[i]) < want.indexOf(got[i - 1]) && want.includes(got[i - 1])) out.push(`Shift+Tab visited "${names.get(got[i])}" out of order`);
  return out;
}

/** The problems of a walk, as `{ problem, name, what, at }`. A `<body>` stop is the browser's own chrome between the last stop and the first. */
function problemsOf(stops) {
  const out = [];
  for (const s of stops) if (!s.body) for (const problem of s.problems) out.push({ problem, name: s.name, what: s.what, at: s.at });
  return out;
}

async function unit(pack, width) {
  const where = `${pack} ${width}`;
  const started = Date.now();
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
    const page = await (await browser.newContext({ viewport: { width, height: HEIGHT } })).newPage();
    await page.goto(labUrl(pack));
    await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    const stops = await walk(page);
    const real = problemsOf(stops).filter((p) => !allowed(pack, width, p.problem, p.name));
    const count = stops.filter((s) => !s.body).length;
    for (const d of await reverseDiffers(page, stops)) real.push({ problem: d, name: '', what: '', at: '' });
    if (count < 5) real.push({ problem: 'the walk found too few stops', name: String(count), what: '', at: '' });
    if (real.length) {
      for (const p of real) failures.push(`${where}: ${p.problem}: "${p.name}" ${p.what} ${p.at}`);
      console.log(`FAIL ${where} tab order (${real.length} of ${count} stops)`);
    } else console.log(`ok   ${where} tab order (${count} stops, ${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failures.push(`${where}: unit failed: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${where} unit`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** A hidden button and a covered one planted first in the classic shell: the walk must report both, and nothing else new. */
async function selfTest() {
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: HEIGHT } })).newPage();
    await page.goto(labUrl('classic'));
    await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 });
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.innerHTML = '<button style="opacity:0" aria-label="planted unseen">a</button><div style="position:relative;width:80px;height:30px"><button aria-label="planted covered" style="width:80px;height:30px">b</button><div style="position:absolute;inset:0;background:#fff"></div></div><div style="width:40px;height:20px;overflow:hidden"><button aria-label="planted cut off" style="margin-left:36px;width:80px;height:20px">c</button></div>';
      document.querySelector('.shell').prepend(box);
    });
    const found = problemsOf(await walk(page));
    const want = [['planted unseen', 'nothing drawn'], ['planted covered', 'covered'], ['planted cut off', 'cut off']];
    const missed = want.filter(([name, problem]) => !found.some((p) => p.name === name && p.problem === problem));
    for (const [name, problem] of missed) failures.push(`selftest: the ${name} button was not reported as "${problem}"`);
    console.log(`${missed.length ? 'FAIL' : 'ok  '} selftest (${want.length} planted faults)`);
  } catch (e) {
    failures.push(`selftest: unit failed: ${e.message.split('\n')[0]}`);
    console.log('FAIL selftest unit');
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

let packs = [];
{
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(labUrl('classic'));
    await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 });
    packs = ['classic', ...await page.evaluate(() => window.__lab.frames.map((f) => f.pack))];
  } finally { await browser.close().catch(() => {}); }
}
if (PACKS) packs = packs.filter((p) => PACKS.includes(p));
if (process.env.TAB_SELFTEST === '1') await selfTest();
for (const pack of packs) for (const width of WIDTHS) await unit(pack, width);
ALLOW.forEach((a, i) => { if (!used.has(i) && packs.includes(a.pack)) console.log(`NOTE an allowance matched nothing: ${a.pack} ${a.width} "${a.problem}" ${a.name}`); });
console.log(`tab order ${PACKS ? PACKS.join(',') : 'all packs'}: ${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
