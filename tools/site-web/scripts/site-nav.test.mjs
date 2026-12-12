import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { DEFAULT_SIZES, MENU_BREAKPOINT, parseSize, problems } from "./nav-layout.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Runs site.js against a page whose bar sits `barTop` px below the top (under the release strip) and clicks Menu. */
function openMenu({ narrow, barTop }) {
  const scrolls = [];
  let onMenuClick;
  const classes = new Set();
  const nav = { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) }, addEventListener() {} };
  const menu = { setAttribute() {}, addEventListener: (type, fn) => { if (type === "click") onMenuClick = fn; } };
  const bar = { getBoundingClientRect: () => ({ top: barTop }) };
  const other = { open: false, contains: () => false, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const document = {
    getElementById: (id) => (id === "site-nav" ? nav : other),
    querySelector: (sel) => (sel === ".menu-btn" ? menu : sel === ".top" ? bar : other),
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const window = {
    matchMedia: (q) => ({ matches: q.includes("max-width") ? narrow : false, addEventListener() {} }),
    addEventListener() {},
    scrollBy: (options) => scrolls.push(JSON.parse(JSON.stringify(options))),
  };
  vm.runInNewContext(read("public/site.js"), { window, document, matchMedia: window.matchMedia, location: { hash: "" } });
  onMenuClick();
  return { scrolls, open: classes.has("open"), close: () => { onMenuClick(); return classes.has("open"); } };
}

test("opening the Menu on a narrow screen brings the bar to the top, so the panel ends inside the screen", () => {
  const page = openMenu({ narrow: true, barTop: 92 });
  assert.equal(page.open, true);
  assert.deepEqual(page.scrolls, [{ top: 92, behavior: "instant" }]);
});

test("the bar is already at the top: the page does not move, and closing the Menu does not scroll either", () => {
  const page = openMenu({ narrow: true, barTop: 0 });
  assert.deepEqual(page.scrolls, []);
  assert.equal(page.close(), false);
  assert.deepEqual(page.scrolls, []);
});

test("on a wide screen the page is not scrolled", () => {
  assert.deepEqual(openMenu({ narrow: false, barTop: 92 }).scrolls, []);
});

test("the menu breakpoint the layout check uses is the one site.css and site.js use", () => {
  assert.match(read("public/site.css"), new RegExp(`@media \\(max-width: ${MENU_BREAKPOINT}px\\) \\{\\n  \\.menu-btn \\{ display: inline-flex; \\}`));
  assert.match(read("public/site.js"), new RegExp(`\\(max-width: ${MENU_BREAKPOINT}px\\)`));
});

test("the layout check covers the phone, tablet and desktop widths and a short phone", () => {
  const sizes = DEFAULT_SIZES.map(parseSize);
  for (const width of [390, 768, 1280]) assert.ok(sizes.some((s) => s.width === width), `${width}px`);
  assert.ok(sizes.some((s) => s.width === 390 && s.height < 700));
  assert.deepEqual(parseSize("390x667"), { width: 390, height: 667 });
  assert.deepEqual(parseSize("1280"), { width: 1280, height: 800 });
});

const narrowOk = { viewport: 390, scrollWidth: 390, wide: false, menuBtnShown: true, navShown: true, menuBtn: { left: 280, right: 374, top: 12, bottom: 52 }, nav: { left: 0, right: 390 }, top: { right: 374 }, items: [{ text: "Product", left: 16, right: 374 }] };

test("the layout rules pass a menu that fits and name what is wrong otherwise", () => {
  assert.deepEqual(problems(narrowOk), []);
  assert.deepEqual(problems({ ...narrowOk, scrollWidth: 420 }), ["page scrolls sideways: content 420px in a 390px window"]);
  assert.deepEqual(problems({ ...narrowOk, menuBtnShown: false }), ["no Menu button below the breakpoint"]);
  assert.deepEqual(problems({ ...narrowOk, items: [{ text: "Resources", left: 16, right: 400 }] }), ['"Resources" is cut off at the side']);
  assert.deepEqual(problems({ ...narrowOk, menuBtn: { ...narrowOk.menuBtn, bottom: 40 } }), ["Menu button is 28px tall, under 40px"]);
  const wide = { ...narrowOk, viewport: 1280, scrollWidth: 1280, wide: true, menuBtnShown: false };
  assert.deepEqual(problems(wide), []);
  assert.deepEqual(problems({ ...wide, menuBtnShown: true }), ["Menu button is shown although the links fit in the bar"]);
});
