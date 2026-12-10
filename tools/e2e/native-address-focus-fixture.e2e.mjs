// Checks only the focus fixture page, not Mini or WKWebView. Uses an isolated Chrome profile and loopback.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
const html = await readFile(new URL("./fixtures/native-address-focus.html", import.meta.url));
const server = createServer((_, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(html); });
await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, chromiumSandbox: true, args: ["--no-proxy-server"] });
  const page = await browser.newPage();
  const url = "http://127.0.0.1:" + server.address().port + "/";
  await page.route("**/*", route => route.request().url() === url ? route.continue() : route.abort());
  const input = page.getByRole("textbox", {name: "Page input"});
  const status = page.getByRole("status");
  const passed = "Page received one click, then k.";
  await page.goto(url);
  await input.dispatchEvent("pointerdown", {button: 0});
  await input.dispatchEvent("keydown", {key: "k"});
  await input.dispatchEvent("input", {data: "k"});
  assert.equal(await status.textContent(), "Waiting for a page click.");
  await input.click();
  await input.evaluate(el => el.addEventListener("keydown", event => event.preventDefault(), {once:true}));
  await page.keyboard.press("k");
  assert.equal(await input.inputValue(), "");
  assert.notEqual(await status.textContent(), passed, "a keydown with no insertion must not pass");

  await page.reload();
  await input.click();
  await page.keyboard.press("k");
  assert.equal(await input.inputValue(), "k");
  assert.equal(await status.textContent(), passed);
  await page.keyboard.press("k");
  assert.notEqual(await status.textContent(), passed, "a second key must invalidate the pass");

  await page.reload();
  await input.click();
  await page.keyboard.press("x");
  assert.equal(await status.textContent(), "The first key was not k. Reload and try again.");
  await input.click();
  assert.equal(await status.textContent(), "Repeat the check with one click.");
  assert.equal(page.url(), url);
  console.log("PASS: focus fixture only (not native Mini) (trusted Chrome input, blocked insertion, scripted events, extra key and click)");
} finally {
  try { await browser?.close(); } finally { server.close(); }
}
