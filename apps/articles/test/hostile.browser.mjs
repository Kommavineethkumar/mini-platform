// Run from apps/articles with node ../editor/test/run-browser.mjs test/hostile.browser.mjs (CHROME_PATH names the browser).
// The pieces of hostile.ts through a real browser's parser: no block holds anything but its typed fields, nothing runs, and nothing
// is asked for while a page is read. Then the drawing in view/pictures.ts with a real canvas, which happy-dom does not have.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage();
  const asked = [], dialogs = [];
  const own = process.env.TEST_BASE_URL;
  page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto(`${own}/fixture`);
  await page.evaluate(async () => {
    window.t = { ...(await import("/test/hostile.ts")), ...(await import("/src/core/blocks.ts")), ...(await import("/src/core/extract.ts")), ...(await import("/src/view/pictures.ts")) };
  });
  // From here on, any request at all is one that a hostile page caused.
  page.on("request", (r) => asked.push(r.url()));

  const names = await page.evaluate(() => Object.keys(window.t.HOSTILE));
  assert.ok(names.length > 20);
  for (const name of names) {
    const found = await page.evaluate((k) => {
      const { HOSTILE, BASE, hostilePage, blocksFromHtml, articleFromPage, faults } = window.t;
      const blocks = blocksFromHtml(HOSTILE[k], BASE), whole = articleFromPage(hostilePage(HOSTILE[k]), BASE);
      return { faults: [...faults(blocks), ...faults(whole.blocks)], links: JSON.stringify([blocks, whole.blocks]).match(/"(?:a|src)":"(?!https?:)[^"]*"/g) };
    }, name);
    assert.deepEqual(found, { faults: [], links: null }, name);
  }
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.hit), undefined, "something ran");
  assert.deepEqual(asked, [], "something was fetched");
  assert.deepEqual(dialogs, []);

  // A page built to be slow: the browser's parser stops nesting at 512, and the words are still read.
  const slow = await page.evaluate(() => {
    const { blocksFromHtml, blocksText, articleFromPage, BASE } = window.t;
    const deep = blocksText(blocksFromHtml(`${"<div>".repeat(10_000)}deep${"</div>".repeat(10_000)}<p>after</p>`, BASE));
    const big = `<article>${'<p>The <b>quick</b> <a href="/a?utm_source=x">brown</a> fox, <i>as ever</i>.</p>\n'.repeat(26_000)}</article>`;
    const t = performance.now();
    articleFromPage(big, BASE);
    return { deep, chars: big.length, ms: performance.now() - t };
  });
  assert.equal(slow.deep, "deep\n\nafter");
  assert.ok(slow.ms < 5000, `two megabytes took ${slow.ms} ms`);

  // The real decoder and canvas.
  const drawn = await page.evaluate(async () => {
    const { makePictures, browserStudio } = window.t;
    const make = (w, h, noise) => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const g = c.getContext("2d");
      if (noise) for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { g.fillStyle = `rgb(${(x * 7 + y * 13) % 256},${(x * y) % 256},${(x * 31) % 256})`; g.fillRect(x, y, 2, 2); }
      return c.toDataURL("image/png");
    };
    const from = (src) => makePictures({ ...browserStudio, fetch: async () => src });
    const at = "https://pics.test/a.png";
    const wide = await from(make(2800, 1000)).loadPicture(at);
    const small = await from(make(1600, 1600, true)).keepable(at, 60_000);
    // A clear picture gets a white ground.
    const img = new Image();
    img.src = wide.src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return {
      wide: [wide.w, wide.h, wide.src.slice(0, 15)], pixel: [...g.getImageData(0, 0, 1, 1).data], small: small && small.src.length <= 60_000,
      dot: await from(make(1, 1)).loadPicture(at), broken: await from("data:image/png;base64,AAAA").loadPicture(at),
      svg: await from(`data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')}`).loadPicture(at),
    };
  });
  assert.deepEqual(drawn, { wide: [1400, 500, "data:image/webp"], pixel: [255, 255, 255, 255], small: true, dot: null, broken: null, svg: null });
  console.log(`hostile pages: ${names.length} pieces read safely; ${slow.chars} characters in ${Math.round(slow.ms)} ms; pictures drawn`);
} finally {
  await browser.close();
}
