// The widget data check and the tile model. `checkWidgetData` follows the host's own check (crates/mini-contract widgets.rs
// `validate_data` and `validate_payload`), but it reports everything it finds, in words, instead of stopping at the first.
// Pure: the simulator calls it on every refresh.

import { BOT_HUES, BOT_IDENTITY_LIMITS, botIconName, isOneGrapheme } from "@mini/types";

export const WIDGET_KINDS = ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];
export const WIDGET_TINTS = ["accent", "agent", "ok", "warn", "danger"] as const;
export const WIDGET_SIZES = ["s", "m", "l", "xl"] as const;
export const MAX_ITEMS = 100;
export const PAYLOAD_MAX_BYTES = 50 * 1024;
export const PREVIEW_MAX_BYTES = 8 * 1024;

/** Names people reach for that Mini spells another way. */
const KIND_ALIASES: Record<string, WidgetKind> = { stat: "metric", number: "metric", kpi: "metric", text: "markdown", rows: "list", bar: "progress" };

export interface WidgetDiagnostic {
  severity: "error" | "warn";
  /** The field it is about, like `items[2].title`. Empty for the whole value. */
  path: string;
  message: string;
}

export interface WidgetItem { id?: string; title: string; subtitle?: string; badge?: string; icon?: string; avatar?: { seed: string; hue?: number; glyph?: string; icon?: string }; tint?: string; action?: { id: string; label: string } }
export interface WidgetData {
  kind: WidgetKind;
  title?: string; subtitle?: string; caption?: string; unit?: string;
  value?: string | number;
  items?: WidgetItem[];
  series?: { name: string; points: [number | string, number][] }[];
  columns?: string[];
  rows?: (string | number)[][];
  markdown?: string;
  progress?: { value: number; max: number; label?: string };
  empty?: { text: string; action?: { id: string; label: string } };
  footer?: { text: string };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const absent = (v: unknown) => v === undefined || v === null;
const bytes = (v: unknown) => { try { return new TextEncoder().encode(JSON.stringify(v)).length; } catch { return Number.POSITIVE_INFINITY; } };

/** Everything wrong with a value a widget action returned. No errors: the Dashboard will draw it. */
export function checkWidgetData(v: unknown): WidgetDiagnostic[] {
  const out: WidgetDiagnostic[] = [];
  const err = (path: string, message: string) => out.push({ severity: "error", path, message });
  const warn = (path: string, message: string) => out.push({ severity: "warn", path, message });
  if (!isObj(v)) { err("", "Widget data must be an object like { kind: \"list\", items: [] }."); return out; }

  const kind = typeof v.kind === "string" ? v.kind : "";
  const known = (WIDGET_KINDS as readonly string[]).includes(kind);
  if (!kind) err("kind", `kind is required: one of ${WIDGET_KINDS.join(", ")}.`);
  else if (!known) {
    const alias = KIND_ALIASES[kind.toLowerCase()];
    err("kind", alias ? `Mini has no kind "${kind}". Use "${alias}".` : `kind "${kind}" is not one Mini draws. Use one of ${WIDGET_KINDS.join(", ")}.`);
  }
  for (const k of ["title", "subtitle", "caption", "unit"]) {
    if (!absent(v[k]) && (typeof v[k] !== "string" || [...(v[k] as string)].length > 300)) err(k, `${k} must be text of at most 300 characters.`);
  }
  if (!absent(v.updatedAt) && !(typeof v.updatedAt === "number" && Number.isFinite(v.updatedAt) && v.updatedAt >= 0)) err("updatedAt", "updatedAt must be a time in milliseconds.");

  const open = (o: unknown, at: string) => { if (!absent(o) && !(isObj(o) && typeof o.app === "string" && o.app)) err(`${at}.open`, `${at}.open needs the id of the app to open: { app: "…" }.`); };
  const action = (a: unknown, at: string) => { if (!absent(a) && !(isObj(a) && typeof a.id === "string" && a.id && typeof a.label === "string" && a.label)) err(`${at}.action`, `${at}.action needs an id and a label.`); };

  let items: unknown[] | null = null;
  if (!absent(v.items)) {
    if (!Array.isArray(v.items)) err("items", "items must be a list.");
    else if (v.items.length > MAX_ITEMS) err("items", `items holds ${v.items.length} rows. The most is ${MAX_ITEMS}.`);
    else items = v.items;
  }
  // A row's avatar: the host refuses the whole widget for a bad one. A glyph of several characters is only drawn as its first.
  const avatar = (a: unknown, at: string) => {
    if (!isObj(a)) { err(at, `${at} must be an object with a seed.`); return; }
    const { seed, hue, glyph, icon } = a;
    if (typeof seed !== "string" || !seed || [...seed].length > BOT_IDENTITY_LIMITS.lookSeed) err(`${at}.seed`, `${at}.seed is required: text of 1 to ${BOT_IDENTITY_LIMITS.lookSeed} characters.`);
    if (!absent(hue) && !(typeof hue === "number" && Number.isInteger(hue) && hue >= 0 && hue < BOT_HUES)) err(`${at}.hue`, `${at}.hue must be a whole number from 0 to ${BOT_HUES - 1}.`);
    if (!absent(icon) && botIconName(icon) === undefined) err(`${at}.icon`, `${at}.icon must be the name of a bot icon: one word in small letters.`);
    if (absent(glyph)) return;
    if (typeof glyph !== "string" || [...glyph].length > 16) err(`${at}.glyph`, `${at}.glyph must be text of at most 16 characters.`);
    else if (!isOneGrapheme(glyph)) warn(`${at}.glyph`, `${at}.glyph is more than one character, so only its first character is drawn.`);
  };
  (items ?? []).forEach((it, i) => {
    const at = `items[${i}]`;
    if (!isObj(it)) { err(at, `${at} must be an object with a title.`); return; }
    if (typeof it.title !== "string" || !it.title) err(`${at}.title`, `${at}.title is required: it is the line the row shows.`);
    for (const k of ["subtitle", "icon", "badge", "id"]) if (!absent(it[k]) && (typeof it[k] !== "string" || [...(it[k] as string)].length > 300)) err(`${at}.${k}`, `${at}.${k} must be text of at most 300 characters.`);
    if (!absent(it.tint) && !(WIDGET_TINTS as readonly string[]).includes(it.tint as string)) err(`${at}.tint`, `${at}.tint must be one of ${WIDGET_TINTS.join(", ")}.`);
    if (!absent(it.avatar)) avatar(it.avatar, `${at}.avatar`);
    if (!absent(it.time) && typeof it.time !== "number") err(`${at}.time`, `${at}.time must be a time in milliseconds.`);
    open(it.open, at);
    action(it.action, at);
  });

  switch (kind) {
    case "metric":
      if (typeof v.value !== "string" && typeof v.value !== "number") err("value", "A metric needs a value: a number or a short text.");
      break;
    case "list": case "timeline":
      if (!items && !out.some((d) => d.path === "items")) err("items", `A ${kind} needs items. Send [] with an "empty" kind when there is nothing to show.`);
      else if (items && items.length === 0) warn("items", `The ${kind} is empty, so the tile says “Nothing here.” Return kind "empty" with empty.text to say why.`);
      break;
    case "chart": {
      if (!Array.isArray(v.series)) { err("series", "A chart needs series."); break; }
      v.series.forEach((s, i) => {
        const pts = isObj(s) ? s.points : undefined;
        const ok = Array.isArray(pts) && pts.every((p) => Array.isArray(p) && p.length === 2 && (typeof p[0] === "number" || typeof p[0] === "string") && typeof p[1] === "number");
        if (!ok || !isObj(s) || typeof s.name !== "string") err(`series[${i}]`, `series[${i}] needs a name and [x, y] points.`);
      });
      if (!absent(v.chart) && !["line", "bar", "area"].includes(v.chart as string)) err("chart", "chart must be line, bar or area.");
      break;
    }
    case "table": {
      const cols = v.columns, rows = v.rows;
      if (!Array.isArray(cols)) err("columns", "A table needs columns.");
      if (!Array.isArray(rows)) err("rows", "A table needs rows.");
      if (Array.isArray(cols) && Array.isArray(rows) && !(cols.every((c) => typeof c === "string") && rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string" || typeof c === "number")))) err("rows", "Columns are text; rows are lists of text and numbers.");
      break;
    }
    case "markdown":
      if (typeof v.markdown !== "string") err("markdown", "A markdown widget needs markdown.");
      break;
    case "progress": {
      const p = v.progress;
      if (!isObj(p)) err("progress", "A progress widget needs progress: { value, max }.");
      else if (typeof p.value !== "number" || typeof p.max !== "number") err("progress", "progress needs a value and a max, both numbers.");
      break;
    }
    case "empty": {
      const e = v.empty;
      if (!isObj(e) || typeof e.text !== "string") err("empty", "An empty widget needs empty.text: one line that says why there is nothing.");
      else action(e.action, "empty");
      break;
    }
  }
  if (kind !== "empty" && !absent(v.empty)) {
    if (!isObj(v.empty) || typeof v.empty.text !== "string") err("empty", "empty needs text.");
  }
  if (!absent(v.footer)) {
    if (!isObj(v.footer) || typeof v.footer.text !== "string") err("footer", "footer needs text: { text: \"3 open of 8\" }.");
    else open(v.footer.open, "footer");
  }
  const size = bytes(v);
  if (size > PAYLOAD_MAX_BYTES) err("", `The value is ${(size / 1024).toFixed(1)} KB. The host refuses widget data over ${PAYLOAD_MAX_BYTES / 1024} KB.`);
  return out;
}

export const widgetDataOk = (d: WidgetDiagnostic[]) => !d.some((x) => x.severity === "error");

export interface WidgetDef {
  id: string; title: string; description?: string; action: string;
  sizes?: string[]; defaultSize?: string; refreshSec?: number; placements?: string[]; preview?: unknown;
}

/** What is wrong with a widget's own declaration that the action check does not already say: its sizes and its preview. */
export function checkWidgetDef(w: WidgetDef): WidgetDiagnostic[] {
  const out: WidgetDiagnostic[] = [];
  const sizes = w.sizes ?? [];
  for (const s of sizes) if (!(WIDGET_SIZES as readonly string[]).includes(s)) out.push({ severity: "error", path: "sizes", message: `Size "${s}" is not one of ${WIDGET_SIZES.join(", ")}.` });
  if (w.defaultSize && sizes.length && !sizes.includes(w.defaultSize)) out.push({ severity: "error", path: "defaultSize", message: `defaultSize ${w.defaultSize} is not one of the widget's sizes.` });
  if (absent(w.preview)) out.push({ severity: "warn", path: "preview", message: "No preview: the Widget Gallery shows an empty card until the widget is added." });
  else {
    out.push(...checkWidgetData(w.preview).map((d) => ({ ...d, path: d.path ? `preview.${d.path}` : "preview", message: `Preview: ${d.message}` })));
    if (bytes(w.preview) > PREVIEW_MAX_BYTES) out.push({ severity: "error", path: "preview", message: `The preview is larger than ${PREVIEW_MAX_BYTES / 1024} KB.` });
  }
  return out;
}

// ---- the tile

/** The sizes the simulator draws: `s` is one Dashboard cell, `m` is two cells wide, `l` is two by two (as many rows as the Dashboard's large card). */
export type TileSize = "s" | "m" | "l";
export const TILE_ROWS: Record<TileSize, number> = { s: 3, m: 4, l: 7 };

export interface TileModel {
  kind: WidgetKind | "invalid";
  /** Rows of a list or timeline that fit, and how many did not. */
  items: WidgetItem[];
  hidden: number;
  /** Subtitles and badges need the room of the wider tile. */
  detail: boolean;
  lines: string[];
  tableRows: (string | number)[][];
  percent: number;
  emptyText: string;
  footer: string;
}

/** Markdown reduced to plain lines, as the shell draws it in a tile: text, never HTML. */
export function plainLines(md: string, max: number): string[] {
  return md.split(/\r?\n/).map((l) => l.replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/, "").replace(/[*_`>]/g, "").trim()).filter(Boolean).slice(0, max);
}

/** Points of the first series as an SVG path in a 100 x 28 box. */
export function sparkPath(points: [number | string, number][] | undefined): string {
  const ys = (points ?? []).map((p) => p[1]).filter((n) => Number.isFinite(n));
  if (ys.length < 2) return "";
  const lo = Math.min(...ys), span = Math.max(...ys) - lo || 1;
  return ys.map((y, i) => `${i ? "L" : "M"}${((i / (ys.length - 1)) * 100).toFixed(1)} ${(26 - ((y - lo) / span) * 24).toFixed(1)}`).join(" ");
}

/** What a tile of this size draws for a value. A value with errors draws nothing: the host would have refused it. */
export function tileModel(data: unknown, size: TileSize): TileModel {
  const rows = TILE_ROWS[size];
  const base: TileModel = { kind: "invalid", items: [], hidden: 0, detail: size !== "s", lines: [], tableRows: [], percent: 0, emptyText: "", footer: "" };
  if (!widgetDataOk(checkWidgetData(data))) return base;
  const d = data as WidgetData;
  const m: TileModel = { ...base, kind: d.kind, footer: d.footer?.text ?? "" };
  if (d.kind === "list" || d.kind === "timeline") {
    const all = d.items ?? [];
    m.items = all.slice(0, rows);
    m.hidden = all.length - m.items.length;
    if (!all.length) m.emptyText = d.empty?.text ?? "Nothing here.";
  } else if (d.kind === "markdown") {
    m.lines = plainLines(d.markdown ?? "", rows);
    if (!m.lines.length) m.emptyText = "Nothing here.";
  } else if (d.kind === "table") {
    m.tableRows = (d.rows ?? []).slice(0, rows);
    m.hidden = (d.rows ?? []).length - m.tableRows.length;
  } else if (d.kind === "progress") {
    const p = d.progress!;
    m.percent = p.max > 0 ? Math.max(0, Math.min(100, (p.value / p.max) * 100)) : 0;
  } else if (d.kind === "empty") {
    m.emptyText = d.empty?.text ?? "Nothing here.";
  }
  return m;
}
