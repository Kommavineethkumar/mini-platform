// Live check for eight of the Browser's tools that began in Labs (hands, lookagain, askwhere, gathered, downloads, readerzoom,
// typeset, xray) against the real host with the Chromium engine, driven through the shell's Settings > Labs page and the
// Browser's own frame. Every step asserts what a person would see with the switch on, and that it is gone with it off.
// Since 2026-12-24 five of them are in Labs with four switches (typeset and readerzoom are one, Reader extras: ad874fc56a), and three
// are ordinary settings of the Browser: gathered and downloads, on for everyone (2b30720d8c), and lookagain, whose switch is on
// Watched pages (7c54028810; browser-visited-changes.e2e.mjs has that page).
// Not in gate-list.txt. Needs the built shell, the packed apps and the Chromium engine pack:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome-headless-shell [MINI_SHOTS=dir] \
//   node tools/e2e/labs-app-browser.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { browserMenuRow, check, done, openLabsTab, openLibrary, setup } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const BROWSER = "dev.mini.browser";
const LABS = {
  labsHands: "Pause the Agent's pointer", labsAskWhere: "Answer a site under its address", labsReaderExtras: "Reader extras", labsXray: "Other sites a page contacts",
};
// Each switch's row on the Labs page, by the lab's id in the registry.
const ROWS = { labsHands: "hands", labsAskWhere: "askwhere", labsReaderExtras: "typeset", labsXray: "xray" };
// The three that left Labs: whether each is on for a new person, and the row it had there.
const LEFT = { labsGathered: [true, "gathered"], labsDownloads: [true, "downloads"], labsLookAgain: [false, "lookagain"] };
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

// The real Chromium engine saves attachments outside the disposable profile. Keep this fixture
// out of the person's Downloads folder, even on hosts where a default folder is writable.
const downloads = mkdtempSync(resolve(tmpdir(), "mini-labs-downloads-"));
process.env.XDG_DOWNLOAD_DIR = downloads;
process.once("exit", () => rmSync(downloads, { recursive: true, force: true }));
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
  await openLabsTab(shellPage);
  await shellPage.getByRole("switch", { name: LABS.labsXray }).last().waitFor({ timeout: 8000 });
};
const labSwitch = (k) => shellPage.getByRole("switch", { name: LABS[k] }).first();
const waitFor = async (what, fn, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 250)); }
};

try {
  await check("before the Browser is installed its four switches are there, off, and cannot be turned on", async () => {
    await shellPage.goto(t.host.url); await shellPage.waitForTimeout(2000);
    await shellPage.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    await toLabs();
    // The switches can be turned until the list of installed apps has loaded.
    await waitFor("the switches to learn the Browser is missing", () => labSwitch("labsXray").isDisabled());
    for (const k of Object.keys(LABS)) {
      assert.equal(await labSwitch(k).getAttribute("aria-checked"), "false", `${k} reads off`);
      assert.equal(await labSwitch(k).isDisabled(), true, `${k} cannot be turned on`);
    }
    // Why is said once, above the Browser's rows, and not on each of them (e2ac040c7c).
    const group = shellPage.locator("details.lab-group", { has: shellPage.locator(`[data-setting="lab-${ROWS.labsXray}"]`) });
    for (const k of Object.keys(LABS)) assert.equal(await group.locator(`[data-setting="lab-${ROWS[k]}"]`).count(), 1, `${k} is among the Browser's switches`);
    const why = group.getByText("Browser is not installed", { exact: true });
    assert.equal(await why.count(), 1, "the group says why");
    assert.equal(await why.isVisible(), true, "in sight");
    assert.match(await group.textContent(), /Install it from the Library to use these switches/);
  });

  for (const a of [BROWSER, "dev.mini.engine.chromium", "dev.mini.agent"]) await t.host.install(a);
  await check("installed, every switch can be turned on and all still read off", async () => {
    const end = Date.now() + 8000;
    while ((await labSwitch("labsHands").isDisabled()) && Date.now() < end) await shellPage.waitForTimeout(250);
    for (const k of Object.keys(LABS)) {
      assert.equal(await labSwitch(k).isDisabled(), false, `${k} can be turned on`);
      assert.equal(await labSwitch(k).getAttribute("aria-checked"), "false", `${k} reads off`);
    }
    assert.equal(await shellPage.getByText("Browser is not installed", { exact: true }).count(), 0, "nothing says that it is missing any more");
  });
  await check("the three that left Labs have no row there: the Browser's own page has them, highlights and the download card on, what changed off", async () => {
    for (const [k, [, id]] of Object.entries(LEFT)) assert.equal(await shellPage.locator(`[data-setting="lab-${id}"]`).count(), 0, `${k} is not in Labs`);
    await openLibrary(shellPage);
    await shellPage.getByRole("tab", { name: /^Installed/ }).click();
    await shellPage.getByRole("row", { name: /^Browser/ }).getByText("Browser", { exact: true }).click();
    const row = (k) => shellPage.locator(`[data-app-setting="${k}"]`);
    await row("labsGathered").waitFor({ state: "attached" });
    await shellPage.locator("details", { has: row("labsGathered") }).locator("summary").click();
    for (const [k, [on]] of Object.entries(LEFT)) {
      assert.equal(await row(k).getByRole("switch").isVisible(), true, `${k} has a switch`);
      assert.equal(await row(k).getByRole("switch").getAttribute("aria-checked"), String(on), `${k} reads ${on ? "on" : "off"}`);
    }
    for (const k of Object.keys(LABS)) assert.equal(await row(k).count(), 0, `${k} is in Labs only`);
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
  const more = async (name) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(500);
    const item = await browserMenuRow(page, name);
    assert.ok(item, `the menu has no ${name}`);
    await item.click({ timeout: 4000 });
  };
  const until = waitFor;

  await check("lookagain: a page seen before says what changed, in a chip by the address; off, Reload is plain again", async () => {
    await set("labsLookAgain", true);
    await go(`${site}/article`);
    await page.getByRole("button", { name: /^Reload/ }).first().click(); await frame.waitForTimeout(5000);
    version = 2;
    await page.getByRole("button", { name: /^Reload and show what changed/ }).first().click();
    await until("the change chip", async () => (await tid("band-changes").count()) === 1, 15000);
    assert.match((await tid("band-changes").getAttribute("aria-label")) ?? "", /Changed since/);
    // This Reload shows what changed by itself, so a press on the chip puts that away, and the next one brings it back.
    const panel = frame.locator(".la-panel");
    await until("the changed paragraph is shown", async () => (await panel.count()) === 1 && /14 dollars/.test((await panel.textContent()) ?? ""));
    await tid("band-changes").click();
    await until("the chip puts it away", async () => (await panel.count()) === 0);
    await tid("band-changes").click();
    await until("the chip shows the changed paragraph", async () => (await panel.count()) === 1 && /14 dollars/.test((await panel.textContent()) ?? ""));
    await shot("lookagain");
    await set("labsLookAgain", false);
    assert.equal(await tid("band-changes").count(), 0, "the chip goes with the switch");
    assert.equal(await panel.count(), 0, "and so does what it showed");
    assert.equal(await page.getByRole("button", { name: /^Reload and show what changed/ }).count(), 0, "Reload is not Look again any more");
  });

  let paraBox;
  await check("gathered: a passage marked in Reader gathers beside the article; off, no marks, no rail and no way to mark", async () => {
    await set("labsGathered", true);
    await go(`${site}/article`);
    await more(/^Reader mode/); await frame.waitForTimeout(3500);
    paraBox = await frame.locator(".reader p[data-b]").nth(2).boundingBox();
    const select = async () => { await page.mouse.move(paraBox.x + 40, paraBox.y + 12); await page.mouse.down(); await page.mouse.move(paraBox.x + 380, paraBox.y + 12, { steps: 8 }); await page.mouse.up(); await frame.waitForTimeout(800); };
    await select();
    await frame.locator(".hl-bar .hl-dot").first().click(); await frame.waitForTimeout(1200);
    assert.equal(await frame.locator(".reader mark.hl").count(), 1, "the passage is marked");
    assert.equal(await frame.locator(".reader.gathered").count(), 1);
    assert.match(await frame.locator("body").textContent(), /Paragraph 2\./);
    await shot("gathered");
    await set("labsGathered", false);
    assert.equal(await frame.locator(".reader mark.hl").count(), 0, "no marks with the switch off");
    assert.equal(await frame.locator(".reader.gathered").count(), 0);
    await page.mouse.click(paraBox.x + 600, paraBox.y + 200); await select();
    assert.equal(await frame.locator(".hl-bar").count(), 0, "selecting offers nothing with the switch off");
    await set("labsGathered", true);
    assert.equal(await frame.locator(".reader mark.hl").count(), 1, "the kept mark is back with the switch");
  });

  // The two parts of Reader extras are looked at one at a time by the keys they had, which count until the one switch is moved
  // (apps/browser/src/core/joinedSwitches.ts); the step after them moves it.
  await check("typeset: the open article is set as a typeset page with its mark kept, and goes back to the plain Reader", async () => {
    await set("labsTypeset", true);
    await until("the typeset page", async () => (await frame.locator(".typeset").count()) === 1);
    assert.equal(await frame.locator(".typeset mark").count(), 1, "the highlight is kept in the typeset page");
    await shot("typeset");
    await set("labsTypeset", false);
    assert.equal(await frame.locator(".typeset").count(), 0);
    assert.equal(await frame.locator(".reader").count(), 1);
    await set("labsGathered", false);
  });

  await check("readerzoom: Short asks the model once and shows its shorter text; off, the article is whole and the control is gone", async () => {
    await set("labsZoom", true);
    const words = async () => (await frame.locator(".reader").first().textContent()).split(/\s+/).length;
    const full = await words();
    const before = modelCalls.length;
    await frame.locator(".zoom-control").getByText("Short", { exact: true }).first().click();
    await until("the shorter text", async () => (await frame.locator(".reader").first().textContent()).includes(SHORT), 15000);
    assert.equal(modelCalls.length, before + 1, "the model was asked once");
    assert.ok((await words()) < full / 2, "the article got shorter");
    assert.match(JSON.stringify(modelCalls.at(-1).messages), /Paragraph 1\./);
    await shot("readerzoom");
    await set("labsZoom", false);
    assert.equal(await frame.locator(".zoom-control").count(), 0, "the control goes with the switch");
    assert.equal(await words() >= full - 5, true, "the whole article is back");
    assert.equal(modelCalls.length, before + 1, "nothing more was sent");
  });

  await check("Reader extras: the one switch in Labs brings the typeset page and Short, and takes both away", async () => {
    await set("labsReaderExtras", true);
    await until("the typeset page", async () => (await frame.locator(".typeset").count()) === 1);
    assert.equal(await frame.locator(".zoom-control").getByText("Short", { exact: true }).count(), 1, "Short is offered on it");
    await shot("reader-extras");
    await set("labsReaderExtras", false);
    assert.equal(await frame.locator(".typeset").count(), 0);
    assert.equal(await frame.locator(".zoom-control").count(), 0);
    assert.equal(await frame.locator(".reader").count(), 1, "the plain Reader is back");
    // While Reader is open its button moves to the band if there is room.
    const leave = page.getByRole("button", { name: /^Leave reader mode/ }).first();
    if (await leave.isVisible()) await leave.click();
    else await more(/Leave reader mode|^Reader mode/);
    await frame.locator(".reader").waitFor({ state: "hidden" });
  });

  await check("xray: holding Option outlines what the page loads from other sites until the key is let go; off, nothing", async () => {
    await set("labsXray", true);
    await go(`${site}/article`);
    const box = await frame.locator("canvas.eng-canvas:visible").first().boundingBox();
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
    const look = async (name) => createHash("sha1").update(await page.screenshot({ clip, ...(SHOTS ? { path: `${SHOTS}/xray-${name}.png` } : {}) })).digest("hex");
    await page.mouse.click(box.x + 900, box.y + 20); await frame.waitForTimeout(500);
    const plain = await look("plain");
    await page.keyboard.down("Alt"); await frame.waitForTimeout(1500);
    const held = await look("held");
    await page.keyboard.up("Alt"); await frame.waitForTimeout(1000);
    assert.notEqual(held, plain, "the outlines show while the key is held");
    assert.equal(await look("released"), plain, "and go when it is let go");
    await set("labsXray", false);
    await page.keyboard.down("Alt"); await frame.waitForTimeout(1500);
    const off = await look("off");
    await page.keyboard.up("Alt");
    assert.equal(off, plain, "nothing is drawn with the switch off");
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

  await check("downloads: a finished download lands as a card at the bottom of the Browser; off, the strip is gone", async () => {
    await set("labsDownloads", true);
    await go(`${site}/report.txt`);
    const strip = frame.locator(".dl-land");
    await strip.waitFor({ timeout: 10000 });
    assert.match(await strip.textContent(), /report\.txt/);
    assert.equal(await frame.getByRole("button", { name: "Copy the location of report.txt" }).count(), 1);
    assert.equal(readFileSync(resolve(downloads, "report.txt"), "utf8"), "tide report");
    await shot("downloads");
    await set("labsDownloads", false);
    assert.equal(await strip.count(), 0);
  });

  await check("hands: the Agent's cursor and a trail of where it pointed show on its tab, a press on the cursor pauses it, and off clears the layer", async () => {
    await set("labsHands", true);
    const { token } = await call("POST", "/api/v1/apps/dev.mini.agent/token", {});
    const act = (action, input) => call("POST", "/api/v1/cap/actions.invoke/invoke", { action, input, task: "run_labs_live" }, token);
    const opened = await act("browser.open.v1", { url: `${site}/article` });
    const tabId = opened.output?.tabId;
    assert.ok(tabId, `the agent opened a tab: ${JSON.stringify(opened).slice(0, 200)}`);
    await frame.waitForTimeout(3500);
    // The Agent's tab opens behind the person's (3b8c02a2b6), so watching it work is a press on its row in the sidebar.
    const active = async () => (await call("POST", "/api/v1/actions/invoke", { action: "browser.tabs.list.v1", input: {} })).output?.tabs.find((x) => x.active)?.id;
    assert.notEqual(await active(), tabId, "the person's own tab stays in front");
    await page.locator(`.sidebar [data-entry$="${tabId}"] button.sb-r`).click();
    await until("the Agent's tab in front", async () => (await active()) === tabId);
    await frame.waitForTimeout(1500);
    const snap = await act("browser.snapshot.v1", { tabId });
    const lines = String(snap.output?.outline ?? "").split("\n");
    const refOf = (w) => /\[ref=([^\]]+)\]/.exec(lines.find((l) => l.includes(w)) ?? "")?.[1];
    for (const w of ["The Tide Ledger", "Paragraph 1", "Paragraph 3"]) {
      const r = await act("browser.click.v1", { tabId, ref: refOf(w) });
      assert.equal(r.output?.ok, true, `clicked ${w}: ${JSON.stringify(r).slice(0, 200)}`);
    }
    const layer = frame.locator('[data-testid="hands-layer"]');
    await until("the cursor's press target", async () => (await layer.locator(".hands-grab").count()) === 1);
    assert.ok((await layer.locator(".hands-trail").count()) >= 1, "a trail of where it just pointed");
    await shot("hands");
    await layer.locator(".hands-grab").click();
    await until("the tab says the agent is paused", async () => /The agent is paused/.test(await frame.locator("body").textContent()));
    assert.equal(await layer.locator(".hands-hint").count(), 1, "a short line says what the press did");
    const refused = await act("browser.click.v1", { tabId, ref: refOf("Paragraph 1") });
    assert.equal(refused.error?.code, "conflict", "the paused agent cannot act");
    await frame.getByRole("button", { name: "Resume", exact: true }).click(); await frame.waitForTimeout(800);
    assert.equal((await act("browser.click.v1", { tabId, ref: refOf("Paragraph 3") })).output?.ok, true);
    await until("the cursor again", async () => (await layer.locator(".hands-grab").count()) === 1);
    await set("labsHands", false);
    assert.equal(await layer.locator("*").count(), 0, "nothing of it is left with the switch off");
    assert.equal((await act("browser.click.v1", { tabId, ref: refOf("Paragraph 1") })).output?.ok, true);
    await frame.waitForTimeout(500);
    assert.equal(await layer.locator("*").count(), 0, "and the agent acting draws nothing");
  });
} finally {
  // The Labs page reads every app-owned switch, so apps that are not installed here answer 404 for their settings; the page
  // that asks for the location in a frame without the permission says so on the console. Neither is the Browser's doing.
  const mine = t.errors.filter((e) => !/Failed to load resource: the server responded with a status of 404/.test(e) && !/Permissions policy violation/.test(e));
  await t.close();
  srv.close();
  done(mine);
}
