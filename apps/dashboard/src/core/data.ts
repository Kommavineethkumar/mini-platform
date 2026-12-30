// WidgetData arrives from other apps' actions: treat it as untrusted. `normalizeWidgetData` clamps sizes, drops unknown
// fields and wrong types, and turns anything undrawable into an "empty" widget, so the renderers can trust their input.
import { cut } from "./cut";
import { BOT_HUES, BOT_IDENTITY_LIMITS, botIconName, firstGrapheme, type WidgetDayMark, type WidgetDays } from "@mini/types";
import type { ActionRef, AddRef, Kind, OpenTarget, Tint, WidgetData, WidgetItem } from "./types";
import { KINDS, TINTS } from "./types";

export const LIMITS = { items: 100, rows: 200, columns: 12, series: 6, points: 400, str: 2000, md: 20000 };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = LIMITS.str): string | undefined => (typeof v === "string" ? cut(v, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined);
const fin = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function open(v: unknown): OpenTarget | undefined {
  if (!isObj(v)) return undefined;
  const app = str(v.app, 200);
  if (!app) return undefined;
  const o: OpenTarget = { app };
  const view = str(v.view, 200); if (view) o.view = view;
  if (v.params !== undefined) o.params = v.params;
  return o;
}
function action(v: unknown): ActionRef | undefined {
  if (!isObj(v)) return undefined;
  const id = str(v.id, 200), label = str(v.label, 60);
  if (!id || !label) return undefined;
  const out: ActionRef = v.input === undefined ? { id, label } : { id, label, input: v.input };
  const icon = str(v.icon, 40); if (icon) out.icon = icon;
  const done = str(v.done, 80); if (done) out.done = done;
  const hint = str(v.hint, 24); if (hint) out.hint = hint;
  const undoId = isObj(v.undo) ? str(v.undo.id, 200) : undefined;
  if (undoId) out.undo = (v.undo as Record<string, unknown>).input === undefined ? { id: undoId } : { id: undoId, input: (v.undo as Record<string, unknown>).input };
  return out;
}
/** What an action answered that takes it back (`undo: {action, input}`, docs/CONTRACT.md "Undo from the bar"), or nothing. */
export function undoAnswer(output: unknown): { id: string; input?: unknown } | undefined {
  const u = isObj(output) && isObj(output.undo) ? output.undo : undefined;
  if (!u || typeof u.action !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(u.action)) return undefined;
  if (u.input === undefined) return { id: u.action };
  return isObj(u.input) && JSON.stringify(u.input).length <= 8 * 1024 ? { id: u.action, input: u.input } : undefined;
}
/** `undo: null` in an answer: the press changed nothing, so nothing is offered, also when the button names a way back. */
export const nothingChanged = (output: unknown): boolean => isObj(output) && output.undo === null;
/** The widget's box to type one line into (`WidgetData.add`). */
function add(v: unknown): AddRef | undefined {
  if (!isObj(v)) return undefined;
  const id = str(v.id, 200), label = str(v.label, 60), field = str(v.field, 60);
  if (!id || !label || !field) return undefined;
  const out: AddRef = { id, label, field };
  const placeholder = str(v.placeholder, 80); if (placeholder) out.placeholder = placeholder;
  const done = str(v.done, 80); if (done) out.done = done;
  if (isObj(v.input)) out.input = v.input;
  // The field for a day read out of the words, never the one the words go to.
  if (typeof v.day === "string" && v.day && v.day.length <= 60 && v.day !== field) out.day = v.day;
  // The same for a time with its repeat, and for a length: one of the three.
  else for (const k of ["when", "minutes"] as const) { const f = v[k]; if (typeof f === "string" && f && f.length <= 60 && f !== field) { out[k] = f; break; } }
  return out;
}

/** A row's avatar, read defensively. No usable seed means no avatar (the row stays); a picture is never kept, a row cannot carry the bytes. */
function avatar(v: unknown): WidgetItem["avatar"] {
  if (!isObj(v) || typeof v.seed !== "string" || !v.seed || [...v.seed].length > BOT_IDENTITY_LIMITS.lookSeed) return undefined;
  const out: NonNullable<WidgetItem["avatar"]> = { seed: v.seed };
  // Any finite angle is a hue: 400 is 40 degrees, -30 is 330.
  if (typeof v.hue === "number" && Number.isFinite(v.hue)) out.hue = ((Math.floor(v.hue) % BOT_HUES) + BOT_HUES) % BOT_HUES;
  const glyph = typeof v.glyph === "string" ? firstGrapheme(v.glyph.trim()) : "";
  if (glyph) out.glyph = glyph;
  const icon = botIconName(v.icon); if (icon) out.icon = icon;
  return out;
}

const DAY_MARKS: readonly WidgetDayMark[] = ["done", "partly", "missed", "off", "today"];
/** A strip of days, whole or not at all: half of one would say something else. The kit draws nothing where there is nothing to see. */
function days(v: unknown): WidgetDays | undefined {
  if (!isObj(v)) return undefined;
  const text = str(v.text, 120), from = str(v.from, 10), today = fin(v.today);
  const marks = Array.isArray(v.marks) && v.marks.length <= 14 && v.marks.every((m) => (DAY_MARKS as readonly unknown[]).includes(m)) ? (v.marks as WidgetDayMark[]) : undefined;
  const bars = !marks && Array.isArray(v.bars) && v.bars.length <= 31 && v.bars.every((n) => fin(n) !== undefined) ? (v.bars as number[]) : undefined;
  const values = bars && Array.isArray(v.values) && v.values.length === bars.length && v.values.every((s) => typeof s === "string") ? (v.values as string[]).map((s) => cut(s, 40)) : undefined;
  return text && from && (marks || bars) ? { text, from, ...(marks ? { marks } : { bars }), ...(values ? { values } : {}), ...(today !== undefined ? { today } : {}) } : undefined;
}

function item(v: unknown): WidgetItem | null {
  if (!isObj(v)) return null;
  const title = str(v.title, 300);
  if (!title) return null;
  const it: WidgetItem = { title };
  const id = str(v.id, 200); if (id) it.id = id;
  const subtitle = str(v.subtitle, 400); if (subtitle) it.subtitle = subtitle;
  const icon = str(v.icon, 40); if (icon) it.icon = icon;
  const face = avatar(v.avatar); if (face) it.avatar = face;
  const badge = str(v.badge, 40); if (badge) it.badge = badge;
  const time = fin(v.time); if (time !== undefined) it.time = time;
  if (typeof v.clock === "string" && v.clock && v.clock.length <= 64) it.clock = v.clock;
  // When it comes, or since when it runs: the kit keeps the badge from the clock.
  for (const k of ["endsAt", "since"] as const) { const t = fin(v[k]); if (t !== undefined && t > 0) it[k] = t; }
  if (typeof v.tint === "string" && (TINTS as string[]).includes(v.tint)) it.tint = v.tint as Tint;
  const o = open(v.open); if (o) it.open = o;
  const a = action(v.action); if (a) it.action = a;
  if (Array.isArray(v.more)) { const list = v.more.slice(0, 4).map(action).filter((x): x is ActionRef => !!x); if (list.length) it.more = list; }
  const strip = days(v.days); if (strip) it.days = strip;
  if (typeof v.private === "boolean") it.private = v.private;
  return it;
}

export function emptyData(text: string, extra?: Partial<WidgetData>): WidgetData { return { kind: "empty", empty: { text }, ...extra }; }

const rowsOf = (v: unknown): WidgetItem[] => (Array.isArray(v) ? v : []).slice(0, LIMITS.items * 3).map(item).filter((x): x is WidgetItem => !!x).slice(0, LIMITS.items);
/** The figure an app gives over its rows or its chart: a whole count, a week's total, or `""` for none (CONTRACT § 3.7). */
function figure(raw: Record<string, unknown>, d: WidgetData): void {
  const v = fin(raw.value) ?? (typeof raw.value === "string" ? cut(raw.value, 80) : undefined); if (v !== undefined) d.value = v;
  const unit = str(raw.unit, 24); if (unit) d.unit = unit;
}

export function normalizeWidgetData(raw: unknown): WidgetData {
  if (!isObj(raw)) return emptyData("This widget returned something Dashboard can't draw.");
  const kind = raw.kind as Kind;
  if (!KINDS.includes(kind)) return emptyData("This widget returned something Dashboard can't draw.");
  const d: WidgetData = { kind };
  const title = str(raw.title, 200); if (title) d.title = title;
  const subtitle = str(raw.subtitle, 300); if (subtitle) d.subtitle = subtitle;
  const updatedAt = fin(raw.updatedAt); if (updatedAt !== undefined) d.updatedAt = updatedAt;
  const endsAt = fin(raw.endsAt); if (endsAt !== undefined) d.endsAt = endsAt;
  if (typeof raw.private === "boolean") d.private = raw.private;
  if (isObj(raw.glance)) {
    const g: NonNullable<WidgetData["glance"]> = {};
    const t = str(raw.glance.text, 80); if (t) g.text = t;
    const gi = str(raw.glance.icon, 40); if (gi) g.icon = gi;
    if (typeof raw.glance.tint === "string" && (TINTS as string[]).includes(raw.glance.tint)) g.tint = raw.glance.tint as Tint;
    if (g.text || g.icon) d.glance = g;
  }
  if (isObj(raw.chosen)) { const c = { text: str(raw.chosen.text, 200), gone: str(raw.chosen.gone, 40), ask: str(raw.chosen.ask, 40) }; if (c.text || c.gone || c.ask) d.chosen = c; }
  const strip = days(raw.days); if (strip) d.days = strip;
  if (isObj(raw.footer)) { const t = str(raw.footer.text, 200); if (t) d.footer = { text: t, open: open(raw.footer.open) }; }
  if (Array.isArray(raw.actions)) { const list = raw.actions.slice(0, 3).map(action).filter((x): x is ActionRef => !!x); if (list.length) d.actions = list; }
  const box = add(raw.add); if (box) d.add = box;
  switch (kind) {
    case "metric": {
      const v = raw.value;
      d.value = typeof v === "number" && Number.isFinite(v) ? v : str(v, 80) ?? "–";
      const unit = str(raw.unit, 24); if (unit) d.unit = unit;
      const caption = str(raw.caption, 200); if (caption) d.caption = caption;
      if (isObj(raw.delta) && fin(raw.delta.value) !== undefined) d.delta = { value: raw.delta.value as number, good: typeof raw.delta.good === "boolean" ? raw.delta.good : undefined };
      break;
    }
    case "list":
    case "timeline": {
      const items = rowsOf(raw.items);
      if (!items.length) {
        const e = isObj(raw.empty) ? raw.empty : {};
        const icon = str(e.icon, 40);
        const out: WidgetData = { kind: "empty", empty: { text: str(e.text, 200) ?? "Nothing here yet.", ...(icon ? { icon } : {}) } };
        const a = action(e.action); if (a) out.empty!.action = a;
        if (d.glance) out.glance = d.glance;
        if (d.chosen) out.chosen = d.chosen;
        if (d.title) out.title = d.title;
        if (d.days) out.days = d.days;
        if (d.footer) out.footer = d.footer;
        if (d.actions) out.actions = d.actions;
        if (d.add) out.add = d.add;
        return out;
      }
      d.items = items;
      figure(raw, d);
      break;
    }
    case "chart": {
      d.chart = raw.chart === "bar" || raw.chart === "area" ? raw.chart : "line";
      const series = (Array.isArray(raw.series) ? raw.series : []).slice(0, LIMITS.series).map((s) => {
        if (!isObj(s) || !Array.isArray(s.points)) return null;
        const points = s.points.slice(0, LIMITS.points).map((p): [number | string, number] | null => {
          if (!Array.isArray(p) || p.length < 2) return null;
          const y = fin(p[1]); const x = typeof p[0] === "number" && Number.isFinite(p[0]) ? p[0] : str(p[0], 40);
          return y === undefined || x === undefined ? null : [x, y];
        }).filter((p): p is [number | string, number] => !!p);
        return points.length ? { name: str(s.name, 60) ?? "", points } : null;
      }).filter((s): s is NonNullable<typeof s> => !!s);
      if (!series.length) return { ...emptyData("No data to chart yet."), ...(d.title ? { title: d.title } : {}) };
      d.series = series;
      figure(raw, d);
      const caption = str(raw.caption, 200); if (caption) d.caption = caption;
      break;
    }
    case "table": {
      const columns = (Array.isArray(raw.columns) ? raw.columns : []).slice(0, LIMITS.columns).map((c) => str(c, 60) ?? "");
      const n = columns.length;
      const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, LIMITS.rows).filter(Array.isArray).map((r) => (r as unknown[]).slice(0, n || LIMITS.columns).map((c) => (typeof c === "number" && Number.isFinite(c) ? c : str(c, 300) ?? "")));
      if (!rows.length) return { ...emptyData("No rows."), ...(d.title ? { title: d.title } : {}) };
      d.columns = n ? columns : rows[0].map((_, i) => `Column ${i + 1}`);
      d.rows = rows;
      break;
    }
    case "markdown": {
      const md = str(raw.markdown, LIMITS.md);
      if (!md?.trim()) return { ...emptyData("Nothing to show."), ...(d.title ? { title: d.title } : {}) };
      d.markdown = md;
      break;
    }
    case "progress": {
      const p = isObj(raw.progress) ? raw.progress : {};
      const max = fin(p.max); const value = fin(p.value) ?? 0;
      d.progress = { value, max: max && max > 0 ? max : 100 };
      const label = str(p.label, 120); if (label) d.progress.label = label;
      const left = rowsOf(raw.items); if (left.length) d.items = left;
      break;
    }
    case "empty": {
      const e = isObj(raw.empty) ? raw.empty : {};
      d.empty = { text: str(e.text, 300) ?? "Nothing here yet." };
      const a = action(e.action); if (a) d.empty.action = a;
      const icon = str(e.icon, 40); if (icon) d.empty.icon = icon;
      break;
    }
  }
  return d;
}
