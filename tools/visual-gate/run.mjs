#!/usr/bin/env node
// Visual gate runner: walks the manifest matrix against a running throwaway Mini host, runs the invariant checks at every
// state, and writes one JSON record + one screenshot per reached state under <out>/<pass>/<engine>/<cell>/.
// --shard k/n runs every n-th cell (k = 0..n-1) so n processes can share one host.
// Usage: node tools/visual-gate/run.mjs --pass default-grid [--pack night,tint] [--scheme dark] [--size 1440x900]
//        [--config accent-pink] [--surface '^settings'] [--rt <profile>/runtime.json] [--out <dir>] [--fresh] [--plan]
// Resumable: a state whose JSON exists is skipped unless --fresh. See README.md.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readRuntime, launchBrowser, newContext } from "./lib/launch.mjs";
import { guardContext, step, settle, escapeAll, safeClick, dispatch, DENY, parkMouse } from "./lib/driver.mjs";
import { decodePng, diff } from "./lib/png.mjs";
import { contrastViolations, HIDE_INK_CSS, FREEZE_CSS } from "./lib/contrast.mjs";
import { consoleSink, consoleViolations as consoleViolationsFor } from "./lib/console.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INPAGE = fs.readFileSync(path.join(HERE, "checks/inpage.js"), "utf8");
const M = JSON.parse(fs.readFileSync(path.join(HERE, "manifest.json"), "utf8"));

// ---------------------------------------------------------------- args
const args = {};
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith("--")) { const k = a.slice(2); const nx = process.argv[i + 1]; if (!nx || nx.startsWith("--")) args[k] = true; else { args[k] = nx; i++; } } }
const OUT = path.resolve(args.out || process.env.GATE_OUT || "/tmp/claude-502/gate/out");
const RT_PATH = args.rt || process.env.GATE_RT || "/tmp/claude-502/gate/home/runtime.json";
const RESTART = args.restart || process.env.GATE_RESTART || ""; // a script that (re)starts the host; optional
const HOSTLOG = args.hostlog || process.env.GATE_HOSTLOG || "";
const passId = args.pass || "default-grid";
const pass = M.passes[passId]; if (!pass) { console.error(`unknown pass ${passId}; have ${Object.keys(M.passes).join(", ")}`); process.exit(2); }
const list = (v) => (v === undefined || v === true ? null : String(v).split(","));
const fPack = list(args.pack), fScheme = list(args.scheme), fSize = list(args.size), fConfig = list(args.config);
const fSurface = args.surface ? new RegExp(args.surface) : null;
const engine = args.engine || pass.engine || "webkit";
const baselineRes = M.consoleBaseline.map((b) => new RegExp(b.re, "i"));

// ---------------------------------------------------------------- plan
const sizeId = ([w, h]) => `${w}x${h}`;
export function planCells(p = pass) {
  const packs = p.packs === "all" ? M.packs : p.packs; const schemes = p.schemes === "all" ? M.schemes : p.schemes; const sizes = p.sizes === "all" ? M.sizes : p.sizes;
  const configs = p.configs === "options" ? Object.keys(M.configs).filter((c) => c !== "default" && !c.startsWith("stress-")) : p.configs || ["default"];
  const cells = [];
  configs.forEach((config, k) => {
    if (p.pairwise) {
      // pairwise: every pack once per option value; scheme and size rotate so each value meets both schemes, both sizes and every pack
      packs.forEach((pack, i) => { const scheme = schemes[(i + k) % schemes.length]; const size = sizes[(Math.floor(i / schemes.length) + k) % sizes.length]; cells.push({ pack, scheme, size, config }); });
    } else for (const pack of packs) for (const scheme of schemes) for (const size of sizes) cells.push({ pack, scheme, size, config });
  });
  return cells.map((c) => {
    const forced = M.configs[c.config]?.forceScheme; const scheme = forced || c.scheme;
    return { ...c, scheme, engine: p.engine || "webkit", dsf: p.dsf || 1, id: `${c.pack}-${scheme}-${sizeId(c.size)}-${c.config}${p.dsf > 1 ? "@2x" : ""}` };
  }).filter((c, i, a) => a.findIndex((x) => x.id === c.id) === i);
}
function surfacesFor(cell, p = pass) {
  const tiers = new Set(p.tiers || []);
  return M.surfaces.filter((s) => {
    if (s.tier === "apps") return (p.appsTier || []).includes("apps") && (p.appsAt || []).includes(cell.size[0]);
    if (s.tier === "apps-once") return p.appsOnceCell && cell.id.startsWith(p.appsOnceCell);
    return tiers.has(s.tier);
  }).filter((s) => !fSurface || fSurface.test(s.id));
}

// ---------------------------------------------------------------- host
let rt = readRuntime(RT_PATH);
async function hostOk() {
  try { const r = await fetch(`${rt.base}/api/v1/settings`, { headers: { Authorization: `Bearer ${rt.shellToken}` }, signal: AbortSignal.timeout(4000) }); return r.ok; } catch { return false; }
}
async function hostPut(obj) {
  const r = await fetch(`${rt.base}/api/v1/settings`, { method: "PUT", headers: { Authorization: `Bearer ${rt.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify(obj), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`PUT settings ${r.status}`);
}
async function ensureHost(where) {
  if (await hostOk()) return;
  const when = new Date().toISOString();
  let tail = ""; try { if (HOSTLOG) tail = execFileSync("tail", ["-n", "40", HOSTLOG]).toString(); } catch {}
  fs.mkdirSync(OUT, { recursive: true });
  fs.appendFileSync(path.join(OUT, "host-deaths.log"), `\n=== host not answering at ${when} (before ${where})\n${tail}\n`);
  console.error(`HOST DOWN at ${when} before ${where}; log tail saved to host-deaths.log`);
  if (!RESTART) throw new Error("host is down and no --restart script given");
  // One restart at a time: shards that lose the race wait for the winner's host instead.
  const rlock = path.join(OUT, ".restart-lock");
  let mine = false; try { fs.mkdirSync(rlock); mine = true; } catch {}
  if (mine) { try { execFileSync(RESTART, { stdio: "inherit" }); } finally { setTimeout(() => fs.rmSync(rlock, { recursive: true, force: true }), 20000).unref(); } }
  else try { if (Date.now() - fs.statSync(rlock).mtimeMs > 120000) fs.rmSync(rlock, { recursive: true, force: true }); } catch {}
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 1000)); try { rt = readRuntime(RT_PATH); if (await hostOk()) { console.error("host restarted"); return; } } catch {} }
  throw new Error("host did not come back");
}

// ---------------------------------------------------------------- crops
const cropIndexPath = path.join(OUT, "crops", "index.json");
let cropIndex = {}; try { cropIndex = JSON.parse(fs.readFileSync(cropIndexPath, "utf8")); } catch {}
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
async function cropNew(page, viols, cellPack) {
  fs.mkdirSync(path.dirname(cropIndexPath), { recursive: true });
  let n = 0;
  for (const v of viols) {
    if (!v.rect || v.sev === "info") continue;
    const key = `${v.check}|${v.rule}|${v.sig}|${cellPack}`; const k = hash(key);
    if (cropIndex[k]) { v.crop = cropIndex[k]; continue; }
    if (n >= 12) continue;
    const vp = page.viewportSize(); const pad = 24;
    const x = Math.max(0, Math.floor(v.rect.x - pad)), y = Math.max(0, Math.floor(v.rect.y - pad));
    const w = Math.max(8, Math.min(vp.width - x, Math.ceil(v.rect.w + 2 * pad))), h = Math.max(8, Math.min(vp.height - y, Math.ceil(v.rect.h + 2 * pad)));
    if (w <= 0 || h <= 0 || x >= vp.width || y >= vp.height) continue;
    const file = path.join(OUT, "crops", `${k}.png`);
    try { await page.screenshot({ path: file, clip: { x, y, width: Math.min(w, 900), height: Math.min(h, 700) } }); cropIndex[k] = file; v.crop = file; n++; } catch {}
  }
  fs.writeFileSync(cropIndexPath, JSON.stringify(cropIndex));
}

// ---------------------------------------------------------------- one state
async function inject(target) { await target.evaluate(INPAGE); }

async function appFrame(page, appId) {
  // the newest visible iframe whose src or name mentions the app id
  const handles = await page.$$("iframe");
  let best = null;
  for (const h of handles) {
    const info = await h.evaluate((f) => ({ src: f.src || "", title: f.title || "", name: f.name || "", r: f.getBoundingClientRect().toJSON(), app: f.closest("[data-app-id]")?.getAttribute("data-app-id") || "" })).catch(() => null);
    if (!info || info.r.width < 50 || info.r.height < 50) continue;
    if ((info.src + info.title + info.name + info.app).includes(appId.replace("dev.mini.", "")) || (info.src + info.app).includes(appId)) best = { h, info };
  }
  if (!best) return null;
  const frame = await best.h.contentFrame();
  return frame ? { frame, offset: { x: best.info.r.x, y: best.info.r.y } } : null;
}

async function captureState(page, cell, surface, subId, shotPath, ctxInfo) {
  const t0 = Date.now();
  const cfg = M.configs[cell.config] || {};
  const reduced = !!cfg.reducedCheck;
  const errors = [];
  await inject(page).catch((e) => errors.push("inject " + e.message));
  const st = await page.evaluate(() => window.__gate.state()).catch((e) => ({ error: String(e) }));
  const res = await page.evaluate((o) => window.__gate.run(o), { dsf: cell.dsf, reduced }).catch((e) => ({ violations: [], errors: ["run " + e.message] }));
  const violations = res.violations; errors.push(...res.errors);
  // frozen capture A (saved), text boxes, capture B (ink hidden)
  const freeze = await page.addStyleTag({ content: FREEZE_CSS }).catch(() => null);
  await page.waitForTimeout(60);
  const bufA = await page.screenshot({ path: shotPath });
  const items = await page.evaluate(() => window.__gate.collectText()).catch((e) => { errors.push("collect " + e.message); return []; });
  // app frame: checks inside the frame (Playwright reaches sandboxed frames), offset to page coordinates
  let appNote = null;
  if (surface.app) {
    const appId = surface.steps.find((s) => s.view)?.view;
    const af = appId ? await appFrame(page, appId) : null;
    if (af) {
      try {
        await inject(af.frame);
        const ar = await af.frame.evaluate((o) => window.__gate.run(o), { dsf: cell.dsf, reduced, checks: [2, 5, 6, 7, 8, 12] });
        const off = (r) => (r ? { ...r, x: r.x + af.offset.x, y: r.y + af.offset.y } : r);
        violations.push(...ar.violations.map((x) => ({ ...x, rect: off(x.rect), inApp: appId, sig: `[${appId}] ${x.sig}` })));
        const ai = await af.frame.evaluate(() => window.__gate.collectText({ max: 300 }));
        items.push(...ai.map((x) => ({ ...x, rect: off(x.rect), sig: `[${appId}] ${x.sig}`, inApp: appId })));
        appNote = "checked inside frame";
      } catch (e) { appNote = "frame not reachable: " + e.message.slice(0, 120); }
    } else appNote = "app frame not found";
  }
  const hide = await page.addStyleTag({ content: HIDE_INK_CSS }).catch(() => null);
  const hideFrames = [];
  if (surface.app) for (const f of page.frames()) if (f !== page.mainFrame()) { const hnd = await f.addStyleTag({ content: HIDE_INK_CSS + FREEZE_CSS }).catch(() => null); if (hnd) hideFrames.push(hnd); }
  await page.waitForTimeout(60);
  const bufB = await page.screenshot();
  for (const h of [hide, freeze, ...hideFrames]) if (h) await h.evaluate((n) => n.remove()).catch(() => {});
  try {
    const A = decodePng(bufA), B = decodePng(bufB);
    violations.push(...contrastViolations(items, A, B, cell.dsf).map((x) => (x.sig.startsWith("[") ? { ...x, inApp: x.sig.slice(1, x.sig.indexOf("]")) } : x)));
  } catch (e) { errors.push("contrast " + e.message); }
  let palette = null;
  if (surface.palette) palette = await page.evaluate(() => window.__gate.palette()).catch(() => null);
  // config readback: was the cell really in its configuration?
  const expect = { scheme: cell.scheme, ...(cfg.expect || {}) };
  const mismatch = [];
  if (st && !st.error) {
    for (const [k, want] of Object.entries(expect)) { const got = String(st[k] ?? ""); if (k === "textScale" ? Math.abs(parseFloat(got) - parseFloat(want)) > 0.001 : got !== String(want)) mismatch.push(`${k}: want ${want}, got ${got || "(unset)"}`); }
    if (cell.pack !== "classic" && st.pack !== cell.pack) mismatch.push(`pack: want ${cell.pack}, got ${st.pack || "(none)"}`);
    if (cell.pack === "classic" && st.pack && st.pack !== "classic") mismatch.push(`pack: want classic, got ${st.pack}`);
    if (st.w !== cell.size[0] || st.h !== cell.size[1]) mismatch.push(`viewport ${st.w}x${st.h}`);
  }
  await cropNew(page, violations, cell.pack);
  return { violations, errors, state: st, mismatch, palette, appNote, ms: Date.now() - t0 };
}

async function focusWalk(page, n) {
  const out = []; const seen = new Set();
  await page.evaluate(() => { document.activeElement?.blur?.(); });
  await page.mouse.click(2, Math.max(2, page.viewportSize().height - 3)).catch(() => {});
  for (let i = 0; i < n; i++) {
    await page.keyboard.press("Tab"); await page.waitForTimeout(70);
    const f = await page.evaluate(() => window.__gate.focusState()).catch(() => null);
    if (!f || f.none || f.iframe || seen.has(f.sig)) continue; seen.add(f.sig);
    const base = { check: 7, sig: f.sig, sel: f.sel, rect: f.rect, data: f };
    if (!f.visible) out.push({ ...base, rule: "focus-on-hidden", sev: "S2", msg: "Tab moved focus onto something not visible" });
    else if (!f.hasRing) out.push({ ...base, rule: "focus-ring-missing", sev: "S2", msg: `no focus ring (outline ${f.outline}, no box-shadow)` });
    else {
      if (f.clipped > 1) out.push({ ...base, rule: "focus-ring-clipped", sev: "S3", msg: `focus ring cut by ${f.clipped}px by an ancestor's overflow clip`, rect: f.ring });
      if (f.uaColor) out.push({ ...base, rule: "focus-ring-ua-default", sev: "S3", msg: `UA default focus ring (${f.outline})` });
    }
  }
  await page.evaluate(() => { document.activeElement?.blur?.(); });
  return out;
}

async function listTriggers(page, kind, scope) {
  return page.evaluate(({ kind, scope, deny }) => {
    const root = scope ? document.querySelector(scope) || document : document;
    const sel = kind === "tabs" ? "[role=tab]" : '[aria-haspopup]:not([aria-haspopup=false]), [aria-expanded="false"], summary';
    const out = [];
    for (const e of root.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      if (e.closest("[inert]") || e.disabled) continue;
      const name = (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!name || new RegExp(deny, "i").test(name)) continue;
      if (kind === "tabs" && e.getAttribute("aria-selected") === "true" && out.length === 0) { /* still capture: first */ }
      e.setAttribute("data-gate-trigger", String(out.length));
      out.push({ i: out.length, name, kind: e.getAttribute("aria-haspopup") ? "popup" : e.tagName === "SUMMARY" ? "summary" : kind === "tabs" ? "tab" : "expand" });
    }
    return out;
  }, { kind, scope, deny: DENY.source });
}
const slug = (s) => s.toLowerCase().replace(/[0-9]+/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

// ---------------------------------------------------------------- cell
const consoleViolations = (entries) => consoleViolationsFor(entries, baselineRes);

let browser = null, cellsInBrowser = 0;
async function getBrowser() {
  if (browser && (engine !== "chromium") && cellsInBrowser < 12 && browser.isConnected()) { cellsInBrowser++; return browser; }
  if (browser) await browser.close().catch(() => {});
  browser = await launchBrowser(engine); cellsInBrowser = 1; return browser;
}

async function runCell(cell) {
  const surfaces = surfacesFor(cell);
  const dir = path.join(OUT, passId, engine, cell.id);
  const todo = surfaces.filter((s) => args.fresh || !fs.existsSync(path.join(dir, `${s.id}.json`)));
  if (!todo.length) { console.log(`skip ${cell.id} (done)`); return; }
  // --fresh drops the whole cell, so sub-states from an older run that this run does not reopen cannot linger.
  if (args.fresh) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await ensureHost(cell.id);
  const cfg = M.configs[cell.config] || {};
  // The host-synced scheme ("appearance") is pinned back every cell: the live pass drives the real Theme control,
  // which writes it, and a leftover value would override this cell's scheme.
  await hostPut({ appearance: M.hostDefaults.appearance, ...(cfg.host || {}) }).catch((e) => console.error("host settings", e.message));
  const b = await getBrowser();
  const ls = { ...M.baseLs, "mini.theme": JSON.stringify(cell.scheme), ...(cell.pack !== "classic" ? { "mini.themePack": JSON.stringify(cell.pack) } : { "mini.themePack": null }), ...(cfg.ls || {}) };
  const ctx = await newContext(b, rt, { w: cell.size[0], h: cell.size[1], scheme: cell.scheme, dsf: cell.dsf, reducedMotion: cfg.reducedMotion || "no-preference", ls });
  const netLog = []; await guardContext(ctx, { port: rt.port, log: (x) => netLog.push(x) });
  await ctx.addInitScript(() => {
    const rec = () => { const de = document.documentElement; window.__gateFirst = { t: performance.now(), pack: de.getAttribute("data-theme-pack") || "", frame: de.getAttribute("data-frame") || "", dark: de.classList.contains("dark"), cs: getComputedStyle(de).colorScheme, bg: document.body ? getComputedStyle(document.body).backgroundColor : getComputedStyle(de).backgroundColor }; };
    requestAnimationFrame(rec);
  });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  const con = consoleSink(page);
  const t0 = Date.now();
  const cellRec = { cell, startedAt: new Date().toISOString(), surfaces: [] };
  try {
    await page.goto(rt.base + "/", { waitUntil: "load", timeout: 30000 });
    await page.waitForSelector(".shell, [data-frame]", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2200);
    if (cfg.glass) { await page.evaluate(() => window.__MINI_SHELL__?.glass?.({ supported: true, enabled: true, increaseContrast: false })); await page.waitForTimeout(600); }
    await settle(page);
    await inject(page);
    const first = await page.evaluate(() => window.__gateFirst || null);
    const fin = await page.evaluate(() => window.__gate.state());
    cellRec.firstPaint = first; cellRec.settled = fin;
    cellRec.tokens = await page.evaluate(() => window.__gate.tokens()).catch(() => ({}));
    // 10b: flash of the wrong theme on load
    const flash = [];
    if (first) {
      const P = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const d = Math.max(...P(first.bg).map((x, i) => Math.abs(x - (P(fin.bodyBg)[i] ?? x))));
      if ((cell.pack !== "classic" && first.pack !== fin.pack) || d > 40 || first.dark !== (fin.scheme === "dark") && cell.scheme === "dark") flash.push({ check: 10, rule: "first-paint-flash", sev: "S2", sig: `first paint ${first.pack || "classic"}/${first.dark ? "dark" : "light"} bg ${first.bg}`, sel: "html", rect: null, msg: `first painted frame (${Math.round(first.t)}ms) had pack "${first.pack}" ${first.dark ? "dark" : "light"} body ${first.bg}; settled: pack "${fin.pack}" ${fin.scheme} body ${fin.bodyBg}`, data: { first, settled: fin } });
    }
    cellRec.flash = flash;
    let prevNavigated = false;
    for (const s of todo) {
      const ts = Date.now();
      const base = path.join(dir, s.id);
      await escapeAll(page);
      if (prevNavigated) { await dispatch(page, { kind: "view", appId: "dev.mini.dashboard" }).catch(() => {}); await page.waitForTimeout(900); await escapeAll(page, 1); }
      prevNavigated = s.steps.some((x) => x.route || x.view || x.panes || x.synthetic || x.command === "layout.restoreDefault") || !!s.after;
      con.take(); netLog.length = 0;
      const notes = []; let reached = true, stepErr = null;
      for (const st of s.steps) { try { notes.push(await step(page, st)); } catch (e) { reached = false; stepErr = e.message.split("\n")[0].slice(0, 200); break; } }
      if (!reached) {
        fs.writeFileSync(`${base}.json`, JSON.stringify({ cell, surface: s.id, reached: false, error: stepErr, notes }, null, 1));
        console.log(`  ${cell.id} ${s.id} UNREACHED: ${stepErr}`);
        if (s.after) for (const st of s.after) await step(page, st).catch(() => {});
        continue;
      }
      await settle(page);
      const cap = await captureState(page, cell, s, null, `${base}.png`);
      if (s.focusWalk && cell.config === "default" && cell.dsf === 1) cap.violations.push(...(await focusWalk(page, s.focusWalk)));
      const cons = con.take(); cap.violations.push(...consoleViolations(cons));
      if (s.id === "home") cap.violations.push(...flash);
      const rec = { cell, surface: s.id, reached: true, synthetic: !!s.synthetic, notes, ...cap, console: cons, net: netLog.splice(0), shot: `${base}.png`, ms: Date.now() - ts };
      fs.writeFileSync(`${base}.json`, JSON.stringify(rec));
      cellRec.surfaces.push(s.id);
      console.log(`  ${cell.id} ${s.id} ${cap.violations.filter((v) => v.sev !== "info").length} viol ${cap.mismatch.length ? "MISMATCH " + cap.mismatch.join("; ") : ""} ${Date.now() - ts}ms`);
      // expansions: every popup trigger / expander / tab on this surface becomes its own state
      if (s.expand && (!pass.expandAt || pass.expandAt.includes(cell.size[0]))) {
        const trig = await listTriggers(page, s.expand, s.expandScope);
        const limit = s.expandLimit || 14;
        for (const t of trig.slice(0, limit)) {
          const subId = `${s.id}~${t.kind}-${slug(t.name)}`;
          const sb = path.join(dir, subId);
          if (!args.fresh && fs.existsSync(`${sb}.json`)) continue;
          const ts2 = Date.now(); con.take();
          try {
            // the previous sub-state's Escape can close the surface itself (the palette closes on Escape once focus left its
            // field): open it again with the surface's own steps, then mark its triggers afresh
            if (s.expandScope && !(await page.locator(s.expandScope).count())) {
              for (const st of s.steps) await step(page, st).catch(() => {});
              await settle(page, { max: 1000, extra: 150 });
              await listTriggers(page, s.expand, s.expandScope);
            }
            const before = await page.evaluate((O) => document.querySelectorAll(O).length, "[role=menu],[role=dialog],[role=listbox],.mini-menu,[role=tooltip]");
            const loc = page.locator(`[data-gate-trigger="${t.i}"]`).first();
            if (process.env.GATE_DEBUG) console.log("TRIGDBG", t.i, t.name, JSON.stringify(await page.evaluate((sc) => ({ pal: [...document.querySelectorAll(sc)].map((e) => e.tagName + "." + e.className.toString().slice(0, 30)), marked: [...document.querySelectorAll("[data-gate-trigger]")].map((e) => e.getAttribute("data-gate-trigger") + ":" + e.textContent.trim().slice(0, 10)), active: document.activeElement?.tagName + "." + (document.activeElement?.className || "").toString().slice(0, 30) }), s.expandScope || "body")));
            if (!(await loc.count())) { // the surface re-rendered: list again
              await listTriggers(page, s.expand, s.expandScope);
            }
            await safeClick(page.locator(`[data-gate-trigger="${t.i}"]`).first(), { timeout: 2500 });
            await page.waitForTimeout(450); await settle(page, { max: 1000, extra: 150 });
            const after = await page.evaluate((O) => document.querySelectorAll(O).length, "[role=menu],[role=dialog],[role=listbox],.mini-menu,[role=tooltip]");
            const cap2 = await captureState(page, cell, s, subId, `${sb}.png`);
            cap2.violations.push(...consoleViolations(con.take()));
            fs.writeFileSync(`${sb}.json`, JSON.stringify({ cell, surface: subId, parent: s.id, trigger: t, reached: true, opened: after > before, ...cap2, shot: `${sb}.png`, ms: Date.now() - ts2 }));
            console.log(`    ${subId} ${cap2.violations.filter((v) => v.sev !== "info").length} viol${after > before ? " (overlay)" : ""}`);
          } catch (e) {
            fs.writeFileSync(`${sb}.json`, JSON.stringify({ cell, surface: subId, parent: s.id, trigger: t, reached: false, error: e.message.split("\n")[0].slice(0, 200) }));
          }
          // close: Escape; an expander that stayed open is pressed again
          await page.keyboard.press("Escape").catch(() => {}); await page.waitForTimeout(150);
          if (t.kind === "expand" || t.kind === "summary") { const l = page.locator(`[data-gate-trigger="${t.i}"][aria-expanded="true"], details[open] > summary[data-gate-trigger="${t.i}"]`).first(); if (await l.count()) await l.click({ timeout: 1500 }).catch(() => {}); }
          await page.keyboard.press("Escape").catch(() => {}); await parkMouse(page);
          await page.waitForTimeout(120);
        }
      }
      if (s.after) for (const st of s.after) await step(page, st).catch(() => {});
    }
  } catch (e) {
    cellRec.error = e.message.split("\n")[0];
    console.error(`CELL ERROR ${cell.id}: ${cellRec.error}`);
  } finally {
    cellRec.ms = Date.now() - t0;
    fs.writeFileSync(path.join(dir, "_cell.json"), JSON.stringify(cellRec));
    await ctx.close().catch(() => {});
    if (cfg.host) { const reset = {}; for (const k of Object.keys(cfg.host)) reset[k] = M.hostDefaults[k] ?? null; await hostPut(reset).catch((e) => console.error("host settings reset", e.message)); }
    if (engine === "chromium") { await browser?.close().catch(() => {}); browser = null; }
  }
  console.log(`cell ${cell.id} done in ${Math.round((Date.now() - t0) / 1000)}s`);
}

// ---------------------------------------------------------------- live switch pass (check 10)
async function runLive(cell) {
  const dir = path.join(OUT, passId, engine, cell.id); fs.mkdirSync(dir, { recursive: true });
  if (!args.fresh && fs.existsSync(path.join(dir, "live.json"))) { console.log(`skip ${cell.id}`); return; }
  await ensureHost(cell.id);
  const b = await getBrowser();
  const other = cell.scheme === "light" ? "dark" : "light";
  // start in the other scheme and the previous pack, switch live to the target, then reload and compare
  const prevPack = M.packs[(M.packs.indexOf(cell.pack) + 1) % M.packs.length];
  const ls = { ...M.baseLs, "mini.theme": JSON.stringify(other), ...(prevPack !== "classic" ? { "mini.themePack": JSON.stringify(prevPack) } : { "mini.themePack": null }) };
  const ctx = await newContext(b, rt, { w: cell.size[0], h: cell.size[1], scheme: cell.scheme, dsf: 1, ls });
  const netLog = []; await guardContext(ctx, { port: rt.port, log: (x) => netLog.push(x) });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  const rec = { cell, steps: [], violations: [] };
  try {
    await page.goto(rt.base + "/", { waitUntil: "load" }); await page.waitForTimeout(2500); await settle(page);
    // live: scheme through the shell's own setter path (localStorage + storage event the shell listens to is not used; Quick Style/Appearance write the same keys)
    await page.evaluate(({ scheme, pack }) => {
      localStorage.setItem("mini.theme", JSON.stringify(scheme));
      if (pack === "classic") localStorage.removeItem("mini.themePack"); else localStorage.setItem("mini.themePack", JSON.stringify(pack));
      window.dispatchEvent(new StorageEvent("storage", { key: "mini.themePack" })); window.dispatchEvent(new StorageEvent("storage", { key: "mini.theme" }));
    }, { scheme: cell.scheme, pack: cell.pack });
    // drive the real controls: Settings > Appearance theme pack select and Theme segment
    await dispatch(page, { kind: "route", route: "settings/appearance" }); await page.waitForTimeout(1200);
    const picked = await page.evaluate(({ scheme, pack }) => {
      const notes = [];
      for (const s of document.querySelectorAll("select")) {
        const opt = [...s.options].find((o) => o.value === pack || (pack === "classic" && /^(classic|mini|default|)$/i.test(o.value)));
        if (opt && [...s.options].some((o) => /night|tint|poster/.test(o.value))) { s.value = opt.value; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); notes.push("pack select " + opt.value); break; }
      }
      const label = scheme === "dark" ? "Dark" : "Light";
      const b = [...document.querySelectorAll("button,[role=radio],[role=tab]")].find((e) => (e.textContent || "").trim() === label && e.getBoundingClientRect().width > 0);
      if (b) { b.click(); notes.push("scheme " + label); }
      return notes;
    }, { scheme: cell.scheme, pack: cell.pack });
    rec.steps.push(...picked);
    await page.waitForTimeout(1200);
    await dispatch(page, { kind: "view", appId: "dev.mini.dashboard" }); await page.waitForTimeout(1500); await escapeAll(page); await settle(page);
    await page.addStyleTag({ content: FREEZE_CSS });
    const liveBuf = await page.screenshot({ path: path.join(dir, "live.png") });
    await inject(page); const liveState = await page.evaluate(() => window.__gate.state());
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(2500); await settle(page); await escapeAll(page); await settle(page);
    await page.addStyleTag({ content: FREEZE_CSS });
    const reloadBuf = await page.screenshot({ path: path.join(dir, "reload.png") });
    await inject(page); const reloadState = await page.evaluate(() => window.__gate.state());
    const d = diff(decodePng(liveBuf), decodePng(reloadBuf), 28);
    rec.liveState = liveState; rec.reloadState = reloadState; rec.diff = d;
    const stateDiff = ["pack", "scheme", "frame", "bodyBg", "colorScheme"].filter((k) => liveState[k] !== reloadState[k]).map((k) => `${k}: live ${liveState[k]} / reload ${reloadState[k]}`);
    if (stateDiff.length) rec.violations.push({ check: 10, rule: "live-vs-reload-state", sev: "S2", sig: `live switch to ${cell.pack}/${cell.scheme} differs after reload: ${stateDiff.map((s) => s.split(":")[0]).join(",")}`, sel: "html", rect: null, msg: stateDiff.join("; ") });
    if (d.frac > 0.02) rec.violations.push({ check: 10, rule: "live-vs-reload-pixels", sev: d.frac > 0.1 ? "S2" : "S3", sig: `live switch to ${cell.pack} ${cell.scheme} ≠ reload`, sel: "", rect: d.box ? { x: d.box[0], y: d.box[1], w: d.box[2] - d.box[0], h: d.box[3] - d.box[1] } : null, msg: `${(d.frac * 100).toFixed(1)}% of pixels differ between the live-switched and the reloaded window (box ${d.box})`, data: d });
    if (liveState.pack !== (cell.pack === "classic" ? liveState.pack : cell.pack)) rec.violations.push({ check: 10, rule: "live-switch-not-applied", sev: "S3", sig: "live pack switch through Settings did not apply", sel: "", rect: null, msg: `wanted ${cell.pack}, live state ${liveState.pack}` });
  } catch (e) { rec.error = e.message.split("\n")[0]; }
  rec.net = netLog;
  fs.writeFileSync(path.join(dir, "live.json"), JSON.stringify(rec));
  await hostPut({ appearance: M.hostDefaults.appearance }).catch((e) => console.error("host settings reset", e.message));
  await ctx.close().catch(() => {});
  if (engine === "chromium") { await browser?.close().catch(() => {}); browser = null; }
  console.log(`live ${cell.id}: ${rec.violations.length} viol ${rec.error || ""} diff ${(rec.diff?.frac * 100 || 0).toFixed(1)}%`);
}

// ---------------------------------------------------------------- main
const [shardK, shardN] = args.shard ? String(args.shard).split("/").map(Number) : [0, 1];
const cells = planCells().filter((c) => (!fPack || fPack.includes(c.pack)) && (!fScheme || fScheme.includes(c.scheme)) && (!fSize || fSize.includes(sizeId(c.size))) && (!fConfig || fConfig.includes(c.config))).filter((c, i) => i % shardN === shardK);
// Shards share one host: configurations that write host settings would race, so they refuse to shard.
if (shardN > 1 && cells.some((c) => M.configs[c.config]?.host)) { console.error("this selection writes host settings; run it unsharded"); process.exit(2); }
if (args.plan) {
  let states = 0; for (const c of cells) states += surfacesFor(c).length;
  console.log(JSON.stringify({ pass: passId, cells: cells.length, baseStates: states }));
  process.exit(0);
}
const lock = path.join(OUT, shardN > 1 ? `.lock-${passId}-${shardK}of${shardN}` : ".lock");
fs.mkdirSync(OUT, { recursive: true });
if (fs.existsSync(lock)) { const pid = Number(fs.readFileSync(lock, "utf8")); let alive = false; try { process.kill(pid, 0); alive = true; } catch {} if (alive) { console.error(`another run (pid ${pid}) holds ${lock}`); process.exit(3); } }
fs.writeFileSync(lock, String(process.pid));
const T0 = Date.now();
process.on("exit", () => { try { fs.unlinkSync(lock); } catch {} });
process.on("SIGINT", () => process.exit(130)); process.on("SIGTERM", () => process.exit(143));
try {
  for (const c of cells) { if (pass.type === "live") await runLive(c); else await runCell(c); }
} finally { await browser?.close().catch(() => {}); }
console.log(`pass ${passId}: ${cells.length} cells in ${Math.round((Date.now() - T0) / 1000)}s`);
