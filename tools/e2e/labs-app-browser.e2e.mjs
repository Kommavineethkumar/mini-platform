// Labs live walk for the Browser app's nine labs (hands, lookagain, askwhere, gathered, downloads, readerzoom, typeset, xray, lens)
// against the real host with the Chromium engine, driven through the shell's Settings > Labs page and the Browser's own frame.
// It prints what each step saw and takes a screenshot per lab; a step that throws is printed as "STEP FAIL" and the run exits 1.
// Not in gate-list.txt. Needs the built shell, the packed apps and the Chromium engine pack:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome-headless-shell MINI_SHOTS=.labs-live/shots \
//     node tools/e2e/labs-app-browser.e2e.mjs --binary target/debug/mini --packages-dir .labs-live/packages
import { createServer } from "node:http";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";

const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = resolve(process.env.MINI_SHOTS ?? ".labs-live/shots");
mkdirSync(SHOTS, { recursive: true });
let failedSteps = 0;
import { chromePath } from "../chrome-path.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const { setup } = await import("./lib.mjs");
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved. It is slow work and nobody is paid for it.</p>`;
let version = 1;
const geo = `<!doctype html><meta charset="utf-8"><title>Where am I</title><h1>Where am I</h1><p id="out">asking</p><script>navigator.geolocation.getCurrentPosition(()=>{out.textContent="allowed"},(e)=>{out.textContent="refused "+e.code})</script>`;
const article = () => `<!doctype html><html><head><meta charset="utf-8"><title>The Tide Ledger</title></head><body><article><h1>The Tide Ledger</h1>
<p>By A. Keeper</p>${[1, 2, 3].map(para).join("")}
<p>The first ledger was started in 1840<sup id="r1"><a href="#fn1">1</a></sup> and has never been closed.</p>
<figure><img src="/fig.svg" width="400" height="200" alt="A tide chart"><figcaption>Figure 1. A week of tides.</figcaption></figure>
<h2>Why it matters</h2>${[4, 5, 6, 7, 8].map(para).join("")}${version > 1 ? "<p>The fare to cross the harbour rose to 14 dollars this week, which the keeper wrote in red ink at the very bottom of the page.</p>" : ""}
<ol class="footnotes"><li id="fn1">The harbour office holds the original. <a href="#r1">↩</a></li></ol></article>
<img src="http://127.0.0.1:PORT/pixel.png" width="1" height="1"><script src="http://127.0.0.1:PORT/track.js"></script>
<a href="/report.txt" download>Download report</a></body></html>`;
const srv = createServer((q, s) => {
  const p = new URL(q.url, "http://x").pathname;
  if (p === "/article") { s.setHeader("content-type", "text/html"); s.end(article().replaceAll("PORT", String(srv.address().port))); }
  else if (p === "/geo") { s.setHeader("content-type", "text/html"); s.end(geo); }
  else if (p === "/fig.svg") { s.setHeader("content-type", "image/svg+xml"); s.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#8ac"/></svg>'); }
  else if (p === "/pixel.png") { s.setHeader("content-type", "image/png"); s.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")); }
  else if (p === "/track.js") { s.setHeader("content-type", "text/javascript"); s.end("document.body.dataset.tracked='1'"); }
  else if (p === "/report.txt") { s.setHeader("content-type", "application/octet-stream"); s.setHeader("content-disposition", 'attachment; filename="report.txt"'); s.end("tide report"); }
  else { s.statusCode = 404; s.end("no"); }
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const site = `http://localhost:${srv.address().port}`;

const t = await setup({ packageDir: resolve(argOf("packages-dir", ".labs-live/packages")) });
const api = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const x = await r.text(); try { return JSON.parse(x); } catch { return x; } };
const step = async (name, fn) => { try { await fn(); } catch (e) { failedSteps++; console.log(`STEP FAIL ${name}:`, String(e.message).slice(0, 700)); } };
try {
  // A: the Labs page before the Browser is installed
  const pre = await t.browser.newPage({ viewport: { width: 1440, height: 960 } });
  const labsPage = async (tag) => {
    await pre.goto(t.host.url); await pre.waitForTimeout(2000);
    await pre.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
    await pre.locator('.sb-foot button[aria-label="Settings"]').click({ timeout: 5000 }); await pre.getByRole("button", { name: "Labs", exact: true }).first().click(); await pre.waitForTimeout(1500);
    console.log(tag, "switches:", await pre.evaluate(() => [...document.querySelectorAll("[role=switch]")].filter((s) => /hands|Look again|Ask from|Gathered|Downloads land|Pinch to shorten in Reader|Typeset|X-ray|lens/i.test(s.getAttribute("aria-label"))).map((s) => `${s.getAttribute("aria-label")}=${s.getAttribute("aria-checked")}${s.disabled ? "(disabled)" : ""}`).join(" ; ")));
    console.log(tag, "row:", await pre.evaluate(() => document.querySelector("#lab-hands")?.textContent.replace(/\n+/g, " | ").slice(0, 400) ?? "no #lab-hands"));
    await pre.screenshot({ path: `${SHOTS}/${tag}.png` });
  };
  const preErr = []; pre.on("console", (m) => { if (m.type() === "error") preErr.push(m.text().slice(0, 160)); }); pre.on("response", (r) => { if (r.status() >= 400) preErr.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  await step("pre-empty", async () => { await labsPage("pre-empty"); await pre.getByRole("switch", { name: "Visible hands" }).click({ timeout: 3000 }); await pre.waitForTimeout(1000); console.log("after click:", await pre.getByRole("switch", { name: "Visible hands" }).getAttribute("aria-checked"), "toasts:", (await pre.locator("[role=status],[role=alert]").allInnerTexts()).join(" | ").slice(0, 300)); });
  console.log("pre-empty errors:", [...new Set(preErr)].join(" ; ").slice(0, 600)); preErr.length = 0;
  await t.host.install("dev.mini.notes");
  await step("pre-notes", async () => { await labsPage("pre-notes"); });
  console.log("pre-notes errors:", [...new Set(preErr)].join(" ; ").slice(0, 600)); preErr.length = 0;
  await t.host.install("dev.mini.engine.chromium");
  await api("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  const { page, frame } = await t.open("dev.mini.browser", { shell: "Browser", w: 1400, h: 800 });
  const dump = async (tag) => { console.log(tag, "FRAME:", (await frame.locator("body").textContent()).replace(/\n+/g, " | ").slice(0, 700)); console.log(tag, "labels:", await frame.evaluate(() => [...document.querySelectorAll("button,[role=switch],[role=region],[role=group],[role=dialog],[role=alertdialog],[role=toolbar],aside,[data-testid]")].map((b) => `${b.tagName.toLowerCase()}${b.dataset.testid ? `#${b.dataset.testid}` : ""}.${String(b.className).slice(0, 24)}:${b.getAttribute("aria-label") || b.textContent?.trim().slice(0, 30)}`).join(" ; ").slice(0, 1100))); await page.screenshot({ path: `${SHOTS}/${tag}.png` }); };
  const band = async (tag) => console.log(tag, "BAND:", await page.evaluate(() => [...document.querySelectorAll("header button, header [role=status], .topbar button, .topbar [role=status]")].map((b) => (b.getAttribute("aria-label") || b.textContent?.trim().slice(0, 40))).join(" ; ").slice(0, 900)));
  const go = async (u) => { await page.keyboard.press("Escape"); await page.waitForTimeout(300); await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 }).catch(() => {}); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type(u); await page.keyboard.press("Enter"); await frame.waitForTimeout(3500); };
  await step("go", async () => { const a = frame.locator("form.start-search input").first(); await a.click(); await a.fill(`${site}/article`); await a.press("Enter"); await frame.waitForTimeout(4000); });
  await step("post", async () => { await labsPage("post"); });
  await step("labs-ui-toggle", async () => { const sw = pre.getByRole("switch", { name: "Engine as a lens" }); console.log("lens switch before", await sw.getAttribute("aria-checked"), await sw.isDisabled()); await sw.click(); await pre.waitForTimeout(1200); console.log("lens switch after", await sw.getAttribute("aria-checked"), JSON.stringify((await api("GET", "/api/v1/apps/dev.mini.browser/settings")).labsLens)); });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shellSay = async (tag) => console.log(tag, "SHELL:", await page.evaluate(() => [...document.querySelectorAll("[role=dialog],[role=alertdialog],[role=menu],[role=status],[role=alert],.toast")].map((d) => `${d.getAttribute("role") ?? d.className}:${(d.getAttribute("aria-label") ?? "")} ${d.textContent?.replace(/\n+/g, " | ").slice(0, 160)}`).filter((x) => x.length > 12).join(" ;; ").slice(0, 900)));
  const tid = (id) => page.locator(`[data-testid="${id}"]`).first();
  const set = async (k, v) => { await api("PUT", "/api/v1/apps/dev.mini.browser/settings", { [k]: v }); await frame.waitForTimeout(1200); };
  const more = async (name) => { await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(500); const items = await page.evaluate(() => [...document.querySelectorAll("[role=menuitem],[role=menuitemcheckbox]")].map((m) => m.textContent?.trim().slice(0, 30)).join(" ; ")); if (name) await page.getByRole("menuitem", { name }).first().click({ timeout: 3000 }); else await page.keyboard.press("Escape"); return items; };
  await band("lens-on"); await shellSay("lens-on");
  await step("lens", async () => {
    const pill = tid("band-pill"); const mark = tid("band-lens");
    console.log("lens pill class:", await pill.getAttribute("class"), "| mark:", await mark.getAttribute("aria-label"), "| text:", await mark.textContent(), "| ring:", await pill.evaluate((e) => getComputedStyle(e).boxShadow), "| dot:", await mark.locator("i").evaluate((e) => getComputedStyle(e).backgroundColor));
    await page.screenshot({ path: `${SHOTS}/lens-ring.png` });
    await mark.click(); await frame.waitForTimeout(1200); await dump("lens-open");
    console.log("lens panel:", (await frame.locator('[data-testid="lens-panel"]').textContent()).replace(/\n+/g, " | ").slice(0, 700));
    await set("labsLens", false);
    console.log("lens off -> mark:", await mark.count(), "panel:", await frame.locator('[data-testid="lens-panel"]').count(), "pill:", await pill.getAttribute("class"));
    await set("labsLens", true);
    console.log("lens on again -> mark:", await mark.count());
  });
  await step("more", async () => console.log("MORE:", await more()));
  for (const k of ["labsHands", "labsLookAgain", "labsAskWhere", "labsGathered", "labsDownloads", "labsZoom", "labsTypeset", "labsXray"]) await api("PUT", "/api/v1/apps/dev.mini.browser/settings", { [k]: true });
  await frame.waitForTimeout(1500);
  await step("lookagain", async () => {
    await band("la-before");
    await tid("band-reload").or(page.getByRole("button", { name: /^Reload|^Look again/ })).first().click(); await frame.waitForTimeout(5000);
    version = 2; await band("la-kept");
    await page.getByRole("button", { name: /^Look again/ }).first().click(); await frame.waitForTimeout(6000); await band("la-after"); await shellSay("la-after");
    const chip = tid("band-changes"); console.log("changes chip:", await chip.count(), await chip.getAttribute("aria-label").catch(() => null));
    if (await chip.count()) { await chip.click(); await frame.waitForTimeout(1000); await dump("la-panel"); await chip.click(); }
    await set("labsLookAgain", false); await band("la-off"); console.log("chip after off:", await chip.count()); await set("labsLookAgain", true);
  });
  await step("xray", async () => {
    await page.getByRole("button", { name: /Site information/ }).first().click(); await frame.waitForTimeout(1500); await dump("xray-site"); await page.keyboard.press("Escape");
    await frame.waitForTimeout(400);
  });
  await step("reader", async () => {
    await more(/^Reader mode/); await frame.waitForTimeout(3500); await dump("reader");
    const paras = frame.locator(".typeset p[data-b], .reader p[data-b], .reader p"); console.log("reader paras:", await paras.count());
    const bb = await paras.nth(1).boundingBox(); console.log("p box", JSON.stringify(bb));
    await page.mouse.move(bb.x + 40, bb.y + 12); await page.mouse.down(); await page.mouse.move(bb.x + 380, bb.y + 12, { steps: 8 }); await page.mouse.up(); await frame.waitForTimeout(800); await dump("selected");
    await frame.locator(".hl-bar .hl-dot").first().click(); await frame.waitForTimeout(1200); await dump("highlighted");
    await set("labsGathered", false); console.log("gathered off: marks", await frame.locator("mark").count(), "rail", await frame.locator(".hl-rail").count()); await set("labsGathered", true);
    console.log("gathered on: marks", await frame.locator("mark").count());
    await set("labsTypeset", false); console.log("typeset off: .typeset", await frame.locator(".typeset").count(), ".reader", await frame.locator(".reader").count()); await page.screenshot({ path: `${SHOTS}/typeset-off.png` }); await set("labsTypeset", true);
    console.log("typeset on: .typeset", await frame.locator(".typeset").count());
  });
  await step("zoom", async () => {
    console.log("zoom ctl:", await frame.evaluate(() => [...document.querySelectorAll(".ts-zoom *, .reader-zoom *")].filter((e) => /^(Full|Short|One line)$/.test(e.textContent.trim())).map((e) => `${e.tagName}[role=${e.getAttribute("role")}][aria-label=${e.getAttribute("aria-label")}][checked=${e.getAttribute("aria-checked") ?? e.getAttribute("aria-pressed")}]${e.disabled ? "(disabled)" : ""}`).join(" ; ")));
    await frame.locator(".ts-zoom, .reader-zoom").getByText("Short", { exact: true }).first().click({ timeout: 4000 }); await frame.waitForTimeout(3500); await dump("zoom-short");
    console.log("zoom region:", (await frame.locator(".ts-zoom, .reader-zoom").first().textContent()).replace(/\n+/g, " | ").slice(0, 300), "| words now:", (await frame.locator(".ts-in, .reader-in, .reader").first().textContent()).split(/\s+/).length);
    await set("labsZoom", false); console.log("zoom off: control", await frame.locator(".ts-zoom, .reader-zoom").count(), "words:", (await frame.locator(".ts-in, .reader-in, .reader").first().textContent()).split(/\s+/).length); await set("labsZoom", true);
  });
  await step("reader-off", async () => { await more(/^Reader mode/); await frame.waitForTimeout(800); });
  await step("download", async () => { await go(`${site}/report.txt`); await frame.waitForTimeout(1500); await dump("download"); await shellSay("download"); await set("labsDownloads", false); console.log("downloads off: strip", await frame.locator('[data-testid="landing"], .landing, .land').count()); await set("labsDownloads", true); });
  await step("askwhere", async () => { await go(`${site}/geo`); await frame.waitForTimeout(1500); await dump("askwhere"); await shellSay("askwhere"); await set("labsAskWhere", false); await dump("askwhere-off"); await set("labsAskWhere", true); });
  await step("hands", async () => {
    const act = (action, input) => api("POST", "/api/v1/actions/invoke", { action, input });
    const o = await act("browser.open.v1", { url: `${site}/article` }); console.log("open:", JSON.stringify(o).slice(0, 300)); await frame.waitForTimeout(3500);
    const tabId = o.output?.tabId;
    const first = act("browser.click.v1", { tabId, text: "Paragraph 1" });
    await frame.waitForTimeout(2500); await page.keyboard.press("Escape");
    await frame.locator("button.btn.primary", { hasText: "Allow" }).first().click({ timeout: 4000 }).catch((e) => console.log("no allow button", String(e.message).slice(0, 120)));
    console.log("first:", JSON.stringify(await first).slice(0, 300));
    // Watch the layer from inside the frame, so a trail that lasts a moment is not missed between samples.
    await frame.evaluate(() => { window.__hands = []; const see = () => { const l = document.querySelector('[data-testid="hands-layer"]'); const s = l ? [...l.querySelectorAll("*")].map((e) => `${String(e.className.baseVal ?? e.className)}${e.getAttribute("aria-label") ? `=${e.getAttribute("aria-label")}` : ""}${e.textContent && !e.children.length ? `:${e.textContent.trim().slice(0, 40)}` : ""}`).join(",") : "none"; if (window.__hands.at(-1) !== s) window.__hands.push(s); }; see(); new MutationObserver(see).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true }); });
    const seen = async (tag) => console.log(tag, JSON.stringify(await frame.evaluate(() => window.__hands.splice(0))).slice(0, 1400));
    await seen("hands idle");
    const snap = await act("browser.snapshot.v1", { tabId });
    const flat = JSON.stringify(snap);
    console.log("snapshot:", flat.slice(0, 500));
    const lines = String(snap.output?.outline ?? "").split("\n").filter((l) => l.includes("[ref="));
    console.log("outline:", lines.slice(0, 14).join(" // ").slice(0, 900));
    const refOf = (word) => /\[ref=([^\]]+)\]/.exec(lines.find((l) => l.includes(word)) ?? "")?.[1];
    const r1 = refOf("Download report"), r2 = refOf("Paragraph 3") ?? refOf("Download"), r3 = refOf("Paragraph 2") ?? refOf("Tide Ledger");
    console.log("using", r2, r3, r1);
    console.log("hover:", JSON.stringify(await act("browser.hover.v1", { tabId, ref: r2 })).slice(0, 260)); await frame.waitForTimeout(200); await seen("hands after hover");
    console.log("hover2:", JSON.stringify(await act("browser.hover.v1", { tabId, ref: r3 })).slice(0, 260)); await frame.waitForTimeout(200); await seen("hands after hover2");
    await page.screenshot({ path: `${SHOTS}/hands-trail.png` });
    console.log("click2:", JSON.stringify(await act("browser.click.v1", { tabId, ref: r3 })).slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/hands-during.png` });
    await frame.waitForTimeout(300); await seen("hands after click");
    await dump("hands");
    // Pause: press the agent's cursor, if it is there.
    const cur = frame.locator('[data-testid="hands-layer"] button').first();
    console.log("cursor button:", await cur.count(), await cur.getAttribute("aria-label").catch(() => null));
    if (await cur.count()) { await cur.click({ timeout: 3000 }).catch((e) => console.log("cursor click failed", String(e.message).slice(0, 160))); await frame.waitForTimeout(600); await seen("hands after press"); await dump("hands-paused"); await page.screenshot({ path: `${SHOTS}/hands-paused.png` }); }
    await set("labsHands", false); await seen("hands off"); console.log("hands off: layer", await frame.locator('[data-testid="hands-layer"]').count());
    console.log("click3 (off):", JSON.stringify(await act("browser.click.v1", { tabId, text: "Paragraph 2" })).slice(0, 300)); await seen("hands off after click");
    await set("labsHands", true); console.log("click4 (on again):", JSON.stringify(await act("browser.click.v1", { tabId, text: "Paragraph 1" })).slice(0, 200)); await frame.waitForTimeout(300); await seen("hands on again");
  });
  console.log("errors", t.errors.slice(0, 10));
} catch (e) { failedSteps++; console.log("PROBE FAIL", e.stack, t.host.log().slice(-1500)); }
await t.close(); srv.close();
process.exit(failedSteps ? 1 : 0);
