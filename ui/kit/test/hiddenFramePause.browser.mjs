// A hidden frame pauses every animation (tokens.css, I17), whatever the app's own `animation:` shorthand says, and each
// one resumes where it was once the frame is shown again. jsdom has no animation engine, so this runs in real WebKit.
// Run from ui/kit with: pnpm test:browser   (needs the Playwright WebKit build: pnpm exec playwright-core install webkit)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { webkit } from "playwright-core";

const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/tokens.css"), "utf8");
const page = `<!doctype html><html><head><style>${tokens}
@keyframes slide { to { transform: translateX(100px); } }
.loop { width: 10px; height: 10px; }
.inline { animation: slide 2s linear infinite; }
</style></head><body>
<div class="loop inline" id="a"></div>
<div class="loop" id="b" style="animation: slide 2s linear infinite"></div>
</body></html>`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await webkit.launch();
try {
  const tab = await browser.newPage();
  await tab.setContent(page);
  const state = () => tab.evaluate(() => document.getAnimations().map((a) => ({ state: a.playState, at: Number(a.currentTime) })));

  assert.deepEqual((await state()).map((a) => a.state), ["running", "running"], "both loops run while the frame is visible");

  for (const hide of [{ attr: "data-frame-hidden", value: "" }, { attr: "data-frame", value: "hidden" }]) {
    await tab.evaluate(({ attr, value }) => document.documentElement.setAttribute(attr, value), hide);
    const first = await state();
    await sleep(500);
    const later = await state();
    assert.deepEqual(first.map((a) => a.state), ["paused", "paused"], `${hide.attr}: every loop is paused`);
    assert.deepEqual(later.map((a) => a.at), first.map((a) => a.at), `${hide.attr}: currentTime does not advance while hidden`);
    await tab.evaluate(({ attr }) => document.documentElement.removeAttribute(attr), hide);
    await sleep(100);
    const shown = await state();
    assert.deepEqual(shown.map((a) => a.state), ["running", "running"], `${hide.attr}: running again once shown`);
    assert.ok(shown.every((a, i) => a.at >= first[i].at), `${hide.attr}: resumes from where it paused`);
  }
  console.log("hidden-frame pause: ok (WebKit)");
} finally {
  await browser.close();
}
