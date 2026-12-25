// Page updates on the paired phone (docs/design/page-updates-phone.md), on the real host, shell, Browser and Remote, with two phones paired
// on the network: the list, "seen" in both directions, news while a phone is open, no connection, the switch, a phone that may only
// read, one paired for approvals, and one that was let go of. What a watch finds is written straight into the Browser's own storage,
// since Mini watches no page on this computer. Phones are Chrome's phone emulation: a real lock screen is not part of this.
// It needs dev.mini.remote.minipkg beside the Browser's in PACKAGES. Set-up (CHROME, PACKAGES, a host) is tools/performance/README.md's. About a minute.
//
//   pnpm --filter @mini/sdk exec node ../../tools/e2e/phone-page-updates.e2e.mjs
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { CHROME, sleep, startHost } from "../performance/browser-frame-lib.mjs";

const SHOTS = process.env.SHOTS ?? tmpdir(), MIN = 60_000, BROWSER = "dev.mini.browser";
let failed = 0, h, browser;
const check = (ok, what, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`); };
/** How long it took until `fn` held, or false. */
const until = async (fn, ms = 15_000) => { const from = Date.now(); while (Date.now() - from < ms) { if (await Promise.resolve().then(fn).catch(() => false)) return Date.now() - from || 1; await sleep(100); } return false; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  h = await startHost({ engine: false });
  const post = async (path, body = {}) => (await h.api("POST", path, body)).body;
  let r = await post("/api/v1/apps/install", { source: { kind: "file", path: join(process.env.PACKAGES, "dev.mini.remote.minipkg") }, scope: { kind: "user" } });
  if (r.status === "review") r = await post("/api/v1/apps/install/confirm", { reviewId: r.review.id ?? r.review.reviewId, grants: (r.review.capabilities ?? r.review.requested ?? []).map((c) => c.id ?? c.capability) });
  const token = async () => (await post(`/api/v1/apps/${BROWSER}/token`, { instance: "probe" })).token;
  const kv = async (op, args) => (await h.api("POST", `/api/v1/cap/storage.kv/${op}`, args, await token())).body;
  const invoke = async (action, input = {}) => (await post("/api/v1/actions/invoke", { action, input })).output;
  const news = async () => (await invoke("browser.watch.updates.v1")).updates.map((u) => u.title);
  const published = async () => (await h.api("GET", "/api/v1/remote/state")).body.shell.statusItems.some((i) => i.appId === "core.pageupdates");

  const now = Date.now();
  const watch = (id, url, title) => ({ id, url, title, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false, owner: { kind: "person" }, status: "on", createdAt: now - 9e7, updatedAt: now - 9e7, until: now + 9e9, nextAt: now + 9e6, fails: 0, matches: 1, met: false });
  const pages = [watch("w_ferry", "https://ferry.example/times?token=9f3ab1", "Island ferry"), watch("w_hall", "https://hall.example/tickets", "Winter concert"), watch("w_room", "https://library.example/room", "Reading room")];
  let seq = 0;
  const events = [];
  const change = async (id, words, at = Date.now()) => {
    const w = pages.find((p) => p.id === id);
    events.push({ seq: ++seq, kind: "match", at, watch: { id, url: w.url, title: w.title, ask: "" }, quote: words, added: [words] });
    await kv("set", { key: "browser.watch.events", value: { v: 1, next: seq + 1, events } });
    // The Browser brings Mini's sidebar in step after every change to its watches.
    await invoke("browser.watch.edit.v1", { id, tell: "notice" });
  };
  // Whatever the clock says: quiet hours are on by default, and have a check of their own below.
  await h.api("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesQuiet: false });
  await kv("set", { key: "browser.watch.list", value: { v: 1, watches: pages } });
  await change("w_room", "Saturday is free again", now - 300 * MIN);
  await change("w_hall", "Tickets are on sale from 10:00", now - 90 * MIN);
  await change("w_ferry", "The first boat leaves at 06:20", now - 12 * MIN);

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const desk = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await desk.goto(`${h.H}/`);
  await desk.waitForSelector("aside.sidebar", { timeout: 20_000 });
  await post("/api/v1/views/open", { appId: "dev.mini.remote", viewId: "main" });
  await sleep(2500);
  check(!(await published()), "with no phone paired nothing is published");

  const pairing = (scope) => post("/api/v1/remote/pairing/start", { mode: "direct", scope });
  const phone = async (p, colorScheme = "light") => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme });
    await context.addInitScript(() => {
      window.__notices = 0; window.__buzzes = 0;
      try { Object.defineProperty(window, "Notification", { value: class { constructor() { window.__notices++; } }, configurable: true }); } catch { /* it has none */ }
      // A press gives a tick of its own (10 ms), which is not what is counted here.
      navigator.vibrate = (ms) => { if (ms > 50) window.__buzzes++; return true; };
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => check(false, "an error on a phone", String(e).slice(0, 200)));
    await page.goto(`${h.H}/remote/${p.sessionId}#pair=${p.pairCode}`);
    await page.waitForSelector(".mobile", { timeout: 15_000 });
    return page;
  };
  const rows = (p) => p.locator(".pu-title").allInnerTexts();
  const mark = (p, title) => p.getByRole("button", { name: `Mark ${title} as seen` });

  const first = await pairing("full"), one = await phone(first);
  check(await until(async () => same(await rows(one), ["Island ferry", "Winter concert", "Reading room"])), "the phone lists what is new, newest first", await rows(one));
  const second = await post("/api/v1/remote/pairing/rotate"), two = await phone({ ...first, ...second }, "dark");
  check(await until(async () => (await rows(two)).length === 3), "and so does a second one");
  await one.screenshot({ path: join(SHOTS, "phone-updates-1-light.png") });
  await two.screenshot({ path: join(SHOTS, "phone-updates-2-dark.png") });
  check(same(await one.locator("a.pu-open").evaluateAll((x) => x.map((a) => a.getAttribute("href").split("#")[0])), ["https://hall.example/tickets", "https://library.example/room"]), "an address with a key in it stays on the computer");

  await mark(one, "Winter concert").click();
  check((await news()).includes("Winter concert"), "a check mark can still be undone: the computer has not heard of it");
  check(await until(async () => !(await rows(two)).includes("Winter concert") && !(await news()).includes("Winter concert")), "then it is seen on the computer and on the other phone");
  const [opened] = await Promise.all([two.context().waitForEvent("page"), two.locator("a.pu-open", { hasText: "Reading room" }).click()]);
  await opened.close();
  check(await until(async () => !(await rows(one)).includes("Reading room") && !(await news()).includes("Reading room")), "opening a page on a phone is having seen it everywhere");
  await two.locator("button.pu-open", { hasText: "Island ferry" }).click();
  check(await until(() => two.getByText("Island ferry is open on your computer.").count()), "the one that stays home opens on the computer");
  check(await until(async () => !(await rows(one)).length && !(await news()).length), "and is seen there, which clears both phones");
  check(!(await one.locator(".pu").count()), "with nothing new there is no card");

  const buzzes = () => one.evaluate(() => window.__buzzes), pressed = await buzzes();
  await change("w_hall", "Four seats came back");
  check(await until(async () => (await one.locator(".pu").textContent()).includes("Four seats came back")), "news reaches a phone that is open");
  check(await until(async () => (await one.locator(".notice").textContent()) === "Winter concert changed" && (await buzzes()) > pressed), "and is said");
  await sleep(1500);
  check((await buzzes()) - pressed === 1, "once, with one buzz", (await buzzes()) - pressed);
  check((await one.evaluate(() => window.__notices)) === 0 && (await one.title()) === "Remote", "no notification is raised, and the tab's name says nothing of it");

  const clock = (h) => `${String((new Date().getHours() + h + 24) % 24).padStart(2, "0")}:00`;
  await h.api("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesQuiet: true, updatesQuietFrom: clock(-1), updatesQuietTo: clock(2) });
  await until(async () => !(await one.locator(".notice").textContent()));
  await change("w_room", "Friday is free too");
  check(await until(async () => (await rows(one)).includes("Reading room")), "in quiet hours news is in the list");
  await sleep(1000);
  check(!(await one.locator(".notice").textContent()), "and nothing is said of it");
  await h.api("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesQuiet: false });
  await mark(one, "Reading room").click();
  check(await until(async () => !(await news()).includes("Reading room")), "it is marked as seen like the others");

  await one.context().setOffline(true);
  check(await until(() => one.locator(".conn-banner, .mini-banner").count(), 45_000), "a phone without a connection says so");
  await one.locator("a.pu-open").evaluate((a) => { a.addEventListener("click", (e) => e.preventDefault()); a.click(); });
  await one.getByText("It hears what you have seen when it is back.").waitFor();
  const kept = await one.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k.endsWith(".pageupdates"))));
  check(kept.includes("w_hall") && !/concert|hall\.example|seats/.test(kept), "what was seen waits on the phone, without the page's words");
  await one.screenshot({ path: join(SHOTS, "phone-updates-3-offline.png") });
  await one.context().setOffline(false);
  check(await until(async () => !(await news()).length && !(await rows(two)).length, 60_000), "and the computer hears of it when the connection is back");

  await change("w_room", "Sunday is free too");
  check(await until(async () => (await rows(one)).length === 1), "the next change shows");
  await h.api("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesOnPhone: false });
  check(await until(async () => !(await rows(one)).length && !(await rows(two)).length && !(await published())), "turned off, it leaves the phones");
  await h.api("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesOnPhone: true });
  check(await until(async () => (await rows(one)).length === 1), "and comes back");

  const [gone] = (await h.api("GET", "/api/v1/remote/pairing")).body.devices;
  await h.api("DELETE", `/api/v1/remote/pairing/devices/${gone.id}`);
  const out = async (p) => !(await p.locator(".mobile").count());
  check(await until(async () => (await out(one)) !== (await out(two)), 30_000), "a phone that was let go of asks for a code again, and the other goes on");
  const lost = (await out(one)) ? one : two;
  check(!/Reading room|Sunday/.test((await lost.content()) + (await lost.evaluate(() => JSON.stringify(localStorage)))), "nothing of a page is left on it");
  await post("/api/v1/remote/pairing/stop");
  check(await until(async () => !(await published()), 70_000), "with the last phone gone nothing is published");

  const reads = await phone(await pairing("read_only"));
  check(await until(async () => (await rows(reads)).length === 1, 20_000), "a phone that may only read gets the list");
  await sleep(800);
  check(!(await reads.getByRole("button", { name: /^Mark / }).count()) && (await reads.locator("a.pu-open").count()) === 1, "it opens pages and offers no check mark");
  await post("/api/v1/remote/pairing/stop");
  const yes = await phone(await pairing("approvals_only"));
  await sleep(6000);
  check(!/Reading room|Page updates/.test(await yes.content()), "a phone paired for approvals never gets it");
} catch (e) { failed++; console.log("FAIL ", e.stack); } finally { await browser?.close(); await h?.stop?.(); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
