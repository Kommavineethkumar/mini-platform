// Prompt 36: review a request from a phone, against a disposable Portal, in Chrome with a 390x844 touch viewport.
//
//   cargo build -p mini-portal --example review_fixture
//   node tools/e2e/phone-review.e2e.mjs [--fixture <path to review_fixture>] [--out dir]
//
// The Portal is the real one (crates/mini-portal/examples/review_fixture.rs: temp data dir, random port, 127.0.0.1 only).
// People are made through its own API with throwaway passwords. Nothing here talks to a live service.
// Exit code: 0 all ok, 1 a check failed, 2 Chrome or the fixture is missing (nothing is reported as verified).
//
// What this is NOT: a real phone or a mobile screen reader. Headless Chrome with touch emulation checks layout, targets,
// focus order, the accessibility tree and the behaviour of the page; it cannot tell what VoiceOver or TalkBack announce.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const targetDir = process.env.CARGO_TARGET_DIR ?? join(root, "target");
const fixture = resolve(val("--fixture", process.env.REVIEW_FIXTURE ?? join(targetDir, "debug/examples/review_fixture")));
const outDir = val("--out", process.env.MINI_SHOTS ?? "/tmp/mini-phone-review");
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PW = process.env.PLAYWRIGHT_CORE ?? join(root, "node_modules/playwright-core");
const PASSWORD = "correct horse"; // disposable portal only
const say = (m) => console.log(`[phone-review ${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

if (!existsSync(fixture)) { say(`INCONCLUSIVE: portal fixture not built at ${fixture} (cargo build -p mini-portal --example review_fixture)`); process.exit(2); }
if (!existsSync(CHROME)) { say(`INCONCLUSIVE: Chrome not found at ${CHROME} (set CHROME=)`); process.exit(2); }
if (!existsSync(join(PW, "index.mjs"))) { say(`INCONCLUSIVE: playwright-core not found at ${PW} (set PLAYWRIGHT_CORE=)`); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(PW, "index.mjs")).href);

// ---- checks
const checks = [];
let diagPage = null; // the page a failing check is working on, so a failure says what the screen showed

const must = (cond, message) => { if (!cond) throw new Error(message); };
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); }
  catch (e) {
    let screen = "";
    try { if (diagPage) screen = ` | screen: ${(await diagPage.locator("body").innerText({ timeout: 1500 })).replace(/\s+/g, " ").slice(-450)}`; } catch { /* page gone */ }
    checks.push({ name, status: "fail", ms: Date.now() - t, message: String(e.message ?? e) + screen }); say(`FAIL ${name}: ${String(e.message ?? e).slice(0, 400)}${screen}`);
  }
}

// ---- the disposable portal
const tmp = mkdtempSync(join(tmpdir(), "mini-phone-review-"));
let proc = null, base = "", setupCode = "";
async function startPortal() {
  proc = spawn(fixture, [], { stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; proc.stdout.on("data", (d) => { log += d; }); proc.stderr.on("data", (d) => { log += d; });
  const end = Date.now() + 20000;
  for (;;) {
    const m = /running at (http:\/\/127\.0\.0\.1:\d+)/.exec(log), c = /Setup code: (\S+)/.exec(log);
    if (m && c) { base = m[1]; setupCode = c[1]; return; }
    if (proc.exitCode !== null || Date.now() > end) throw new Error(`fixture did not start:\n${log.slice(-600)}`);
    await sleep(50);
  }
}
async function api(method, path, token, body) {
  const r = await fetch(`${base}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return json;
}
const T = {}; // fixture ids and tokens
const people = { operator: "operator@phone.test", priya: "priya@phone.test", rahul: "rahul@phone.test", mia: "mia@phone.test" };
async function seed() {
  const reg = async (email, invite) => (await api("POST", "/auth/register", null, { email, name: email.split("@")[0], password: PASSWORD, inviteToken: invite ?? null, setupCode: invite ? undefined : setupCode }));
  T.op = (await reg(people.operator)).token;
  T.org = (await api("POST", "/orgs", T.op, { name: "Phone", slug: "phone" })).org.id;
  T.ws = (await api("POST", `/orgs/${T.org}/workspaces`, T.op, { name: "Engineering" })).workspace.id;
  T.project = (await api("POST", `/workspaces/${T.ws}/projects`, T.op, { name: "Mini 1.4" })).project.id;
  for (const who of ["priya", "rahul", "mia"]) {
    const inv = await api("POST", `/orgs/${T.org}/invites`, T.op, { email: people[who], role: "member", workspaceIds: [T.ws] });
    const r = await reg(people[who], inv.token);
    T[who] = r.token; T[`${who}Id`] = r.user.id;
  }
  await api("PUT", `/workspaces/${T.ws}/members`, T.op, { members: [{ userId: T.priyaId, role: "admin" }, { userId: T.rahulId, role: "member" }, { userId: T.miaId, role: "member" }] }); // the approver
  T.tasks = 0;
}
/** A fresh high-risk request with a comment of evidence on it. */
async function newRequest(title) {
  const t = (await api("POST", `/workspaces/${T.ws}/tasks`, T.rahul, { title, notes: "Move the importer to the new queue. Rollback: flip the flag.", risk: "high" })).task;
  await api("POST", `/tasks/${t.id}/comments`, T.rahul, { body: "Benchmarks are in the shared snapshot." });
  await api("POST", `/tasks/${t.id}/request-approval`, T.rahul, { note: "Please review before Friday." });
  return t.id;
}
const getTask = async (id) => (await api("GET", `/tasks/${id}`, T.priya)).task;
const comments = async (id) => (await api("GET", `/tasks/${id}/comments`, T.priya)).comments;

// ---- the phone
const VIEW = { width: 390, height: 844 };
let browser = null;
async function phone(extra = {}) {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "en-US", ...extra });
  // Count every attempt to raise a notification: the page must never do it with a draft in it.
  await context.addInitScript(() => {
    window.__notified = [];
    const Fake = function (title, opts) { window.__notified.push({ title, body: opts && opts.body }); };
    Fake.permission = "default"; Fake.requestPermission = () => Promise.resolve("denied");
    try { Object.defineProperty(window, "Notification", { value: Fake, configurable: true }); } catch { /* ignore */ }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") page.consoleErrors.push(m.text().slice(0, 200)); });
  page.consoleErrors = [];
  page.on("response", (r) => { if (r.url().includes("/portal/v1")) page.consoleErrors.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^.*\/portal\/v1/, "")}`); });
  page.on("requestfailed", (r) => page.consoleErrors.push(`FAILED ${r.method()} ${r.url().slice(-60)} ${r.failure() && r.failure().errorText}`));
  page.errors = errors;
  return { context, page };
}
async function signIn(page, who) {
  await page.getByLabel("Email").fill(people[who]);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).tap();
  try { await page.waitForSelector("#main a.row, #main h1:has-text('Nothing')"); }
  catch (e) { await shot(page, "signin-stuck"); throw new Error(`${e.message.split("\n")[0]} | pageerrors: ${page.errors.join(" ; ").slice(0, 300)} | console: ${page.consoleErrors.join(" ; ")} | page says: ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300)}`); }
}
async function openRequest(page, title) {
  await page.locator("a.row", { hasText: title }).first().tap();
  await page.waitForSelector("#reply");
}
const shot = (page, name) => page.screenshot({ path: join(outDir, `${name}.png`) });
const commentBodies = async (id) => (await comments(id)).map((c) => c.body);

// ---- run
let failed = 0;
try {
  await startPortal();
  await seed();
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  say(`portal ${base}, ${(await browser.version())} at ${VIEW.width}x${VIEW.height} touch`);

  // 1. Sign in on a phone, open the request, read the proposal and its evidence.
  const readTitle = "Move the importer";
  T.read = await newRequest(readTitle);
  const mia = await phone();
  diagPage = mia.page;
  await check("narrow touch screen: the review page opens signed out, no desktop, pairing or terminal asked for", async () => {
    await mia.page.goto(`${base}/review`);
    await mia.page.getByLabel("Email").waitFor();
    const body = (await mia.page.locator("body").innerText()).toLowerCase();
    must(!/pair|terminal|remote/.test(body), `the sign-in page mentions pairing or a terminal: ${body.slice(0, 200)}`);
    await shot(mia.page, "1-sign-in");
  });
  await check("sign in, read the proposal, evidence and discussion; actions that need the desktop are labelled", async () => {
    await signIn(mia.page, "mia");
    await shot(mia.page, "2-list");
    await openRequest(mia.page, readTitle);
    const text = await mia.page.locator("#main").innerText();
    for (const want of ["The proposal", "Rollback: flip the flag.", "Evidence", "Discussion (1)", "Benchmarks are in the shared snapshot.", "Needs the desktop", "Opening the board", "Needs review"]) must(text.includes(want), `missing "${want}"`);
    await shot(mia.page, "3-request");
  });
  await check("focus: opening a request puts focus on its heading; the reply box has a label", async () => {
    const active = await mia.page.evaluate(() => document.activeElement && document.activeElement.id);
    must(active === "title", `focus is on "${active}", not the heading`);
    const label = await mia.page.evaluate(() => { const a = document.getElementById("reply"); return a.labels && a.labels[0] ? a.labels[0].textContent : (a.getAttribute("aria-label") || a.getAttribute("aria-labelledby")); });
    must(label, "the reply box has no label");
  });
  await check("touch targets (44x44 css px), no sideways scroll, text 16px+ so the phone does not zoom in on focus", async () => {
    const r = await mia.page.evaluate(() => {
      const small = [];
      for (const el of document.querySelectorAll("button, a, input, select, textarea, [role=button]")) {
        const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
        if (!b.width || !b.height || cs.visibility === "hidden" || cs.display === "none") continue;
        if (b.height < 43.5 || b.width < 43.5) small.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 24)}" ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
      const fields = [...document.querySelectorAll("input, select, textarea")].map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((n) => n < 16);
      return { small, fields, over: document.documentElement.scrollWidth - window.innerWidth, scale: window.visualViewport.scale };
    });
    must(!r.small.length, `targets under 44px: ${r.small.join("; ")}`);
    must(!r.fields.length, `form text under 16px: ${r.fields.join(",")}`);
    must(r.over <= 0, `the page scrolls sideways by ${r.over}px`);
  });
  await check("zoom: the viewport allows pinch zoom and the layout holds at 200% (195px wide) and at 320px", async () => {
    const meta = await mia.page.evaluate(() => document.querySelector("meta[name=viewport]").content);
    must(!/user-scalable\s*=\s*(no|0)|maximum-scale/i.test(meta), `zoom is restricted: ${meta}`);
    for (const w of [320, 195]) {
      await mia.page.setViewportSize({ width: w, height: 600 });
      const over = await mia.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      must(over <= 1, `sideways scroll of ${over}px at ${w}px wide`);
    }
    await shot(mia.page, "4-zoom-200");
    await mia.page.setViewportSize(VIEW);
  });
  await check("screen reader surface: language, landmarks, one h1, live region, every button and field named (VoiceOver/TalkBack NOT run)", async () => {
    const r = await mia.page.evaluate(() => {
      const unnamed = [...document.querySelectorAll("button, a[href], input, textarea, select")].filter((e) => !((e.labels && e.labels.length) || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || (e.textContent || "").trim() || e.title)).map((e) => e.outerHTML.slice(0, 60));
      const live = document.getElementById("live");
      return { lang: document.documentElement.lang, main: !!document.querySelector("main, [role=main]"), h1: document.querySelectorAll("h1").length, live: live && live.getAttribute("aria-live") || (live && live.getAttribute("role")), unnamed };
    });
    must(r.lang, "no lang on <html>"); must(r.main, "no main landmark"); must(r.h1 === 1, `${r.h1} h1 elements`); must(r.live, "no live region for results"); must(!r.unnamed.length, `unnamed controls: ${r.unnamed.join(" | ")}`);
    writeFileSync(join(outDir, "aria-snapshot.txt"), await mia.page.locator("body").ariaSnapshot());
  });

  // 2. A comment, and a draft that survives.
  await check("draft: typed text survives a reload, is not in the title, the URL or any notification", async () => {
    const draft = "Draft secret: ask about the rollback window";
    await mia.page.locator("#reply").fill(draft);
    await mia.page.reload(); await mia.page.waitForSelector("#reply");
    must((await mia.page.locator("#reply").inputValue()) === draft, "the draft did not come back after a reload");
    const r = await mia.page.evaluate(() => ({ title: document.title, url: location.href, notified: window.__notified.length }));
    must(!r.title.includes("Draft secret") && !r.url.includes("Draft") && !r.url.includes("secret"), `the draft leaked into the title or URL: ${r.title} ${r.url}`);
    must(r.notified === 0, "the page raised a notification");
    const perm = await mia.page.evaluate(() => Notification.permission);
    must(perm === "default", `notification permission is ${perm}`);
  });
  await check("a person who cannot decide taps Approve: told plainly, offered the same words as a comment, nothing decided, draft kept", async () => {
    await mia.page.getByRole("button", { name: "Approve" }).tap();
    const alt = mia.page.getByRole("button", { name: "Send as a comment instead" });
    await alt.waitFor();
    must((await getTask(T.read)).approvalStatus === "pending", "a non-approver decided the request");
    must((await mia.page.locator("#reply").inputValue()).startsWith("Draft secret"), "the draft was lost");
    await alt.tap();
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText));
    must((await commentBodies(T.read)).some((b) => b.startsWith("Draft secret")), "the comment did not arrive");
    must((await getTask(T.read)).approvalStatus === "pending", "still pending after the comment");
    must((await mia.page.locator("#reply").inputValue()) === "", "the box was not cleared after sending");
    await shot(mia.page, "5-comment-sent");
  });

  // 3. Repeated taps.
  const tapsId = await newRequest("Repeated taps request");
  await check("repeated taps: five quick taps on Send comment send exactly one comment", async () => {
    await mia.page.goto(`${base}/review#/t/${tapsId}`); await mia.page.waitForSelector("#reply");
    let posts = 0;
    await mia.page.route(`**/tasks/${tapsId}/comments`, async (route) => { if (route.request().method() === "POST") { posts++; await sleep(700); } await route.continue(); });
    await mia.page.locator("#reply").fill("One tap, please");
    const send = mia.page.getByRole("button", { name: "Send comment" });
    for (let i = 0; i < 5; i++) await send.tap({ timeout: 2000 }).catch(() => {});
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText), null, { timeout: 8000 });
    await mia.page.unroute(`**/tasks/${tapsId}/comments`);
    const mine = (await commentBodies(tapsId)).filter((b) => b === "One tap, please").length;
    must(posts === 1 && mine === 1, `${posts} requests, ${mine} comments stored`);
  });

  // 4. Reconnect during submission: the reply is lost on the way back, in both ways it can be lost.
  await check("reconnect, reply lost: the portal got the comment but the phone never heard; the page checks and does not send twice", async () => {
    await mia.page.locator("#reply").fill("Sent once, even if the reply is lost");
    let lost = true;
    await mia.page.route(`**/tasks/${tapsId}/comments`, async (route) => {
      if (route.request().method() !== "POST" || !lost) return route.continue();
      lost = false; await route.fetch(); await route.abort("connectionreset");
    });
    await mia.page.getByRole("button", { name: "Send comment" }).tap();
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText));
    await mia.page.unroute(`**/tasks/${tapsId}/comments`);
    must((await mia.page.locator("#reply").inputValue()) === "", "the box was not cleared");
    const n = (await commentBodies(tapsId)).filter((b) => b === "Sent once, even if the reply is lost").length;
    must(n === 1, `${n} copies stored`);
  });
  await check("reconnect, request never arrived: the draft is kept, the person taps again, it is stored once", async () => {
    await mia.page.locator("#reply").fill("Lost on the way out");
    let drop = true;
    await mia.page.route(`**/tasks/${tapsId}/comments`, async (route) => {
      if (route.request().method() !== "POST" || !drop) return route.continue();
      drop = false; await route.abort("connectionreset");
    });
    const send = mia.page.getByRole("button", { name: "Send comment" });
    await send.tap();
    await mia.page.waitForFunction(() => /draft is saved/i.test(document.body.innerText));
    must((await mia.page.locator("#reply").inputValue()) === "Lost on the way out", "the draft was lost with the failed request");
    must((await commentBodies(tapsId)).every((b) => b !== "Lost on the way out"), "stored although the request never arrived");
    await send.tap();
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText));
    await mia.page.unroute(`**/tasks/${tapsId}/comments`);
    const n = (await commentBodies(tapsId)).filter((b) => b === "Lost on the way out").length;
    must(n === 1, `${n} copies stored`);
  });
  await check("offline: Send waits with the draft kept; back online it goes through once", async () => {
    await mia.page.locator("#reply").fill("Written in a tunnel");
    await mia.context.setOffline(true);
    await mia.page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await mia.page.getByRole("button", { name: "Send comment" }).tap();
    await mia.page.waitForFunction(() => /offline/i.test(document.body.innerText));
    must((await commentBodies(tapsId)).every((b) => b !== "Written in a tunnel"), "sent while offline");
    await mia.context.setOffline(false);
    await mia.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await mia.page.getByRole("button", { name: "Send comment" }).tap();
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText));
    const n = (await commentBodies(tapsId)).filter((b) => b === "Written in a tunnel").length;
    must(n === 1, `${n} copies stored`);
  });

  // 5. Sign-in interruption.
  await check("sign-in interruption: the session ends mid-submit, the draft stays, sign in again, send once", async () => {
    await mia.page.locator("#reply").fill("Written as the session ended");
    await mia.page.route(`**/tasks/${tapsId}/comments`, (route) => route.request().method() === "POST" ? route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "unauthorized", message: "Sign in" } }) }) : route.continue());
    await mia.page.getByRole("button", { name: "Send comment" }).tap();
    await mia.page.getByLabel("Email").waitFor();
    await mia.page.unroute(`**/tasks/${tapsId}/comments`);
    must((await commentBodies(tapsId)).every((b) => b !== "Written as the session ended"), "sent despite the 401");
    await shot(mia.page, "6-signed-out-mid-submit");
    // Signing in again returns to the request the person was on, not to the list.
    await mia.page.getByLabel("Email").fill(people.mia);
    await mia.page.getByLabel("Password").fill(PASSWORD);
    await mia.page.getByRole("button", { name: "Sign in" }).tap();
    await mia.page.waitForSelector("#reply");
    must((await mia.page.locator("#reply").inputValue()) === "Written as the session ended", "the draft did not come back after signing in");
    await mia.page.getByRole("button", { name: "Send comment" }).tap();
    await mia.page.waitForFunction(() => /Comment sent/.test(document.body.innerText));
    const n = (await commentBodies(tapsId)).filter((b) => b === "Written as the session ended").length;
    must(n === 1, `${n} copies stored`);
  });
  await check("signing out clears this phone's drafts", async () => {
    await mia.page.locator("#reply").fill("Should not outlive the session");
    await mia.page.getByRole("button", { name: "Sign out" }).tap();
    await mia.page.getByLabel("Email").waitFor();
    const left = await mia.page.evaluate(() => Object.keys(localStorage).filter((k) => /review\.draft/.test(k)));
    must(!left.length, `drafts left behind: ${left.join(",")}`);
  });
  await mia.context.close();

  // 6. A request that changed while the phone was offline; request changes as the approver.
  const changedId = await newRequest("Changed while offline");
  const priya = await phone();
  await check("a request changed while the phone was offline: Request changes is refused, nothing is decided, draft kept, latest shown", async () => {
    await priya.page.goto(`${base}/review`); await signIn(priya.page, "priya");
    await openRequest(priya.page, "Changed while offline");
    await priya.page.locator("#reply").fill("Add a rollback test before this ships.");
    await priya.context.setOffline(true);
    await sleep(20);
    await api("PATCH", `/tasks/${changedId}`, T.rahul, { notes: "Move the importer, and also drop the old queue." });
    await priya.context.setOffline(false);
    await priya.page.getByRole("button", { name: "Request changes" }).tap();
    await priya.page.waitForFunction(() => /changed after you opened it/i.test(document.body.innerText));
    must((await getTask(changedId)).approvalStatus === "pending", "the stale decision went through");
    must((await priya.page.locator("#reply").inputValue()).startsWith("Add a rollback test"), "the draft was lost");
    must((await priya.page.locator("#main").innerText()).includes("also drop the old queue"), "the page does not show the latest proposal");
    await shot(priya.page, "7-changed-while-offline");
  });
  await check("after reading the latest, Request changes goes through: request rejected and the reason is in the discussion once", async () => {
    await priya.page.getByRole("button", { name: "Request changes" }).tap();
    await priya.page.waitForFunction(() => /Changes requested\./.test(document.body.innerText));
    must((await getTask(changedId)).approvalStatus === "rejected", "not rejected");
    const n = (await commentBodies(changedId)).filter((b) => b === "Changes requested: Add a rollback test before this ships.").length;
    must(n === 1, `${n} copies of the reason stored`);
    const active = await priya.page.evaluate(() => document.activeElement && document.activeElement.id);
    must(active === "title", `focus is on "${active}" after the result, not the heading`);
    await shot(priya.page, "8-changes-requested");
  });
  await check("no page errors in any session", async () => { must(!priya.page.errors.length && !mia.page.errors.length, [...priya.page.errors, ...mia.page.errors].join(" | ")); });
  await priya.context.close();
} catch (e) {
  checks.push({ name: "run", status: "fail", message: String(e.stack ?? e) }); say(`FAIL run: ${String(e.stack ?? e).slice(0, 800)}`);
} finally {
  try { await browser?.close(); } catch { /* closing */ }
  if (proc && proc.exitCode === null) { proc.kill("SIGTERM"); await sleep(300); }
  failed = checks.filter((c) => c.status !== "ok").length;
  writeFileSync(join(outDir, "checks.json"), JSON.stringify({ chrome: CHROME, viewport: VIEW, checks }, null, 2));
  rmSync(tmp, { recursive: true, force: true });
  say(`${checks.length - failed}/${checks.length} ok — screenshots and checks.json in ${outDir}`);
  process.exit(failed ? 1 : 0);
}
