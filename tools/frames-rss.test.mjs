import { strict as assert } from "node:assert";
import { test } from "node:test";
import { macTreeRss } from "./frames-rss.mjs";

test("sums only Chrome descendants, including named renderers", () => {
  const ps = `  2 1 1024 /usr/bin/node
  3 2 2048 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  4 3 3072 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)
  5 3 4096 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)
  8 3 1024 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome Helper (Aperitif Renderer)
  6 1 8192 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  7 2 100 /usr/bin/other
  malformed`;
  assert.deepEqual(macTreeRss(ps, 2), { totalMB: 10, rendererMB: 4, renderers: 2 });
});

test("reports missing Chrome instead of returning zero", () => {
  assert.throws(() => macTreeRss("1 0 100 /usr/bin/node", 1), /No Chrome processes/);
});

test("counts headless shell RSS without inventing a renderer breakdown", () => {
  const ps = `2 1 100 /usr/bin/node
3 2 2048 /tmp/browser/chrome-headless-shell
4 3 3072 /tmp/browser/chrome-headless-shell
5 1 8192 /tmp/browser/chrome-headless-shell`;
  assert.deepEqual(macTreeRss(ps, 2), { totalMB: 5, rendererMB: null, renderers: null });
});
