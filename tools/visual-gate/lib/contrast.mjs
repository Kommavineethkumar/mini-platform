// Check 4, pixel contrast. Two captures of the same state: A as drawn, B with all text made transparent and icons hidden
// (run.mjs injects the style). Inside each text box the glyph pixels are where A and B differ; the most different one is
// the ink, and the B pixel under it is the local background (gradients, glass and blur included). The CSS colour composited
// on the sampled background is a cross-check: a low pixel ratio with a comfortable CSS ratio is anti-aliasing on thin
// glyphs, recorded as "suspect" rather than a defect.
import { luminance, ratio } from "./png.mjs";

const at = (img, x, y) => { const o = (y * img.width + x) * 4; return [img.data[o], img.data[o + 1], img.data[o + 2]]; };

export function contrastViolations(items, A, B, dsf = 1) {
  const out = [];
  for (const it of items) {
    if (it.disabled) continue;
    const x0 = Math.max(0, Math.floor(it.rect.x * dsf)), y0 = Math.max(0, Math.floor(it.rect.y * dsf));
    const x1 = Math.min(A.width, Math.ceil((it.rect.x + it.rect.w) * dsf)), y1 = Math.min(A.height, Math.ceil((it.rect.y + it.rect.h) * dsf));
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    const n = (x1 - x0) * (y1 - y0); const step = n > 6000 ? Math.ceil(Math.sqrt(n / 6000)) : 1;
    let best = -1, ink = null, under = null; const bgs = [];
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
      const a = at(A, x, y), b = at(B, x, y);
      const d = Math.abs(luminance(a) - luminance(b)) + (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 765 * 0.05;
      if (d > best) { best = d; ink = a; under = b; }
      if (bgs.length < 400) bgs.push(b);
    }
    const bgMed = median(bgs);
    const thr = it.kind === "icon" ? 3 : it.large ? 3 : 4.5;
    let cssRatio = null;
    if (it.color) { const [r, g, b, al] = it.color; const comp = [r * al + bgMed[0] * (1 - al), g * al + bgMed[1] * (1 - al), b * al + bgMed[2] * (1 - al)]; cssRatio = ratio(comp, bgMed); }
    const maxDiff = ink ? Math.max(Math.abs(ink[0] - under[0]), Math.abs(ink[1] - under[1]), Math.abs(ink[2] - under[2])) : 0;
    let pixRatio;
    if (maxDiff < 6) {
      // nothing drawn differs: either the text is invisible on its background or the captures disagree; trust the CSS ratio
      if (cssRatio === null || cssRatio >= 1.6) continue;
      pixRatio = cssRatio;
    } else pixRatio = ratio(ink, under);
    if (pixRatio >= thr) continue;
    const r2 = (x) => Math.round(x * 100) / 100;
    const base = { check: 4, sig: it.sig, sel: it.sel, rect: it.rect, data: { pixel: r2(pixRatio), css: cssRatio === null ? null : r2(cssRatio), ink, bg: under, bgMedian: bgMed.map(Math.round), threshold: thr, kind: it.kind, fs: it.fs, text: it.text } };
    if (it.kind === "text" && cssRatio !== null && cssRatio >= thr + 0.5) { out.push({ ...base, rule: "contrast-suspect-aa", sev: "info", msg: `pixel ${r2(pixRatio)}:1 but CSS colour gives ${r2(cssRatio)}:1 (likely anti-aliasing) for "${it.text}"` }); continue; }
    const sev = it.kind === "icon" || it.large ? (pixRatio < 2 ? "S2" : "S3") : pixRatio < 3 ? "S2" : "S3";
    out.push({ ...base, rule: it.kind === "icon" ? "contrast-icon" : it.large ? "contrast-large-text" : "contrast-text", sev, msg: `${it.kind === "icon" ? "icon" : "text"} contrast ${r2(pixRatio)}:1 < ${thr}:1 (CSS ${cssRatio === null ? "?" : r2(cssRatio)}:1) for "${it.text}"` });
  }
  return out;
}

function median(arr) {
  if (!arr.length) return [0, 0, 0];
  const s = [...arr].sort((a, b) => luminance(a) - luminance(b)); return s[Math.floor(s.length / 2)];
}

/** Style for capture B: text transparent, icons and images hidden, no transitions. */
export const HIDE_INK_CSS = `*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; text-decoration-color: transparent !important; }
svg, img, canvas, video, [class*="icon"] > svg { visibility: hidden !important; }
::placeholder { color: transparent !important; }`;
export const FREEZE_CSS = `*, *::before, *::after { transition: none !important; animation-play-state: paused !important; caret-color: transparent !important; scroll-behavior: auto !important; }`;
