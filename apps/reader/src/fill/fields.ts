// Fill in and sign: a PDF's own form fields, from what pdf.js says of each box. All of it comes from the file, so every value is
// checked, counts and sizes are bounded, and nothing in a field is ever run: the scripts a form may carry are not even read. Pure.
import type { Filled, Value } from "./items";
import { tidyLabel } from "./blanks";

export type FieldKind = "text" | "tick" | "radio" | "choice" | "sign";
export interface Field {
  /** The box's own id in the file, and the name its answer goes by: boxes with one name share one answer. */
  id: string; key: string;
  page: number; kind: FieldKind;
  /** Points from the page's left and top as it is meant to be seen. */
  x: number; y: number; w: number; h: number;
  label: string;
  /** What the file holds now. */
  had: Value;
  /** For a tick or one of a group: what being pressed means. */
  on?: string;
  options?: { value: string; label: string }[];
  many?: boolean; editable?: boolean; lines?: boolean; secret?: boolean; comb?: number; most?: number; size?: number; align?: 0 | 1 | 2;
  locked?: boolean; required?: boolean;
}
export const MAX_FIELDS = 5000, MAX_FIELDS_ON_PAGE = 1200, MAX_OPTIONS = 2000;

const str = (v: unknown, most = 400): string => (typeof v === "string" ? v.slice(0, most) : typeof v === "number" ? String(v) : "");
const first = (v: unknown): string => str(Array.isArray(v) ? v[0] : v, 4000);

/** `box`: the rectangle on the page as seen, from pdf.js's own viewport. */
export function fieldsFrom(annotations: readonly unknown[], page: number, sheet: { width: number; height: number }, box: (r: [number, number, number, number]) => [number, number, number, number]): Field[] {
  const out: Field[] = [];
  for (const raw of annotations) {
    if (out.length >= MAX_FIELDS_ON_PAGE) break;
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    if (a.subtype !== "Widget" || a.hidden === true || typeof a.id !== "string" || !a.id) continue;
    if (!Array.isArray(a.rect) || a.rect.length !== 4 || !a.rect.every((n) => Number.isFinite(n))) continue;
    const [p, q, r, s] = box(a.rect as [number, number, number, number]);
    // A box may be said to be larger than the page, or off it: only the part on the page is shown.
    const x = Math.max(0, Math.min(p, r)), y = Math.max(0, Math.min(q, s)), w = Math.min(sheet.width, Math.max(p, r)) - x, h = Math.min(sheet.height, Math.max(q, s)) - y;
    if (!(w >= 3 && h >= 3)) continue;
    const key = str(a.fieldName, 500) || a.id, label = tidyLabel(str(a.alternativeText));
    const base = { id: a.id, key, page, x, y, w, h, label, ...(a.readOnly === true ? { locked: true } : {}), ...(a.required === true ? { required: true } : {}) };
    const look = a.defaultAppearanceData as { fontSize?: unknown } | undefined, size = Number(look?.fontSize);
    if (a.fieldType === "Tx") {
      const most = Number(a.maxLen), comb = a.comb === true && most > 1 && most <= 100 && a.multiLine !== true;
      out.push({ ...base, kind: "text", had: a.password === true ? "" : first(a.fieldValue), ...(a.multiLine === true ? { lines: true } : {}), ...(a.password === true ? { secret: true } : {}), ...(comb ? { comb: most } : {}), ...(most > 0 ? { most } : {}), ...(size > 2 && size < 80 ? { size } : {}), ...(a.textAlignment === 1 || a.textAlignment === 2 ? { align: a.textAlignment } : {}) });
    } else if (a.fieldType === "Btn") {
      if (a.checkBox === true) { const on = str(a.exportValue) || "On", v = first(a.fieldValue); out.push({ ...base, kind: "tick", on, key: `${key}\n${on}`, had: v !== "" && v !== "Off" && v === on }); }
      else if (a.radioButton === true) { const v = first(a.fieldValue); out.push({ ...base, kind: "radio", on: str(a.buttonValue) || a.id, had: v === "Off" ? "" : v }); }
    } else if (a.fieldType === "Ch") {
      const options = (Array.isArray(a.options) ? a.options.slice(0, MAX_OPTIONS) : []).flatMap((o) => { const v = o as { exportValue?: unknown; displayValue?: unknown } | null; const value = str(v?.exportValue), said = str(v?.displayValue) || value; return v && (value || said) ? [{ value, label: said }] : []; });
      const now = (Array.isArray(a.fieldValue) ? a.fieldValue : [a.fieldValue]).map((v) => str(v)).filter(Boolean), many = a.multiSelect === true;
      out.push({ ...base, kind: "choice", options, had: many ? now : now[0] ?? "", ...(many ? { many } : {}), ...(a.combo === true && a.edit === true ? { editable: true } : {}), ...(size > 2 && size < 80 ? { size } : {}) });
    } else if (a.fieldType === "Sig") out.push({ ...base, kind: "sign", had: "" });
  }
  return ordered(out);
}

/** The order Tab goes in: the file's own where it runs down the page, else row by row as the page is read. */
export function ordered(all: readonly Field[]): Field[] {
  let steps = 0;
  for (let i = 1; i < all.length; i++) { const a = all[i - 1] as Field, b = all[i] as Field; if (b.y > a.y - 4 && (b.y > a.y + 4 || b.x >= a.x - 1)) steps++; }
  if (all.length < 3 || steps >= 0.6 * (all.length - 1)) return [...all];
  const rows: { mid: number; items: Field[] }[] = [];
  for (const f of [...all].sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) { const row = rows.at(-1), mid = f.y + f.h / 2; if (row && mid - row.mid < 7) row.items.push(f); else rows.push({ mid, items: [f] }); }
  return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

export const answerOf = (f: Field, filled: Filled): Value => filled.values[f.key] ?? f.had;
export const isPressed = (f: Field, filled: Filled): boolean => (f.kind === "radio" ? answerOf(f, filled) === f.on : answerOf(f, filled) === true);
const isBlank = (v: Value): boolean => (typeof v === "string" ? v.trim() === "" : Array.isArray(v) ? v.length === 0 : !v);

/**
 * One entry for each thing to answer that is not answered yet, in order. A group of choices is one; a box to tick is one only
 * when the form says it must be ticked, as most are left empty on purpose. A place to sign counts until something stands on it.
 */
export function stillEmpty(fields: readonly Field[], filled: Filled): Field[] {
  const seen = new Set<string>();
  return asked(fields).filter((f) => {
    if (seen.has(f.key)) return false;
    seen.add(f.key);
    if (f.kind === "sign") return !filled.items.some((i) => i.kind === "sign" && i.page === f.page && i.x < f.x + f.w && i.x + i.w > f.x && i.y < f.y + f.h && i.y + i.h > f.y);
    return isBlank(answerOf(f, filled));
  });
}
export const asked = (fields: readonly Field[]): Field[] => fields.filter((f) => !f.locked && (f.kind !== "tick" || f.required));
export const askedCount = (fields: readonly Field[]): number => new Set(asked(fields).map((f) => f.key)).size;

/** What pdf.js writes into the file: every box that shares an answer gets it. */
export function forFile(fields: readonly Field[], filled: Filled): Map<string, Value> {
  const out = new Map<string, Value>();
  for (const f of fields) {
    const v = filled.values[f.key];
    if (v === undefined || f.locked || f.kind === "sign") continue;
    out.set(f.id, f.kind === "radio" ? v === f.on : v);
  }
  return out;
}
