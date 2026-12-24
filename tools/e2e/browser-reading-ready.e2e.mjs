// "A few pages ready" (docs/design/reading-ready.md) on the real host, shell and Browser: set up from Read later, words fetched before the
// time from a real site, the list at its time with one notice, reading with the site switched off, exchanging and leaving a page, and the
// next list with no Browser open. Quiet hours, long lists and the rest of the rules are in apps/browser/src/laterReadyRun.test.ts.
// Not in gate-list.txt: Mini fetches only public pages and this never loosens that, so the site answers at a public address that belongs
// to this machine alone (a second address on `lo`, Linux, as root), and it waits for real minutes, about four.
//
//   MINI_READ_SITE=93.184.216.34:8081 pnpm --filter @mini/sdk exec node ../../tools/e2e/browser-reading-ready.e2e.mjs
//   with CHROME, PACKAGES and a release host as in tools/performance/README.md
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [ip, port = "8081"] = (process.env.MINI_READ_SITE ?? "93.184.216.34:8081").split(":");
for (const k of ["NO_PROXY", "no_proxy"]) process.env[k] = `${process.env[k] ?? ""},${ip},127.0.0.1,localhost`;
const { CHROME, sleep, startHost } = await import("../performance/browser-frame-lib.mjs");
const SHOTS = process.env.SHOTS ?? tmpdir(), DAY = 86_400_000;
let failed = 0;
const check = (ok, what, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`); };

const more = (about) => Array.from({ length: 14 }, (_, i) => `The ${["first", "second", "third", "fourth", "fifth", "sixth", "seventh"][i % 7]} thing people ask about ${about} is how long it takes, and the answer is that it depends on the season, the weather and how many of them turn up on the day.`);
const STORIES = {
  bread: ["The bakery that only opens at night", "At two in the morning the lights go on in a side street behind the station. By four there is a queue of nurses, drivers and people who could not sleep."],
  maps: ["Why old maps have sea monsters", "Mapmakers did not draw monsters because they believed in them. They drew them because an empty sea looked unfinished, and unfinished maps did not sell."],
};
const hits = [], cookies = [];
const site = createServer((q, r) => {
  const name = q.url.slice(1);
  hits.push([name, Date.now()]);
  if (q.headers.cookie) cookies.push(name);
  const s = STORIES[name];
  r.setHeader("content-type", "text/html; charset=utf-8");
  if (!s) { r.statusCode = 404; r.end("<title>Not found</title>"); return; }
  r.end(`<!doctype html><html><head><title>${s[0]}</title></head><body><nav><a href="/">Home</a> <a href="/all">All stories</a></nav><article><h1>${s[0]}</h1><p>${s[1]}</p>${more(name).map((p) => `<p>${p}</p>`).join("")}</article><footer>Subscribe to our newsletter</footer></body></html>`);
});
await new Promise((ok) => site.listen(Number(port), ip, ok));
const at = (name) => `http://${ip}:${port}/${name}`;

const pad = (n) => String(n).padStart(2, "0");
const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const day = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const minute = (s) => Math.ceil((Date.now() + s * 1000) / 60_000) * 60_000;
const KEPT = [
  ["tides", "How a harbour keeps time", "Before the clock tower was built, the whole town set its day by the ferry. When the ferry was late, so was everybody.", 11, 3, { block: 4, into: 0, done: 0.45 }],
  ["birds", "What the swifts are doing up there", "Swifts eat, drink and sleep on the wing, and a young one may not land for two years. Nobody saw them do it until very small recorders were made.", 4, 34],
  ["stairs", "A short history of the staircase", "For most of history a staircase was a way to slow people down. Only later did builders start to think about the people who climb them every day.", 9, 52],
  ["soup", "The case for a boring lunch", "Eating the same thing every weekday sounds like giving up. The people who do it say that it is one decision fewer in a day full of them.", 5, 71],
  ["trains", "The night trains are coming back", "Ten years ago the last sleeper left the main station with eleven people on board. This winter you need to book a month ahead.", 14, 90],
];

let h, browser, shown;
try {
  h = await startHost({ engine: false });
  const token = async () => (await h.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance: "probe" })).body.token;
  const kv = async (op, args) => (await h.api("POST", `/api/v1/cap/storage.kv/${op}`, args, await token())).body;
  const get = async (key) => (await kv("get", { key })).value, ready = () => get("browser.laterReady"), list = async () => (await get("browser.readLater")).items;
  const until = async (what, fn, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const v = await fn(); if (v) return v; } check(false, what); return undefined; };
  const now = Date.now();
  const row = (id, title, url, ago, extra = {}) => ({ id, url, title, addedAt: now - ago * DAY, ...extra });
  await kv("set", { key: "browser.readLater", value: { v: 1, items: [
    row("bread", "", at("bread"), 0.2), row("gone", "The page that went away", at("gone"), 0.1), row("maps", "Why old maps have sea monsters", at("maps"), 1),
    ...KEPT.map(([id, title, , minutes, ago, place]) => row(id, title, `https://${id}.example/story`, ago, { minutes, copyAt: now - ago * DAY, ...(place ? { place } : {}) })),
  ] } });
  for (const [id, title, first, , ago] of KEPT) await kv("set", { key: `browser.readLater.copy.${id}`, value: { v: 1, url: `https://${id}.example/story`, title, byline: "", siteName: "", savedAt: now - ago * DAY, blocks: [first, ...more(id)].map((text) => ({ t: "p", text })) } });

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => check(false, "no error in the page", String(e).slice(0, 200)));
    await page.goto(`${h.H}/`);
    await page.waitForSelector("aside.sidebar", { timeout: 20_000 });
    await page.click('button.app-btn[aria-label="Browser"]');
    await sleep(3000);
    return page;
  };
  const page = shown = await open();
  const app = () => page.frames().find((f) => /dev\.mini\.browser/.test(f.url()));
  const shot = async (name) => {
    await sleep(500);
    await page.screenshot({ path: join(SHOTS, `reading-ready-${name}.png`) });
    await page.emulateMedia({ colorScheme: "dark" }); await sleep(500);
    await page.screenshot({ path: join(SHOTS, `reading-ready-${name}-dark.png`) });
    await page.emulateMedia({ colorScheme: "light" }); await sleep(300);
  };
  // ---- set up from Read later
  await page.getByTestId("band-more").first().click();
  await page.getByRole("menuitem", { name: "More…" }).click();
  await page.getByRole("menuitem", { name: "Read later", exact: true }).click();
  const offer = app().getByRole("button", { name: "Have a few ready each morning…" });
  await offer.waitFor({ timeout: 10_000 });
  await shot("1-offer");
  await offer.click();
  const dialog = app().getByRole("dialog");
  await dialog.waitFor({ timeout: 10_000 });
  await shot("2-dialog");
  const time = minute(65);
  await dialog.getByLabel("Time", { exact: true }).fill(hm(time));
  await dialog.getByLabel("Starts").fill(day(time));
  for (let n = 0; n < 3; n++) { await dialog.getByRole("button", { name: "Set time" }).click(); if (await dialog.waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false)) break; }

  // ---- words come before the time, out of sight
  await until("the words of a page without any came before the time", async () => (await list()).some((x) => x.id === "bread" && x.copyAt && x.title === STORIES.bread[0]) && Date.now() < time, time - Date.now());
  check(!(await ready()).pack, "nothing is shown before the time");
  const s = await until("the list is there", async () => { const r = await ready(); return r?.pack && r; }, time - Date.now() + 70_000);
  check(s.pack.at - time >= 0 && s.pack.at - time < 5_000, "on time", { late: s.pack.at - time });
  check(s.day === day(time + DAY), "the next one is tomorrow", s.day);
  check(s.pack.picks.length === 3 && !s.pack.picks.some((p) => p.id === "gone"), "three pages, and not the one that is gone", s.pack.picks.map((p) => `${p.id}: ${p.why}`));
  check((await get("browser.readLater.copy.bread"))?.blocks.some((b) => b.text === STORIES.bread[1]), "the page's own words are kept");
  check(hits.filter(([n]) => n === "gone").length === 1 && hits.every(([n]) => n in STORIES || n === "gone") && !cookies.length, "the site was asked once for each page and nothing else, without cookies", hits.map(([n]) => n));
  await app().getByRole("heading", { name: "Ready to read" }).waitFor({ timeout: 5_000 });
  await shot("3-list");
  await page.setViewportSize({ width: 620, height: 900 }); await shot("3-list-narrow"); await page.setViewportSize({ width: 1280, height: 900 }); await sleep(500);
  const rows = () => app().locator(".lr-row .lr-ti").allTextContents();
  const abouts = await app().locator(".lr-row .lr-about").allTextContents(), words = [...KEPT.map((k) => k[2]), ...Object.values(STORIES).map((x) => x[1])];
  check(abouts.length === 3 && abouts.every((a) => words.some((w) => w.startsWith(a.replace(/…$/, "")))), "each line about a page is the page's own", abouts);

  // ---- with the site switched off
  site.closeAllConnections(); await new Promise((ok) => site.close(ok));
  const first = (await rows())[0];
  const press = async (name) => { const b = app().getByRole("button", { name }).first(); await b.click(); await sleep(900); };
  await press(new RegExp(`^${first}`)).catch(() => {});
  if (!(await app().locator(".rl-read").count())) await app().locator(".lr-row .lnk").first().click();
  await app().locator(".rl-read .reader").waitFor({ timeout: 5_000 }).then(() => check(true, "a page opens with its site switched off", first), () => check(false, "a page opens with its site switched off"));
  await shot("4-reading");
  await press("Back to Read later");

  // ---- exchange one, leave one, and take both back
  const was = await rows();
  await press(`Show another page instead of ${was[1]}`);
  const swapped = await rows();
  check(swapped.length === 3 && swapped[1] !== was[1] && swapped[0] === was[0], "another one instead", swapped);
  await shot("5-another");
  await press("Undo");
  check(JSON.stringify(await rows()) === JSON.stringify(was), "and back");
  await press(`More for ${was[2]}`);
  await app().getByRole("menuitem", { name: "Not today" }).click(); await sleep(900);
  check((await rows()).length === 2 && (await list()).length === 8, "one left for another day stays on Read later");

  // ---- the next one with no Browser open, then New Tab for whoever was away
  await page.locator("aside.sidebar").getByRole("button", { name: /^New tab/ }).first().click(); // or the list itself would be in front when the Browser is back
  await sleep(1500);
  await browser.close(); browser = undefined;
  const next = minute(8), before = await ready();
  await kv("set", { key: "browser.laterReady", value: { ...before, when: { at: hm(next) }, day: day(next), rest: {}, cannot: {} } });
  await h.api("POST", "/api/v1/actions/invoke", { action: "browser.readLater.ready.v1", input: {} });
  const s2 = await until("the next list comes with no Browser open", async () => { const r = await ready(); return r.pack.at >= next && r; }, next - Date.now() + 70_000);
  check(!!s2 && !s2.pack.seen && s2.pack.picks.length === 3, "three pages, although their site is off", s2?.pack.picks.map((p) => p.id));
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const back = shown = await open();
  await back.locator("aside.sidebar").getByRole("button", { name: /^New tab/ }).first().click();
  await sleep(1200); await back.keyboard.press("Escape");
  const frame = () => back.frames().find((f) => /dev\.mini\.browser/.test(f.url())), news = frame().locator(".start-new-row", { hasText: "Your reading is ready" });
  await news.waitFor({ timeout: 5_000 }).then(() => check(true, "it waits on the new tab page"), () => check(false, "it waits on the new tab page"));
  await sleep(400); await back.screenshot({ path: join(SHOTS, "reading-ready-6-new-tab.png") });
  await news.click();
  await frame().getByRole("heading", { name: "Ready to read" }).waitFor({ timeout: 5_000 }).then(() => check(true, "and leads to the list"), () => check(false, "and leads to the list"));
  await until("it is seen", async () => (await ready()).pack.seen, 5_000);
} catch (e) {
  failed++;
  console.log(String(e?.message ?? e).split("\n").slice(0, 3).join(" | "));
  await shown?.screenshot({ path: join(SHOTS, "reading-ready-failed.png") }).catch(() => {});
} finally {
  await browser?.close();
  site.closeAllConnections?.(); site.close();
  await h?.stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
