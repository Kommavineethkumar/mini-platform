// Custom widgets: turn any action's JSON output into WidgetData with simple JSONPath-like paths.
//
//   $            the output          $.notes[0].title   $["odd key"]   $.items[*].name   (every element → an array)
//   [-1]         the last element    plain text         a literal       "{{$.done}} of {{$.total}}" interpolates
//
// Item fields are paths relative to one element of `items` / `rows` (written with the same `$.`).
import type { Kind, MapSpec, WidgetData, WidgetItem, Tint } from "./types";
import { TINTS } from "./types";
import { normalizeWidgetData } from "./data";

type Seg = string | number | "*";

export function parsePath(path: string): Seg[] | null {
  const p = path.trim();
  if (!p.startsWith("$")) return null;
  const segs: Seg[] = [];
  let i = 1;
  while (i < p.length) {
    const ch = p[i];
    if (ch === ".") {
      let j = i + 1;
      while (j < p.length && p[j] !== "." && p[j] !== "[") j++;
      const name = p.slice(i + 1, j);
      if (!name) return null;
      segs.push(name === "*" ? "*" : name);
      i = j;
    } else if (ch === "[") {
      const end = p.indexOf("]", i);
      if (end < 0) return null;
      const inner = p.slice(i + 1, end).trim();
      if (inner === "*") segs.push("*");
      else if (/^-?\d+$/.test(inner)) segs.push(Number(inner));
      else if ((inner.startsWith("'") && inner.endsWith("'")) || (inner.startsWith('"') && inner.endsWith('"'))) segs.push(inner.slice(1, -1));
      else return null;
      i = end + 1;
    } else return null;
  }
  return segs;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

function walk(cur: unknown, segs: Seg[]): unknown {
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s === "*") {
      const arr = Array.isArray(cur) ? cur : isObj(cur) ? Object.values(cur) : [];
      const rest = segs.slice(k + 1);
      return arr.map((x) => walk(x, rest)).filter((x) => x !== undefined);
    }
    if (typeof s === "number") {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[s < 0 ? cur.length + s : s];
    } else {
      if (FORBIDDEN.has(s) || !isObj(cur) || !Object.prototype.hasOwnProperty.call(cur, s)) return undefined;
      cur = cur[s];
    }
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** The value a path points at, or undefined. */
export function getPath(root: unknown, path: string | undefined): unknown {
  if (!path) return undefined;
  const segs = parsePath(path);
  return segs ? walk(root, segs) : undefined;
}

const scalar = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : v == null ? "" : JSON.stringify(v));

/** A field spec: a path gives the value itself; text with {{…}} interpolates; anything else is a literal string. */
export function resolve(root: unknown, spec: string | undefined): unknown {
  if (spec === undefined || spec === "") return undefined;
  const s = spec.trim();
  if (parsePath(s)) return getPath(root, s);
  if (s.includes("{{")) return s.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, p) => scalar(getPath(root, p)));
  return spec;
}
const text = (root: unknown, spec?: string): string | undefined => { const v = resolve(root, spec); if (v === undefined || v === null || v === "") return undefined; return Array.isArray(v) ? v.map(scalar).join(", ") : scalar(v); };
const num = (root: unknown, spec?: string): number | undefined => { const v = resolve(root, spec); const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };
const metricValue = (root: unknown, spec?: string): string | number | undefined => { const v = resolve(root, spec); if (typeof v === "number") return v; if (typeof v === "string") return v; if (Array.isArray(v)) return v.length; return v == null ? undefined : scalar(v); };
const asTime = (v: unknown): number | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
  if (typeof v === "string") { const t = Date.parse(v); if (!Number.isNaN(t)) return t; const n = Number(v); if (Number.isFinite(n)) return n < 1e11 ? n * 1000 : n; }
  return undefined;
};

function arrayAt(root: unknown, spec?: string): unknown[] {
  const v = resolve(root, spec);
  if (Array.isArray(v)) return v;
  if (isObj(v)) return Object.values(v);
  return [];
}

function itemOf(el: unknown, m: NonNullable<MapSpec["item"]>): WidgetItem | null {
  const title = text(el, m.title) ?? (typeof el === "string" || typeof el === "number" ? String(el) : undefined);
  if (!title) return null;
  const it: WidgetItem = { title };
  const id = text(el, m.id); if (id) it.id = id;
  const subtitle = text(el, m.subtitle); if (subtitle) it.subtitle = subtitle;
  const icon = text(el, m.icon); if (icon) it.icon = icon;
  const badge = text(el, m.badge); if (badge) it.badge = badge;
  const time = asTime(resolve(el, m.time)); if (time !== undefined) it.time = time;
  const tint = text(el, m.tint); if (tint && (TINTS as string[]).includes(tint)) it.tint = tint as Tint;
  const app = text(el, m.openApp);
  if (app) it.open = { app, view: text(el, m.openView), params: m.openParams ? resolve(el, m.openParams) : undefined };
  return it;
}

/** Build WidgetData from an action output. Never throws: whatever the output looks like, the result is drawable. */
export function applyMap(kind: Kind, map: MapSpec, output: unknown): WidgetData {
  const base: WidgetData = { kind };
  const title = text(output, map.title); if (title) base.title = title;
  const subtitle = text(output, map.subtitle); if (subtitle) base.subtitle = subtitle;
  const footer = text(output, map.footer); if (footer) base.footer = { text: footer };
  let d: WidgetData;
  switch (kind) {
    case "metric": {
      const value = metricValue(output, map.value);
      d = { ...base, value: value ?? "–" };
      const unit = text(output, map.unit); if (unit) d.unit = unit;
      const caption = text(output, map.caption); if (caption) d.caption = caption;
      const dv = num(output, map.delta);
      if (dv !== undefined) d.delta = { value: dv, good: map.goodWhen === "down" ? dv <= 0 : dv >= 0 };
      break;
    }
    case "progress": {
      const value = num(output, map.value) ?? 0;
      const max = num(output, map.max) ?? 100;
      d = { ...base, progress: { value, max: max > 0 ? max : 100, label: text(output, map.label) } };
      break;
    }
    case "list":
    case "timeline": {
      const m = map.item ?? {};
      const items = arrayAt(output, map.items).map((el) => itemOf(el, m)).filter((x): x is WidgetItem => !!x);
      d = { ...base, items };
      if (!items.length) d = { ...base, kind: "empty", empty: { text: text(output, map.emptyText) ?? "Nothing here yet." } };
      break;
    }
    case "chart": {
      const s = map.series;
      const els = s ? arrayAt(output, s.path) : [];
      const points: [number | string, number][] = [];
      for (const el of els) {
        const x = resolve(el, s!.x); const y = num(el, s!.y);
        if (y === undefined || x === undefined || x === null) continue;
        points.push([typeof x === "number" ? x : scalar(x), y]);
      }
      d = { ...base, chart: map.chart ?? "line", series: points.length ? [{ name: (s && text(output, s.name)) || base.title || "Series", points }] : [] };
      if (!points.length) d = { ...base, kind: "empty", empty: { text: text(output, map.emptyText) ?? "No data to chart yet." } };
      break;
    }
    case "table": {
      const rowsRaw = arrayAt(output, map.rows);
      let cols = map.columns?.filter((c) => c.path) ?? [];
      if (!cols.length) {
        const first = rowsRaw.find(isObj);
        cols = first ? Object.keys(first).slice(0, 6).map((k) => ({ title: k, path: /^[A-Za-z_][\w-]*$/.test(k) ? `$.${k}` : `$['${k}']` })) : [];
      }
      const rows = rowsRaw.map((r) => cols.map((c) => { const v = resolve(r, c.path); return typeof v === "number" ? v : scalar(v); }));
      d = { ...base, columns: cols.map((c) => c.title), rows };
      if (!rows.length) d = { ...base, kind: "empty", empty: { text: text(output, map.emptyText) ?? "No rows." } };
      break;
    }
    case "markdown": {
      const md = text(output, map.markdown);
      d = { ...base, markdown: md ?? "" };
      if (!md) d = { ...base, kind: "empty", empty: { text: text(output, map.emptyText) ?? "Nothing to show." } };
      break;
    }
    default:
      d = { ...base, kind: "empty", empty: { text: text(output, map.emptyText) ?? "Nothing to show." } };
  }
  return normalizeWidgetData(d);
}

// ---------------------------------------------------------------- helping people write a map

export interface PathInfo { path: string; type: "string" | "number" | "boolean" | "array" | "object" | "null"; preview: string; count?: number }

const typeOf = (v: unknown): PathInfo["type"] => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "object" ? "object" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string");
const keyPath = (parent: string, k: string) => (/^[A-Za-z_][\w-]*$/.test(k) ? `${parent}.${k}` : `${parent}['${k.replace(/'/g, "")}']`);
const previewOf = (v: unknown): string => {
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`;
  if (isObj(v)) return `{${Object.keys(v).slice(0, 3).join(", ")}${Object.keys(v).length > 3 ? ", …" : ""}}`;
  const s = typeof v === "string" ? v : String(v);
  return s.length > 40 ? s.slice(0, 39) + "…" : s;
};

/** Every path in a sample, for the picker. Arrays are shown through their first element (`$.notes[0].title`); `$` itself is first. */
export function listPaths(sample: unknown, opts: { maxDepth?: number; max?: number; root?: string } = {}): PathInfo[] {
  const maxDepth = opts.maxDepth ?? 4, max = opts.max ?? 80;
  const out: PathInfo[] = [];
  const visit = (v: unknown, path: string, depth: number) => {
    if (out.length >= max) return;
    out.push({ path, type: typeOf(v), preview: previewOf(v), count: Array.isArray(v) ? v.length : undefined });
    if (depth >= maxDepth) return;
    if (Array.isArray(v)) { if (v.length) visit(v[0], `${path}[0]`, depth + 1); }
    else if (isObj(v)) for (const k of Object.keys(v).slice(0, 30)) visit(v[k], keyPath(path, k), depth + 1);
  };
  visit(sample, opts.root ?? "$", 0);
  return out;
}

/** An array path usable as `items` / `rows`: `$.notes[0]` → `$.notes`; `$.notes[0].tags` → `$.notes[0].tags`. */
export function arrayPaths(sample: unknown): PathInfo[] { return listPaths(sample, { maxDepth: 3 }).filter((p) => p.type === "array" && !p.path.includes("[0]")); }

const FIRST = (obj: Record<string, unknown>, names: string[]) => names.find((n) => Object.prototype.hasOwnProperty.call(obj, n));

/** A first guess at a map for a template, from a sample of the output. People fix what it gets wrong. */
export function suggestMap(kind: Kind, sample: unknown): MapSpec {
  const arrays = arrayPaths(sample);
  const arr = arrays.find((a) => a.count) ?? arrays[0];
  const first = arr ? getPath(sample, `${arr.path}[0]`) : undefined;
  const keys = isObj(first) ? Object.keys(first) : [];
  const kp = (k?: string) => (k ? (/^[A-Za-z_][\w-]*$/.test(k) ? `$.${k}` : `$['${k}']`) : undefined);
  const pick = (names: string[]) => { const k = isObj(first) ? FIRST(first, names) : undefined; return kp(k); };
  const numKey = keys.find((k) => isObj(first) && typeof first[k] === "number" && !/id$/i.test(k));
  const strKey = keys.find((k) => isObj(first) && typeof first[k] === "string");
  switch (kind) {
    case "list":
    case "timeline": {
      const title = pick(["title", "name", "summary", "label", "text", "subject"]) ?? kp(strKey);
      const subtitle = pick(["subtitle", "description", "text", "preview", "status", "kind"]);
      const time = pick(["time", "updatedAt", "createdAt", "at", "date", "due", "ts"]);
      const m: MapSpec = { items: arr?.path ?? "$", item: { title: title ?? "$" } };
      if (subtitle && subtitle !== title) m.item!.subtitle = subtitle;
      if (time) m.item!.time = time;
      const id = pick(["id", "key"]); if (id) m.item!.id = id;
      return m;
    }
    case "table": return { rows: arr?.path ?? "$", columns: keys.slice(0, 5).map((k) => ({ title: k, path: kp(k)! })) };
    case "chart": {
      const x = pick(["date", "day", "label", "name", "x", "time", "at", "week"]) ?? kp(strKey);
      const y = pick(["count", "value", "total", "y", "n", "amount"]) ?? kp(numKey);
      return { chart: "line", series: { path: arr?.path ?? "$", x: x ?? "$", y: y ?? "$" } };
    }
    case "metric": {
      if (isObj(sample)) {
        const k = Object.keys(sample).find((n) => typeof sample[n] === "number");
        if (k) return { title: undefined, value: kp(k), caption: k };
      }
      return { value: arr ? arr.path : "$" };
    }
    case "progress": {
      if (isObj(sample)) {
        const nums = Object.keys(sample).filter((n) => typeof sample[n] === "number");
        const v = nums.find((n) => /done|value|count|completed/i.test(n)) ?? nums[0];
        const mx = nums.find((n) => /total|max|of/i.test(n) && n !== v);
        return { value: kp(v), max: kp(mx), label: "{{" + (kp(v) ?? "$") + "}} of {{" + (kp(mx) ?? "$") + "}}" };
      }
      return {};
    }
    case "markdown": {
      if (isObj(sample)) { const k = Object.keys(sample).find((n) => typeof sample[n] === "string" && (sample[n] as string).length > 20) ?? Object.keys(sample).find((n) => typeof sample[n] === "string"); if (k) return { markdown: kp(k) }; }
      return { markdown: typeof sample === "string" ? "$" : undefined };
    }
    default: return {};
  }
}
