// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/iconNow.browser.mjs
// Which icon a page shows now, and reading it, in a real Chromium: the ways sites change their icon, on pages with strict rules of their
// own, and that a count is not read as the site's icon. The site is a small server of this test.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="${color}"/></svg>`;
const FILES = { "/plain.svg": "rgb(0,0,200)", "/three.svg": "rgb(200,0,0)", "/favicon.ico": "rgb(0,120,0)" };
const html = (head, title) => `<!doctype html><html><head><title>${title}</title>${head}</head><body><a href="/x">x</a></body></html>`;
const PLAIN = '<link rel="icon" type="image/svg+xml" href="/plain.svg">';
/** Pages whose own rules let them load pictures from data: addresses, and fetch from their own site alone. */
const STRICT = "default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; script-src 'unsafe-inline' 'unsafe-eval'";

const server = createServer();
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const SITE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const pages = { "/plain": html(PLAIN, "Inbox"), "/counting": html('<link rel="icon" type="image/svg+xml" href="/three.svg">', "Inbox (3)"), "/none": html("", "Inbox"), "/two": html(`${PLAIN}<link rel="icon" type="image/svg+xml" href="/plain.svg?small">`, "Inbox") };
  let noFile = false;
  server.on("request", (q, r) => {
    const at = q.url.split("?")[0], file = FILES[at] && !(at === "/favicon.ico" && noFile);
    if (file) r.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
    else r.writeHead(pages[at] ? 200 : 404, { "content-type": "text/html", "content-security-policy": STRICT });
    r.end(file ? svg(FILES[at]) : pages[at] ?? "");
  });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const s = await page.evaluate(async (site) => {
    const m = await import("/src/core/scripts.ts");
    return { now: m.iconNowScript(site), elsewhere: m.iconNowScript("https://other.example"), own: m.faviconScript("__k", site), shown: m.faviconScript("__k", site, true), take: m.takeFaviconScript("__k", site) };
  }, SITE);
  await page.unroute("**/fixture"); // while it answers any request, Playwright drops every one for /favicon.ico
  const errors = []; // the browser itself tries the javascript: address of step 5 as an icon
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text()) && !m.text().includes("javascript:")) errors.push(m.text()); });

  /** The colour in the middle of what a read gives; null when it gives nothing. */
  const read = async (script) => {
    if (!(await page.evaluate(script))) return null;
    for (let i = 0; i < 60; i++) {
      const r = await page.evaluate(s.take);
      if (r === "pending") { await page.waitForTimeout(50); continue; }
      if (!r) return null;
      assert.match(r.icon, /^data:image\/png;base64,/);
      return page.evaluate(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return [...x.getImageData(16, 16, 1, 1).data].slice(0, 3).join(","); }, r.icon);
    }
    throw new Error("still pending");
  };
  const now = () => page.evaluate(s.now);
  const go = (path) => page.goto(SITE + path);
  const draw = (color) => page.evaluate((c) => { const k = document.createElement("canvas"); k.width = k.height = 32; const x = k.getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 32, 32); return k.toDataURL("image/png"); }, color);
  const BLUE = "0,0,200", RED = "200,0,0", GREEN = "0,120,0", GOLD = "250,200,0";

  // 1. A page with its first icon: nothing to read, and nothing a page's own script would come across in a loop over its window.
  await go("/plain");
  const first = await now();
  assert.equal(first.n, 0);
  assert.equal(await read(s.shown), null);
  assert.equal(await page.evaluate(() => Object.keys(window).filter((k) => /mini/i.test(k)).length), 0);
  assert.equal(await page.evaluate(s.elsewhere), null, "a page of another site is not asked");
  assert.equal(await read(s.own), BLUE);

  // 2. The address of the icon changes to another file, and back.
  await page.evaluate(() => { document.querySelector("link").href = "/three.svg"; });
  const second = await now();
  assert.deepEqual([second.doc === first.doc, second.n], [true, 1]);
  assert.equal((await now()).n, 1, "the same icon, the same number");
  assert.equal(await read(s.shown), RED);
  await page.evaluate(() => { document.querySelector("link").href = "/plain.svg"; });
  assert.equal((await now()).n, 0);

  // 3. A count drawn by a script, put on a new link in place of the old one, on a page that may not fetch it.
  const gold = await draw("rgb(250,200,0)");
  await page.evaluate((u) => { document.querySelector("link").remove(); const l = document.createElement("link"); l.rel = "shortcut icon"; l.href = u; document.head.append(l); }, gold);
  assert.equal((await now()).n, 2);
  assert.equal(await read(s.shown), GOLD);
  // The same as a blob: address.
  await page.evaluate(async (u) => { const bytes = Uint8Array.from(atob(u.split(",")[1]), (c) => c.charCodeAt(0)); document.querySelector("link").href = URL.createObjectURL(new Blob([bytes], { type: "image/png" })); }, gold);
  assert.equal((await now()).n, 3);
  assert.equal(await read(s.shown), GOLD);

  // 4. A link added beside the first ones wins, and one for another colour scheme does not count.
  await go("/two");
  assert.equal((await now()).n, 0);
  await page.evaluate(() => { const l = document.createElement("link"); l.rel = "icon"; l.media = "print"; l.href = "/print.svg"; document.head.append(l); });
  assert.equal((await now()).n, 0);
  await page.evaluate(() => { const l = document.createElement("link"); l.rel = "icon"; l.href = "/three.svg"; document.head.append(l); });
  assert.equal((await now()).n, 1);
  assert.equal(await read(s.shown), RED);

  // 5. Only a picture is read: no script, no other kind of address.
  await page.evaluate(() => { document.querySelectorAll("link").forEach((l) => { l.href = "javascript:window.__ran=1"; }); });
  assert.notEqual((await now()).n, 0);
  assert.equal(await read(s.shown), null);
  assert.equal(await page.evaluate(() => window.__ran), undefined);

  // 6. A page that opens with a count: the tab shows it, and the site's own icon comes from the file the site keeps.
  await go("/counting");
  assert.equal((await now()).n, 1);
  assert.equal(await read(s.shown), RED);
  assert.equal(await read(s.own), GREEN);
  noFile = true;
  assert.equal(await read(s.own), null, "with no such file, the count is not taken for the site's icon");
  // Without a count in the title, a picture written into the page is the site's icon when there is no file.
  pages["/written"] = html(`<link rel="icon" href="${gold}">`, "Notes");
  await go("/written");
  assert.equal(await read(s.own), GOLD);

  // 7. A page that had no icon and gets one.
  await go("/none");
  assert.equal((await now()).n, 0);
  await page.evaluate(() => { const l = document.createElement("link"); l.rel = "icon"; l.href = "/three.svg"; document.head.append(l); });
  assert.equal((await now()).n, 1);

  assert.deepEqual(errors, [], "reading an icon breaks none of the page's own rules");
  // 8. What an ask costs a page with a great many elements.
  await page.evaluate(() => { const d = document.createElement("div"); d.innerHTML = "<p><b>x</b></p>".repeat(20000); document.body.append(d); });
  const ms = await page.evaluate((script) => { const t = performance.now(); const ask = new Function(`return ${script}`); for (let i = 0; i < 200; i++) ask(); return (performance.now() - t) / 200; }, s.now);
  console.log(`[measure] one ask on a page of 40,000 elements: ${ms.toFixed(3)} ms`);
  assert.ok(ms < 2);
  console.log("icons that pages change: all checks passed");
} finally { await browser.close(); server.close(); server.closeAllConnections(); }
