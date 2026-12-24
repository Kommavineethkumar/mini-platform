// End-to-end check of the Browser's lab "Keep moments of a video" (`labsMoments`) against the real Mini host: keep two moments, save them
// to a note in Notes, press the link in the note, and the tab that shows the page jumps there. The fake shell has no native page, so
// `host.webview` is answered here by a second page of the same Chrome: its player, captions and scripts are real, the site is made up.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup({ chrome: ["--autoplay-policy=no-user-gesture-required"] });
const APP = "dev.mini.browser", NOTES = "dev.mini.notes", URL_ = "https://films.example/watch/harbour";
/** Fifteen minutes of a quiet tone: a real player with a real length, small enough to hand over whole. */
const wav = (seconds, rate = 3000) => {
  const n = seconds * rate, b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(6 * Math.sin(i / 4));
  return b;
};
const film = wav(900);
const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
const LINES = [[60, "Every morning the boats leave before the sun is up."], [68, "You learn to read the water by its colour."], [300, "My grandmother mended nets on this same step."], [308, "She said a net is mostly holes, and that is the point."], [600, "In winter we sell what we salted in the summer."]];
const captions = `WEBVTT\n\n${LINES.map(([s, w]) => `${time(s)} --> ${time(s + 8)}\n${w}`).join("\n\n")}\n`;
const art = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><rect width="960" height="540" fill="#28465a"/><circle cx="700" cy="180" r="70" fill="#f0c27a"/><path d="M0 360h960v180H0z" fill="#1b3140"/><path d="M250 350h220l-40 60H290z" fill="#d9e2e4"/><path d="M350 350V190l90 150z" fill="#eef3f3"/></svg>')}`;
const html = `<!doctype html><title>A day at the harbour | Small Films</title><style>body{margin:0;font:16px/1.5 system-ui;background:#fff;color:#1c1c1c}main{max-width:820px;margin:0 auto;padding:20px}video{width:100%;aspect-ratio:16/9;display:block;border-radius:8px;background:url('${art}') center/cover}</style>
<main><video id="v" controls><track kind="captions" srclang="en" label="English" src="/harbour.vtt"></video><h1>A day at the harbour</h1><p>Fifteen minutes with the people who fish from the old quay.</p></main>
<script>fetch('/harbour.wav').then(r=>r.blob()).then(b=>{v.src=URL.createObjectURL(b);});</script>`;
const plain = "<!doctype html><title>Timetable</title><h1>Boats today</h1>";
try {
  assert.ok(t.host.install, "labs-moments.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const site = await t.browser.newPage({ viewport: { width: 1180, height: 680 } });
  await site.route("https://films.example/**", (r) => {
    const p = new URL(r.request().url()).pathname;
    return p.endsWith(".wav") ? r.fulfill({ contentType: "audio/wav", body: film }) : p.endsWith(".vtt") ? r.fulfill({ contentType: "text/vtt", body: captions })
      : r.fulfill({ contentType: "text/html", body: p.startsWith("/watch") ? html : plain });
  });
  const load = async (url = URL_) => { await site.goto(url); if (url.includes("/watch")) await site.waitForFunction(() => document.querySelector("video").readyState >= 1); };
  const at = () => site.evaluate(() => document.querySelector("video").currentTime);
  const playFrom = async (s) => { await site.evaluate((x) => { const v = document.querySelector("video"); v.currentTime = x; return v.play(); }, s); await site.waitForFunction((x) => document.querySelector("video").currentTime > x, s); };
  /** What the desktop would tell the view about its page: that it loaded, and what it is called. */
  const sockets = [], tell = (id, event, more = {}) => { for (const ws of sockets) ws.send(JSON.stringify({ type: "webview.event", appId: APP, id, event, ...more })); };
  const made = [];
  const engine = async (op, a) => {
    if (op === "create") {
      made.push(a.url);
      const id = `wv_${made.length}`;
      setTimeout(() => void site.title().then((title) => { tell(id, "title", { title }); tell(id, "loaded"); }).catch(() => {}), 500);
    }
    return op === "create" ? { id: `wv_${made.length}`, engine: "system", kind: "native" } : op === "eval" ? { result: await site.evaluate(a.script).catch(() => null) } : op === "list" ? { webviews: made.map((_, i) => ({ id: `wv_${i + 1}` })) } : {};
  };
  const open = (o = {}) => {
    made.length = 0; sockets.length = 0;
    return t.open(APP, { w: 1180, h: 760, settings: { labsMoments: true }, params: { url: URL_ }, ...o, onPage: (page) => {
      const json = (route, body) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => json(route, await engine(new URL(route.request().url()).pathname.split("/").pop(), route.request().postDataJSON() ?? {})));
      void page.routeWebSocket(/\/api\/v1\/events/, (ws) => { ws.connectToServer(); sockets.push(ws); });
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
    } });
  };
  const more = (frame) => frame.getByRole("button", { name: "More", exact: true }).first();
  const row = (frame) => frame.getByRole("menuitem", { name: "Keep this moment" });
  const rail = (frame) => frame.getByRole("complementary", { name: "Moments of this video" });
  /** The page is drawn by another window here, so its picture is put where the page goes, only for the photograph. */
  const shoot = async (page, frame, name) => {
    const box = await frame.locator(".br-page").boundingBox(), was = site.viewportSize();
    await site.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) });
    const pic = (await site.screenshot()).toString("base64");
    await site.setViewportSize(was);
    await frame.evaluate((p) => { document.querySelector(".br-page").style.background = `url(data:image/png;base64,${p}) top left / 100% auto no-repeat`; }, pic);
    await snap(page, name);
  };
  const keepFromMenu = async (frame) => { await more(frame).click(); await row(frame).click(); await rail(frame).waitFor(); };
  const messages = (page, type) => page.evaluate((x) => window.__shell.messages.filter((m) => m.type === x), type);

  await check("switch off: no row in the menu, and a link with a time opens as any link", async () => {
    const other = "https://films.example/watch/market";
    await load(other); await playFrom(66);
    const { page, frame } = await open({ settings: {}, params: { url: other } });
    await page.waitForTimeout(4500);
    await more(frame).click();
    await frame.getByRole("menuitem", { name: "Find in page" }).waitFor();
    assert.equal(await row(frame).count(), 0);
    await page.keyboard.press("Escape");
    await page.evaluate((url) => window.__shell.send({ type: "command", name: "view.params", args: { params: { url } } }), `${other}#t=300`);
    await page.waitForTimeout(1500);
    assert.ok(await at() < 200, "nothing moved the video");
    assert.equal(made.length, 2, "it opened a tab of its own, as today");
    await page.close();
  });

  let sheet;
  await check("two moments are kept while the video plays on, with what is said there and the person's own words", async () => {
    await load(); await playFrom(66);
    const { page, frame } = await open();
    await page.waitForTimeout(4500);
    await more(frame).click(); await row(frame).waitFor();
    await shoot(page, frame, "moments-menu-light");
    await row(frame).click();
    await rail(frame).getByRole("button", { name: /^Go to 1:/ }).waitFor();
    assert.equal(await site.evaluate(() => document.querySelector("video").paused), false, "the video goes on");
    await rail(frame).getByText("You learn to read the water by its colour.").waitFor();
    await shoot(page, frame, "moments-first-light");
    await page.keyboard.type("Ask Rosa about this");
    await page.keyboard.press("Enter");
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Keep this moment");
    await playFrom(309);
    await page.keyboard.press("Enter");
    await rail(frame).getByRole("button", { name: /^Go to 5:/ }).waitFor();
    await rail(frame).getByText(/mostly holes/).waitFor();
    await page.keyboard.press("Escape");
    // Back to the first: the open page moves, and nothing new is opened.
    await rail(frame).getByRole("button", { name: /^Go to 1:/ }).click();
    await site.waitForFunction(() => document.querySelector("video").currentTime < 90);
    await page.waitForTimeout(600);
    await shoot(page, frame, "moments-two-light");
    assert.equal(made.filter((u) => u.startsWith(URL_)).length, 1);
    // Remove, and put it back.
    await rail(frame).getByRole("button", { name: /^More for 5:/ }).click();
    await frame.getByRole("menuitem", { name: "5 seconds earlier" }).waitFor();
    await snap(page, "moments-row-menu-light");
    await frame.getByRole("menuitem", { name: "Remove" }).click();
    await rail(frame).getByText(/^Removed 5:/).waitFor();
    await snap(page, "moments-removed-light");
    await rail(frame).getByRole("button", { name: "Undo" }).click();
    await rail(frame).getByRole("button", { name: /^Go to 5:/ }).waitFor();
    await rail(frame).getByRole("button", { name: "Save to Notes" }).click();
    await page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "openView"));
    [sheet] = await messages(page, "openView");
    await page.close();
  });

  let link;
  await check("the note keeps the list, and its link names the page and the time", async () => {
    const o = sheet.opts ?? sheet;
    assert.equal(o.app, NOTES);
    const { page, frame } = await t.open(NOTES, { w: 760, h: 620, view: o.view, params: o.params });
    await frame.getByRole("button", { name: /^Save/ }).first().waitFor();
    await snap(page, "moments-notes-sheet");
    await frame.getByRole("button", { name: /^Save/ }).first().click();
    await page.waitForTimeout(1500);
    await page.close();
    const n = await t.open(NOTES, { w: 900, h: 620 });
    await n.frame.getByText("A day at the harbour").first().click();
    await n.frame.getByText("Preview", { exact: true }).click();
    const a = n.frame.getByRole("link", { name: /^1:1/ });
    await a.waitFor();
    await snap(n.page, "moments-note");
    // The fake shell has no Browser beside Notes: the address the press asks for is taken here, and handed over in the next check.
    const [popup] = await Promise.all([n.page.waitForEvent("popup"), a.click()]);
    link = await a.getAttribute("href");
    await popup.close();
    assert.match(link ?? "", /^https:\/\/films\.example\/watch\/harbour#t=\d+$/);
    await n.page.close();
  });

  await check("pressing it goes to that moment in the tab that is open, with no second copy", async () => {
    const { page, frame } = await open();
    await page.waitForTimeout(1500);
    await playFrom(700);
    await page.evaluate((url) => window.__shell.send({ type: "command", name: "view.params", args: { params: { intent: "open.url", data: { url }, from: "dev.mini.notes" } } }), link);
    await site.waitForFunction(() => document.querySelector("video").currentTime < 120, null, { timeout: 8000 });
    // A source with a time in its address (a table, a board, a sticky note) opens the view with the address itself.
    await page.evaluate((url) => window.__shell.send({ type: "command", name: "view.params", args: { params: { url } } }), `${URL_}#t=600`);
    await site.waitForFunction(() => { const x = document.querySelector("video").currentTime; return x >= 600 && x < 660; }, null, { timeout: 8000 });
    assert.equal(made.filter((u) => u.startsWith(URL_)).length, 1, "no second tab was made");
    assert.equal(await frame.locator(".quiet-toast").count(), 0);
    await page.close();
  });
  await check("a page without a video stays, and one line says so", async () => {
    await load("https://films.example/times");
    const { page, frame } = await open({ params: { url: "https://films.example/times#t=754" } });
    await frame.getByText("There is no video on this page to take to 12:34.").waitFor({ timeout: 20000 });
    await page.close();
  });

  for (const [theme, w] of [["dark", 1180], ["light", 340], ["dark", 340]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      await load(); await playFrom(604);
      const { page, frame } = await open({ theme, w });
      await page.waitForTimeout(1500);
      await keepFromMenu(frame);
      await rail(frame).getByRole("button", { name: /^Go to 10:/ }).waitFor();
      await rail(frame).getByText(/salted in the summer/).waitFor();
      await shoot(page, frame, `moments-${theme}-${w}`);
      assert.ok(await frame.evaluate(() => { const e = document.querySelector(".vm-rail"), p = document.querySelector(".br-page").getBoundingClientRect(), r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth && (p.right <= r.left + 1 || p.bottom <= r.top + 1); }), "nothing is cut, and the rail is beside the page and not over it");
      await page.close();
    });
  }
} finally { await t.close(); }
// The start page asks the Dashboard for its widgets, and the Dashboard is not installed here.
done(t.errors.filter((e) => !/status of 404/.test(e)));
