// Editor Labs "Read a log file" (labsLogView) against a running host: the newest lines first, a spike in the strip, problems by
// kind, finding, a trace that opens a file, a bug report with its secrets covered, a file that grows and starts over, a large
// one, and the switch off. The log view never writes; this script does.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const EDITOR = "dev.mini.editor", ON = { labsLogView: true };
const put = (name, text) => writeFileSync(join(t.host.workspace, name), text);
const until = async (what, fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`timed out: ${what}`); };

const DAY = Date.UTC(2026, 11, 24, 8), HOURS = 7;
const stamp = (ms) => new Date(ms).toISOString().replace("T", " ").replace("Z", "");
const TRACE = (n) => `java.lang.IllegalStateException: Gateway said no, token=tk_live_${"9f3Kq7Zx".repeat(3)}${n}
\tat com.acme.orders.PaymentClient.charge(PaymentClient.java:3)
\tat com.acme.orders.OrderService.pay(OrderService.java:42)
\tat jakarta.servlet.http.HttpServlet.service(HttpServlet.java:564)
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:206)
\tat java.base/java.lang.Thread.run(Thread.java:1583)
Caused by: java.net.SocketTimeoutException: Read timed out
\tat java.base/sun.nio.ch.NioSocketImpl.timedRead(NioSocketImpl.java:278)
\t... 14 more`;
const NAMES = ["OrderController : Listing orders for customer", "StockSync : Stock is up to date for shelf", "MailQueue : Sent the receipt for order", "OrderService : Paid order"];
function server() {
  const out = [];
  let t0 = DAY, i = 0;
  const line = (level, words) => out.push(`${stamp(t0)} ${level.padStart(5)} 8123 --- [nio-8080-exec-${i % 9}] c.acme.orders.${words}`);
  while (t0 < DAY + HOURS * 3600e3) {
    // The payment service stops answering at 14:02 and is back six minutes later.
    const minute = (t0 - DAY) / 60e3, bad = minute >= 362 && minute < 368;
    t0 += bad ? 700 : 5000 + ((i * 7919) % 9000); i++;
    if (bad && i % 3 === 0) { line("ERROR", `OrderService : Payment for order ${4000 + i} of ada${i % 5}@example.com failed after ${3000 + (i % 90)} ms`); out.push(TRACE(i % 10)); }
    else if (i % 211 === 0) line("ERROR", `StockSync : Shelf '${["A4", "B1", "C7"][i % 3]}' answered with status 503`);
    else if (i % 37 === 0) line("WARN", `StockSync : Stock for item ${7000 + i} is ${i % 50} s out of date`);
    else line(i % 5 === 0 ? "DEBUG" : "INFO", `${NAMES[i % 4]} ${1000 + i}`);
  }
  return `${out.join("\n")}\n`;
}
const LOG = server();
put("server.log", LOG);
put("catalina.2026-12-24.log", "24-Dec-2026 09:00:01.120 INFO [main] org.apache.catalina.startup.Catalina.start Server startup in [3190] milliseconds\n24-Dec-2026 09:00:04.120 INFO [main] org.apache.catalina.core.StandardService.start Ready\n");
put("access.log.1", Array.from({ length: 600 }, (_, i) => `203.0.113.${i % 90} - - [24/Dec/2026:${String(8 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:11 +0000] "GET /api/orders/${1000 + i} HTTP/1.1" ${i % 40 === 7 ? 502 : i % 23 === 5 ? 404 : 200} ${200 + i} "-" "curl/8.5.0"`).join("\n"));
put("events.jsonl", Array.from({ length: 50 }, (_, i) => JSON.stringify({ time: DAY + i * 61e3, level: i % 9 === 4 ? 50 : 30, name: "orders", msg: i % 9 === 4 ? `Job ${i} failed` : `Job ${i} done` })).join("\n"));
put("notes.txt", "Shopping\nMilk\nBread\nTea\n");
put("empty.log", "");
put("photo.log", Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 31) % 7)));
mkdirSync(join(t.host.workspace, "src/main/java/com/acme/orders"), { recursive: true });
put("src/main/java/com/acme/orders/PaymentClient.java", "class PaymentClient {\n  void charge() {\n    throw new IllegalStateException();\n  }\n}\n");

const row = (f, words) => f.locator('.lg [role="treeitem"]', { hasText: words });
const rows = (f) => f.locator('.lg [role="treeitem"]');
const openFile = async (f, name) => { await f.locator(`.trow[title="${name}"]`).click(); await f.locator(`.tabs [data-tab="${name}"][data-on="true"]`).waitFor(); };
const view = (name, opts = {}) => t.open(EDITOR, { settings: ON, w: 1180, h: 700, params: { path: name }, ...opts });
const mode = (f, name) => f.locator(".lg").getByRole("tab", { name, exact: true }).click();
/** Where the busiest minutes for errors are on the strip. */
const spike = async (f) => {
  const strip = f.locator(".lg-strip"), box = await strip.boundingBox();
  const at = (366 - 0) / (HOURS * 60);
  return { x: box.x, w: box.width, y: box.y + box.height / 2, from: box.x + box.width * (358 / (HOURS * 60)), to: box.x + box.width * (371 / (HOURS * 60)), at: box.x + box.width * at };
};

await check("switch off: a .log is text, and nothing new shows", async () => {
  const { page, frame } = await t.open(EDITOR, { params: { path: "server.log" } });
  await frame.locator(".cm-content").waitFor();
  assert.equal(await frame.getByRole("tab", { name: "Log", exact: true }).count(), 0);
  await page.close();
});

const { page, frame } = await view("server.log");
await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
const clip = () => page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
await check("opens at the newest line, with times, levels and a strip", async () => {
  await rows(frame).last().waitFor();
  await until("the last line in view", async () => (await rows(frame).last().getAttribute("aria-posinset")) === (await rows(frame).last().getAttribute("aria-setsize")));
  assert.ok(await rows(frame).count() < 80);
  await frame.locator(".lg-lane.lg-errors path").waitFor();
  await snap(page, "lines-light");
});
await check("dragging across the spike shows only that stretch, and Problems says what it was", async () => {
  const s = await spike(frame);
  await page.mouse.move(s.at, s.y);
  await frame.locator(".lg-told").waitFor();
  await snap(page, "spike-hover-light");
  await page.mouse.move(s.from, s.y); await page.mouse.down(); await page.mouse.move(s.at, s.y, { steps: 4 }); await page.mouse.move(s.to, s.y, { steps: 4 });
  await snap(page, "spike-drag-light");
  await page.mouse.up();
  await frame.locator(".lg-chip", { hasText: /1[34]:\d\d:00 to 14:\d\d:59/ }).waitFor();
  await snap(page, "spike-lines-light");
  await mode(frame, "Problems");
  await frame.locator(".lg-kind").first().waitFor();
  assert.match(await frame.locator(".lg-kind").first().textContent(), /Payment for order … of … failed after … ms.*SocketTimeoutException in PaymentClient\.charge/);
  await snap(page, "spike-problems-light");
  await frame.getByRole("button", { name: "Show all of the time" }).click();
});
await check("Problems: a few kinds, counted, the most frequent first; a press shows their lines", async () => {
  assert.equal(await frame.getByRole("heading", { name: /2 kinds of error/ }).count(), 1);
  assert.match(await frame.locator(".lg-kind").first().textContent(), /Started at 14:02:/);
  await snap(page, "problems-light");
  const n = Number((await frame.locator(".lg-kind .lg-times").first().textContent()).replace(/,/g, ""));
  assert.equal(n, (LOG.match(/ERROR .*Payment for order/g) ?? []).length);
  await frame.locator(".lg-kind").first().click();
  await frame.locator(".lg-count", { hasText: new RegExp(`^${n.toLocaleString("en-US")} of`) }).waitFor();
});
await check("a trace unfolds by keyboard, and leads to the file it names", async () => {
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight");
  await frame.locator(".lg-thrown", { hasText: "Caused by" }).waitFor();
  await frame.locator(".lg-ref", { hasText: "PaymentClient.java:3" }).waitFor();
  assert.equal(await frame.locator(".lg-ref").count(), 1);
  await snap(page, "trace-light");
});
await check("Copy for a bug report: the words, how often and when, the first one whole, and no secret", async () => {
  await frame.getByRole("button", { name: "Copy for a bug report" }).click();
  await frame.getByText(/^Copied, with \d+ private values covered$/).waitFor();
  const text = await clip();
  if (text) { assert.match(text, /Happened [\d,]+ times, first at 24 Dec, 14:02:/); assert.match(text, /File: server\.log, line [\d,]+/); assert.match(text, /\.\.\. 14 more/); assert.doesNotMatch(text, /9f3Kq7Zx|@example\.com/); console.log(`\n${text.split("\n").slice(0, 12).join("\n")}\n`); }
});
await check("Show around this: every line again, at the same place", async () => {
  const at = await frame.locator('.lg-row[aria-current="true"]').getAttribute("id");
  await frame.getByRole("button", { name: "Show around this" }).click();
  await frame.locator(".lg-chip").waitFor({ state: "detached" });
  assert.equal(await frame.locator('.lg-row[aria-current="true"]').getAttribute("id"), at);
  await snap(page, "around-light");
});
await check("finding: words, a pattern, stepping, and one that is not finished", async () => {
  const find = frame.getByLabel("Find in server.log");
  await find.fill("status 503");
  await until("a count", async () => /^\d+$/.test(await frame.locator(".lg-found").textContent()));
  await page.keyboard.press("Enter");
  await frame.locator('.lg-row[aria-current="true"] mark').waitFor();
  await snap(page, "find-light");
  await find.fill("/shelf '[AB]\\d'/");
  await until("fewer", async () => Number(await frame.locator(".lg-found").textContent()) > 0);
  await find.fill("/shelf (/");
  await frame.getByText("This pattern is not finished. Check its brackets.").waitFor();
  await find.fill("nobody wrote this");
  await frame.getByText("Nothing says “nobody wrote this”", { exact: true }).waitFor();
  await snap(page, "none-light");
  await frame.getByRole("button", { name: "Show every line" }).click();
});
await check("levels, in words", async () => {
  await frame.getByRole("button", { name: /^Levels shown/ }).click();
  await snap(page, "levels-light");
  await frame.getByRole("menuitem", { name: /Only errors and warnings/ }).click();
  await frame.getByRole("button", { name: "Levels shown: Errors, warnings" }).waitFor();
  assert.equal(await frame.locator(".lg-row.lg-info").count(), 0);
  await frame.getByRole("button", { name: /^Levels shown/ }).click();
  await frame.getByRole("menuitem", { name: "All levels" }).click();
});
await check("follows a growing file, waits while the person reads further up, and says when it started over", async () => {
  await frame.getByRole("button", { name: "Follow new lines" }).click({ trial: true });
  await page.mouse.move(600, 560); await page.mouse.wheel(0, 60_000);
  appendFileSync(join(t.host.workspace, "server.log"), "2026-12-24 15:30:00.000  INFO 8123 --- [main] c.acme.orders.OrderService : A brand new line\n");
  await row(frame, "A brand new line").waitFor();
  await page.mouse.wheel(0, -900);
  await until("no longer following", async () => (await frame.getByRole("button", { name: "Follow new lines" }).getAttribute("aria-pressed")) === "false");
  appendFileSync(join(t.host.workspace, "server.log"), Array.from({ length: 12 }, (_, i) => `2026-12-24 15:30:0${i % 9}.000 ERROR 8123 --- [main] c.acme.orders.OrderService : Disk is full\n`).join(""));
  await frame.getByRole("button", { name: "Jump to newest, 12 new" }).waitFor();
  await snap(page, "follow-light");
  await frame.getByRole("button", { name: "Jump to newest, 12 new" }).click();
  await row(frame, "Disk is full").last().waitFor();
  put("server.log", "2026-12-24 16:00:00.000  INFO 8123 --- [main] c.acme.orders.OrderService : A new day\n");
  await frame.getByText("This file was emptied or replaced while it was open.").waitFor();
  await row(frame, "A new day").waitFor();
  await snap(page, "started-over-light");
  put("server.log", LOG);
});
await check("other kinds: Tomcat, requests, JSON lines, an empty one and one that is not text", async () => {
  await openFile(frame, "catalina.2026-12-24.log");
  await row(frame, "Server startup in").waitFor();
  await mode(frame, "Problems");
  await frame.getByText("No errors in this file", { exact: true }).waitFor();
  await snap(page, "no-errors-light");
  await openFile(frame, "access.log.1");
  await row(frame, "GET /api/orders/1599").waitFor();
  await mode(frame, "Problems");
  await frame.getByText("502 GET /api/orders/…").waitFor();
  await snap(page, "requests-light");
  await openFile(frame, "events.jsonl");
  await frame.getByRole("tab", { name: "Log", exact: true }).click();
  await row(frame, "Job 48 done").waitFor();
  await openFile(frame, "notes.txt");
  await frame.locator(".cm-content").waitFor();
  assert.equal(await frame.getByRole("tab", { name: "Log", exact: true }).count(), 0);
  await openFile(frame, "empty.log");
  await frame.getByText("Nothing in this log yet", { exact: true }).waitFor();
  await snap(page, "empty-light");
  await openFile(frame, "photo.log");
  await frame.getByText("This doesn't read as text", { exact: true }).waitFor();
});
await check("a place in a trace opens in the Editor; the log is as it was on the way back", async () => {
  await openFile(frame, "server.log");
  await rows(frame).last().waitFor();
  await mode(frame, "Problems");
  await frame.locator(".lg-kind", { hasText: "Payment" }).click();
  await frame.getByRole("button", { name: "PaymentClient.java:3" }).click();
  await frame.locator(".cm-activeLine", { hasText: "throw new IllegalStateException" }).waitFor();
  await frame.locator('.tabs [data-tab="server.log"] .name').click();
  await frame.locator(".lg-chip").waitFor();
});
await page.close();

await check("dark: lines, problems, a trace", async () => {
  const d = await view("server.log", { theme: "dark" });
  await rows(d.frame).last().waitFor();
  await snap(d.page, "lines-dark");
  await mode(d.frame, "Problems");
  await d.frame.locator(".lg-kind").first().waitFor();
  await snap(d.page, "problems-dark");
  await d.frame.locator(".lg-kind").first().click();
  await d.page.keyboard.press("ArrowRight");
  await d.frame.locator(".lg-thrown").first().waitFor();
  await snap(d.page, "trace-dark");
  await d.page.close();
});
for (const w of [420, 320]) await check(`narrow, ${w}`, async () => {
  const d = await view("server.log", { w, h: 640, theme: w === 320 ? "dark" : "light" });
  await rows(d.frame).last().waitFor();
  await rows(d.frame).nth(5).click();
  await snap(d.page, `narrow-${w}`);
  assert.deepEqual(await d.frame.evaluate(() => { const l = document.querySelector(".lg"), edge = l.getBoundingClientRect().right + 1; return [...l.querySelectorAll(".lg-bar *, .lg-time *, .lg-foot *")].filter((e) => !e.closest(".lg-about, .sr-only") && e.getBoundingClientRect().right > edge).map((e) => e.outerHTML.slice(0, 80)); }), []);
  await mode(d.frame, "Problems");
  await d.frame.locator(".lg-kind").first().waitFor();
  await snap(d.page, `narrow-problems-${w}`);
  await d.page.close();
});
await check("the log is as it was written", async () => { assert.ok(readFileSync(join(t.host.workspace, "server.log"), "utf8") === LOG); });

await t.close();
done(t.errors);
