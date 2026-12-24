// "Blanks in a form" (Labs, `labsFormBlanks`): the fields of a PDF form from what pdf.js says of a page, whether each is still
// empty, and what to call it. A PDF is untrusted input (see view/links.ts): every field of an annotation is checked, and names
// lose anything that is not plain text. What a field holds is looked at only to tell whether it is empty: it is never kept.
// Pure: no DOM, no SDK.
import { clipRound } from "./units";
import type { Piece } from "./tables";

export type FieldKind = "text" | "tick" | "choice" | "list" | "signature";
/** A place on a page as fractions of it, as the page is meant to be seen. */
export interface FieldBox { x: number; y: number; w: number; h: number }
/** One field as it stands on one page. A field can stand in several places, and a group of choices is one field. */
export interface FieldSpot {
  /** The same for every place of one field. */
  key: string; kind: FieldKind; page: number; box: FieldBox; required: boolean;
  /** `unsure`: a signature with something drawn in it, which may or may not be a signature; or an answer that is the form's own
   *  default, which pdf.js gives for a field that holds nothing too. */
  state: "empty" | "filled" | "unsure";
  /** What it is called, or "" when nothing says. */
  label: string;
}

/** What a field is called when nothing in the PDF names it. */
export const PLAIN_NAME: Record<FieldKind, string> = { text: "Text field", tick: "Tick box", choice: "Choice", list: "List", signature: "Signature" };
/** The most fields read on one page; past this it is a drawing or an attack, not a form. */
export const PAGE_FIELDS_MAX = 2000;
const LABEL_MAX = 110;

/** Plain words of the PDF as a name, or "". */
export function plainLabel(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const s = raw.slice(0, 2000).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").replace(/\p{C}/gu, "").replace(/\s+/g, " ").replace(/^[\s:;,*_.…•·–—-]+|[\s:;,*_.…•·–—-]+$/g, "");
  return s.length >= 2 && /\p{L}/u.test(s) ? clipRound(s, 0, 1, LABEL_MAX) : "";
}
/** A name a form maker made up: "Text1", "undefined_2", "topmostSubform[0].Page1[0].f1_1[0]", "ApplicantName". */
const MADE_UP = /^(?:(?:text|check|radio|combo|list|drop|date|signature|sig|group|button|field|form|image|fill|undefined|untitled)?\s?(?:box|field|button|down|list)?)[\s_-]?\d+$|^(?:undefined|untitled|text ?(?:field|box)|check ?box|radio ?button|(?:list|combo) ?box|drop ?down(?: list)?|group|field)$/i;
const CODED = /^\S*(?:[_[\]#]|\p{Ll}\p{Lu})\S*$/u;
const madeUp = (s: string) => MADE_UP.test(s) || CODED.test(s);

const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** Nothing written: no value, spaces alone, or a line to write on. */
const blankText = (v: unknown): boolean => typeof v !== "string" || /^[\s_\u200b\ufeff]*$/.test(v);
/** The first line of a list that only asks: "Select one", "Choose…", "-- Please select --". */
const ASKS = /^[\s–—-]*(?:please\s+)?(?:select|choose|pick)(?:\s+(?:one|an?|the|your|from)\b.*)?[\s.…:–—-]*$/i;
/** Longer than this it is an answer; more chosen than this, some of them are. A PDF can hold either at any length. */
const ASKS_MAX = 120, PICKED_MAX = 20;
/** An answer the same as the form's default. */
const isDefault = (v: unknown, d: unknown): boolean => {
  const a = Array.isArray(v) ? v : [v], b = Array.isArray(d) ? d : [d];
  return a.length === b.length && a.every((x, i) => typeof x === "string" && x === b[i]);
};

function kindOf(a: Record<string, unknown>): FieldKind | null {
  switch (a.fieldType) {
    case "Tx": return "text";
    case "Ch": return "list";
    case "Sig": return "signature";
    case "Btn": return a.checkBox === true ? "tick" : a.radioButton === true ? "choice" : null;
    default: return null;
  }
}

function stateOf(a: Record<string, unknown>, kind: FieldKind): FieldSpot["state"] {
  const v = a.fieldValue;
  switch (kind) {
    // pdf.js does not say whether a signature is there, only whether something is drawn in its place.
    case "signature": return a.hasAppearance === true ? "unsure" : "empty";
    case "text": return blankText(v) ? "empty" : isDefault(v, a.defaultFieldValue) ? "unsure" : "filled";
    case "list": {
      const picked = (Array.isArray(v) ? v : [v]).filter((x) => !blankText(x));
      if (!picked.length) return "empty";
      if (picked.length <= PICKED_MAX) {
        const options = Array.isArray(a.options) ? (a.options as unknown[]).filter((q) => typeof q === "object" && q !== null) as { exportValue?: unknown; displayValue?: unknown }[] : [];
        // Only the first line of a list asks: further down, "Select the lot" is an answer.
        const asks = (x: unknown) => {
          const at = options.findIndex((o) => o.exportValue === x), name = options[at]?.displayValue, shown = typeof name === "string" ? name : x as string;
          return blankText(shown) || (at <= 0 && shown.length <= ASKS_MAX && ASKS.test(shown)) || /^\s*[-–—]+\s*$/.test(shown);
        };
        if (picked.every(asks)) return "empty";
      }
      return isDefault(v, a.defaultFieldValue) ? "unsure" : "filled";
    }
    default: return typeof v === "string" && v !== "" && v !== "Off" ? (kind === "choice" && isDefault(v, a.defaultFieldValue) ? "unsure" : "filled") : "empty";
  }
}

/** The page's fields that a person fills, in the PDF's order. `place` turns a rectangle of the PDF into fractions of the page. */
export function spotsOf(annotations: unknown, page: number, place: (rect: [number, number, number, number]) => FieldBox | null): FieldSpot[] {
  if (!Array.isArray(annotations)) return [];
  const out: FieldSpot[] = [];
  for (const [i, raw] of (annotations as readonly unknown[]).entries()) {
    if (out.length >= PAGE_FIELDS_MAX) break;
    if (typeof raw !== "object" || raw === null) continue;
    const a = raw as Record<string, unknown>;
    if (a.subtype !== "Widget") continue;
    const kind = kindOf(a), flags = isNumber(a.fieldFlags) ? a.fieldFlags : 0, shown = isNumber(a.annotationFlags) ? a.annotationFlags : 0;
    // Read only, hidden (2) or kept off the screen (32): not for the person to fill.
    if (!kind || a.readOnly === true || (flags & 1) !== 0 || a.hidden === true || (shown & 34) !== 0) continue;
    const r = a.rect;
    if (!Array.isArray(r) || r.length !== 4 || !r.every(isNumber)) continue;
    const box = place(r as [number, number, number, number]);
    if (!box || !(box.w > 0) || !(box.h > 0)) continue;
    const name = typeof a.fieldName === "string" ? a.fieldName : "", own = plainLabel(a.alternativeText);
    out.push({ key: name ? `${kind}:${name}` : `${page}:${i}`, kind, page, box, required: a.required === true || (flags & 2) !== 0, state: stateOf(a, kind), label: own && !madeUp(own) ? own : "" });
  }
  return out;
}

// ---------------------------------------------------------------- the words beside a field

interface Line { x0: number; x1: number; top: number; bottom: number; text: string }
/** The page's words in runs: neighbours on one line joined, and split where a line to write on or a gap stands between. */
export function runsOf(pieces: readonly Piece[]): Line[] {
  const parts = pieces.flatMap((p): Line[] => {
    const wide = (p.x1 - p.x0) / Math.max(1, p.text.length);
    let at = 0;
    return p.text.split(/([_.…·]{3,})/).flatMap((part, i): Line[] => {
      const x0 = p.x0 + (at + part.length - part.trimStart().length) * wide, text = part.trim();
      at += part.length;
      return i % 2 || !text ? [] : [{ x0, x1: x0 + text.length * wide, top: p.y - p.h, bottom: p.y, text }];
    });
  }).sort((a, b) => a.bottom - b.bottom || a.x0 - b.x0);
  const lines: Line[] = [];
  /** The runs of the line being read. */
  let row: Line[] = [];
  const end = () => {
    let open: Line | undefined;
    for (const q of row.sort((a, b) => a.x0 - b.x0)) {
      const gap = open ? q.x0 - open.x1 : 0, h = q.bottom - q.top;
      if (open && gap < h * 1.1 && gap > -h) { open.text += (gap > h * 0.12 ? " " : "") + q.text; open.x1 = Math.max(open.x1, q.x1); open.top = Math.min(open.top, q.top); open.bottom = Math.max(open.bottom, q.bottom); }
      else { open = { ...q }; lines.push(open); }
    }
    row = [];
  };
  for (const p of parts) {
    const first = row[0];
    if (first && p.bottom - first.bottom > (first.bottom - first.top) * 0.35) end();
    row.push(p);
  }
  end();
  return lines;
}

/** How far a field's words may stand from it, in points. */
const LEFT_MAX = 220, RIGHT_MAX = 40, OVER_MAX = 20, UNDER_MAX = 14;

/** The groups of choices whose buttons each have a name of their own: those are its answers, not what it asks. */
function answersOnly(spots: readonly FieldSpot[]): ReadonlyMap<string, ReadonlySet<string>> {
  const names = new Map<string, Set<string>>();
  for (const s of spots) if (s.kind === "choice") { const n = names.get(s.key); if (n) n.add(s.label); else names.set(s.key, new Set([s.label])); }
  return new Map([...names].filter(([, n]) => n.size > 1));
}
const YES_NO = /^(?:yes|no|n\/?a|true|false)$/i;
/** Whether the page's words are needed to name its fields. */
export const wordsNeeded = (spots: readonly FieldSpot[]): boolean => spots.some((s) => !s.label) || answersOnly(spots).size > 0;

/** Names the fields nothing in the PDF names, from the words beside them. `size`: the page in the pieces' own units. */
export function nameFromWords(spots: readonly FieldSpot[], pieces: readonly Piece[], size: { width: number; height: number }): FieldSpot[] {
  const lines = runsOf(pieces), answers = answersOnly(spots);
  // A page of thousands of both is a drawing: naming it is not worth holding the window for.
  if (spots.length * lines.length > 3e6) return [...spots];
  const at = spots.map(({ box: b }) => ({ x0: b.x * size.width, x1: (b.x + b.w) * size.width, y0: b.y * size.height, y1: (b.y + b.h) * size.height }));
  return spots.map((s, i) => {
    if (s.label && !answers.has(s.key)) return s;
    const b = at[i] as (typeof at)[number];
    const beside = lines.filter((l) => (l.top + l.bottom) / 2 > b.y0 - 3 && (l.top + l.bottom) / 2 < Math.min(b.y1, b.y0 + 30) + 3 && plainLabel(l.text));
    /** Another field between the words and this one: they are that one's. */
    const taken = (from: number, to: number) => at.some((o, k) => k !== i && o.x0 < to && o.x1 > from && o.y0 < b.y1 && o.y1 > b.y0);
    /** An answer of the group's own ("Yes") is not what it asks. */
    const asked = (l: Line) => s.kind !== "choice" || !(YES_NO.test(plainLabel(l.text)) || answers.get(s.key)?.has(plainLabel(l.text)));
    const before = beside.filter((q) => q.x1 <= b.x0 + 4 && b.x0 - q.x1 < LEFT_MAX).sort((p, q) => q.x1 - p.x1)[0];
    const after = beside.filter((q) => q.x0 >= b.x1 - 4 && q.x0 - b.x1 < RIGHT_MAX).sort((p, q) => p.x0 - q.x0)[0];
    const left = before && !taken(before.x1, b.x0) && asked(before) ? { l: before, gap: b.x0 - before.x1 } : undefined;
    const right = after && !taken(b.x1, after.x0) ? { l: after, gap: after.x0 - b.x1 } : undefined;
    const near = () => {
      const level = lines.filter((l) => l.x0 < b.x1 && l.x1 > b.x0 && l.x0 > b.x0 - 40 && plainLabel(l.text) && asked(l));
      // Words that stand nearer to another field on their far side are that one's.
      const over = level.map((l) => ({ l, gap: b.y0 - l.bottom })).filter((o) => o.gap > -4 && o.gap < OVER_MAX).sort((p, q) => p.gap - q.gap)
        .slice(0, 1).find(({ l, gap }) => !at.some((o, k) => k !== i && o.x0 < l.x1 && o.x1 > l.x0 && l.top - o.y1 > -4 && (l.top - o.y1) * 2 + 3 < gap));
      const under = level.map((l) => ({ l, gap: l.top - b.y1 })).filter((o) => o.gap > -4 && o.gap < UNDER_MAX).sort((p, q) => p.gap - q.gap)
        .slice(0, 1).find(({ l, gap }) => s.kind === "signature" || !at.some((o, k) => k !== i && o.x0 < l.x1 && o.x1 > l.x0 && o.y0 - l.bottom > -4 && o.y0 - l.bottom <= gap + 3));
      return { over, under };
    };
    const close = () => {
      const { over, under } = near();
      // The words nearer to it; a caption usually stands over a field, and under the line of a signature.
      if (!over || !under) return (over ?? under)?.l.text ?? "";
      return (over.gap <= under.gap + (s.kind === "signature" ? -6 : 3) ? over : under).l.text;
    };
    /** A caption set right over the field, from the same edge, is its own; words well to the left are then another column's. */
    const captioned = () => { const { over } = near(); return over && over.gap <= 6 && Math.abs(over.l.x0 - b.x0) <= 6 ? over.l.text : ""; };
    // "Yes [ ]  No [ ]": the words on the right are the next box's.
    const words = s.kind === "tick" ? (left && right ? (left.gap * 2 < right.gap ? left : right) : right ?? left)?.l.text ?? ""
      : s.kind === "signature" ? close() || left?.l.text || ""
      : (left && left.gap > 30 && captioned()) || left?.l.text || close();
    return { ...s, label: plainLabel(words) };
  });
}

// ---------------------------------------------------------------- the whole form

/** A field of the form: where it first stands, and what it is called. */
export interface FormField { key: string; kind: FieldKind; page: number; box: FieldBox; required: boolean; label: string; named: boolean }
export interface Form {
  /** Every field a person fills, tick boxes and groups of choices as one each. */
  total: number;
  /** Still empty: the required ones first, then by page, from the top. */
  blanks: FormField[];
  required: number;
  /** What may be blank and may not: signatures with something drawn in them, and answers that are the form's own default. */
  unsure: FormField[];
}

const inOrder = (a: FieldSpot, b: FieldSpot) => {
  if (a.page !== b.page) return a.page - b.page;
  const level = Math.abs(a.box.y + a.box.h / 2 - b.box.y - b.box.h / 2) < Math.min(a.box.h, b.box.h) / 2;
  return level ? a.box.x - b.box.x : a.box.y - b.box.y;
};

export function formOf(spots: readonly FieldSpot[]): Form {
  const groups = new Map<string, FieldSpot[]>();
  for (const s of spots) { const g = groups.get(s.key); if (g) g.push(s); else groups.set(s.key, [s]); }
  const fields = [...groups.values()].map((g) => {
    const places = [...g].sort(inOrder), first = places[0] as FieldSpot, state = places.some((s) => s.state === "filled") ? "filled" : places.some((s) => s.state === "unsure") ? "unsure" : "empty";
    const label = first.kind === "choice" ? first.label : places.find((s) => s.label)?.label ?? "";
    return { spot: first, state, required: places.some((s) => s.required), label };
  }).sort((a, b) => inOrder(a.spot, b.spot));
  const toField = (f: (typeof fields)[number]): FormField => ({ key: f.spot.key, kind: f.spot.kind, page: f.spot.page, box: f.spot.box, required: f.required, label: f.label || PLAIN_NAME[f.spot.kind], named: f.label !== "" });
  const empty = fields.filter((f) => f.state === "empty" && (f.spot.kind !== "tick" || f.required)).map(toField);
  const needed = empty.filter((f) => f.required);
  return { total: fields.length, blanks: [...needed, ...empty.filter((f) => !f.required)], required: needed.length, unsure: fields.filter((f) => f.state === "unsure").map(toField) };
}

/** The most fields listed of one PDF. */
export const FIELDS_MAX = 20_000;
/** "3 of 12 still blank, 1 required". */
export const countLine = (f: Form): string => `${f.blanks.length} of ${f.total} still blank${f.required ? `, ${f.required} required` : ""}`;
