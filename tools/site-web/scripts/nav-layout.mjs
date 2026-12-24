#!/usr/bin/env node
// Measures the homepage header and its mobile menu in a real browser at several widths, against the local site server.
//
//   node tools/site-web/scripts/nav-layout.mjs [width[xheight] ...]      (defaults: 390 390x667 641 768 900 901 1280)
//   env: CHROME=<path> (default: see tools/chrome-path.mjs)
//
// At each width it checks what a visitor would hit: the page does not scroll sideways, the header content fits,
// and below the menu breakpoint the Menu button opens a panel that stays inside the screen, shows every link
// and button without being clipped on the right, and can be scrolled to its last control. At and above the breakpoint
// the links sit in the bar and the Menu button is gone. Exits 1 and prints each problem when any check fails.
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../../chrome-path.mjs";
import { homepage } from "./versions.mjs";

/** Where site.css turns the links into the Menu panel: `@media (max-width: 900px)`. */
export const MENU_BREAKPOINT = 900;
export const DEFAULT_SIZES = ["390", "390x667", "641", "768", "900", "901", "1280"];
const HEIGHT = 800;

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };

/** Serves public/ on a free port, no headers: this check is about layout, scripts/serve.mjs covers the CSP. */
function serve() {
  const server = createServer((req, res) => {
    let file = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try { if (statSync(file).isDirectory()) file = join(file, "index.html"); } catch { /* 404 below */ }
    try { res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(file === join(root, "index.html") ? homepage() : readFileSync(file)); } catch { res.writeHead(404).end(); }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Runs in the page: where the header controls are, as plain numbers. */
function measure(breakpoint) {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const menuBtn = document.querySelector(".menu-btn");
  const nav = document.querySelector("#site-nav");
  const links = [...nav.querySelectorAll("a, summary")].filter((el) => el.offsetParent !== null || el.closest(".nav")?.matches(".open"));
  return {
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    menuBtnShown: getComputedStyle(menuBtn).display !== "none",
    menuBtn: box(menuBtn),
    nav: box(nav),
    navShown: getComputedStyle(nav).display !== "none",
    navScrollHeight: nav.scrollHeight,
    navClientHeight: nav.clientHeight,
    top: box(document.querySelector(".top-in")),
    items: links.map((el) => ({ text: el.textContent.trim().slice(0, 24), ...box(el) })),
    wide: window.innerWidth > breakpoint,
  };
}

/** Problems found in one measurement, as sentences. Pure, so the rules can be tested without a browser. */
export function problems(m) {
  const out = [];
  if (m.scrollWidth > m.viewport) out.push(`page scrolls sideways: content ${m.scrollWidth}px in a ${m.viewport}px window`);
  if (m.wide) {
    if (m.menuBtnShown) out.push("Menu button is shown although the links fit in the bar");
    if (!m.navShown) out.push("links are hidden above the menu breakpoint");
    if (m.top.right > m.viewport + 0.5) out.push(`header runs ${Math.round(m.top.right - m.viewport)}px past the right edge`);
    for (const item of m.items) if (item.right > m.viewport + 0.5) out.push(`"${item.text}" is cut off on the right`);
  } else {
    if (!m.menuBtnShown) out.push("no Menu button below the breakpoint");
    if (m.menuBtn.right > m.viewport + 0.5 || m.menuBtn.left < 0) out.push("Menu button is outside the screen");
    if (m.menuBtn.bottom - m.menuBtn.top < 40) out.push(`Menu button is ${Math.round(m.menuBtn.bottom - m.menuBtn.top)}px tall, under 40px`);
    if (m.navShown) {
      if (m.nav.left < -0.5 || m.nav.right > m.viewport + 0.5) out.push("menu panel is wider than the screen");
      for (const item of m.items) {
        if (item.left < -0.5 || item.right > m.viewport + 0.5) out.push(`"${item.text}" is cut off at the side`);
      }
    }
  }
  return out;
}

/** "390" is 390 wide and 800 tall; "390x667" sets the height too. */
export function parseSize(text) {
  const [width, height = HEIGHT] = String(text).split("x").map(Number);
  return { width, height };
}

export async function checkWidths(sizes = DEFAULT_SIZES) {
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  const report = [];
  try {
    for (const text of sizes) {
      const { width, height } = parseSize(text);
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(url, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready); // the release strip changes height when the web font arrives
      const wide = width > MENU_BREAKPOINT;
      if (!wide) {
        await page.click(".menu-btn");
        // A mouse click at the summary's centre: page.click() would scroll the page itself, which a visitor's tap does not.
        const at = await page.locator(".mega summary").first().boundingBox();
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      }
      const found = problems(await page.evaluate(measure, MENU_BREAKPOINT));
      if (!wide) {
        // With one group open, and without scrolling the page, the panel must end inside the screen, and scrolling the
        // panel alone must bring its last button on screen.
        const last = await page.evaluate(() => {
          const nav = document.querySelector("#site-nav");
          const panelBottom = nav.getBoundingClientRect().bottom;
          nav.scrollTop = nav.scrollHeight;
          const btns = nav.querySelectorAll(".nav-end .btn");
          const r = btns[btns.length - 1].getBoundingClientRect();
          return { panelBottom, bottom: r.bottom, height: window.innerHeight };
        });
        if (last.panelBottom > last.height + 0.5) found.push(`the open menu panel ends ${Math.round(last.panelBottom - last.height)}px below the screen`);
        if (last.bottom > last.height + 0.5) found.push(`the last button ends ${Math.round(last.bottom - last.height)}px below the screen even with the panel scrolled to its end`);
        await page.click(".menu-btn");
        if (await page.evaluate(() => getComputedStyle(document.querySelector("#site-nav")).display !== "none")) found.push("the Menu button does not close the panel");
      }
      report.push({ size: text, problems: found });
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sizes = process.argv.slice(2);
  const report = await checkWidths(sizes.length ? sizes : DEFAULT_SIZES);
  for (const { size, problems: found } of report) console.log(`${size}  ${found.length ? "FAIL" : "ok"}${found.map((p) => `\n    - ${p}`).join("")}`);
  process.exit(report.some((r) => r.problems.length) ? 1 : 0);
}
