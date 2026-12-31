// End-to-end check of two tools that came out of the Browser's Labs, with the settings as a new person has them: a card for a finished
// download (`labsDownloads`) and highlights in Reader (`labsGathered`). The fake shell has no native page, so `host.webview` is answered
// here by a second page of the same Chrome, and a download's news is put on the host's event socket the way the desktop sends it.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.browser", URL_ = "https://harbour.example/tide-ledger";
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved. It is slow work and nobody is paid for it.</p>`;
const SITE = `<!doctype html><html><head><title>The Tide Ledger</title></head><body><article><h1>The Tide Ledger</h1><p>By A. Keeper</p>${[1, 2, 3, 4, 5, 6].map(para).join("")}</article></body></html>`;
try {
  assert.ok(t.host.install, "this check needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const site = await t.browser.newPage({ viewport: { width: 1180, height: 720 } });
  await site.route("https://harbour.example/**", (r) => r.fulfill({ contentType: "text/html", body: SITE }));
  await site.goto(URL_);
  const engine = async (op, a) => (op === "create" ? { id: "wv_1", engine: "system", kind: "native", loading: false } : op === "eval" ? { result: await site.evaluate(a.script).catch(() => null) } : op === "list" ? { webviews: [{ id: "wv_1", loading: false }] } : {});
  let before = false; // a view was closed before this one, with the page in it
  const open = async (o = {}) => {
    const sockets = [];
    const v = await t.open(APP, { w: 1180, h: 760, params: { url: URL_ }, settings: {}, ...o, onPage: (page) => {
      const json = (route, body) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.routeWebSocket(/\/api\/v1\/events/, (ws) => { sockets.push(ws); const up = ws.connectToServer(); up.onMessage((m) => ws.send(m)); ws.onMessage((m) => up.send(m)); });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => json(route, await engine(new URL(route.request().url()).pathname.split("/").pop(), route.request().postDataJSON() ?? {})));
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
    } });
    await v.frame.getByRole("button", { name: "More", exact: true }).waitFor();
    await v.page.waitForTimeout(800);
    const say = (e) => { for (const s of sockets) s.send(JSON.stringify({ type: "webview.event", appId: APP, id: "wv_1", ...e })); };
    // The desktop says that the page went with its view. Without that word the next view waits eight seconds for one that may still be there.
    const there = v.frame.getByText("This tab is open in another Browser view");
    if (before) { await there.waitFor(); say({ event: "closed", reason: "view_closed" }); await there.waitFor({ state: "hidden", timeout: 5000 }); await v.page.waitForTimeout(300); }
    before = true;
    return { ...v, say };
  };
  const file = { event: "download", downloadId: "d1", url: "https://harbour.example/report.csv", suggestedFilename: "tides-2026.csv", totalBytes: 2048 };

  for (const [name, o] of [["light", {}], ["dark-narrow", { theme: "dark", w: 380 }]]) {
    await check(`a finished download shows as a card, ${name}`, async () => {
      const { page, frame, say } = await open(o);
      assert.equal(await frame.locator(".dl-land").count(), 0, "nothing before a download");
      say({ ...file, state: "started", receivedBytes: 0 });
      say({ ...file, state: "completed", receivedBytes: 2048, path: "/tmp/tides-2026.csv" });
      await frame.locator(".dl-land").waitFor();
      assert.match(await frame.locator(".dl-land").textContent(), /tides-2026\.csv/);
      await snap(page, `download-card-${name}`);
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "nothing runs off the side");
      await page.close();
    });
    await check(`words marked in Reader gather beside the article, ${name}`, async () => {
      const { page, frame } = await open(o);
      await frame.getByRole("button", { name: "More", exact: true }).first().click();
      await (await browserMenuRow(frame, /^Reader mode/)).click();
      const p = frame.locator(".reader p[data-b]").nth(2);
      await p.waitFor();
      const b = await p.evaluate((e) => { const f = window.frameElement, r = e.getBoundingClientRect(); return { x: r.x, y: r.y, f: !!f }; });
      const off = await page.locator("#frame").boundingBox(), x = off.x + b.x, y = off.y + b.y + 12;
      await page.mouse.move(x + 20, y); await page.mouse.down(); await page.mouse.move(x + 220, y, { steps: 8 }); await page.mouse.up();
      await frame.locator(".hl-bar .hl-dot").first().click();
      await frame.locator(".reader mark.hl").first().waitFor();
      await snap(page, `reader-highlights-${name}`);
      await page.close();
    });
  }
  await check("a person who had turned them off sees neither", async () => {
    const { page, frame, say } = await open({ settings: { labsDownloads: false, labsGathered: false } });
    say({ ...file, state: "started", receivedBytes: 0 });
    say({ ...file, state: "completed", receivedBytes: 2048, path: "/tmp/tides-2026.csv" });
    await page.waitForTimeout(800);
    assert.equal(await frame.locator(".dl-land").count(), 0);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
