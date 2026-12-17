// Run from apps/browser with node ../editor/test/run-browser.mjs src/pageImage.browser.mjs
// The page-side script of "Copy image" / "Save image" in a real Chromium: the pixels read back are the pixels drawn; a cross-origin
// picture is reported as unreadable with its box (never an exception); an image under a transparent layer is still found; one still
// loading says so; and nothing in the page is changed.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body style='margin:0'></body>" }));
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  // A known 2x2 picture: red, green / blue, white.
  const png = await page.evaluate(() => {
    const cv = document.createElement("canvas");
    cv.width = 2; cv.height = 2;
    const cx = cv.getContext("2d");
    [["#f00", 0, 0], ["#0f0", 1, 0], ["#00f", 0, 1], ["#fff", 1, 1]].forEach(([c, x, y]) => { cx.fillStyle = c; cx.fillRect(x, y, 1, 1); });
    return cv.toDataURL("image/png");
  });
  await page.route("http://cdn.example.test/**", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from(png.split(",")[1], "base64") }));
  await page.route("http://cdn.example.test/slow.png", async (route) => { await new Promise((r) => setTimeout(r, 4000)); await route.fulfill({ contentType: "image/png", body: Buffer.from(png.split(",")[1], "base64") }).catch(() => {}); });

  await page.evaluate(async () => { window.__m = await import("/src/core/pageImage.ts"); });

  const run = async (opts) => {
    const script = await page.evaluate((o) => window.__m.pageImageScript(o), opts);
    const raw = await page.evaluate(script);
    return page.evaluate((v) => window.__m.pageImageResult(v), raw);
  };
  const place = (html) => page.evaluate((h) => { document.body.innerHTML = h; }, html);
  const loaded = () => page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))).then(() => true));
  const pixels = (picture) => page.evaluate(async (p) => {
    const img = new Image();
    img.src = `data:${p.mediaType};base64,${p.data}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const cx = cv.getContext("2d");
    cx.drawImage(img, 0, 0);
    return { w: cv.width, h: cv.height, px: [...cx.getImageData(0, 0, cv.width, cv.height).data] };
  }, picture);

  // Same document: the exact pixels come back, found by the point.
  await place(`<img id="a" src="${png}" style="position:absolute;left:100px;top:100px;width:200px;height:200px;image-rendering:pixelated">`);
  await loaded();
  let r = await run({ x: 150, y: 150, src: png, maxSide: 8192, cap: 0 });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
  assert.equal(r.picture.mediaType, "image/png");
  let got = await pixels(r.picture);
  assert.deepEqual([got.w, got.h], [2, 2]);
  assert.deepEqual(got.px.slice(0, 4), [255, 0, 0, 255]);
  assert.deepEqual(got.px.slice(12, 16), [255, 255, 255, 255]);

  // Scaled to the longest side asked for.
  await place(`<img src="${png}" style="width:40px">`);
  await loaded();
  r = await run({ x: 5, y: 5, src: png, maxSide: 1, cap: 0 });
  assert.equal(r.ok, true);
  got = await pixels(r.picture);
  assert.deepEqual([got.w, got.h], [1, 1]);

  // A transparent layer over the picture: found by its address.
  await place(`<img src="${png}" style="position:absolute;left:10px;top:10px;width:100px;height:100px"><div style="position:absolute;left:0;top:0;width:300px;height:300px"></div>`);
  await loaded();
  r = await run({ x: 50, y: 50, src: png, maxSide: 8192, cap: 0 });
  assert.equal(r.ok, true, "found through the transparent layer");

  // The page moved on since the press: another picture now sits at the point. The one with the pressed address is read.
  await place(`<img src="${png}" style="position:absolute;left:400px;top:400px;width:50px;height:50px"><img src="http://cdn.example.test/door.png" style="position:absolute;left:10px;top:10px;width:100px;height:100px">`);
  await loaded();
  r = await run({ x: 50, y: 50, src: png, maxSide: 8192, cap: 0 });
  assert.equal(r.ok, true, "reads the picture with the pressed address, not the one now under the point");
  // An address the page does not use by that name: the picture at the point.
  r = await run({ x: 420, y: 420, src: "http://cdn.example.test/other-name.png", maxSide: 8192, cap: 0 });
  assert.equal(r.ok, true, "falls back to the picture at the point");

  // Cross-origin: unreadable, with its box and whether the whole picture shows.
  await place(`<img src="http://cdn.example.test/door.png" style="position:absolute;left:100px;top:100px;width:200px;height:200px">`);
  await loaded();
  r = await run({ x: 150, y: 150, src: "http://cdn.example.test/door.png", maxSide: 8192, cap: 0 });
  assert.deepEqual(r, { ok: false, reason: "tainted", rect: { x: 100, y: 100, w: 200, h: 200 }, visible: true });
  await place(`<img src="http://cdn.example.test/door.png" style="position:absolute;left:700px;top:100px;width:200px;height:200px">`);
  await loaded();
  r = await run({ x: 750, y: 150, src: "http://cdn.example.test/door.png", maxSide: 8192, cap: 0 });
  assert.equal(r.reason, "tainted");
  assert.equal(r.visible, false);

  // Still loading.
  await place(`<img src="http://cdn.example.test/slow.png" style="position:absolute;left:10px;top:10px;width:100px;height:100px">`);
  r = await run({ x: 50, y: 50, src: "http://cdn.example.test/slow.png", maxSide: 8192, cap: 0 });
  assert.equal(r.reason, "unloaded");

  // Nothing there.
  await place("<p>Only text</p>");
  r = await run({ x: 5, y: 5, src: "http://cdn.example.test/gone.png", maxSide: 8192, cap: 0 });
  assert.deepEqual(r, { ok: false, reason: "missing" });

  // A large picture is tried as a JPEG when the PNG passes the cap, on a white ground.
  await place(`<img id="n" style="width:50px">`);
  await page.evaluate(async () => {
    const cv = document.createElement("canvas");
    cv.width = 600; cv.height = 600;
    const cx = cv.getContext("2d");
    const d = cx.createImageData(600, 600);
    for (let i = 0; i < d.data.length; i++) d.data[i] = (i * 2654435761) >>> 24;
    cx.putImageData(d, 0, 0);
    const img = document.getElementById("n");
    img.src = cv.toDataURL("image/png");
    await img.decode();
  });
  r = await run({ x: 5, y: 5, src: "", maxSide: 8192, cap: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.picture.mediaType, "image/jpeg");
  console.log("pageImage browser checks passed");
} finally {
  await browser.close();
}
