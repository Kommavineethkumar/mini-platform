// "The bar knows the pane", filled in from the pane (labs `labs.bar`; docs/design/mini-vision/command.html#bar: "The bar
// opens anchored to that pane and its first suggestions are verbs for that app"; CONTRACT § 5, "Filled in from the pane").
//
// A verb for the pane should act on what the pane shows: "Type into a terminal session" on this pane's session, "Update a
// note" on the note that is open. Until now the bar's form asked for an id the person cannot see. While the command bar is
// open over a pane and the selected row is one of that pane's own app's actions that changes nothing outside the app, the
// shell may ask the app's frame which of the form's empty fields it can fill from what the pane shows:
//
//   shell → app `bar.fill {seq, action, fields}`             the action id and the empty field keys it may fill (plain text or numbers)
//   app → shell `bar.fill.shown {seq, values, labels?}`      a value for some of those keys, and in words what each one is
//
// A fill only puts a value in the bar's form, where the person sees it and can change it, with a line saying where it came
// from. Nothing runs, is stored or is sent anywhere else for it: only the person's own press runs the action, through the
// usual path, and Return from the list moves into the form first when a value came from the pane. Optional both ways: an
// app that answers nothing leaves the form as it was. Shared by the SDK (`mini.bar.onFill`) and the shell, which checks
// every message with these parsers.

/** Limits on what a fill carries. A message past them is dropped whole. */
export const BAR_FILL_LIMITS = { fields: 8, key: 64, value: 2000, action: 128, label: 80 } as const;

/** One value a fill may carry: plain text or a finite number. Never a yes/no (an untouched one keeps the action's default). */
export type BarFillValue = string | number;

/** Shell → app: which of `fields` can the app fill for `action` from what its pane shows? */
export interface BarFillAsk { seq: number; action: string; fields: string[] }
/** App → shell: the answer to the ask with `seq`. `labels` say in plain words what a value is ("“zsh” in ~/harbour/api"). */
export interface BarFillShownMessage { type: "bar.fill.shown"; seq: number; values: Record<string, BarFillValue>; labels?: Record<string, string> }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSeq = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ACTION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

/** A value as a fill carries it, or undefined when it is not plain (empty or over-long text, text with hidden characters, NaN). */
export function barFillValue(v: unknown): BarFillValue | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return v.trim() && v.length <= BAR_FILL_LIMITS.value && !HIDDEN.test(v) ? v : undefined;
  return undefined;
}

/** A label as the shell shows it: one line, trimmed, at most 80 characters, no control or format characters. Null otherwise. */
export function cleanBarFillLabel(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.length <= BAR_FILL_LIMITS.label && !HIDDEN.test(s) ? s : null;
}

/** Check a `bar.fill` ask. Null when the seq, the action id or any field key is malformed, or there are none or too many. */
export function parseBarFillAsk(d: unknown): BarFillAsk | null {
  if (!isObj(d) || !isSeq(d.seq) || typeof d.action !== "string" || !ACTION.test(d.action) || !Array.isArray(d.fields)) return null;
  if (!d.fields.length || d.fields.length > BAR_FILL_LIMITS.fields) return null;
  const fields: string[] = [];
  for (const k of d.fields) {
    if (typeof k !== "string" || !KEY.test(k)) return null;
    if (!fields.includes(k)) fields.push(k);
  }
  return { seq: d.seq, action: d.action, fields };
}

/**
 * Check a `bar.fill.shown`. Null when `seq` or `values` is malformed or holds too many keys; a value that is not plain is
 * dropped, as is a label that is not clean or names no value, and the rest kept.
 */
export function parseBarFillShown(d: unknown): BarFillShownMessage | null {
  if (!isObj(d) || !isSeq(d.seq) || !isObj(d.values)) return null;
  const entries = Object.entries(d.values);
  if (entries.length > BAR_FILL_LIMITS.fields) return null;
  const values: Record<string, BarFillValue> = {};
  for (const [k, raw] of entries) {
    const v = barFillValue(raw);
    if (KEY.test(k) && v !== undefined) values[k] = v;
  }
  const labels: Record<string, string> = {};
  if (isObj(d.labels)) {
    for (const [k, raw] of Object.entries(d.labels)) {
      const l = cleanBarFillLabel(raw);
      if (l && k in values) labels[k] = l;
    }
  }
  return { type: "bar.fill.shown", seq: d.seq, values, ...(Object.keys(labels).length ? { labels } : {}) };
}
