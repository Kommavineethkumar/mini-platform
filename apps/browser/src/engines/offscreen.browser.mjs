// Run from apps/browser with node ../editor/test/run-browser.mjs src/engines/offscreen.browser.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage();
  await page.route("**/fixture", route => route.fulfill({ contentType: "text/html",
    body: '<div class="eng-surface"><canvas class="eng-canvas"></canvas></div>' }));
  await page.goto(process.env.TEST_BASE_URL + "/fixture");
  const mismatches = await page.evaluate(async () => {
    await import("/src/ui/styles.css");
    const { openSurface, attachCanvas, onFrame } = await import("/src/engines/offscreen.ts");
    const surface = document.querySelector(".eng-surface");
    const canvas = document.querySelector("canvas");
    const s = openSurface("page", "tab", { ack() {}, input() {} });
    attachCanvas("page", canvas);
    const errors = [];
    let seq = 0;
    const paint = async (width, height, scale) => {
      const source = new OffscreenCanvas(width, height);
      const ctx = source.getContext("2d");
      ctx.fillStyle = "#ef521c";
      ctx.fillRect(0, 0, width, height);
      const data = new Uint8Array(await (await source.convertToBlob()).arrayBuffer());
      const drawn = new Promise(resolve => {
        const done = () => { s.listeners.delete(done); resolve(); };
        s.listeners.add(done);
      });
      onFrame({ id: "page", seq: ++seq, mime: "image/png", width, height, scale, data });
      await drawn;
      if (canvas.width !== width || canvas.height !== height) throw Error("Bitmap was resampled");
    };
    // Hold a single frame across a slide, then deliver a late frame with a different scale.
    await paint(1600, 1000, 2);
    for (let i = 0; i <= 32; i++) {
      surface.style.width = (800 + Math.min(i, 32 - i) * 17.25) + "px";
      surface.style.height = "500px";
      if (i === 16) await paint(934, 499, 1);
      if (i === 32) await paint(800, 500, 1);
      await new Promise(requestAnimationFrame);
      const a = surface.getBoundingClientRect(), b = canvas.getBoundingClientRect();
      if (["left", "right", "top", "bottom"].some(k => a[k] !== b[k])) errors.push([i, a.width, b.width, b.height]);
    }
    return errors;
  });
  assert.deepEqual(mismatches, []);
  // Inspect composited pixels, including the very first and last row, while the
  // previous 800 x 500 image is still the only available frame.
  for (const width of [1076, 891, 640, 800]) {
    await page.locator(".eng-surface").evaluate((el, w) => { el.style.width = w + "px"; }, width);
    const png = await page.screenshot({ clip: { x: 0, y: 0, width, height: 500 } });
    const gaps = await page.evaluate(async data => {
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const { width: w, height: h } = image;
      const ctx = new OffscreenCanvas(w, h).getContext("2d");
      ctx.drawImage(image, 0, 0);
      image.close();
      const pixels = ctx.getImageData(0, 0, w, h).data;
      let missing = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] !== 239 || pixels[i + 1] !== 82 || pixels[i + 2] !== 28) missing++;
      }
      return missing;
    }, png.toString("base64"));
    assert.equal(gaps, 0, `Unexpected background pixels at ${width}px`);
  }
} finally {
  await browser.close();
}
