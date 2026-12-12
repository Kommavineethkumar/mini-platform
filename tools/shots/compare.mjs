#!/usr/bin/env node
// Compares two capture folders (see capture.mjs) image by image and reports identical or the pixel difference.
//
//   node tools/shots/compare.mjs BASE_DIR HEAD_DIR [--diff DIR] [--tolerance N]
//
// Identical files (same sha256) are not decoded. Others are decoded and diffed in Chrome (no image library needed):
// a pixel differs when any channel differs by more than --tolerance (default 0: exact). With --diff, one PNG per differing
// image is written: the head image faded, differing pixels in red. Exit code: 0 all identical, 1 differences or missing files.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { launch } from "./lib.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };

/** The in-page diff. Resolves with counts, the bounding box of the change and the diff image as a data URL. */
const DIFF = async ({ a, b, tolerance, wantImage }) => {
  const load = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const [A, B] = await Promise.all([load(a), load(b)]);
  const w = Math.max(A.width, B.width), h = Math.max(A.height, B.height);
  const data = (img) => { const c = new OffscreenCanvas(w, h); const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
  const da = data(A), db = data(B);
  const out = wantImage ? new ImageData(w, h) : null;
  let diff = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inA = x < A.width && y < A.height, inB = x < B.width && y < B.height;
    let d = inA !== inB;
    if (!d) for (let k = 0; k < 4; k++) if (Math.abs(da.data[i + k] - db.data[i + k]) > tolerance) { d = true; break; }
    if (d) { diff++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (out) {
      if (d) { out.data[i] = 255; out.data[i + 1] = 0; out.data[i + 2] = 60; out.data[i + 3] = 255; }
      else { const g = (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3; out.data[i] = out.data[i + 1] = out.data[i + 2] = 255 - (255 - g) * 0.25; out.data[i + 3] = 255; }
    }
  }
  let image = null;
  if (out && diff) { const c = new OffscreenCanvas(w, h); c.getContext("2d").putImageData(out, 0, 0); const blob = await c.convertToBlob({ type: "image/png" }); image = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }); }
  return { sizeA: [A.width, A.height], sizeB: [B.width, B.height], diff, total: w * h, bbox: diff ? [x0, y0, x1, y1] : null, image };
};

export async function compare(baseDir, headDir, { diffDir = "", tolerance = 0, maxPx = 0, log = console.log } = {}) {
  const read = (d) => JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
  const mb = read(baseDir), mh = read(headDir);
  const names = [...new Set([...Object.keys(mb.files), ...Object.keys(mh.files)])].sort();
  const result = { identical: 0, different: [], noise: [], missing: [], extra: [], browserDiffers: mb.browser !== mh.browser };
  let browser = null, page = null;
  for (const name of names) {
    if (!(name in mh.files)) { result.missing.push(name); continue; }
    if (!(name in mb.files)) { result.extra.push(name); continue; }
    if (mb.files[name] === mh.files[name]) { result.identical++; continue; }
    if (!browser) { browser = await launch(); page = await browser.newPage(); await page.goto("about:blank"); }
    const r = await page.evaluate(DIFF, { a: readFileSync(join(baseDir, name)).toString("base64"), b: readFileSync(join(headDir, name)).toString("base64"), tolerance, wantImage: !!diffDir });
    if (r.diff === 0) { result.identical++; continue; } // bytes differ (PNG encoding) but every pixel is within tolerance
    const entry = { name, pixels: r.diff, percent: +(100 * r.diff / r.total).toFixed(4), bbox: r.bbox, sizes: r.sizeA.join("x") === r.sizeB.join("x") ? r.sizeA.join("x") : `${r.sizeA.join("x")} -> ${r.sizeB.join("x")}` };
    if (diffDir && r.image) { const f = join(diffDir, name.replace(/\//g, "__")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, Buffer.from(r.image.split(",")[1], "base64")); entry.diffImage = f; }
    if (r.diff <= maxPx && r.sizeA.join() === r.sizeB.join()) { result.noise.push(entry); continue; }
    result.different.push(entry);
  }
  if (browser) await browser.close();
  log(`${names.length} images: ${result.identical} identical, ${result.different.length} different, ${result.missing.length} only in base, ${result.extra.length} only in head`);
  if (result.noise.length) log(`${result.noise.length} image(s) differ by at most ${maxPx} px (rounded-corner anti-aliasing under backdrop-filter, a known Chrome raster wobble), not counted as different: ${result.noise.map((n) => `${n.name} ${n.pixels}px`).join(", ")}`);
  if (result.browserDiffers) log(`warning: browser versions differ (${mb.browser} vs ${mh.browser}); differences may be the browser`);
  for (const d of result.different) log(`  DIFF ${d.name}: ${d.pixels} px (${d.percent} %), box ${d.bbox.join(",")}, ${d.sizes}${d.diffImage ? `\n       ${d.diffImage}` : ""}`);
  for (const n of result.missing) log(`  MISSING in head: ${n}`);
  for (const n of result.extra) log(`  EXTRA in head: ${n}`);
  return result;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [base, head] = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !String(all[i - 1] ?? "").startsWith("--"));
  if (!base || !head || !existsSync(join(resolve(base), "manifest.json"))) { console.error("usage: node tools/shots/compare.mjs BASE_DIR HEAD_DIR [--diff DIR] [--tolerance N]"); process.exit(2); }
  const r = await compare(resolve(base), resolve(head), { diffDir: arg("--diff", "") && resolve(arg("--diff")), tolerance: Number(arg("--tolerance", 0)), maxPx: Number(arg("--max-px", 0)) });
  process.exit(r.different.length || r.missing.length || r.extra.length ? 1 : 0);
}
