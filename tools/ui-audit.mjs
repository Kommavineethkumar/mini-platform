// UI audit: measures alignment and usability problems in the rendered shell (not in app iframes).
//
//   node tools/ui-audit.mjs [path/to/mini]          audits the core pages of a fresh host at 4 sizes x 2 themes
//   env: STRICT=1 (exit 1 on any finding)  JSON=out.json  CHROME=<path> (default: see tools/chrome-path.mjs)
//
// As a module: `import { audit, summarize } from "./ui-audit.mjs"`, then `await audit(page)` on any Playwright
// page, which returns findings `{kind, el, detail}` for what is on screen now. Kinds:
//   small-target     interactive element under 24 x 24 px with another target inside its 24 px square (WCAG 2.5.8)
//   text-clipped     text cut off by an overflow: hidden box without an ellipsis
//   h-overflow       a scroll container that scrolls sideways
//   focus-clipped    the focus ring (outline or ring shadow) is cut off by a clipping ancestor
//   icon-off-centre  an icon-only button whose glyph is more than 1 px off its centre
//   row-height       siblings of the same kind (same tag and class) with different heights
//   padding-mismatch siblings of the same kind with different horizontal padding or content inset
//   baseline         two plain text runs on one row whose baselines differ by more than 1.5 px
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Runs inside the page. Pure DOM; returns plain findings. */
export function measure() {
  const out = [];
  const W = innerWidth, H = innerHeight;
  const sig = (el) => {
    if (!el || el === document.body) return "body";
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".") : "";
    const lab = el.getAttribute("aria-label") || el.getAttribute("title") || (el.innerText || "").trim().split("\n")[0].slice(0, 28);
    const land = el.closest("aside.sidebar,.topband,.palette,[role=dialog],[role=menu],.island-card,.toasts,.pane,.gate,aside");
    const where = land && land !== el ? (land.getAttribute("aria-label") || (typeof land.className === "string" ? land.className.split(" ")[0] : land.tagName.toLowerCase())) + " › " : "";
    return `${where}${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${lab ? ` "${lab}"` : ""}`;
  };
  const push = (kind, el, detail) => out.push({ kind, el: sig(el), detail });
  const visRect = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= H || r.left >= W) return null;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none") return null;
    for (let p = el; p; p = p.parentElement) if (getComputedStyle(p).opacity === "0") return null;
    return r;
  };
  /** Topmost at its centre (not covered by a scrim, dialog or another layer). */
  const onTop = (el, r) => {
    const x = Math.min(W - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
  };
  const clipAncestor = (el) => {
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX !== "visible" || s.overflowY !== "visible") return { p, s };
    }
    return null;
  };
  const inner = (p) => { const r = p.getBoundingClientRect(); return { left: r.left + p.clientLeft, top: r.top + p.clientTop, right: r.left + p.clientLeft + p.clientWidth, bottom: r.top + p.clientTop + p.clientHeight }; };

  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=switch], [role=radio], [role=checkbox], [role=option]';
  const targets = [...document.querySelectorAll(SEL)]
    .filter((el) => !el.closest('[aria-hidden="true"], .sr-only, .skip'))
    .map((el) => ({ el, r: visRect(el) }))
    .filter((t) => t.r && onTop(t.el, t.r));

  // ---- hit targets
  for (const { el, r } of targets) {
    if (r.width >= 24 && r.height >= 24) continue;
    if (el.tagName === "A" && el.parentElement && el.parentElement.innerText.trim().length > el.innerText.trim().length + 2) continue; // inline link in text
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const sq = { left: cx - 12, right: cx + 12, top: cy - 12, bottom: cy + 12 };
    const crowd = targets.find((o) => o.el !== el && !o.el.contains(el) && !el.contains(o.el) && o.r.left < sq.right && o.r.right > sq.left && o.r.top < sq.bottom && o.r.bottom > sq.top);
    if (crowd) push("small-target", el, { w: Math.round(r.width), h: Math.round(r.height), near: sig(crowd.el) });
  }

  // ---- text clipping and sideways scrolling
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || el.closest('[aria-hidden="true"], .sr-only, script, style, .skip, option')) continue;
    const er = visRect(el);
    if (!er) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const lines = [...range.getClientRects()].filter((x) => x.width >= 1);
    if (!lines.length) continue;
    // the text's own element can clip too (line clamps, single-line ellipsis)
    const own = getComputedStyle(el);
    const ca = own.overflowX !== "visible" || own.overflowY !== "visible" ? { p: el, s: own } : clipAncestor(el);
    if (!ca) continue;
    // ellipsis on the element or any ancestor up to the clipper means sideways truncation is intended
    let ell = false;
    for (let p = el; p && p !== ca.p.parentElement; p = p.parentElement) if (getComputedStyle(p).textOverflow === "ellipsis" || getComputedStyle(p).webkitLineClamp !== "none") { ell = true; break; }
    const b = inner(ca.p);
    const scrollY = ca.s.overflowY === "auto" || ca.s.overflowY === "scroll";
    let cutX = 0, cutY = 0;
    for (const rr of lines) {
      if ((rr.right > b.right + 1 && rr.left < b.right) || (rr.left < b.left - 1 && rr.right > b.left)) cutX = Math.max(cutX, rr.right - b.right, b.left - rr.left);
      // a line straddling the clip edge is half visible (a line wholly past it is clamped or scrolled away)
      if (!scrollY && ((rr.bottom > b.bottom + 1 && rr.top < b.bottom - 2) || (rr.top < b.top - 1 && rr.bottom > b.top + 2))) cutY = Math.max(cutY, rr.bottom - b.bottom, b.top - rr.top);
    }
    if ((cutX && !ell) || cutY) { seen.add(el); push("text-clipped", el, { axis: cutY ? "y" : "x", by: Math.round(cutY || cutX) }); }
  }
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    if ((s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1 && visRect(el) && !el.matches("textarea, pre, .mono-box, .tbl-wrap")) push("h-overflow", el, { by: el.scrollWidth - el.clientWidth });
  }

  // ---- focus rings
  const prev = document.activeElement;
  for (const { el, r } of targets) {
    if (el.disabled || el.getAttribute("tabindex") === "-1" || el.tagName === "IFRAME") continue;
    try { el.focus({ preventScroll: true, focusVisible: true }); } catch { continue; }
    if (document.activeElement !== el) continue;
    const s = getComputedStyle(el);
    let ext = s.outlineStyle !== "none" ? parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset) : 0;
    for (const m of (s.boxShadow || "").matchAll(/(?:^|,)\s*(?:rgba?\([^)]*\)|#[0-9a-f]+|\w+)?\s*0px 0px 0px (\d+(?:\.\d+)?)px(?!\s*inset)/gi)) ext = Math.max(ext, parseFloat(m[1]));
    if (ext <= 0) continue;
    const ca = clipAncestor(el);
    if (!ca) continue;
    const b = inner(ca.p);
    const p = ca.p, sx = ca.s.overflowX === "auto" || ca.s.overflowX === "scroll", sy = ca.s.overflowY === "auto" || ca.s.overflowY === "scroll";
    // Where the clipper can still scroll that way, focusing scrolls the ring into view: only a ring cut at the end of
    // the scroll range (or by a box that does not scroll) stays cut.
    const canUp = sy && p.scrollTop > 0, canDown = sy && p.scrollTop + p.clientHeight < p.scrollHeight - 1;
    const canLeft = sx && p.scrollLeft > 0, canRight = sx && p.scrollLeft + p.clientWidth < p.scrollWidth - 1;
    const sides = [];
    if (r.left - ext < b.left - 0.5 && !canLeft) sides.push("left");
    if (r.right + ext > b.right + 0.5 && !canRight) sides.push("right");
    if (r.top - ext < b.top - 0.5 && !canUp) sides.push("top");
    if (r.bottom + ext > b.bottom + 0.5 && !canDown) sides.push("bottom");
    if (sides.length) push("focus-clipped", el, { ring: ext, sides: sides.join("+"), by: sig(ca.p) });
  }
  if (prev && prev.focus) try { prev.focus({ preventScroll: true }); } catch { /* ignore */ }
  else document.activeElement?.blur?.();

  // ---- icon centring (icon-only buttons)
  for (const { el, r } of targets) {
    if ((el.innerText || "").trim()) continue;
    const svgs = [...el.querySelectorAll("svg, [data-icon], span[style*='mask']")].map((s) => ({ s, r: s.getBoundingClientRect() })).filter((x) => x.r.width >= 8);
    if (svgs.length !== 1) continue;
    const g = svgs[0].r;
    const dx = (g.left + g.width / 2) - (r.left + r.width / 2), dy = (g.top + g.height / 2) - (r.top + r.height / 2);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) push("icon-off-centre", el, { dx: +dx.toFixed(1), dy: +dy.toFixed(1) });
  }

  // ---- equivalent rows: same parent, same tag and class
  const groups = new Map();
  for (const el of document.querySelectorAll("body *")) {
    const cls = typeof el.className === "string" ? el.className.trim() : "";
    if (!cls || !el.parentElement || el.closest('[aria-hidden="true"]')) continue;
    const r = visRect(el);
    if (!r || r.height < 16 || r.height > 48 || r.width < 60) continue;
    const s = getComputedStyle(el);
    if (s.display !== "flex" && s.display !== "grid" && s.display !== "block") continue;
    const key = el.parentElement;
    const sub = el.tagName + "." + cls.split(/\s+/).filter((c) => !/^(sel|on|dim|active|hot|open|focus|in)$/.test(c)).sort().join(".");
    if (!groups.has(key)) groups.set(key, new Map());
    const m = groups.get(key);
    if (!m.has(sub)) m.set(sub, []);
    m.get(sub).push({ el, r, s });
  }
  const firstInk = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) { if (!n.nodeValue.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); const rr = rg.getBoundingClientRect(); if (rr.width) return rr.left; }
      else if (n.tagName === "svg" || n.tagName === "IMG") { const rr = n.getBoundingClientRect(); if (rr.width) return rr.left; }
      else { const cs = getComputedStyle(n); if (cs.boxShadow !== "none" || (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent")) { const rr = n.getBoundingClientRect(); if (rr.width) return rr.left; } }
    }
    return null;
  };
  for (const [, m] of groups) for (const [, list] of m) {
    if (list.length < 3) continue;
    const hs = list.map((x) => Math.round(x.r.height * 2) / 2);
    const lines = list.map((x) => { const lh = parseFloat(x.s.lineHeight) || 16; return Math.round(x.el.scrollHeight / lh); });
    if (Math.max(...hs) - Math.min(...hs) > 0.5 && Math.max(...lines) <= 1) push("row-height", list[0].el, { heights: [...new Set(hs)] });
    const pads = list.map((x) => `${x.s.paddingLeft}/${x.s.paddingRight}`);
    // deliberate indentation (tree levels): a --l variable or an inline padding
    const lvl = list.map((x) => `${x.el.style.getPropertyValue("--l") || "0"}/${x.el.style.paddingLeft}`);
    if (new Set(lvl).size > 1) continue;
    if (new Set(pads).size > 1) { push("padding-mismatch", list[0].el, { pads: [...new Set(pads)] }); continue; }
    // right- or centre-aligned content starts wherever its width says; compare left-aligned rows only
    if (list.some((x) => /end|right|center/.test(x.s.justifyContent) || /right|center|end/.test(x.s.textAlign))) continue;
    const insets = list.map((x) => { const f = firstInk(x.el); return f === null ? null : Math.round(f - x.r.left); }).filter((v) => v !== null);
    if (insets.length >= 3 && Math.max(...insets) - Math.min(...insets) > 1) push("padding-mismatch", list[0].el, { insets: [...new Set(insets)] });
  }

  // ---- baselines of plain text runs sharing a row
  const ctx = document.createElement("canvas").getContext("2d");
  const ascent = new Map();
  const asc = (s) => { const f = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; if (!ascent.has(f)) { ctx.font = f; ascent.set(f, ctx.measureText("Hg").fontBoundingBoxAscent); } return ascent.get(f); };
  const plain = (el, stop) => { for (let p = el; p && p !== stop; p = p.parentElement) { const s = getComputedStyle(p); if ((s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent") || s.boxShadow !== "none" || p.matches("button, .kbd, .chip, input, select")) return false; } return true; };
  const rows = [...document.querySelectorAll("body *")].filter((el) => { const s = getComputedStyle(el); if (s.display !== "flex" || s.flexDirection !== "row" || s.alignItems !== "center") return false; const r = visRect(el); return r && r.height <= 40 && el.children.length >= 2; });
  for (const row of rows) {
    const runs = [];
    for (const c of row.children) {
      const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      const t = w.nextNode();
      if (!t || !t.nodeValue.trim() || !plain(t.parentElement, row)) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      const rects = rg.getClientRects(); if (!rects.length) continue;
      if (rg.getClientRects().length > 1) continue; // wraps
      const s = getComputedStyle(t.parentElement);
      runs.push({ el: t.parentElement, base: rects[0].top + asc(s), size: s.fontSize });
    }
    if (runs.length < 2) continue;
    const bs = runs.map((x) => x.base);
    const d = Math.max(...bs) - Math.min(...bs);
    if (d > 1.5) push("baseline", row, { off: +d.toFixed(1), runs: runs.map((x) => `${x.size}@${x.base.toFixed(1)}`) });
  }
  return out;
}

/** Audit what is on screen now (the shell document only; app iframes audit themselves). */
export async function audit(page) {
  return page.evaluate(measure);
}

/** Dedupe findings across states: one entry per kind + element signature, with the states it was seen in. */
export function summarize(byState) {
  const map = new Map();
  for (const [state, list] of Object.entries(byState)) for (const f of list) {
    const k = `${f.kind}|${f.el}`;
    if (!map.has(k)) map.set(k, { ...f, states: [] });
    map.get(k).states.push(state);
  }
  const uniq = [...map.values()];
  const counts = {};
  for (const f of uniq) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
  return { counts, total: uniq.length, findings: uniq };
}

// ---------------------------------------------------------------- CLI
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { chromium } = await import("playwright-core");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
  const CHROME = (await import("./chrome-path.mjs")).chromePath();
  const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tmp = mkdtempSync(join(tmpdir(), "mini-audit-"));
  const port = await freePort();
  const H = `http://127.0.0.1:${port}`;
  const host = spawn(BIN, ["serve", "--port", String(port), "--profile", join(tmp, "home"), "--dev"], { env: { ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
  let browser;
  let code = 0;
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(H + "/api/v1/status"); break; } catch { await sleep(100); } }
    const { token } = await (await fetch(H + "/api/v1/dev/shell-token")).json();
    const api = (m, p, b) => fetch(H + p, { method: m, headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json().catch(() => null));
    for (const id of ["dev.mini.notes", "dev.mini.terminal", "dev.mini.browser"]) {
      const r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId: id }, scope: { kind: "user" } });
      if (r?.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.reviewId ?? r.review.id, grants: (r.review.capabilities ?? []).map((c) => c.id) });
    }
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    const byState = {};
    for (const [w, h] of [[1024, 700], [1280, 800], [1440, 900], [1920, 1080]]) for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, colorScheme: theme });
      await page.goto(H + "/");
      await page.waitForSelector("aside.sidebar", { timeout: 15000 });
      for (const [view, params] of [["library"], ["requests"], ["activity"], ["settings", { section: "general" }], ["settings", { section: "models" }], ["settings", { section: "accounts" }], ["map"]]) {
        await api("POST", "/api/v1/views/open", { appId: "core", viewId: view, params });
        await sleep(700);
        byState[`${view}${params ? "-" + params.section : ""}@${w}x${h}-${theme}`] = await audit(page);
      }
      await page.close();
    }
    const sum = summarize(byState);
    console.log(JSON.stringify(sum.counts), `total ${sum.total}`);
    for (const f of sum.findings) console.log(`${f.kind.padEnd(16)} ${f.el}  ${JSON.stringify(f.detail)}  (${f.states.length} states)`);
    if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify(sum, null, 2));
    if (process.env.STRICT === "1" && sum.total) code = 1;
  } finally {
    await browser?.close();
    host.kill();
    rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(code);
}
