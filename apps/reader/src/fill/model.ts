// Fill in a PDF (Labs, `labsFillPdf`), the rules: which boxes a form has and in which order, what counts as filled, what was typed
// (the draft) and how two copies of it become one, and the words, ticks and dates a person puts on a page. Pure: nothing here
// touches the host, the page or a file. Everything read from the PDF is untrusted and checked field by field.

/** A quarter turn, in degrees. */
export type Turn = 0 | 90 | 180 | 270;
/** Left, bottom, right, top in the page's own points. */
export type Rect = readonly [number, number, number, number];
/** How a ticked box looks, as the form asks for. */
export type MarkShape = "tick" | "cross" | "dot" | "square" | "diamond" | "star";

/** One box of a field on a page. A field can stand in several places, and a choice has one for each answer. */
export interface Widget {
  /** pdf.js's id for it ("12R"), which is its object number in the file. */
  id: string;
  page: number;
  rect: Rect;
  /** How the form turned it against the page, counter-clockwise. */
  turn: Turn;
  /** Tick boxes and choices: the name the file gives this box when it is on. */
  on?: string;
  /** Choices: what this box stands for, in words. */
  answer?: string;
  shape?: MarkShape;
  /** The form's own letters: 0 asks for a size that fits. */
  size: number;
  color: string;
  align: 0 | 1 | 2;
  border: number;
}
export type FieldKind = "text" | "check" | "radio" | "select" | "list" | "sign";
export interface Option { value: string; label: string }
export interface Field {
  key: string;
  name: string;
  kind: FieldKind;
  label: string;
  /** What the form says about it, such as "Date as dd/mm/yyyy". Shown only: nothing is checked, changed or worked out. */
  hint: string;
  required: boolean;
  readOnly: boolean;
  multi: boolean;
  /** One letter to each box. */
  comb: boolean;
  /** 0: no limit. */
  max: number;
  /** A choice list the person can also type in. */
  editable: boolean;
  /** A list that takes more than one answer. */
  many: boolean;
  options: Option[];
  /** What the PDF itself holds. */
  value: FieldValue;
  widgets: Widget[];
}
/** Text; the name of the box that is on ("" for none); or the values picked in a list. */
export type FieldValue = string | string[];

export interface WordsItem { id: string; kind: "words"; page: number; x: number; y: number; turn: Turn; size: number; text: string }
export interface MarkItem { id: string; kind: "tick" | "cross"; page: number; x: number; y: number; turn: Turn; size: number }
/**
 * Something put on a page. `x`, `y` are in the page's own points: where the first line of words starts, on the line they stand on;
 * or the middle of a tick or cross. `turn` is how the page stood on screen when it was put there, so it stays upright that way.
 */
export type Item = WordsItem | MarkItem;

const NAME_MAX = 90;
/** Boxes read at most, so a file made to hurt cannot fill the memory. */
export const MAX_WIDGETS = 20_000;
export const MAX_ITEMS = 2000;
export const MAX_TEXT = 20_000;
export const ITEM_SIZE = { min: 5, max: 72, words: 12, mark: 14 } as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const turnOf = (v: unknown): Turn => { const d = ((Math.round(num(v) / 90) * 90) % 360 + 360) % 360; return d as Turn; };

const rectOf = (v: unknown): Rect | null => {
  const a = Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v as ArrayLike<unknown>) : [];
  if (a.length !== 4 || !a.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e6)) return null;
  const [a0, b0, a1, b1] = a as [number, number, number, number];
  return [Math.min(a0, a1), Math.min(b0, b1), Math.max(a0, a1), Math.max(b0, b1)];
};
const colorOf = (v: unknown): string => {
  const c = isObj(v) ? [v[0], v[1], v[2]].map((n) => Math.max(0, Math.min(255, Math.round(num(n))))) : [0, 0, 0];
  return `rgb(${c.join(", ")})`; // style-ok: the colour the form itself asks for
};

// ---- names -------------------------------------------------------------------------------------------------------------

const clean = (s: string) => s.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
const cut = (s: string) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);
const tidy = (s: string) => cut(clean(s).replace(/[\s:.…_*]+$/u, "").replace(/^[\s:.…_*]+/u, ""));

/** The last part of a field's full name in words ("form[0].dateOfBirth[0]" is "Date of birth"), or "" when it says nothing ("f1_02"). */
export function spokenName(name: string): string {
  const last = name.split(".").pop() ?? "";
  const words = clean(last.replace(/\[\d+\]/g, "").replace(/#[0-9a-f]{2}/gi, " ").replace(/[_-]+/g, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"));
  if (!/\p{L}{3}/u.test(words) || /^(?:(?:text|check|radio|choice|combo|list|drop|field|box|button|group|undefined|untitled|down|name|fill|form|c|f|t)[\s\d]*)+$/i.test(words) && words.toLowerCase() !== "name") return "";
  const out = words.toLowerCase() === words || words.toUpperCase() !== words ? words.replace(/\p{Lu}(?=\p{Ll})/gu, (c, at: number) => (at ? c.toLowerCase() : c)) : words;
  return cut(out.charAt(0).toUpperCase() + out.slice(1));
}

/** A run of the page's own words, in its points: `y` is the line it stands on. */
export interface PageWords { text: string; x: number; y: number; w: number; h: number }

/** What the page says beside a box: to its right for a tick box, else to its left on the same line, else just above. */
export function wordsBeside(words: readonly PageWords[], [x0, y0, x1, y1]: Rect, right: boolean): string {
  const same = words.filter((w) => w.text.trim() && w.y + w.h * 0.8 > y0 && w.y < y1 - Math.min(2, (y1 - y0) / 4));
  const join = (run: PageWords[]) => tidy(run.map((w) => w.text).join(" "));
  const chain = (from: number, dir: 1 | -1): string => {
    const run: PageWords[] = [];
    let edge = from;
    const side = same.filter((w) => (dir > 0 ? w.x >= from - 3 : w.x + w.w <= from + 3)).sort((a, b) => dir * (a.x - b.x));
    for (const w of side) {
      const gap = dir > 0 ? w.x - edge : edge - (w.x + w.w);
      if (gap > (run.length ? w.h * 1.1 : 60)) break;
      if (dir > 0) run.push(w); else run.unshift(w);
      edge = dir > 0 ? w.x + w.w : w.x;
    }
    return join(run);
  };
  const beside = right ? chain(x1, 1) || chain(x0, -1) : chain(x0, -1);
  if (/\p{L}/u.test(beside)) return beside;
  const above = words.filter((w) => w.text.trim() && w.y >= y1 - 3 && w.y - y1 < 14 && w.x < x1 && w.x + w.w > x0 - 2);
  const line = Math.min(...above.map((w) => w.y));
  const over = join(above.filter((w) => w.y - line < 2 && w.x > x0 - 24).sort((a, b) => a.x - b.x));
  return /\p{L}/u.test(over) ? over : "";
}

// ---- what the form says about a field --------------------------------------------------------------------------------------

/** The form's own number and date rules as a hint. The rules are small programs in the PDF; they are never run. */
export function hintOf(actions: unknown): string {
  if (!isObj(actions)) return "";
  const code = ["Format", "Keystroke", "Calculate"].map((k) => [k, Array.isArray(actions[k]) ? (actions[k] as unknown[]).filter((v) => typeof v === "string").join("\n").slice(0, 4000) : ""] as const);
  const of = (k: string) => code.find(([n]) => n === k)?.[1] ?? "";
  const all = `${of("Format")}\n${of("Keystroke")}`;
  const date = /AFDate_(?:Format|Keystroke)Ex\s*\(\s*["']([^"']{1,40})["']/.exec(all)?.[1];
  const out: string[] = [];
  if (date) out.push(`Date as ${clean(date).toLowerCase()}`);
  else if (/AFDate_/.test(all)) out.push("Date");
  else if (/AFTime_/.test(all)) out.push("Time");
  const n = /AF(Number|Percent)_(?:Format|Keystroke)\s*\(\s*(\d)/.exec(all);
  if (n) out.push(`${n[1] === "Percent" ? "Percentage" : "Number"}${n[2] === "0" ? "" : ` with ${n[2]} decimal${n[2] === "1" ? "" : "s"}`}`);
  const special = /AFSpecial_(?:Format|Keystroke)\s*\(\s*(\d)/.exec(all)?.[1];
  if (special) out.push(["ZIP code", "ZIP code with 4 more digits", "Phone number", "Social security number"][Number(special)] ?? "");
  if (/AF(?:Simple_Calculate|MakeNumber)|event\.value\s*=/.test(of("Calculate"))) out.push("Some apps work this out. Here you type it yourself");
  return out.filter(Boolean).join(". ");
}

// ---- reading the form --------------------------------------------------------------------------------------------------------

const FLAG = { password: 1 << 13, file: 1 << 20, edit: 1 << 18, many: 1 << 21 };

/** One page's annotations as pdf.js gives them, in the file's order, with the page's words when a box has no name of its own. */
export interface PageBoxes { page: number; annotations: readonly unknown[]; words?: readonly PageWords[] }

/** The boxes of the pages, as fields in the form's own order. */
export function fieldsOf(pages: readonly PageBoxes[]): Field[] {
  const fields = new Map<string, Field>();
  let seen = 0;
  for (const { page, annotations, words = [] } of pages) {
    for (const a of annotations) {
      if (!isObj(a) || a.subtype !== "Widget" || a.hidden === true || a.noView === true || (num(a.annotationFlags) & 0x22) !== 0) continue;
      const rect = rectOf(a.rect);
      if (!rect || rect[2] - rect[0] < 1 || rect[3] - rect[1] < 1 || ++seen > MAX_WIDGETS) continue;
      const flags = num(a.fieldFlags), type = str(a.fieldType);
      const kind: FieldKind | null = type === "Sig" ? "sign"
        : type === "Tx" ? (flags & (FLAG.password | FLAG.file) ? null : "text")
          : type === "Btn" ? (a.checkBox === true ? "check" : a.radioButton === true ? "radio" : null)
            : type === "Ch" ? (a.combo === true ? "select" : "list") : null;
      if (!kind) continue;
      const name = str(a.fieldName), key = `${kind}:${name || str(a.id)}`;
      const tip = tidy(str(a.alternativeText)), pick = kind === "check" || kind === "radio";
      const da = isObj(a.defaultAppearanceData) ? a.defaultAppearanceData : {};
      const align = num(a.textAlignment);
      const on = kind === "radio" ? str(a.buttonValue) : str(a.exportValue);
      const beside = pick || !tip ? wordsBeside(words, rect, pick) : "";
      const w: Widget = {
        id: str(a.id), page, rect, turn: turnOf(a.rotation), size: Math.max(0, Math.min(200, num(da.fontSize))), color: colorOf(da.fontColor),
        align: align === 1 || align === 2 ? align : 0, border: isObj(a.borderStyle) && a.borderColor ? Math.max(0, Math.min(12, num(a.borderStyle.width))) : 0,
        ...(pick ? { on: on || "Yes", ...(kind === "radio" ? { answer: beside || (/\p{L}{2}/u.test(on) ? tidy(on) : "") } : {}) } : {}),
      };
      const had = fields.get(key);
      if (had) { had.widgets.push(w); had.required ||= a.required === true; continue; }
      const options = Array.isArray(a.options) ? a.options.slice(0, 5000).flatMap((o): Option[] => (isObj(o) ? [{ value: str(o.exportValue), label: clean(str(o.displayValue)) || str(o.exportValue) }] : [])) : [];
      const raw = a.fieldValue, many = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : str(raw) ? [str(raw)] : [];
      const own = spokenName(name);
      fields.set(key, {
        key, name, kind, hint: hintOf(a.actions), required: a.required === true, readOnly: a.readOnly === true,
        // A choice is named by what stands before its first answer.
        label: tip || (kind === "radio" ? wordsBeside(words, rect, false) : beside) || own,
        multi: a.multiLine === true, comb: a.comb === true && num(a.maxLen) > 0 && num(a.maxLen) <= 200, max: Math.max(0, Math.min(100_000, num(a.maxLen))),
        editable: kind === "select" && (flags & FLAG.edit) !== 0, many: (flags & FLAG.many) !== 0, options,
        value: kind === "list" ? many : pick ? (many[0] && many[0] !== "Off" ? many[0] : "") : (many[0] ?? "").replace(/\r\n?/g, "\n"),
        widgets: [w],
      });
    }
  }
  const out = [...fields.values()];
  // Nothing on the page or in the file names it: say which one it is.
  out.forEach((f, i) => { if (!f.label) f.label = f.kind === "sign" ? "Signature" : `${f.kind === "check" ? "Tick box" : f.kind === "radio" ? "Choice" : "Box"} ${i + 1}`; });
  for (const f of out) if (f.kind === "radio") f.widgets.forEach((w, i) => { w.answer ||= `Answer ${i + 1}`; });
  return out;
}

/** The order a page asks its boxes to be gone through in ("R": by rows, "C": by columns; else as they are in the file). */
export type TabOrder = "R" | "C" | undefined;
/** Fields with each page's boxes in the order that page asks for; `turnOfPage` is the page's own turn, for what a row is. */
export function inTabOrder(fields: readonly Field[], order: ReadonlyMap<number, TabOrder>, turnOfPage: (page: number) => Turn = () => 0): Field[] {
  if (![...order.values()].some(Boolean)) return [...fields];
  const seen = (w: Widget): { x: number; y: number; h: number } => {
    const [x0, y0, x1, y1] = w.rect;
    switch (turnOfPage(w.page)) {
      case 90: return { x: y0, y: x0, h: x1 - x0 };
      case 180: return { x: -x1, y: y0, h: y1 - y0 };
      case 270: return { x: -y1, y: -x1, h: x1 - x0 };
      default: return { x: x0, y: -y1, h: y1 - y0 };
    }
  };
  const at = new Map(fields.map((f, i) => [f, i]));
  const by = (a: Field, b: Field): number => {
    const u = a.widgets[0], v = b.widgets[0], same = (at.get(a) ?? 0) - (at.get(b) ?? 0);
    if (!u || !v) return same;
    if (u.page !== v.page) return u.page - v.page;
    const want = order.get(u.page);
    if (!want) return same;
    const p = seen(u), q = seen(v), near = Math.min(p.h, q.h) / 2;
    return want === "R" ? (Math.abs(p.y - q.y) > near ? p.y - q.y : p.x - q.x || same) : (Math.abs(p.x - q.x) > near ? p.x - q.x : p.y - q.y || same);
  };
  return [...fields].sort(by);
}

/** Where Tab stops, in order: every box that can be changed; a choice is one stop, at the answer that is on. */
export function tabStops(fields: readonly Field[], values: (f: Field) => FieldValue): string[] {
  return fields.filter(canFill).flatMap((f) => {
    if (f.kind !== "radio") return f.widgets.map((w) => w.id);
    const v = values(f), on = f.widgets.find((w) => w.on === v) ?? f.widgets[0];
    return on ? [on.id] : [];
  });
}

// ---- what is filled --------------------------------------------------------------------------------------------------------------

export const canFill = (f: Field): boolean => !f.readOnly && f.kind !== "sign";
export const isEmpty = (v: FieldValue): boolean => (Array.isArray(v) ? v.length === 0 : v.trim() === "");
/** A tick box left empty is an answer too, so it is counted by itself, unless the form needs it. */
export const counts = (f: Field): boolean => canFill(f) && (f.kind !== "check" || f.required);

export interface Progress { filled: number; total: number; ticked: number; needed: Field[] }
export function progressOf(fields: readonly Field[], values: (f: Field) => FieldValue): Progress {
  const p: Progress = { filled: 0, total: 0, ticked: 0, needed: [] };
  for (const f of fields) {
    if (!canFill(f)) continue;
    const empty = isEmpty(values(f));
    if (counts(f)) { p.total++; if (!empty) p.filled++; } else if (!empty) p.ticked++;
    if (f.required && empty) p.needed.push(f);
  }
  return p;
}
export const progressLine = (p: Progress): string => {
  const boxes = p.ticked ? `${p.ticked} ${p.ticked === 1 ? "box" : "boxes"} ticked` : "";
  return p.total ? [`${p.filled} of ${p.total} filled`, boxes].filter(Boolean).join(" · ") : boxes;
};

/** The next empty field after `from` in the form's order, round to the start; needed ones and others alike. Null when none is left. */
export function nextEmpty(fields: readonly Field[], values: (f: Field) => FieldValue, from: string | null): Field | null {
  const start = from === null ? -1 : fields.findIndex((f) => f.key === from);
  for (let i = 1; i <= fields.length; i++) {
    const f = fields[(start + i) % fields.length];
    if (f && f.key !== from && counts(f) && isEmpty(values(f))) return f;
  }
  return null;
}

/** An answer in a few words, for the list. */
export function valueWords(f: Field, v: FieldValue): string {
  if (isEmpty(v)) return "";
  if (Array.isArray(v)) return cut(v.map((x) => labelOf(f, x)).join(", "));
  if (f.kind === "check") return "Ticked";
  if (f.kind === "radio") return cut(f.widgets.find((w) => w.on === v)?.answer ?? "Chosen");
  return cut(clean(f.kind === "select" ? labelOf(f, v) : v));
}
export const labelOf = (f: Field, value: string): string => f.options.find((o) => o.value === value)?.label ?? value;

// ---- typing ------------------------------------------------------------------------------------------------------------------------------

/** What was typed, as it is kept: tabs become a space, and characters nobody can see are left out. */
export const cleanTyped = (text: string, lines: boolean): string => {
  const t = text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/(?!\n)[\p{Cc}\ufeff]/gu, "");
  return (lines ? t : t.replace(/\n+/g, " ")).slice(0, MAX_TEXT);
};
const parts = (text: string): string[] => {
  const S = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  return S ? Array.from(new S(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment) : Array.from(text);
};
/** The letters a person sees, one to each box of a comb. */
export const letters = parts;
/** `text` cut to what the field takes, and how many characters were left out. */
export function withinMax(text: string, max: number): { text: string; left: number } {
  if (!max || text.length <= max) return { text, left: 0 };
  let out = "";
  const all = parts(text);
  for (const p of all) { if (out.length + p.length > max) break; out += p; }
  return { text: out, left: Array.from(text.slice(out.length)).length };
}

/** Today, written so that nobody mistakes the day for the month: "24 Dec 2026". */
export function todayWords(now: Date, locale?: string): string {
  try { return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(now); } catch { return now.toDateString(); }
}

// ---- the draft: what was typed, kept on this device until it is cleared ---------------------------------------------------------------------

interface Kept<T> { t: number; v: T | null }
export interface Draft { v: 1; at: number; doc: string; values: Record<string, Kept<FieldValue>>; items: Record<string, Kept<Item>> }
export const newDraft = (doc: string): Draft => ({ v: 1, at: 0, doc, values: {}, items: {} });

const isValue = (v: unknown): v is FieldValue => (typeof v === "string" && v.length <= MAX_TEXT) || (Array.isArray(v) && v.length <= 5000 && v.every((x) => typeof x === "string"));
const itemOf = (v: unknown): Item | null => {
  if (!isObj(v) || typeof v.id !== "string" || !Number.isSafeInteger(v.page) || (v.page as number) < 1) return null;
  if (![v.x, v.y, v.size].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const at = { id: v.id, page: v.page as number, x: v.x as number, y: v.y as number, turn: turnOf(v.turn), size: clampSize(v.size as number) };
  if (v.kind === "tick" || v.kind === "cross") return { ...at, kind: v.kind };
  return v.kind === "words" && typeof v.text === "string" ? { ...at, kind: "words", text: v.text.slice(0, MAX_TEXT) } : null;
};
export const clampSize = (n: number): number => Math.round(Math.min(ITEM_SIZE.max, Math.max(ITEM_SIZE.min, n)) * 10) / 10;

/** A stored draft read back; null when there is none or it cannot be one. */
export function readDraft(raw: unknown): Draft | null {
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.values) || !isObj(raw.items)) return null;
  const d: Draft = { v: 1, at: num(raw.at), doc: str(raw.doc), values: {}, items: {} };
  for (const [k, e] of Object.entries(raw.values)) if (isObj(e) && (e.v === null || isValue(e.v))) d.values[k] = { t: num(e.t), v: e.v };
  for (const [k, e] of Object.entries(raw.items).slice(0, MAX_ITEMS * 2)) {
    if (!isObj(e)) continue;
    const v = e.v === null ? null : itemOf(e.v);
    if (e.v === null || v) d.items[k] = { t: num(e.t), v };
  }
  return d;
}
const newest = <T,>(a: Record<string, Kept<T>>, b: Record<string, Kept<T>>): Record<string, Kept<T>> => {
  const out = { ...a };
  for (const [k, e] of Object.entries(b)) { const had = out[k]; if (!had || e.t >= had.t) out[k] = e; }
  return out;
};
/** Two copies of one draft (the same PDF open in two panes): for each answer and each thing on the page, the later one. `mine` wins a tie. */
export const mergeDrafts = (stored: Draft | null, mine: Draft): Draft =>
  (stored ? { v: 1, at: Math.max(stored.at, mine.at), doc: mine.doc, values: newest(stored.values, mine.values), items: newest(stored.items, mine.items) } : mine);
/** Something is in it worth coming back to. */
export const holdsWork = (d: Draft | null): d is Draft => !!d && (Object.values(d.values).some((e) => e.v !== null) || Object.values(d.items).some((e) => e.v !== null));

/** "Tenancy form.pdf" is saved as "Tenancy form filled in.pdf". */
export const filledName = (name: string): string => {
  const base = (name.split(/[/\\]/).pop() ?? "").replace(/\.pdf$/i, "").trim();
  return `${base || "Document"}${/ filled in$/i.test(base) ? "" : " filled in"}.pdf`;
};
