// Mini in an ordinary web browser (`mini serve`), where the Browser shows a site in a frame: a site that refuses that gets a note with a way
// to open it, every other page stays as it is, and what the note says is held against what this Chrome really did with the frame. Needs the
// built shell and the packed Browser:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/browser-frame-refused.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();

const SITES = {
  "/plain": {}, "/deny": { "x-frame-options": "DENY", "cross-origin-opener-policy": "same-origin" }, "/same": { "x-frame-options": "SAMEORIGIN" },
  "/none": { "content-security-policy": "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'" }, "/self": { "content-security-policy": "frame-ancestors 'self'" },
  "/listed": { "content-security-policy": "frame-ancestors http://127.0.0.1:* http://localhost:*" }, "/everyone": { "content-security-policy": "frame-ancestors *", "x-frame-options": "DENY" },
  "/odd": { "x-frame-options": "ALLOW-FROM https://partner.example" },
};
const seen = [];
const srv = createServer((q, s) => {
  const { pathname } = new URL(q.url, "http://x");
  seen.push({ method: q.method, url: q.url, cookie: q.headers.cookie });
  const wall = pathname === "/wall";
  s.writeHead(wall ? 403 : 200, { "content-type": "text/html", "set-cookie": "who=me", ...(wall ? { "x-frame-options": "SAMEORIGIN" } : SITES[pathname]) });
  s.end(q.method === "HEAD" ? undefined : `<!doctype html><title>${pathname}</title><h1>The page ${pathname}</h1><p><a href="/plain">Go on</a></p>`);
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const at = (path) => `http://127.0.0.1:${srv.address().port}${path}`;
const TITLE = "This site can't be shown here";
const t = await setup();
try {
  assert.ok(t.host.install, "browser-frame-refused.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  // From Mini's own catalogue and not from a file: a new tab is opened only for an app that came with Mini.
  const fromFile = t.host.install;
  t.host.install = async (app) => {
    if (app !== "dev.mini.browser") return fromFile(app);
    const call = async (path, body) => { const r = await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${path}: ${r.status}`); return r.json(); };
    const r = await call("/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
    if (r.status === "review") await call("/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  };
  // Chromium is there and not chosen, so pages open in frames and the note has a second way out.
  await fromFile("dev.mini.engine.chromium");
  /** The host asks public addresses only, and this site is on this computer: its question is passed on here, as the host would send it. */
  const asked = [];
  const { page, frame } = await t.open("dev.mini.browser", { shell: "Browser", w: 1280, h: 860, onPage: (p) => {
    void p.route("**/api/v1/cap/net.fetch/request", async (route) => {
      const a = route.request().postDataJSON();
      if (!a.url?.startsWith(at("/"))) return route.continue();
      asked.push(a);
      const r = await new Promise((ok, no) => request(a.url, { method: a.method, headers: a.headers }, (res) => { res.resume(); ok(res); }).on("error", no).end());
      await route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ status: r.statusCode, headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, String(v)])), url: a.url, size: 0, body: "" }) });
    });
  } });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
  const note = frame.locator('.page-note[data-failure="frameRefused"]');
  const go = async (path) => {
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.fill(at(path)); await page.waitForTimeout(400);
    const n = asked.length;
    await field.press("Enter");
    for (let i = 0; i < 60 && asked.length === n; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
  };
  /** What Chrome really shows in the frame: the site's page, or its own page for a refusal. */
  const shows = async () => (await Promise.all(page.frames().filter((f) => f.parentFrame() === frame).map((f) => f.evaluate(() => document.body.innerText).catch(() => "")))).some((x) => x.includes("The page /"));

  for (const path of Object.keys(SITES)) {
    await check(`${path}: the note says what this browser did`, async () => {
      await go(path);
      const there = await shows();
      console.log(`    ${path}: ${there ? "shows" : "refused"}`);
      assert.equal(await note.count(), there ? 0 : 1, there ? "a page that shows has no note over it" : "a refused page has a note");
    });
  }
  await check("the site is asked once for each page, after the page itself, without cookies and without the part after #", async () => {
    seen.length = 0; asked.length = 0;
    await go("/deny?q=1#secret");
    assert.deepEqual(asked.map((a) => [a.method, a.url]), [["HEAD", at("/deny?q=1")]]);
    assert.deepEqual(seen.filter((r) => r.url.startsWith("/deny")).map((r) => r.method), ["GET", "HEAD"]);
    assert.equal(seen.find((r) => r.method === "HEAD").cookie, undefined);
    await snap(page, "frame-refused-light");
  });
  await check("Reload asks again and the note stays", async () => {
    asked.length = 0;
    await page.getByRole("button", { name: /^Reload/ }).first().click();
    await page.waitForTimeout(1200);
    assert.equal(asked.length, 1);
    assert.equal(await note.count(), 1);
  });
  await check("Open in a new tab opens the real page: its own site, with storage, knowing nothing of Mini", async () => {
    const [tab] = await Promise.all([page.context().waitForEvent("page", { timeout: 8000 }), note.getByRole("button", { name: "Open in a new tab" }).click()]);
    await tab.waitForLoadState();
    assert.equal(await tab.locator("h1").textContent(), "The page /deny");
    const it = await tab.evaluate(() => { localStorage.setItem("a", "1"); return { origin: window.origin, kept: localStorage.getItem("a"), opener: window.opener, referrer: document.referrer }; });
    assert.deepEqual(it, { origin: new URL(at("/")).origin, kept: "1", opener: null, referrer: "" });
    await tab.close();
  });
  await check("an answer that is not the page claims nothing, and the banner offers a way out", async () => {
    await go("/wall");
    assert.equal(await note.count(), 0);
    assert.equal(await frame.locator(".br-note").getByRole("button", { name: "Open in a new tab" }).count(), 1);
  });
  await check("a link followed inside a page that shows gets no note", async () => {
    await go("/plain");
    const inner = page.frames().find((f) => f.parentFrame() === frame && f.url() === at("/plain"));
    await inner.getByRole("link", { name: "Go on" }).click();
    await page.waitForTimeout(800);
    assert.equal(await note.count(), 0);
  });
  await check("fits a narrow window", async () => {
    await go("/same");
    await page.setViewportSize({ width: 420, height: 860 }); await page.waitForTimeout(600);
    assert.equal(await note.getByText(TITLE).count(), 1);
    assert.ok(await note.evaluate((e) => e.scrollWidth <= e.clientWidth), "nothing runs off the side");
    await snap(page, "frame-refused-narrow");
    await page.setViewportSize({ width: 1320, height: 1020 }); await page.waitForTimeout(600);
    await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(400);
    await snap(page, "frame-refused-dark");
    await page.emulateMedia({ colorScheme: "light" });
  });
  await check("switched off, nothing is asked and nothing is said", async () => {
    const r = await fetch(`${t.host.url}/api/v1/apps/dev.mini.browser/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ labsFrameRefused: false }) });
    assert.equal(r.status, 200);
    await page.waitForTimeout(800);
    asked.length = 0;
    await go("/none");
    assert.equal(asked.length, 0);
    assert.equal(await note.count(), 0);
  });
  await check("the other button shows the page here, in Chromium", async () => {
    const r = await fetch(`${t.host.url}/api/v1/apps/dev.mini.browser/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ labsFrameRefused: true }) });
    assert.equal(r.status, 200);
    await page.waitForTimeout(800);
    await go("/deny");
    await note.getByRole("button", { name: "Switch to Chromium" }).click();
    await frame.locator("canvas.eng-canvas:visible").first().waitFor({ timeout: 20000 });
    assert.equal(await note.count(), 0);
    await snap(page, "frame-refused-chromium");
  });
} finally { await t.close(); srv.close(); }
// Chrome says each refusal in the console itself: that is what is tried here. 422: frames have no cookies to hand over to Chromium.
done(t.errors.filter((e) => !/Refused to display|Framing 'http|Invalid 'X-Frame-Options'|status of 403|status of 422|^\s*$/.test(e)));
