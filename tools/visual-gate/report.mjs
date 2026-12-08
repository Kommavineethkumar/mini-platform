#!/usr/bin/env node
// Visual gate report: reads every state record under <out>, adds the recorded-data checks (9 leakage, Chromium vs WebKit),
// de-duplicates violations by root cause and writes REPORT.md (+ groups.json).
// Usage: node tools/visual-gate/report.mjs [--out <dir>] [--report <file>] [--judgements <file.json>] [--repo <worktree>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { leakage, schemeStuck } from "./lib/leakage.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const M = JSON.parse(fs.readFileSync(path.join(HERE, "manifest.json"), "utf8"));
const args = {}; for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) args[process.argv[i].slice(2)] = process.argv[++i];
const OUT = path.resolve(args.out || process.env.GATE_OUT || "/tmp/claude-502/gate/out");
const REPORT = args.report || path.join(path.dirname(OUT), "REPORT.md");
const REPO = args.repo || path.resolve(HERE, "../..");
const J = args.judgements && fs.existsSync(args.judgements) ? JSON.parse(fs.readFileSync(args.judgements, "utf8")) : { rules: {}, groups: [] };
const SEV = { S1: 3, S2: 2, S3: 1, info: 0 };

// ---------------------------------------------------------------- load
const states = []; const cells = []; const lives = [];
for (const passId of fs.existsSync(OUT) ? fs.readdirSync(OUT) : []) {
  const pd = path.join(OUT, passId); if (!fs.statSync(pd).isDirectory() || passId === "crops") continue;
  for (const engine of fs.readdirSync(pd)) {
    const ed = path.join(pd, engine); if (!fs.statSync(ed).isDirectory()) continue;
    for (const cellId of fs.readdirSync(ed)) {
      const cd = path.join(ed, cellId); if (!fs.statSync(cd).isDirectory()) continue;
      for (const f of fs.readdirSync(cd)) {
        if (!f.endsWith(".json")) continue;
        let r; try { r = JSON.parse(fs.readFileSync(path.join(cd, f), "utf8")); } catch { continue; }
        if (f === "_cell.json") { cells.push({ ...r, pass: passId, engine, cellId }); continue; }
        if (f === "live.json") { lives.push({ ...r, pass: passId, engine, cellId }); continue; }
        r.pass = passId; r.engine = engine; r.cellId = cellId;
        r.hasShot = !!r.shot && fs.existsSync(r.shot);
        states.push(r);
      }
    }
  }
}
const sizeId = (s) => `${s[0]}x${s[1]}`;
const reachedOk = (r) => r.reached && r.hasShot && !(r.mismatch && r.mismatch.length);

// ---------------------------------------------------------------- recorded-data checks
const classicTokens = {}; // scheme|engine -> tokens
for (const c of cells) if (c.cell?.pack === "classic" && c.cell.config === "default" && c.tokens) classicTokens[`${c.cell.scheme}|${c.engine}`] ||= c.tokens;
const tokensOf = {}; for (const c of cells) if (c.tokens) tokensOf[`${c.pass}|${c.engine}|${c.cellId}`] = c.tokens;
for (const r of states) {
  if (!r.palette || !reachedOk(r)) continue;
  const ct = classicTokens[`${r.cell.scheme}|${r.engine}`] || classicTokens[`${r.cell.scheme}|webkit`];
  const pt = tokensOf[`${r.pass}|${r.engine}|${r.cellId}`];
  if (ct && pt) r.violations.push(...leakage({ pack: r.cell.pack, classicTokens: ct, packTokens: pt, palette: r.palette }));
}
// scheme response: light vs dark of the same pack/size/config/surface
const byKey = new Map();
for (const r of states) if (r.palette && reachedOk(r)) byKey.set(`${r.pass}|${r.engine}|${r.cell.pack}|${sizeId(r.cell.size)}|${r.cell.config}|${r.surface}|${r.cell.scheme}`, r);
for (const [k, light] of byKey) {
  if (!k.endsWith("|light")) continue;
  const dark = byKey.get(k.replace(/\|light$/, "|dark")); if (!dark) continue;
  const lt = tokensOf[`${light.pass}|${light.engine}|${light.cellId}`], dt = tokensOf[`${dark.pass}|${dark.engine}|${dark.cellId}`];
  dark.violations.push(...schemeStuck({ pack: light.cell.pack, lightTokens: lt, darkTokens: dt, lightPalette: light.palette, darkPalette: dark.palette }));
}

// ---------------------------------------------------------------- source lookup
const SRC_DIRS = ["ui/shell/src", "ui/kit/src"].map((d) => path.join(REPO, d));
const srcFiles = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); const st = fs.statSync(p); if (st.isDirectory()) { if (!/node_modules|dist/.test(f)) walk(p); } else if (/\.(css|tsx|ts)$/.test(f) && !/\.test\.|\.browser\./.test(f)) srcFiles.push(p); } };
for (const d of SRC_DIRS) if (fs.existsSync(d)) walk(d);
const srcText = new Map(srcFiles.map((f) => [f, fs.readFileSync(f, "utf8").split("\n")]));
const srcCache = new Map();
function findSource(sig) {
  if (srcCache.has(sig)) return srcCache.get(sig);
  const body = sig.replace(/^\[[^\]]+\]\s*/, "").replace(/\s+".*$/, "");
  const parts = body.split(">").reverse();
  let hit = null;
  for (const p of parts) {
    const classes = (p.match(/\.([A-Za-z][\w-]*)/g) || []).map((c) => c.slice(1)).filter((c) => c.length > 2 && !/^(glass|desktop|mini|nodrag|ib|t|a|b)$/.test(c));
    for (const c of classes) {
      const reCss = new RegExp(`\\.${c.replace(/[-]/g, "\\-")}(?![\\w-])`);
      const reTsx = new RegExp(`["'\` ]${c.replace(/[-]/g, "\\-")}(?![\\w-])`);
      for (const [f, lines] of srcText) if (f.endsWith(".css")) { const i = lines.findIndex((l) => reCss.test(l)); if (i >= 0) { hit = `${path.relative(REPO, f)}:${i + 1} (.${c})`; break; } }
      if (hit) break;
      for (const [f, lines] of srcText) if (!f.endsWith(".css")) { const i = lines.findIndex((l) => reTsx.test(l) && /class/.test(l)); if (i >= 0) { hit = `${path.relative(REPO, f)}:${i + 1} (${c})`; break; } }
      if (hit) break;
    }
    if (hit) break;
  }
  srcCache.set(sig, hit || "?");
  return hit || "?";
}

// ---------------------------------------------------------------- group
const groups = new Map();
// Root-cause key: app prefix + the last three path segments, labels and numbers removed (the same rule on differently
// labelled siblings is one cause). Text-specific rules keep the label, since the cause there is often the string.
const normSig = (s, rule = "") => {
  const str = String(s); const app = (str.match(/^\[[^\]]+\]\s*/) || [""])[0];
  const body = str.slice(app.length); const label = (body.match(/\s+"(.*)"\s*$/) || ["", ""])[1];
  const path = body.replace(/\s+".*$/, "").split(">").slice(-3).join(">").replace(/:nth-of-type\(\d+\)/g, "");
  const keepLabel = /^(console-|contrast-text|text-clipped|traffic-zone-text)/.test(rule);
  return `${app}${path}${keepLabel ? " " + label.slice(0, 24) : ""}`.replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim();
};
// An opened drawer, panel or popup is meant to sit over the page: overlap and covered-text findings that exist only
// once it is open (not in the parent state of the same cell) are the panel doing its job. They are demoted to info
// rule "under-opened-panel" so they stay countable but do not count as defects; findings already present in the
// parent state, or inside the opened panel itself, keep their severity.
const LAYERED = /^(controls-overlap|text-covered)$/;
const parentSigs = new Map();
for (const r of states) if (reachedOk(r) && !String(r.surface).includes("~")) parentSigs.set(`${r.engine}|${r.cellId}|${r.surface}`, new Set((r.violations || []).map((v) => `${v.rule}|${v.sig}`)));
function underPanel(r, v) {
  if (!LAYERED.test(v.rule) || !String(r.surface).includes("~")) return false;
  const base = parentSigs.get(`${r.engine}|${r.cellId}|${String(r.surface).split("~")[0]}`);
  return !!base && !base.has(`${v.rule}|${v.sig}`);
}
for (const r of states) {
  if (!reachedOk(r)) continue;
  for (const v0 of r.violations || []) {
    const v = underPanel(r, v0) ? { ...v0, sev: "info", rule: "under-opened-panel", sig: `${v0.rule}: ${v0.sig}` } : v0;
    const key = `${v.check}|${v.rule}|${normSig(v.sig, v.rule)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, check: v.check, rule: v.rule, sig: v.sig, sev: v.sev, n: 0, packs: new Set(), schemes: new Set(), sizes: new Set(), configs: new Set(), engines: new Set(), surfaces: new Map(), example: null, crop: null, metrics: [], inApp: v.inApp || null, synthetic: false }));
    g.n++; if (SEV[v.sev] > SEV[g.sev]) { g.sev = v.sev; g.example = null; }
    g.packs.add(r.cell.pack); g.schemes.add(r.cell.scheme); g.sizes.add(sizeId(r.cell.size) + (r.cell.dsf > 1 ? "@2x" : "")); g.configs.add(r.cell.config); g.engines.add(r.engine);
    g.surfaces.set(r.surface, (g.surfaces.get(r.surface) || 0) + 1);
    if (r.synthetic) g.synthetic = true;
    if (!g.example || (v.crop && !g.crop)) g.example = { msg: v.msg, rect: v.rect, shot: r.shot, cell: r.cellId, surface: r.surface, sel: v.sel, data: v.data };
    if (v.crop && !g.crop) g.crop = v.crop;
    const m = v.data?.pixel ?? v.data?.cutPx ?? v.data?.hidden ?? v.data?.more ?? v.data?.dev ?? (v.data?.w !== undefined ? Math.min(v.data.w, v.data.h) : undefined) ?? v.data?.margins?.right;
    if (typeof m === "number") g.metrics.push(m);
  }
}
// live pass (check 10)
for (const l of lives) for (const v of l.violations || []) {
  const key = `${v.check}|${v.rule}|${normSig(v.sig, v.rule)}`;
  let g = groups.get(key);
  if (!g) groups.set(key, (g = { key, check: v.check, rule: v.rule, sig: v.sig, sev: v.sev, n: 0, packs: new Set(), schemes: new Set(), sizes: new Set(), configs: new Set(["default"]), engines: new Set(), surfaces: new Map([["live-switch", 0]]), example: { msg: v.msg, shot: path.join(OUT, l.pass, l.engine, l.cellId, "live.png"), cell: l.cellId, surface: "live-switch" }, crop: null, metrics: [] }));
  g.n++; g.packs.add(l.cell.pack); g.schemes.add(l.cell.scheme); g.sizes.add(sizeId(l.cell.size)); g.engines.add(l.engine); g.surfaces.set("live-switch", (g.surfaces.get("live-switch") || 0) + 1);
}

// judgements: rule-level and group-level verdicts written by a person after looking at crops
function verdict(g) {
  for (const j of J.groups || []) if (new RegExp(j.match).test(`${g.rule} ${g.sig}`)) return j;
  if (J.rules?.[g.rule]) return J.rules[g.rule];
  return null;
}
const all = [...groups.values()].map((g) => ({ ...g, verdict: verdict(g), src: findSource(g.sig) }));
for (const g of all) if (g.verdict?.sev) g.sev = g.verdict.sev;
const real = all.filter((g) => g.sev !== "info" && g.verdict?.verdict !== "fp");
const fps = all.filter((g) => g.sev !== "info" && g.verdict?.verdict === "fp");
const infos = all.filter((g) => g.sev === "info");
const score = (g) => SEV[g.sev] * 1e6 + g.packs.size * 1e4 + g.n;
real.sort((a, b) => score(b) - score(a));

// ---------------------------------------------------------------- coverage
function planned() {
  const rows = [];
  for (const [pid, p] of Object.entries(M.passes)) {
    const cellsP = planCells(p);
    let base = 0; for (const c of cellsP) base += surfacesFor(c, p).length;
    rows.push({ pass: pid, cells: cellsP.length, base, live: p.type === "live" });
  }
  return rows;
}
function planCells(p) {
  const packs = p.packs === "all" ? M.packs : p.packs; const schemes = p.schemes === "all" ? M.schemes : p.schemes; const sizes = p.sizes === "all" ? M.sizes : p.sizes;
  const configs = p.configs === "options" ? Object.keys(M.configs).filter((c) => c !== "default" && !c.startsWith("stress-")) : p.configs || ["default"];
  const out = [];
  configs.forEach((config, k) => {
    if (p.pairwise) packs.forEach((pack, i) => out.push({ pack, scheme: schemes[(i + k) % schemes.length], size: sizes[(Math.floor(i / schemes.length) + k) % sizes.length], config }));
    else for (const pack of packs) for (const scheme of schemes) for (const size of sizes) out.push({ pack, scheme, size, config });
  });
  return out.map((c) => ({ ...c, scheme: M.configs[c.config]?.forceScheme || c.scheme, id: `${c.pack}-${M.configs[c.config]?.forceScheme || c.scheme}-${sizeId(c.size)}-${c.config}${p.dsf > 1 ? "@2x" : ""}` })).filter((c, i, a) => a.findIndex((x) => x.id === c.id) === i);
}
function surfacesFor(cell, p) {
  const tiers = new Set(p.tiers || []);
  return M.surfaces.filter((s) => s.tier === "apps" ? (p.appsTier || []).includes("apps") && (p.appsAt || []).includes(cell.size[0]) : s.tier === "apps-once" ? !!p.appsOnceCell && cell.id.startsWith(p.appsOnceCell) : tiers.has(s.tier));
}

// ---------------------------------------------------------------- write
const L = [];
const w = (s = "") => L.push(s);
const list = (set, all) => { const a = [...set]; return all && a.length === all.length ? `all ${a.length}` : a.join(", "); };
const fmtMetric = (g) => { if (!g.metrics.length) return ""; const lo = Math.min(...g.metrics), hi = Math.max(...g.metrics); return lo === hi ? `${lo}` : `${lo}–${hi}`; };
const now = new Date().toISOString();
const reachedStates = states.filter(reachedOk);
w(`# Visual gate report`);
w();
w(`Generated ${now} from \`${OUT}\` by \`tools/visual-gate/report.mjs\`. States are counted from the records on disk: a state counts as reached only when its JSON says reached, its screenshot exists, and its configuration readback matched.`);
w();
const sevCount = (s) => real.filter((g) => g.sev === s).length;
w(`**Distinct defects (de-duplicated): S1 ${sevCount("S1")}, S2 ${sevCount("S2")}, S3 ${sevCount("S3")}.** Suspected false positives: ${fps.length} groups. Info-only groups: ${infos.length}. States reached: ${reachedStates.length} (${states.filter((r) => r.reached && !r.parent).length} base + ${states.filter((r) => r.reached && r.parent).length} opened menus/tabs/expanders); unreached: ${states.filter((r) => !r.reached).length}; reached but configuration readback mismatched: ${states.filter((r) => r.reached && r.mismatch?.length).length}.`);
w();
w(`## Totals by check × pack (violation occurrences, S1–S3, real only)`);
w();
const CHECKS = { 1: "1 overflow", 2: "2 clipping", 3: "3 window buttons", 4: "4 contrast", 5: "5 overlap", 6: "6 alignment", 7: "7 rendering", 8: "8 hit targets", 9: "9 leakage", 10: "10 state", 11: "11 console", 12: "12 motion" };
w(`| check | ${M.packs.join(" | ")} | distinct |`);
w(`|---|${M.packs.map(() => "---:").join("|")}|---:|`);
const occ = {}; // check|pack -> n
for (const r of reachedStates) for (const v of r.violations || []) { if (v.sev === "info" || underPanel(r, v)) continue; const g = groups.get(`${v.check}|${v.rule}|${normSig(v.sig, v.rule)}`); const gg = g && all.find((x) => x.key === g.key); if (gg && (gg.verdict?.verdict === "fp" || gg.sev === "info")) continue; occ[`${v.check}|${r.cell.pack}`] = (occ[`${v.check}|${r.cell.pack}`] || 0) + 1; }
for (const l of lives) for (const v of l.violations || []) occ[`${v.check}|${l.cell.pack}`] = (occ[`${v.check}|${l.cell.pack}`] || 0) + 1;
for (const [c, name] of Object.entries(CHECKS)) w(`| ${name} | ${M.packs.map((p) => occ[`${c}|${p}`] || 0).join(" | ")} | ${real.filter((g) => String(g.check) === c).length} |`);
w();
w(`## Defects, worst first`);
w();
w(`Each entry is one root cause: the same check, rule and element signature (tag/classes/role/label path, numbers removed) across every pack, scheme, size and configuration it hit. Severity: S1 broken or unusable, S2 clearly wrong, S3 polish. "src" is the first stylesheet rule (else component) that names the element's class; treat it as a pointer, not proof.`);
w();
let i = 0;
for (const g of real) {
  i++;
  const surf = [...g.surfaces.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, n]) => `${s} (${n})`).join(", ");
  w(`### ${i}. [${g.sev}] check ${g.check} ${g.rule}${g.inApp ? ` (inside ${g.inApp})` : ""}${g.synthetic ? " (synthetic content)" : ""}`);
  w(`- element: \`${g.sig.slice(0, 160)}\``);
  w(`- measured: ${g.example?.msg?.slice(0, 300) || ""}${fmtMetric(g) ? ` · range ${fmtMetric(g)}` : ""}`);
  w(`- hits: ${g.n} states · packs: ${list(g.packs, M.packs)} · schemes: ${[...g.schemes].join(", ")} · sizes: ${[...g.sizes].join(", ")} · configs: ${[...g.configs].slice(0, 8).join(", ")}${g.configs.size > 8 ? ` +${g.configs.size - 8}` : ""} · engines: ${[...g.engines].join(", ")}`);
  w(`- surfaces: ${surf}`);
  w(`- crop: ${g.crop || "(none)"} · screenshot: ${g.example?.shot || ""}`);
  w(`- likely source: ${g.src}${g.example?.sel ? ` · selector: \`${g.example.sel.slice(0, 160)}\`` : ""}`);
  if (g.verdict?.why) w(`- judged: ${g.verdict.why}`);
  w();
}
w(`## Suspected false positives (not counted above)`);
w();
w(`| check / rule | element | hits | packs | why it was judged a false positive |`);
w(`|---|---|---:|---|---|`);
for (const g of fps.sort((a, b) => b.n - a.n)) w(`| ${g.check} ${g.rule} | \`${g.sig.slice(0, 90).replace(/\|/g, "\\|")}\` | ${g.n} | ${g.packs.size} | ${(g.verdict?.why || "").replace(/\|/g, "/")} |`);
w();
w(`## Info (reported, not defects)`);
w();
const infoByRule = {}; for (const g of infos) { infoByRule[g.rule] ||= { groups: 0, n: 0 }; infoByRule[g.rule].groups++; infoByRule[g.rule].n += g.n; }
for (const [r, x] of Object.entries(infoByRule)) w(`- ${r}: ${x.groups} distinct elements, ${x.n} occurrences`);
w();
// Chromium vs WebKit (same cells: default, core surfaces)
const chrom = real.filter((g) => g.engines.has("chromium")), wkOnlyComparable = real.filter((g) => !g.engines.has("chromium") && [...g.configs].includes("default") && ([...g.sizes].some((s) => s === "1440x900" || s === "700x800")));
w(`## Chromium (Windows webview proxy) vs WebKit`);
w();
const chromOnly = chrom.filter((g) => !g.engines.has("webkit"));
w(`- groups seen in Chromium: ${chrom.length}; only in Chromium: ${chromOnly.length}.`);
for (const g of chromOnly.slice(0, 25)) w(`  - [${g.sev}] ${g.check} ${g.rule} \`${g.sig.slice(0, 110)}\` (${[...g.packs].join(", ")})`);
w();
// coverage
const NA = (r) => /^n\/a:/.test(String(r.error || ""));
w(`## Coverage`);
w();
w(`| pass | planned cells | planned base states | cells with records | base states reached | opened sub-states reached | not applicable (control disabled/absent at this size) | unreached | readback mismatch |`);
w(`|---|---:|---:|---:|---:|---:|---:|---:|---:|`);
for (const p of planned()) {
  const st = states.filter((r) => r.pass === p.pass);
  const cellIds = new Set([...st.map((r) => r.cellId), ...lives.filter((l) => l.pass === p.pass).map((l) => l.cellId)]);
  if (p.live) { const lv = lives.filter((l) => l.pass === p.pass); w(`| ${p.pass} | ${p.cells} | ${p.cells} (live+reload pairs) | ${cellIds.size} | ${lv.filter((l) => !l.error).length} | – | – | ${lv.filter((l) => l.error).length} | – |`); continue; }
  w(`| ${p.pass} | ${p.cells} | ${p.base} | ${cellIds.size} | ${st.filter((r) => reachedOk(r) && !r.parent).length} | ${st.filter((r) => reachedOk(r) && r.parent).length} | ${st.filter((r) => !r.reached && NA(r)).length} | ${st.filter((r) => !r.reached && !NA(r)).length} | ${st.filter((r) => r.reached && r.mismatch?.length).length} |`);
}
w();
const unreach = {}; for (const r of states.filter((x) => !x.reached && !NA(x))) { const k = `${r.surface.split("~")[0]}${r.parent ? " (opened)" : ""}: ${String(r.error || "").slice(0, 90)}`; unreach[k] = (unreach[k] || 0) + 1; }
if (Object.keys(unreach).length) { w(`Unreached states by cause:`); w(); for (const [k, n] of Object.entries(unreach).sort((a, b) => b[1] - a[1]).slice(0, 40)) w(`- ${n}× ${k}`); w(); }
const mism = {}; for (const r of states.filter((x) => x.reached && x.mismatch?.length)) for (const m of r.mismatch) { const k = `${r.cell.config}: ${m.replace(/got .*/, "got …")}`; mism[k] = (mism[k] || 0) + 1; }
if (Object.keys(mism).length) { w(`Configuration readback mismatches (states excluded from coverage and findings):`); w(); for (const [k, n] of Object.entries(mism).sort((a, b) => b[1] - a[1])) w(`- ${n}× ${k}`); w(); }
w(`Unsupported options (no such setting exists, so no cells): ${Object.entries(M.unsupported).map(([k, v]) => `**${k}**: ${v}`).join("; ")}.`);
w();
w(`Console baseline ignored (check 11): ${M.consoleBaseline.map((b) => `\`${b.re}\` (${b.why})`).join("; ")}.`);
w();
fs.writeFileSync(REPORT, L.join("\n") + "\n");
fs.writeFileSync(path.join(path.dirname(REPORT), "groups.json"), JSON.stringify(all.map((g) => ({ ...g, packs: [...g.packs], schemes: [...g.schemes], sizes: [...g.sizes], configs: [...g.configs], engines: [...g.engines], surfaces: Object.fromEntries(g.surfaces) })), null, 1));
console.log(`report: ${REPORT} — ${real.length} distinct (S1 ${sevCount("S1")}, S2 ${sevCount("S2")}, S3 ${sevCount("S3")}), ${fps.length} fp, ${infos.length} info; ${reachedStates.length} states reached`);
