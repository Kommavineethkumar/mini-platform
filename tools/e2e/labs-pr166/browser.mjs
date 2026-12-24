// Labs live check for the Browser app's Look again (round 29: changes count as seen one at a time) and Ask from where it asked
// (round 29: the page's pointer input waits behind the veil while a request waits), against the real host with the Chromium engine.
// Derived from labs-app-browser.e2e.mjs. Not in gate-list.txt. Needs the built shell, the packed apps and the Chromium engine pack:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome-headless-shell [MINI_SHOTS=dir] \
//   node tools/e2e/labs-pr166/browser.mjs --binary $HOME/.cache/mini-labs-verify-bin-pr166/mini --packages-dir packages/.local
// Pages served here: /hold (two buttons, a tall body; every press and scroll reaches /hit), /long (thirty paragraphs, a dozen
// of which change with `longVersion`).
const hits = [];
let longVersion = 1;
const wordsOf = (n) => Array.from({ length: n }, (_, i) => `harbour${i % 7}`).join(" ");
const longHtml = () => `<!doctype html><html><head><meta charset="utf-8"><title>The Long Ledger</title></head><body><article><h1>The Long Ledger</h1><p>By A. Keeper</p>${Array.from({ length: 30 }, (_, i) => `<p>Entry ${i}: ${longVersion === 2 && i % 2 === 0 ? "REVISED tide figure for the day " : "the tide figure for the day "}${wordsOf(40 + i)}.</p>`).join("")}</article></body></html>`;
const holdHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Hold</title><style>body{margin:0;height:4000px;font:16px sans-serif}button{position:fixed;left:5vw;width:30vw;height:15vh;font-size:20px}#ask{top:5vh}#other{top:40vh}</style></head><body>
<button id="ask">Find me</button><button id="other">Other</button>
<script>
var hit=function(k){fetch('/hit?'+k,{keepalive:true}).catch(function(){});};
document.getElementById('ask').addEventListener('click',function(){hit('ask');navigator.geolocation.getCurrentPosition(function(){},function(){});});
document.getElementById('other').addEventListener('click',function(){hit('other');});
addEventListener('scroll',function(){hit('scroll');},{passive:true});
</script></body></html>`;
async function holdRoutes(q, s) {
  const u = new URL(q.url ?? "/", "http://x");
  if (u.pathname === "/hold") { s.writeHead(200, { "content-type": "text/html" }); s.end(holdHtml); return true; }
  if (u.pathname === "/long") { s.writeHead(200, { "content-type": "text/html" }); s.end(longHtml()); return true; }
  if (u.pathname === "/hit") { hits.push(u.search.slice(1)); s.writeHead(204); s.end(); return true; }
  return false;
}

// Labs live check for the Browser app's nine labs (hands, lookagain, askwhere, gathered, downloads, readerzoom, typeset,
// xray, lens) against the real host with the Chromium engine, driven through the shell's Settings > Labs page and the
// Browser's own frame. Every step asserts what a person would see with the switch on, and that it is gone with it off.
// Not in gate-list.txt. Needs the built shell, the packed apps and the Chromium engine pack:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome-headless-shell [MINI_SHOTS=dir] \
//   node tools/e2e/labs-app-browser.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromePath } from "../../chrome-path.mjs";
import { check, done, setup, openLabsMore } from "../lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const BROWSER = "dev.mini.browser";
const LABS = {
  labsHands: "Pause the Agent's pointer", labsLookAgain: "What changed on a page", labsAskWhere: "Answer a site under its address", labsGathered: "Gathered highlights",
  labsDownloads: "A card for finished downloads", labsZoom: "Pinch to shorten in Reader", labsTypeset: "Typeset Reader", labsXray: "Other sites a page contacts", labsLens: "See which engine draws a tab",
};
// Each switch's row on the Labs page, by the lab's id in the registry.
const ROWS = {
  labsHands: "hands", labsLookAgain: "lookagain", labsAskWhere: "askwhere", labsGathered: "gathered", labsDownloads: "downloads",
  labsZoom: "readerzoom", labsTypeset: "typeset", labsXray: "xray", labsLens: "lens",
};
const SHORT ="The keeper reads the tide ledger aloud each evening.";

// One site: an article (whose text changes with `version`), a page that asks for the location, a download, a picture from
// another site (127.0.0.1 against localhost) for X-ray to outline, and a model that answers every request with SHORT.
let version = 1;
let PORT = 0;
const modelCalls = [];
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved. It is slow work and nobody is paid for it.</p>`;
const article = () => `<!doctype html><html><head><meta charset="utf-8"><title>The Tide Ledger</title></head><body><article><h1>The Tide Ledger</h1><p>By A. Keeper</p>${[1, 2, 3, 4, 5, 6].map(para).join("")}${version > 1 ? "<p>The fare to cross the harbour rose to 14 dollars this week, which the keeper wrote in red ink at the very bottom of the page.</p>" : ""}</article>
<img src="http://127.0.0.1:${PORT}/big.svg" width="400" height="200" alt="A tide chart"><a href="/report.txt" download>Download report</a></body></html>`;
const geo = `<!doctype html><html><head><meta charset="utf-8"><title>Where am I</title></head><body><h1>Where am I</h1><p id="out">asking</p><script>navigator.geolocation.getCurrentPosition(()=>{out.textContent="allowed"},(e)=>{out.textContent="refused "+e.code})</script></body></html>`;
const srv = createServer(async (q, s) => {
  if (await holdRoutes(q, s)) return;
  const u = new URL(q.url, "http://x");
  const send = (type, body, more = {}) => { s.writeHead(200, { "content-type": type, ...more }); s.end(body); };
  if (u.pathname === "/article") return send("text/html", article());
  if (u.pathname === "/geo") return send("text/html", geo);
  if (u.pathname === "/big.svg") return send("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#8ac"/></svg>');
  if (u.pathname === "/report.txt") return send("application/octet-stream", "tide report", { "content-disposition": 'attachment; filename="report.txt"' });
  if (u.pathname.endsWith("/models")) return send("application/json", JSON.stringify({ data: [{ id: "mock-1" }] }));
  if (u.pathname.endsWith("/chat/completions")) {
    let raw = ""; for await (const c of q) raw += c;
    const body = JSON.parse(raw || "{}"); modelCalls.push(body);
    if (!body.stream) return send("application/json", JSON.stringify({ id: "c1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: SHORT }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
    s.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (o) => s.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    chunk({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    chunk({ choices: [{ index: 0, delta: { content: SHORT } }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    chunk({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 5 } });
    return s.end("data: [DONE]\n\n");
  }
  s.statusCode = 404; s.end("no");
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
PORT = srv.address().port;
const site = `http://localhost:${PORT}`;
// A second origin for the hold page: "Don't allow" on localhost is kept, so a fresh origin still gets asked.
const holdSite = `http://127.0.0.1:${PORT}`;

const t = await setup({ packageDir: resolve(argOf("packages-dir", "packages/.local")) });
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};

// The shell's own Settings > Labs page. Before the Browser is installed it is looked at in a window of its own; after
// that the one window holding the Browser is used, as a person would, because a second shell window mounts the Browser
// too and the engine gives each page to one view.
let shellPage = await t.browser.newPage({ viewport: { width: 1440, height: 960 } });
const toLabs = async () => {
  await shellPage.locator('.sb-foot button[aria-label="Settings"]').click({ timeout: 5000 });
  await shellPage.getByRole("button", { name: "Labs", exact: true }).first().click();
  await openLabsMore(shellPage);
  await shellPage.getByRole("switch", { name: LABS.labsLens }).waitFor({ timeout: 8000 });
};
const labSwitch = (k) => shellPage.getByRole("switch", { name: LABS[k] }).first();
const waitFor = async (what, fn, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 250)); }
};

try {
  await check("before the Browser is installed its nine switches are there, off, and cannot be turned on", async () => {
    await shellPage.goto(t.host.url); await shellPage.waitForTimeout(2000);
    await shellPage.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    await toLabs();
    // The switches can be turned until the list of installed apps has loaded.
    await waitFor("the switches to learn the Browser is missing", () => labSwitch("labsLens").isDisabled());
    for (const k of Object.keys(LABS)) {
      assert.equal(await labSwitch(k).getAttribute("aria-checked"), "false", `${k} reads off`);
      assert.equal(await labSwitch(k).isDisabled(), true, `${k} cannot be turned on`);
      const row = shellPage.locator(`[data-setting="lab-${ROWS[k]}"]`);
      assert.match(await row.textContent(), /Needs Browser, which is not installed/, `${k} says why`);
    }
  });

  for (const a of [BROWSER, "dev.mini.engine.chromium", "dev.mini.agent"]) await t.host.install(a);
  await check("installed, every switch can be turned on and all still read off", async () => {
    const end = Date.now() + 8000;
    while ((await labSwitch("labsHands").isDisabled()) && Date.now() < end) await shellPage.waitForTimeout(250);
    for (const k of Object.keys(LABS)) {
      assert.equal(await labSwitch(k).isDisabled(), false, `${k} can be turned on`);
      assert.equal(await labSwitch(k).getAttribute("aria-checked"), "false", `${k} reads off`);
    }
  });
  await call("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  await call("PUT", "/api/v1/settings", { "agent.mode": "full" });
  await call("POST", "/api/v1/rules", { actorKind: "agent", actionPattern: "browser.*", decision: "allow" });
  await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${PORT}/v1`, models: ["mock-1"], default: true });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1400, h: 900 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  await shellPage.close(); shellPage = page;

  const tid = (id) => page.locator(`[data-testid="${id}"]`).first();
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  const set = async (k, v) => { await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { [k]: v }); await frame.waitForTimeout(1200); };
  // Type an address into the shell's top band. The shell can still be settling its panes when the first one is typed,
  // so a go that did not take is typed again rather than waited on.
  const go = async (u) => {
    const want = new URL(u).host;
    for (let n = 0; ; n++) {
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
      const field = page.getByRole("combobox", { name: "Address and search" }).first();
      await field.waitFor({ timeout: 4000 }); await field.fill(u); await page.waitForTimeout(400); await field.press("Enter");
      await frame.waitForTimeout(3500);
      if ((await page.getByRole("button", { name: new RegExp(`^Address: ${want}`) }).count()) > 0) return;
      if (n === 2) { await shot("did-not-go"); assert.fail(`the Browser did not go to ${u}`); }
    }
  };
  const until = waitFor;

  await check("lookagain: a page seen before says what changed, in a chip by the address; off, Reload is plain again", async () => {
    await set("labsLookAgain", true);
    await go(`${site}/article`);
    await page.getByRole("button", { name: /^Reload|^Look again/ }).first().click(); await frame.waitForTimeout(5000);
    version = 2;
    await page.getByRole("button", { name: /^Look again/ }).first().click();
    await until("the change chip", async () => (await tid("band-changes").count()) === 1, 15000);
    assert.match((await tid("band-changes").getAttribute("aria-label")) ?? "", /Changed since/);
    await tid("band-changes").click();
    await until("the changed paragraph is shown", async () => /14 dollars/.test((await frame.locator("body").textContent()) ?? ""));
    await shot("lookagain");
    await set("labsLookAgain", false);
    assert.equal(await tid("band-changes").count(), 0, "the chip goes with the switch");
    assert.equal(await page.getByRole("button", { name: /^Look again/ }).count(), 0, "Reload is not Look again any more");
  });
  await check("askwhere: a site's request is answered in the Browser with a for-this-task choice; off, the choice is not offered", async () => {
    await set("labsAskWhere", true);
    await go(`${site}/geo`);
    const forTask = frame.getByRole("button", { name: "Allow for this task" });
    await forTask.waitFor({ timeout: 8000 });
    assert.match(await frame.locator("body").textContent(), /localhost wants to know your location/);
    await shot("askwhere");
    await frame.getByRole("button", { name: "Don't allow" }).first().click(); await frame.waitForTimeout(1500);
    assert.equal(await forTask.count(), 0, "answered, the card goes");
    await set("labsAskWhere", false);
    await go(`${site}/geo`);
    await until("the plain prompt", async () => /wants to know your location/.test(await frame.locator("body").textContent()));
    assert.equal(await forTask.count(), 0, "no for-this-task choice with the switch off");
    await frame.getByRole("button", { name: /Don.t allow|Deny|Block/ }).first().click({ timeout: 3000 }).catch(() => {});
  });

  await check("lookagain (round 29): changes count as seen row by row; the chip counts the rest, comes back on the next visit, and Mark all as seen settles it", async () => {
    await set("labsLookAgain", true);
    longVersion = 1;
    await go(`${site}/long`);
    await page.getByRole("button", { name: /^Reload|^Look again/ }).first().click(); await frame.waitForTimeout(5000);
    longVersion = 2;
    await page.getByRole("button", { name: /^Look again/ }).first().click();
    await until("the change chip", async () => (await tid("band-changes").count()) === 1, 15000);
    const label = async () => (await tid("band-changes").getAttribute("aria-label")) ?? "";
        await tid("band-changes").click();
    const panel = frame.locator(".la-panel");
    await panel.waitFor({ timeout: 8000 });
    const rows = await panel.locator("li.la-item").count();
    assert.ok(rows >= 10, `the panel lists the changes (${rows})`);
    await until("the chip counts what is not seen yet", async () => /\(\d+ not seen yet\)/.test(await label()), 8000);
    await shot("lookagain-partly-seen");
    const first = await label();
    await page.keyboard.press("Escape"); await frame.waitForTimeout(500);
    // The next visit: the old baseline stayed, so the chip comes back, and the rows seen last time say Seen.
    await go(`${site}/long`);
    await page.getByRole("button", { name: /^Reload|^Look again/ }).first().click(); await frame.waitForTimeout(5000);
    await until("the chip on the next visit", async () => (await tid("band-changes").count()) === 1, 15000);
    assert.match(await label(), /not seen yet/, `the count is kept across visits (was: ${first})`);
    await tid("band-changes").click();
    await panel.waitFor({ timeout: 8000 });
    assert.ok((await panel.locator("li.la-seen").count()) >= 1, "rows seen last time say Seen");
    // Headless screenshots resize the window for the capture, and the Browser closes its band popups on a resize, so
    // the panel is opened again after the picture (a person never resizes mid-read in this check).
    await shot("lookagain-seen-rows");
    if (!(await panel.count())) { await tid("band-changes").click(); await panel.waitFor({ timeout: 8000 }); }
    await panel.getByRole("button", { name: "Mark all as seen" }).click({ timeout: 4000 });
    // On this visit the chip stays (what changed is still listed) but has nothing left to count; the baseline moves on.
    await until("the chip stops counting", async () => !/not seen yet/.test(await label()), 8000);
    await go(`${site}/long`);
    await page.getByRole("button", { name: /^Reload|^Look again/ }).first().click(); await frame.waitForTimeout(5000);
    assert.equal(await tid("band-changes").count(), 0, "the baseline moved: no chip on the next visit");
    await set("labsLookAgain", false);
    assert.equal(await tid("band-changes").count(), 0);
  });

  // ---- Ask from where it asked, round 29: the hold. The page is drawn by the engine in a canvas; a press on the canvas
  // reaches the page unless the veil holds it. Positions are fractions of the canvas, matching /hold's vw/vh layout.
  const canvasBox = async () => frame.locator("canvas.eng-canvas:visible").first().boundingBox();
  const pressAt = async (fx, fy) => { const b = await canvasBox(); await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy); await frame.waitForTimeout(900); };
  const ASK = [0.2, 0.12], OTHER = [0.2, 0.47];
  const count = (k) => hits.filter((x) => x === k).length;
  const dismiss = async () => {
    // Answer every waiting request, so none is left to come up as the next check's card.
    for (let i = 0; i < 6; i++) {
      const b = frame.getByRole("button", { name: /^Don.t allow$/ }).first();
      if (!(await b.count())) break;
      await b.click({ timeout: 3000 }).catch(() => {}); await frame.waitForTimeout(700);
    }
  };
  const loadHold = async () => { await go(`${holdSite}/hold`); await until("the page is drawn", async () => (await canvasBox().catch(() => null)) !== null, 8000); hits.length = 0; };
  const cardUp = () => until("the request card", async () => /wants to know your location/.test((await frame.locator("[role=alertdialog]").first().textContent({ timeout: 500 }).catch(() => "")) ?? ""), 10000);

  await check("askwhere (round 29): with the switch off nothing holds the page while a request waits", async () => {
    await set("labsAskWhere", false);
    await loadHold();
    await pressAt(...ASK); await cardUp();
    assert.equal(count("ask"), 1, "the button that asked was pressed");
    await pressAt(...OTHER);
    assert.equal(count("other"), 1, "the page takes presses while its request waits (nothing held)");
    // The plain bar's Block would remember a deny for the site and every later request would be refused unseen: answer the
    // waiting request from the card instead (its Don't allow is for this request only).
    await set("labsAskWhere", true);
    await dismiss();
  });

  await check("askwhere (round 29): on, the page's presses wait while the request waits; what asked stays clickable; the page still scrolls; the hold ends with the answer", async () => {
    await set("labsAskWhere", true);
    await loadHold();
    await pressAt(...ASK); await cardUp();
    assert.equal(count("ask"), 1, "the button that asked was pressed");
    await frame.waitForTimeout(800);
    await shot("askwhere-held");
    await pressAt(...OTHER);
    assert.equal(count("other"), 0, "a press elsewhere on the page waits behind the veil");
    await pressAt(...ASK);
    assert.ok(count("ask") >= 2, "what asked stays clickable");
    const b = await canvasBox();
    await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.5);
    await page.mouse.wheel(0, 500); await frame.waitForTimeout(900);
    assert.ok(count("scroll") >= 1, "the wheel still scrolls the page");
    await dismiss();
    await pressAt(...OTHER);
    assert.equal(count("other"), 1, "answered: the page takes presses again");
  });

  await check("askwhere (round 29): the hold lets go the instant the switch goes off", async () => {
    await set("labsAskWhere", true);
    await loadHold();
    await pressAt(...ASK); await cardUp();
    await pressAt(...OTHER);
    assert.equal(count("other"), 0, "held while the switch is on");
    await set("labsAskWhere", false);
    await pressAt(...OTHER);
    assert.equal(count("other"), 1, "switch off mid-wait: the next press reaches the page");
    await set("labsAskWhere", true);
    await dismiss();
  });

  await check("askwhere (round 29): a reload or a new page ends the hold", async () => {
    await set("labsAskWhere", true);
    await loadHold();
    await pressAt(...ASK); await cardUp();
    await pressAt(...OTHER);
    assert.equal(count("other"), 0, "held");
    await loadHold();
    await frame.waitForTimeout(1000);
    await pressAt(...OTHER);
    assert.equal(count("other"), 1, "the page that asked is gone; the new one takes presses");
    await dismiss();
    await set("labsAskWhere", false);
  });

  await check("askwhere (round 29): never on a tab the agent drives", async () => {
    await set("labsAskWhere", true);
    hits.length = 0;
    const { token } = await call("POST", "/api/v1/apps/dev.mini.agent/token", {});
    const act = (action, input) => call("POST", "/api/v1/cap/actions.invoke/invoke", { action, input, task: "run_labs_pr166" }, token);
    const opened = await act("browser.open.v1", { url: `${site}/hold` });
    const tabId = opened.output?.tabId;
    assert.ok(tabId, `the agent opened a tab: ${JSON.stringify(opened).slice(0, 200)}`);
    await frame.waitForTimeout(3500);
    const snap = await act("browser.snapshot.v1", { tabId });
    const lines = String(snap.output?.outline ?? "").split("\n");
    const refOf = (w) => /\[ref=([^\]]+)\]/.exec(lines.find((l) => l.includes(w)) ?? "")?.[1];
    assert.ok(refOf("Find me") && refOf("Other"), `both buttons are in the outline: ${lines.join("|").slice(0, 300)}`);
    await act("browser.click.v1", { tabId, ref: refOf("Find me") });
    await frame.waitForTimeout(1500);
    const r = await act("browser.click.v1", { tabId, ref: refOf("Other") });
    assert.equal(r.output?.ok, true, `the agent's press went through: ${JSON.stringify(r).slice(0, 200)}`);
    await frame.waitForTimeout(800);
    assert.equal(count("other"), 1, "the agent's press reached the page: nothing is held on its tab");
    await dismiss();
    await set("labsAskWhere", false);
  });

} finally {
  // The Labs page reads every app-owned switch, so apps that are not installed here answer 404 for their settings; the page
  // that asks for the location in a frame without the permission says so on the console. Neither is the Browser's doing.
  const mine = t.errors.filter((e) => !/Failed to load resource: the server responded with a status of 404/.test(e) && !/Permissions policy violation/.test(e));
  await t.close();
  srv.close();
  done(mine);
}
