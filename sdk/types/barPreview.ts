// "The bar knows the pane", a dry run in the pane (labs `labs.bar`; docs/design/mini-vision/command.html#bar: "Arrow through
// them: the result is previewed in the pane before you commit"; CONTRACT § 5, "A dry run in the pane").
//
// While the command bar is open over a pane and the selected row is one of that pane's own app's actions that declares a
// `preview` (./actionPreview) and changes nothing outside the app (`sideEffect` "none" or "local"), the shell may ask the
// app's frame to draw what the action would do, in its own pane:
//
//   shell → app `bar.preview {seq, action, input}`   the action id and the input typed for it so far (plain values only)
//   shell → app `bar.preview.end {seq}`              the row moved, the bar closed or the action is about to run
//   app → shell `bar.preview.shown {seq, shown, label?}`  whether the app drew it, and one plain sentence saying what it drew
//
// A dry run draws and nothing else: the app must not store, send or change anything for it, and must take the drawing
// away on `bar.preview.end` or on the next `bar.preview`. Only the person's own press of Return (or Run) runs the action,
// through the usual path. Optional both ways: an app that answers nothing keeps the shell's ghost line only, as before.
// Shared by the SDK (`mini.bar.onPreview`) and the shell, which checks every message with these parsers.

/** Limits on what a dry run carries. A message past them is dropped whole. */
export const BAR_PREVIEW_LIMITS = { keys: 8, key: 64, value: 2000, action: 128, label: 120 } as const;

/** One input value a dry run may carry: plain text, a finite number or a yes/no. Nothing structured. */
export type BarPreviewValue = string | number | boolean;

/** Shell → app: draw what `action` would do with `input`. `seq` grows with each ask; answers echo it. */
export interface BarPreviewAsk { seq: number; action: string; input: Record<string, BarPreviewValue> }
/** App → shell: the answer to the ask with `seq`. `label` says in plain words what the pane shows ("2 notes match"). */
export interface BarPreviewShownMessage { type: "bar.preview.shown"; seq: number; shown: boolean; label?: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSeq = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ACTION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

/** A value as a dry run carries it, or undefined when it is not plain (objects, arrays, NaN, over-long text). */
export function barPreviewValue(v: unknown): BarPreviewValue | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return v.length <= BAR_PREVIEW_LIMITS.value ? v : undefined;
  return undefined;
}

/** Check a `bar.preview` ask. Null when the seq, the action id or any input key or value is malformed, or there are too many keys. */
export function parseBarPreviewAsk(d: unknown): BarPreviewAsk | null {
  if (!isObj(d) || !isSeq(d.seq) || typeof d.action !== "string" || !ACTION.test(d.action) || !isObj(d.input)) return null;
  const entries = Object.entries(d.input);
  if (entries.length > BAR_PREVIEW_LIMITS.keys) return null;
  const input: Record<string, BarPreviewValue> = {};
  for (const [k, raw] of entries) {
    const v = barPreviewValue(raw);
    if (!KEY.test(k) || v === undefined) return null;
    input[k] = v;
  }
  return { seq: d.seq, action: d.action, input };
}

/** Check a `bar.preview.end`. Null when `seq` is malformed. */
export function parseBarPreviewEnd(d: unknown): { seq: number } | null {
  return isObj(d) && isSeq(d.seq) ? { seq: d.seq } : null;
}

/** A label as the shell shows it: one line, trimmed, at most 120 characters, no control or format characters. Null otherwise. */
export function cleanBarPreviewLabel(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.length <= BAR_PREVIEW_LIMITS.label && !HIDDEN.test(s) ? s : null;
}

/** Check a `bar.preview.shown`. Null when `seq` or `shown` is malformed; a label that is not clean is dropped, the answer kept. */
export function parseBarPreviewShown(d: unknown): BarPreviewShownMessage | null {
  if (!isObj(d) || !isSeq(d.seq) || typeof d.shown !== "boolean") return null;
  const label = d.shown ? cleanBarPreviewLabel(d.label) : null;
  return { type: "bar.preview.shown", seq: d.seq, shown: d.shown, ...(label ? { label } : {}) };
}
