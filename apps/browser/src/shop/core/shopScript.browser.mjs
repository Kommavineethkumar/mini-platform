// Run from apps/browser with node ../editor/test/run-browser.mjs src/shop/core/shopScript.browser.mjs
// Every sample shop page (test-support/shopPages.ts) drawn by a real Chromium and read by the page script: what is a line, what is struck
// through and what is hidden come from its layout, which the unit tests can only imitate.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
try {
  const context = await browser.newContext(), home = await context.newPage(), shop = await context.newPage();
  await home.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await home.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const { script, pages } = await home.evaluate(async () => {
    const [{ shopScript }, { SAMPLES, htmlOf }] = await Promise.all([import("/src/shop/core/shopScript.ts"), import("/src/test-support/shopPages.ts")]);
    return { script: shopScript(), pages: SAMPLES.map((s) => ({ s, html: htmlOf(s) })) };
  });
  let html = "";
  await context.route("**/*.example*/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  const wrong = [];
  let slowest = 0;
  for (const p of pages) {
    html = p.html;
    await shop.goto(p.s.url);
    const t = Date.now(), raw = await shop.evaluate(script);
    slowest = Math.max(slowest, Date.now() - t);
    const got = await home.evaluate(async ([answer, url]) => {
      const [{ readShop }, { shopPage }] = await Promise.all([import("/src/shop/core/read.ts"), import("/src/shop/core/shopScript.ts")]);
      const page = shopPage(answer, url);
      if (!page) return null;
      const r = readShop(page);
      return { price: r.price ? `${r.price.n} ${r.price.u}${r.price.per ? ` ${r.price.per}` : ""}` : { ask: r.why }, stock: r.stock.state, was: r.was, member: r.member, coupon: r.coupon, left: r.stock.left, sizes: r.sizes.length ? r.sizes.map((x) => `${x.name} ${x.stock}`).join(", ") : undefined };
    }, [raw, p.s.url]);
    const want = Object.fromEntries(["price", "stock", "was", "member", "coupon", "left", "sizes"].map((k) => [k, p.s[k]]));
    try { assert.deepEqual({ ...want, ...got }, want); assert.ok(got); } catch { wrong.push({ page: p.s.name, want: JSON.stringify(want), got: JSON.stringify(got) }); }
  }
  console.log(`${pages.length - wrong.length} of ${pages.length} pages read as a person would, the slowest in ${slowest} ms`);
  for (const w of wrong) console.log(w);
  assert.equal(wrong.length, 0);
} finally { await browser.close(); }
