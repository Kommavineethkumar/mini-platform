// How the Editor's log view (Labs, labsLogView) does with a large file: `node tools/e2e/logview-perf.mjs [--mb 200] [--binary mini]`.
// Writes a made-up Java log of that size into the test workspace, opens it and prints: first lines on screen, all of it read,
// memory, scrolling, finding, and the longest time the page did not answer. Not a check: it only fails when something does not come.
import { openSync, closeSync, writeSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./lib.mjs";

const arg = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? Number(process.argv[i + 1]) : or; };
const MB = arg("--mb", 200), t = await setup();
const file = join(t.host.workspace, "server.log"), fd = openSync(file, "w");
let size = 0, i = 0, at = Date.UTC(2026, 11, 23, 2);
const NAMES = ["OrderController", "OrderService", "StockSync", "MailQueue"];
while (size < MB * 1048576) {
  let part = "";
  for (let n = 0; n < 5000; n++, i++) {
    at += 60 + ((i * 37) % 90);
    const head = new Date(at).toISOString().replace("T", " ").replace("Z", ""), thread = `[nio-8080-exec-${i % 12}]`;
    if (i % 400 === 7) part += `${head} ERROR 8123 --- ${thread} c.acme.orders.OrderService : Payment for order ${100000 + i} failed after ${3000 + (i % 99)} ms\njava.lang.IllegalStateException: Gateway said no\n${Array.from({ length: 18 }, (_, q) => `\tat com.acme.orders.Step${q}.run(Step${q}.java:${40 + q})`).join("\n")}\nCaused by: java.net.SocketTimeoutException: Read timed out\n\t... 14 more\n`;
    else if (i % 130 === 3) part += `${head}  WARN 8123 --- ${thread} c.acme.orders.StockSync : Stock for item ${i % 7000} is out of date by ${i % 60} s\n`;
    else part += `${head}  INFO 8123 --- ${thread} c.acme.orders.${NAMES[i % 4]} : Order ${100000 + i} listed for customer ${i % 977} in ${i % 80} ms from 10.0.${i % 200}.${i % 250}\n`;
  }
  size += writeSync(fd, part);
}
closeSync(fd);
console.log(`${(size / 1048576).toFixed(0)} MB, ${i.toLocaleString("en-US")} entries`);

const { page, frame } = await t.open("dev.mini.editor", { settings: { labsLogView: true }, w: 1180, h: 700 });
const cdp = await page.context().newCDPSession(page);
const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return frame.evaluate(() => performance.memory?.usedJSHeapSize ?? 0); };
const before = await heap();
/** From inside the page: how long between two frames at worst since last asked. */
await frame.evaluate(() => { let last = performance.now(); globalThis.worst = 0; const f = () => { const n = performance.now(); globalThis.worst = Math.max(globalThis.worst, n - last); last = n; requestAnimationFrame(f); }; f(); });
const worst = () => frame.evaluate(() => { const w = globalThis.worst; globalThis.worst = 0; return Math.round(w); });
const row = frame.locator('.lg [role="treeitem"]');
let from = Date.now();
await frame.locator('.trow[title="server.log"]').click();
await row.first().waitFor();
console.log(`first lines after ${Date.now() - from} ms`);
await worst();
await frame.locator(".lg-read").waitFor({ state: "detached", timeout: 180_000 });
console.log(`all of it read after ${((Date.now() - from) / 1000).toFixed(1)} s; longest pause between frames ${await worst()} ms`);
console.log(`memory: ${((await heap() - before) / 1048576).toFixed(0)} MB more JavaScript heap`);
await page.mouse.move(700, 500);
await worst();
from = Date.now();
for (let n = 0; n < 60; n++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(16); }
console.log(`60 turns of the wheel in ${Date.now() - from} ms; longest pause ${await worst()} ms; rows in the page ${await row.count()}`);
const box = await frame.locator(".lg-box").elementHandle();
for (const part of [0.5, 0.1, 0.9]) {
  from = Date.now();
  const was = await row.first().getAttribute("aria-posinset");
  await box.evaluate((el, p) => { el.scrollTop = el.scrollHeight * p; }, part);
  await frame.waitForFunction((old) => document.querySelectorAll(".lg-row").length > 5 && document.querySelector(".lg-row").getAttribute("aria-posinset") !== old && !document.querySelector(".lg-wait"), was);
  console.log(`bar dragged to ${part * 100}%: lines there after ${Date.now() - from} ms, at entry ${await row.first().getAttribute("aria-posinset")}`);
}
from = Date.now();
await frame.getByLabel("Find in server.log").fill("Order 100500 ");
await frame.waitForFunction(() => /^[\d,]+$/.test(document.querySelector(".lg-found")?.textContent ?? ""), undefined, { timeout: 180_000 });
console.log(`words near the start of the file found and all of it looked through in ${((Date.now() - from) / 1000).toFixed(1)} s; longest pause ${await worst()} ms`);
await frame.getByLabel("Find in server.log").fill("");
from = Date.now();
await frame.locator(".lg").getByRole("tab", { name: "Problems", exact: true }).click();
await frame.locator(".lg-kind").first().waitFor();
console.log(`Problems after ${Date.now() - from} ms; longest pause ${await worst()} ms`);
await t.close();
