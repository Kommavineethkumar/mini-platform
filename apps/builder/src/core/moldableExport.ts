// Moldable scripts/views → packaged Mini app compiler for Builder.
// Reads a `builder.moldable.export` intent (or `builder.moldable.promote.v1` action input) and deterministically
// compiles a Moldable script, saved view (`defineView` with `build` or `together`), or notebook page into a
// complete, CSP-safe, zero-eval, Mini-kit-styled standalone HTML Mini app ready to preview, edit, install,
// export as a `.minipkg`, or submit to the team Workshop — with no AI model required.
import type { AppHeader } from "./app/format";
import { commit, withApp } from "./app/history";
import { applyStyle } from "./app/look";
import { deriveCaps } from "./app/permissions";
import { sanitize } from "./app/sanitize";
import { DEFAULT_BLUEPRINT } from "./blueprints";
import { invalid } from "./draftCreate";
import { renameInPage } from "./naming";
import { addDraft, type KvLike, newProject } from "./persist";
import { readyName } from "./ready/index";
import { uniqueId } from "./visual";
import { projectRows, PROJECTS_KEY } from "../widgets";

export const MOLDABLE_EXPORT_INTENT = "builder.moldable.export";
export const MOLDABLE_EXPORT_MAX_AGE_MS = 10 * 60_000;

const LIMITS = {
  title: 80,
  about: 120,
  source: 32_768,
  sampleBytes: 48_000,
} as const;

const ID_RE = /^[a-z0-9]{8,40}$/;
const KINDS = ["script", "view", "page"] as const;
export type MoldableExportKind = (typeof KINDS)[number];

export interface MoldableExport {
  v: 1;
  id: string;
  at: number;
  kind: MoldableExportKind;
  title: string;
  source: string;
  compiledBody?: string;
  about?: string;
  sample?: unknown;
  viewKind?: string;
  usesFs?: boolean;
  back?: { view: string; params: Record<string, unknown> };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip control chars from external payloads
const cleanLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim().slice(0, max) : "");
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip control chars while keeping newlines
const cleanSource = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim() : "");

function safeJsonEmbed(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function safeSample(v: unknown): unknown {
  if (v === undefined) return undefined;
  try {
    const json = JSON.stringify(v);
    if (!json || json.length > LIMITS.sampleBytes) return undefined;
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** Validates an arriving `builder.moldable.export` payload strictly. Returns `"old"` if expired, `null` if invalid. */
export function readMoldableExport(raw: unknown, now: number = Date.now()): MoldableExport | "old" | null {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.id !== "string" || !ID_RE.test(raw.id)) return null;
  if (typeof raw.at !== "number" || !Number.isFinite(raw.at)) return null;
  if (Math.abs(now - raw.at) > MOLDABLE_EXPORT_MAX_AGE_MS) return "old";
  const kind = KINDS.find((k) => k === raw.kind);
  const title = cleanLine(raw.title, LIMITS.title);
  const source = cleanSource(raw.source).slice(0, LIMITS.source);
  if (!kind || !title || !source) return null;
  const compiledBody = typeof raw.compiledBody === "string" ? cleanSource(raw.compiledBody).slice(0, LIMITS.source + 32) : undefined;
  const about = cleanLine(raw.about, LIMITS.about) || undefined;
  const sample = safeSample(raw.sample);
  const viewKind = typeof raw.viewKind === "string" && /^[a-z]{2,16}$/.test(raw.viewKind) ? raw.viewKind : undefined;
  const usesFs = raw.usesFs === true;
  const backRaw = isRecord(raw.back) ? raw.back : null;
  const back = backRaw && typeof backRaw.view === "string" && isRecord(backRaw.params)
    ? { view: cleanLine(backRaw.view, 40) || "main", params: backRaw.params }
    : undefined;
  return {
    v: 1,
    id: raw.id,
    at: raw.at,
    kind,
    title,
    source,
    ...(compiledBody ? { compiledBody } : {}),
    ...(about ? { about } : {}),
    ...(sample !== undefined ? { sample } : {}),
    ...(viewKind ? { viewKind } : {}),
    ...(usesFs ? { usesFs: true } : {}),
    ...(back ? { back } : {}),
  };
}

/** Checks whether `code` parses as the body of an async JS function (compile-time check only; never invoked). */
function isValidAsyncBody(code: string): boolean {
  try {
    new Function("data", "h", `return (async () => {\n${code}\n})();`);
    return true;
  } catch (e) {
    return !(e instanceof SyntaxError);
  }
}

/** Rewrites a trailing top-level expression statement into `return (...)` when Builder receives raw source directly. */
function fallbackCompileBody(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  // If the script already ends with a return or defineView/declaration block, check if wrapping the last line works.
  const lines = trimmed.split("\n");
  let idx = lines.length - 1;
  while (idx >= 0 && (!lines[idx].trim() || /^\s*\/\//.test(lines[idx]))) idx--;
  if (idx < 0) return trimmed;
  const last = lines[idx].trim().replace(/;$/, "");
  if (!last || /^(?:const|let|var|function|async\s+function|if|for|while|do|switch|try|return|throw|\}|defineView\s*\()/.test(last)) {
    return trimmed;
  }
  const candidate = [...lines.slice(0, idx), `return (${last});`, ...lines.slice(idx + 1)].join("\n");
  return isValidAsyncBody(candidate) ? candidate : trimmed;
}

/** Escapes `</script` inside embedded JS source so it can never terminate the HTML `<script>` tag. */
function safeScriptBody(code: string): string {
  return code.replace(/<\/(script)/gi, "<\\/$1");
}

function defaultSampleFor(exp: MoldableExport): unknown {
  if (exp.sample !== undefined) return exp.sample;
  switch (exp.viewKind) {
    case "bars":
      return [
        { name: "Alpha", total: 120, status: "open" },
        { name: "Beta", total: 240, status: "done" },
        { name: "Gamma", total: 95, status: "open" },
      ];
    case "line":
      return [
        { date: "2026-01-01", total: 42 },
        { date: "2026-02-01", total: 68 },
        { date: "2026-03-01", total: 91 },
      ];
    case "tree":
      return { name: "Root", children: [{ name: "Branch A", children: [{ name: "Leaf 1" }] }, { name: "Branch B" }] };
    case "treemap":
      return [
        { name: "Core", size: 420 },
        { name: "UI", size: 280 },
        { name: "Tests", size: 160 },
      ];
    default:
      return [
        { id: 1, name: "First item", status: "open", total: 120 },
        { id: 2, name: "Second item", status: "done", total: 85 },
        { id: 3, name: "Third item", status: "open", total: 210 },
      ];
  }
}

const ICON_FOR_VIEW: Readonly<Record<string, string>> = {
  bars: "chart",
  line: "chart",
  treemap: "grid",
  table: "grid",
  list: "list",
  tree: "folder",
  graph: "share",
  code: "code",
  text: "doc",
};

/**
 * Deterministically builds a complete, runnable, CSP-safe Builder HTML app from a Moldable script,
 * view (`defineView`), or notebook page. Passes Builder's `sanitize()`, `deriveCaps()`, and `installPackage()`.
 */
export function composeMoldableApp(exp: MoldableExport): { html: string; header: AppHeader; plan: string } {
  const title = cleanLine(exp.title, 40) || "Moldable app";
  const description = cleanLine(exp.about || `Built from Moldable ${exp.kind} “${title}”.`, 120);
  const icon = (exp.viewKind && ICON_FOR_VIEW[exp.viewKind]) || "code";
  const initialSample = defaultSampleFor(exp);
  const rawBody = exp.compiledBody ? cleanSource(exp.compiledBody) : fallbackCompileBody(exp.source);
  const escapedBody = safeScriptBody(rawBody);

  // Verify the compiled body parses cleanly inside an async function; if not, run safely in snapshot-only mode.
  const runnable = isValidAsyncBody(escapedBody);

  const meta = {
    title,
    kind: exp.kind,
    about: description,
    source: exp.source,
    sample: initialSample,
    runnable,
    usesFs: exp.usesFs === true,
  };

  const runnerFn = runnable
    ? `async function runUserMoldable(data, h) {
  const { text, code, list, table, tree, graph, bars, line, treemap, preview, typeName, print, console, defineView, inspect, fs } = h;
  ${escapedBody}
}`
    : `async function runUserMoldable(data) { return data; }`;

  const rawHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
main.page { max-width: 960px; margin: 0 auto; padding: 20px; display: grid; gap: 16px; }
header.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
header.toolbar .grow { flex: 1 1 240px; min-width: 0; }
header.toolbar h1 { margin: 0; font-size: 22px; letter-spacing: -.015em; }
header.toolbar .sub { margin: 3px 0 0; color: var(--muted); font-size: 13.5px; }
nav.view-tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
nav.view-tabs button { border: 1px solid transparent; background: none; color: var(--muted); padding: 6px 12px; border-radius: 8px; font: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer; min-height: 32px; }
nav.view-tabs button[aria-selected="true"] { background: var(--accent-soft); color: var(--text); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); font-weight: 600; }
.panel { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px; display: grid; gap: 12px; }
.row-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.grow { flex: 1 1 180px; min-width: 0; }
.btn { border: 1px solid var(--border); background: var(--card); color: var(--text); padding: 6px 12px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; min-height: 32px; }
.btn.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 600; }
.inp, textarea.inp { width: 100%; box-sizing: border-box; border: 1px solid var(--border); background: var(--page); color: var(--text); border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13.5px; }
textarea.inp.mono, pre.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.5; }
pre.mono { margin: 0; padding: 12px; border-radius: 10px; background: var(--page); border: 1px solid var(--border); overflow: auto; white-space: pre-wrap; word-break: break-word; }
.mo-notice { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--accent-soft); font-size: 13px; }
.mo-err { margin: 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--danger); color: var(--danger); font-size: 13px; }
.mo-table-wrap { overflow: auto; border: 1px solid var(--border); border-radius: 10px; }
table.mo-tbl { width: 100%; border-collapse: collapse; font-size: 13.5px; }
table.mo-tbl th, table.mo-tbl td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; }
table.mo-tbl th { background: var(--page); font-weight: 600; position: sticky; top: 0; }
table.mo-tbl th button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.mo-bars { display: grid; gap: 8px; }
.mo-bar-row { display: grid; grid-template-columns: minmax(90px, 160px) 1fr auto; align-items: center; gap: 10px; font-size: 13.5px; }
.mo-bar-track { height: 22px; background: var(--page); border-radius: 6px; overflow: hidden; border: 1px solid var(--border); }
.mo-bar-fill { height: 100%; background: var(--accent); border-radius: 5px; min-width: 2px; }
.mo-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.mo-list li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 12px; padding: 9px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--page); }
.mo-list .detail { color: var(--muted); font-size: 12.5px; }
.mo-tree { list-style: none; margin: 0; padding-left: 16px; display: grid; gap: 4px; }
.mo-tree > li { padding: 3px 0; }
.mo-treemap { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; }
.mo-tile { padding: 12px; border-radius: 10px; background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border)); display: grid; gap: 4px; }
.mo-picks { display: grid; gap: 8px; }
.mo-pick { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--page); cursor: pointer; font: inherit; color: inherit; text-align: left; }
.mo-pick[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 600; }
.mo-svg { width: 100%; max-height: 300px; display: block; }
.muted { color: var(--muted); font-size: 13px; }
</style>
</head>
<body>
<main class="page">
  <header class="toolbar">
    <div class="grow">
      <h1>${escapeHtml(title)}</h1>
      <p class="sub">${escapeHtml(description)}</p>
    </div>
    <button type="button" class="btn primary" id="rerun">Run</button>
  </header>

  <nav class="view-tabs" role="tablist" aria-label="Views">
    <button type="button" role="tab" data-view="output" aria-selected="true">Output</button>
    <button type="button" role="tab" data-view="data" aria-selected="false">Data</button>
    <button type="button" role="tab" data-view="script" aria-selected="false">Script</button>
  </nav>

  <section data-tab="output" class="panel" aria-label="Output">
    <div class="row-bar" id="view-bar" hidden>
      <div class="grow" id="view-tabs" role="group" aria-label="Available views"></div>
      <input type="search" class="inp" id="filter" style="max-width:220px" placeholder="Filter rows…" aria-label="Filter output" hidden>
    </div>
    <p class="mo-notice" id="fs-note" hidden>This script referenced workspace files in Moldable. Paste or edit JSON or CSV on the Data tab to run it here.</p>
    <p class="mo-err" id="err" role="alert" hidden></p>
    <div id="stage"></div>
    <pre class="mono" id="printed" hidden></pre>
  </section>

  <section data-tab="data" class="panel" aria-label="Data" hidden>
    <p class="muted">Edit or paste JSON or CSV below. Your data is saved in this app and feeds the view automatically.</p>
    <textarea class="inp mono" id="data-in" rows="10" aria-label="App data (JSON or CSV)"></textarea>
    <div class="row-bar">
      <button type="button" class="btn primary" id="save-data">Apply data</button>
      <button type="button" class="btn" id="reset-data">Reset sample</button>
      <span class="muted" id="data-status" role="status"></span>
    </div>
  </section>

  <section data-tab="script" class="panel" aria-label="Script" hidden>
    <div class="row-bar">
      <span class="muted grow">Promoted from Moldable. Edit this app anytime in Builder.</span>
      <button type="button" class="btn" id="copy-src">Copy script</button>
    </div>
    <pre class="mono" id="src-code"></pre>
  </section>
</main>
<script type="application/json" id="moldable-meta">${safeJsonEmbed(meta)}</script>
<script>
(function () {
  const META = JSON.parse(document.getElementById("moldable-meta").textContent || "{}");
  const DATA_KEY = "app:moldable:data";
  const TOGETHER_KEY = "app:moldable:together";

  const typeName = (v) => v === null ? "null" : v === undefined ? "undefined" : typeof v === "object" ? Object.prototype.toString.call(v).slice(8, -1) : typeof v;
  const preview = (v, max = 120) => {
    let s;
    try {
      if (typeof v === "string") s = v;
      else if (v && typeof v === "object") s = JSON.stringify(v);
      else s = String(v);
    } catch { s = "[" + typeName(v) + "]"; }
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  };
  const str = (x) => (typeof x === "string" ? x : preview(x, 200));
  const isSpec = (v) => v && typeof v === "object" && typeof v.kind === "string" && ["text","code","list","table","tree","graph","bars","line","treemap"].includes(v.kind);

  const text = (s) => ({ kind: "text", text: String(s ?? "") });
  const code = (source, language) => ({ kind: "code", source: String(source ?? ""), language });
  const list = (items, label, detail) => ({
    kind: "list",
    rows: [...items].map((v) => ({ label: str(label ? label(v) : v), detail: detail ? str(detail(v)) : undefined, value: v })),
  });
  const table = (rows, columns) => {
    const all = [...rows];
    const cols = Array.isArray(columns)
      ? columns.map((c) => [c, (r) => r && r[c]])
      : columns ? Object.entries(columns)
      : [...new Set(all.slice(0, 50).flatMap((r) => (r && typeof r === "object" && !Array.isArray(r) ? Object.keys(r) : [])))].slice(0, 24).map((c) => [c, (r) => r && r[c]]);
    return { kind: "table", columns: cols.map(([c]) => c), rows: all.map((r) => ({ cells: cols.map(([, f]) => str(f(r))), value: r })) };
  };
  const tree = (roots, children, label) => {
    const node = (v) => {
      const kids = children ? children(v) : undefined;
      const arr = kids ? [...kids] : [];
      return { label: str(label ? label(v) : v), children: arr.length ? arr.map(node) : [] };
    };
    return { kind: "tree", roots: [...roots].map(node) };
  };
  const graph = (nodes, links, label) => {
    const all = [...nodes];
    const ids = new Map(all.map((n, i) => [n, "n" + i]));
    const edges = [];
    const add = (a, b) => { const from = ids.get(a), to = ids.get(b); if (from && to) edges.push({ from, to }); };
    if (typeof links === "function") { for (const n of all) for (const t of links(n) || []) add(n, t); }
    else if (Array.isArray(links)) { for (const [a, b] of links) add(a, b); }
    return { kind: "graph", nodes: all.map((n) => ({ id: ids.get(n), label: str(label ? label(n) : n) })), edges };
  };
  const bars = (items, value, label, unit) => ({
    kind: "bars", unit,
    items: [...items].map((v) => ({ label: str(label ? label(v) : v), n: Number(value(v)) || 0 })),
  });
  const line = (items, value, label, unit) => {
    const all = [...items];
    const series = typeof value === "function" ? [["Value", value]] : Object.entries(value || {});
    return {
      kind: "line", unit,
      points: all.map((v, i) => ({ label: label ? str(label(v)) : String(i + 1) })),
      series: series.map(([name, f]) => ({ name, values: all.map((v) => { const n = Number(f(v)); return Number.isFinite(n) ? n : null; }) })),
    };
  };
  const treemap = (items, size, label) => ({
    kind: "treemap",
    items: [...items].map((v) => ({ label: str(label ? label(v) : v), size: Math.max(0, Number(size(v)) || 0) })),
  });

  function parseCsv(raw) {
    const lines = raw.trim().split(/\\r?\\n/).filter((l) => l.trim());
    if (lines.length < 2) return null;
    const split = (l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const headers = split(lines[0]);
    if (headers.length < 2) return null;
    return lines.slice(1).map((l) => {
      const cells = split(l), row = {};
      headers.forEach((h, i) => {
        const v = cells[i] ?? "";
        const n = Number(v);
        row[h] = v !== "" && Number.isFinite(n) ? n : v;
      });
      return row;
    });
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (raw !== null) return JSON.parse(raw);
    } catch {}
    return META.sample;
  }
  function saveData(val) {
    try { localStorage.setItem(DATA_KEY, JSON.stringify(val)); } catch {}
  }

  function loadTogether() {
    try {
      const raw = localStorage.getItem(TOGETHER_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { mine: null, entries: {} };
  }
  function saveTogether(state) {
    try { localStorage.setItem(TOGETHER_KEY, JSON.stringify(state)); } catch {}
  }

  ${runnerFn}

  const stage = document.getElementById("stage");
  const errEl = document.getElementById("err");
  const printedEl = document.getElementById("printed");
  const viewBar = document.getElementById("view-bar");
  const viewTabs = document.getElementById("view-tabs");
  const filterEl = document.getElementById("filter");
  const dataIn = document.getElementById("data-in");
  const dataStatus = document.getElementById("data-status");
  const fsNote = document.getElementById("fs-note");
  const srcCode = document.getElementById("src-code");

  srcCode.textContent = META.source || "";
  if (META.usesFs) fsNote.hidden = false;

  let currentData = loadData();
  dataIn.value = JSON.stringify(currentData, null, 2);

  let activeSpecs = [];
  let selectedSpecIdx = 0;
  let sortCol = -1;
  let sortDir = 1;
  let togetherDef = null;

  function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function mk(tag, cls, textContent) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (textContent !== undefined) el.textContent = textContent;
    return el;
  }

  function renderTogether(def) {
    clearEl(stage);
    const st = loadTogether();
    const api = {
      people: () => st.mine === null ? [] : [{ by: "You", mine: true, value: st.mine }],
      all: () => Object.entries(st.entries || {}).map(([key, value]) => ({ key, by: "You", mine: true, value })),
      setMine: (v) => { st.mine = v; saveTogether(st); renderTogether(def); },
      set: (k, v) => { if (v === null) delete st.entries[k]; else st.entries[k] = v; saveTogether(st); renderTogether(def); },
      add: (v) => { const k = "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); st.entries[k] = v; saveTogether(st); renderTogether(def); },
    };
    const ui = def.together(api) || {};
    if (ui.say) stage.append(mk("p", "muted", String(ui.say)));
    if (Array.isArray(ui.picks)) {
      const box = mk("div", "mo-picks");
      for (const p of ui.picks) {
        const b = mk("button", "mo-pick");
        b.type = "button";
        b.setAttribute("aria-pressed", p.on ? "true" : "false");
        b.append(mk("span", "", String(p.label ?? "")));
        if (p.detail) b.append(mk("span", "muted", String(p.detail)));
        if (typeof p.press === "function") b.addEventListener("click", () => p.press(api));
        box.append(b);
      }
      stage.append(box);
    }
    if (ui.ask && typeof ui.ask.press === "function") {
      const form = mk("form", "row-bar");
      const inp = mk("input", "inp grow");
      inp.placeholder = ui.ask.label || "Add an item";
      inp.setAttribute("aria-label", ui.ask.label || "Add an item");
      const btn = mk("button", "btn primary", ui.ask.button || "Add");
      btn.type = "submit";
      form.append(inp, btn);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = inp.value.trim();
        if (!v) return;
        inp.value = "";
        ui.ask.press(api, v);
      });
      stage.append(form);
    }
  }

  function renderSpec(spec) {
    clearEl(stage);
    const q = (filterEl.value || "").trim().toLowerCase();
    filterEl.hidden = !(spec.kind === "table" || spec.kind === "list");
    if (spec.kind === "table") {
      let rows = spec.rows.filter((r) => !q || r.cells.some((c) => c.toLowerCase().includes(q)));
      if (sortCol >= 0 && sortCol < spec.columns.length) {
        rows = [...rows].sort((a, b) => {
          const av = a.cells[sortCol] ?? "", bv = b.cells[sortCol] ?? "";
          const an = Number(av), bn = Number(bv);
          if (av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * sortDir;
          return av.localeCompare(bv) * sortDir;
        });
      }
      const wrap = mk("div", "mo-table-wrap");
      const tbl = mk("table", "mo-tbl");
      const thead = document.createElement("thead");
      const hr = document.createElement("tr");
      spec.columns.forEach((col, i) => {
        const th = document.createElement("th");
        const btn = mk("button", "", col + (sortCol === i ? (sortDir > 0 ? " ▲" : " ▼") : ""));
        btn.type = "button";
        btn.addEventListener("click", () => { sortDir = sortCol === i ? -sortDir : 1; sortCol = i; renderSpec(spec); });
        th.append(btn);
        hr.append(th);
      });
      thead.append(hr);
      const tbody = document.createElement("tbody");
      for (const r of rows.slice(0, 200)) {
        const tr = document.createElement("tr");
        for (const cell of r.cells) tr.append(mk("td", "", cell));
        tbody.append(tr);
      }
      tbl.append(thead, tbody);
      wrap.append(tbl);
      stage.append(wrap, mk("p", "muted", rows.length + (rows.length === 1 ? " row" : " rows")));
      return;
    }
    if (spec.kind === "bars") {
      const max = Math.max(1, ...spec.items.map((i) => Math.abs(i.n)));
      const box = mk("div", "mo-bars");
      for (const item of spec.items) {
        const row = mk("div", "mo-bar-row");
        const track = mk("div", "mo-bar-track");
        const fill = mk("div", "mo-bar-fill");
        fill.style.width = Math.max(1, Math.round((Math.abs(item.n) / max) * 100)) + "%";
        track.append(fill);
        row.append(mk("span", "", item.label), track, mk("strong", "", String(item.n) + (spec.unit ? " " + spec.unit : "")));
        box.append(row);
      }
      stage.append(box);
      return;
    }
    if (spec.kind === "line") {
      const W = 640, H = 220, PAD = 28;
      const vals = spec.series.flatMap((s) => s.values.filter((v) => v !== null));
      const min = vals.length ? Math.min(...vals) : 0, max = vals.length ? Math.max(...vals) : 1;
      const span = max - min || 1, count = Math.max(1, spec.points.length - 1);
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Line chart");
      svg.classList.add("mo-svg");
      spec.series.forEach((s) => {
        const pts = s.values.map((v, i) => v === null ? null : (PAD + (i / count) * (W - PAD * 2)).toFixed(1) + "," + (H - PAD - ((v - min) / span) * (H - PAD * 2)).toFixed(1)).filter(Boolean);
        const pl = document.createElementNS(ns, "polyline");
        pl.setAttribute("fill", "none");
        pl.setAttribute("stroke", "var(--accent)");
        pl.setAttribute("stroke-width", "2.5");
        pl.setAttribute("points", pts.join(" "));
        svg.append(pl);
      });
      stage.append(svg);
      return;
    }
    if (spec.kind === "list") {
      const ul = mk("ul", "mo-list");
      const rows = spec.rows.filter((r) => !q || r.label.toLowerCase().includes(q) || (r.detail || "").toLowerCase().includes(q));
      for (const r of rows.slice(0, 200)) {
        const li = document.createElement("li");
        li.append(mk("span", "", r.label));
        if (r.detail) li.append(mk("span", "detail", r.detail));
        ul.append(li);
      }
      stage.append(ul);
      return;
    }
    if (spec.kind === "tree") {
      const walk = (nodes) => {
        const ul = mk("ul", "mo-tree");
        for (const n of nodes) {
          const li = document.createElement("li");
          if (n.children && n.children.length) {
            const d = document.createElement("details");
            d.open = true;
            d.append(mk("summary", "", n.label), walk(n.children));
            li.append(d);
          } else li.textContent = n.label;
          ul.append(li);
        }
        return ul;
      };
      stage.append(walk(spec.roots));
      return;
    }
    if (spec.kind === "treemap") {
      const box = mk("div", "mo-treemap");
      for (const item of spec.items) {
        const tile = mk("div", "mo-tile");
        tile.append(mk("strong", "", item.label), mk("span", "muted", String(item.size)));
        box.append(tile);
      }
      stage.append(box);
      return;
    }
    if (spec.kind === "graph") {
      const labels = new Map(spec.nodes.map((n) => [n.id, n.label]));
      const ul = mk("ul", "mo-list");
      for (const e of spec.edges) ul.append(mk("li", "", (labels.get(e.from) || e.from) + " → " + (labels.get(e.to) || e.to)));
      if (!spec.edges.length) for (const n of spec.nodes) ul.append(mk("li", "", n.label));
      stage.append(ul);
      return;
    }
    if (spec.kind === "code") {
      stage.append(mk("pre", "mono", spec.source));
      return;
    }
    stage.append(mk("pre", "mono", spec.text ?? ""));
  }

  function defaultSpecsFor(val) {
    if (isSpec(val)) return [{ title: META.title || "View", spec: val }];
    const out = [];
    if (Array.isArray(val) && val.length > 0 && val.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
      out.push({ title: "Table", spec: table(val) });
    }
    if (Array.isArray(val)) out.push({ title: "List", spec: list(val) });
    out.push({ title: "Raw", spec: code(JSON.stringify(val, null, 2), "json") });
    return out;
  }

  function showSelected() {
    if (togetherDef) { viewBar.hidden = true; renderTogether(togetherDef); return; }
    clearEl(viewTabs);
    if (activeSpecs.length > 1) {
      viewBar.hidden = false;
      activeSpecs.forEach((entry, i) => {
        const b = mk("button", i === selectedSpecIdx ? "btn primary" : "btn", entry.title);
        b.type = "button";
        b.style.marginRight = "6px";
        b.addEventListener("click", () => { selectedSpecIdx = i; sortCol = -1; showSelected(); });
        viewTabs.append(b);
      });
    } else {
      viewBar.hidden = !(activeSpecs[0] && (activeSpecs[0].spec.kind === "table" || activeSpecs[0].spec.kind === "list"));
    }
    if (activeSpecs[selectedSpecIdx]) renderSpec(activeSpecs[selectedSpecIdx].spec);
  }

  async function execute() {
    errEl.hidden = true;
    printedEl.hidden = true;
    togetherDef = null;
    const views = [];
    const printed = [];
    const inspected = [];
    const print = (...args) => { printed.push(args.map((a) => typeof a === "string" ? a : preview(a, 400)).join(" ")); };
    const helpers = {
      text, code, list, table, tree, graph, bars, line, treemap, preview, typeName, print,
      console: { log: print, info: print, warn: print, error: print },
      defineView: (spec) => { if (spec && typeof spec === "object") views.push(spec); },
      inspect: (x) => { inspected.push(x); return x; },
      fs: { files: () => [], read: () => "" },
    };
    try {
      const returned = await runUserMoldable(currentData, helpers);
      if (printed.length) { printedEl.textContent = printed.join("\\n"); printedEl.hidden = false; }
      const together = views.find((v) => typeof v.together === "function");
      if (together) { togetherDef = together; showSelected(); return; }
      const target = inspected.length ? inspected[inspected.length - 1] : (returned !== undefined ? returned : currentData);
      const specs = [];
      for (const v of views) {
        if (typeof v.build !== "function") continue;
        let ok = true;
        if (typeof v.when === "function") { try { ok = Boolean(v.when(target)); } catch { ok = false; } }
        if (ok) {
          const built = await v.build(target);
          if (isSpec(built)) specs.push({ title: String(v.title || "View"), spec: built });
        }
      }
      activeSpecs = [...specs, ...defaultSpecsFor(target)];
      selectedSpecIdx = 0;
      sortCol = -1;
      showSelected();
    } catch (e) {
      errEl.textContent = "Could not run the promoted script: " + (e && e.message ? e.message : String(e));
      errEl.hidden = false;
      activeSpecs = defaultSpecsFor(currentData);
      selectedSpecIdx = 0;
      showSelected();
    }
  }

  // Tabs
  document.querySelectorAll("nav.view-tabs button[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-view");
      document.querySelectorAll("nav.view-tabs button[data-view]").forEach((b) => b.setAttribute("aria-selected", b === btn ? "true" : "false"));
      document.querySelectorAll("section[data-tab]").forEach((s) => { s.hidden = s.getAttribute("data-tab") !== id; });
    });
  });
  document.getElementById("rerun").addEventListener("click", () => { void execute(); });
  filterEl.addEventListener("input", () => { if (activeSpecs[selectedSpecIdx]) renderSpec(activeSpecs[selectedSpecIdx].spec); });
  document.getElementById("save-data").addEventListener("click", () => {
    const raw = dataIn.value.trim();
    try {
      const parsed = raw.startsWith("{") || raw.startsWith("[") ? JSON.parse(raw) : (parseCsv(raw) ?? JSON.parse(raw));
      currentData = parsed;
      saveData(parsed);
      dataStatus.textContent = "Data updated.";
      void execute();
    } catch {
      dataStatus.textContent = "Enter valid JSON or CSV rows with a header.";
    }
  });
  document.getElementById("reset-data").addEventListener("click", () => {
    currentData = META.sample;
    saveData(currentData);
    dataIn.value = JSON.stringify(currentData, null, 2);
    dataStatus.textContent = "Sample data restored.";
    void execute();
  });
  document.getElementById("copy-src").addEventListener("click", () => {
    if (navigator.clipboard) void navigator.clipboard.writeText(META.source || "");
  });

  void execute();
})();
</script>
</body>
</html>`;

  const styled = applyStyle(rawHtml, { layout: "focus", accent: "#2f6b55", density: "regular", display: "sans" });
  const html = sanitize(styled).html;
  const header: AppHeader = {
    name: title,
    description,
    icon,
    permissions: deriveCaps(html, [], []).caps,
  };
  const plan = [
    `APP: ${title}`,
    `FOR: ${description}`,
    `VIEWS: Output (live rendered Moldable ${exp.kind}), Data (editable JSON or CSV saved in app storage), Script (original Moldable source)`,
    `STYLE: focus, #2f6b55, regular, sans`,
    `FEATURES: Runs promoted Moldable ${exp.kind} directly with no AI model; interactive tables, charts, lists, trees, and persistent JSON/CSV data.`,
    `DONE WHEN: Opening the app runs the promoted Moldable ${exp.kind} and shows its output cleanly in light and dark themes.`,
  ].join("\n");

  return { html, header, plan };
}

export interface MoldablePromoteInput {
  title?: string;
  source: string;
  kind?: MoldableExportKind;
  about?: string;
  sample?: unknown;
}

export interface MoldablePromoteOutput {
  draftId: string;
  name: string;
  appId: string;
  capabilities: string[];
  next: string;
}

/**
 * Headless `builder.moldable.promote.v1` action: turns a Moldable script, saved view, or notebook page into a
 * runnable Builder draft stored in `storage.kv`, ready to preview, edit, install, or export as a `.minipkg`.
 */
export async function promoteMoldable(kv: KvLike, raw: unknown, projectId = uniqueId()): Promise<MoldablePromoteOutput> {
  const input = (isRecord(raw) ? raw : {}) as Partial<Record<keyof MoldablePromoteInput, unknown>>;
  const source = cleanSource(input.source).slice(0, LIMITS.source);
  if (!source) throw invalid("Provide the Moldable script or view source to promote.");
  const inferredKind: MoldableExportKind = /\bdefineView\s*\(/.test(source) ? "view" : "script";
  const kind = KINDS.find((k) => k === input.kind) ?? inferredKind;
  const fallbackTitle = kind === "view" ? "Custom view" : kind === "page" ? "Notebook app" : "Moldable app";
  const title = cleanLine(input.title, LIMITS.title) || fallbackTitle;
  const about = cleanLine(input.about, LIMITS.about) || undefined;
  const sample = safeSample(input.sample);
  const exp: MoldableExport = {
    v: 1,
    id: `promote${Date.now().toString(36)}`,
    at: Date.now(),
    kind,
    title,
    source,
    ...(about ? { about } : {}),
    ...(sample !== undefined ? { sample } : {}),
  };
  const made = composeMoldableApp(exp);
  const name = readyName(made.header.name, projectRows(await kv.get(PROJECTS_KEY)).map((r) => r.name));
  const app = await commit(undefined, {
    html: renameInPage(made.html, [made.header.name], name),
    header: { ...made.header, name },
    plan: made.plan,
    status: "done",
    mine: true,
    ask: `Promote Moldable ${kind} “${title}”`,
    say: `Promoted your Moldable ${kind} into a ready-to-use Mini app. Try it in the preview, edit it here, or publish and package it.`,
  });
  const draft = { ...withApp(newProject(name, DEFAULT_BLUEPRINT, projectId), app), projectId };
  await addDraft(kv, draft);
  return {
    draftId: projectId,
    name,
    appId: draft.id,
    capabilities: [...made.header.permissions],
    next: `"${name}" was promoted from Moldable into a runnable Mini app in Builder, under Your apps. Open it there to preview, edit, install, or export as a Mini app package.`,
  };
}
