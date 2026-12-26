// The reading model as a flat list of passages: what Compare lines up, and what Dates, amounts and duties and Terms read
// sentence by sentence. A paragraph the layout cut in two (a page break, a column, a picture between its lines) is put back
// together, so where a line or page happens to end never counts as text. Pure: no DOM, no SDK.
import type { Block, ReadingModel, Span } from "../reading/model";

/** One stretch of a unit that sits in one block of one page. `at` is where it starts in the unit's text. */
export interface UnitPart { page: number; blockId: string; at: number; text: string }
export interface Unit {
  text: string;
  type: Block["type"];
  parts: UnitPart[];
  /** The page it starts on, and that page's printed label. */
  page: number;
  label: string;
  /** The heading it sits under, or "". */
  under: string;
  /** For a table row, its cells. */
  cells?: string[];
  /** Words set in bold at its start, for a glossary's `Term means …`. */
  lead?: string;
}

const spansText = (spans: readonly Span[]) => spans.map((s) => s.t).join("").replace(/\s+/g, " ").trim();
const leadOf = (spans: readonly Span[]) => {
  let out = "";
  for (const s of spans) { if (!s.b && s.t.trim()) break; out += s.t; }
  return out.replace(/\s+/g, " ").trim();
};

/** A line of page furniture that survived the model's own running-head filter: a page number, alone or as "Page 3 of 10". */
const PAGE_NUMBER = /^[\s\-–—|[\](]*(?:page|pg\.?|p\.)?\s*(?:\d{1,4}|[ivxlc]{1,7})(?:\s*(?:of|\/)\s*\d{1,4})?[\s\-–—|[\])]*$/i;
export const isPageNumber = (t: string): boolean => PAGE_NUMBER.test(t);

/** Does `b` carry on the sentence `a` breaks off in. */
const continues = (a: string, b: string): boolean => /[\p{L}\p{N},–—\-(]$/u.test(a) && /^[\p{Ll}(]/u.test(b) && !/^\([a-z0-9]{1,4}\)/i.test(b);
const FLOWS: ReadonlySet<Block["type"]> = new Set(["paragraph", "quote"]);

/** Texts that open or close many pages and differ at most in their page number: running heads and feet the model could not
 *  place in the margin. "Total due: 500" at the foot of every page is not one, as its figure does not follow the pages. */
function furniture(model: ReadingModel): ReadonlySet<string> {
  const seen = new Map<string, { page: number; nums: number[] }[]>();
  const real = model.pages.filter((p) => p.blocks.length);
  for (const p of real) {
    const edge = [...p.blocks.slice(0, 1), ...(p.blocks.length > 1 ? p.blocks.slice(-1) : [])], here = new Set<string>();
    for (const b of edge) {
      const k = furnitureKey(b.text);
      if (b.text.length > 90 || here.has(k)) continue;
      here.add(k);
      const at = seen.get(k), one = { page: p.pageNumber, nums: (b.text.match(/\d+/g) ?? []).map(Number) };
      if (at) at.push(one); else seen.set(k, [one]);
    }
  }
  const min = Math.max(3, Math.ceil(real.length * 0.4));
  return new Set([...seen].filter(([, at]) => at.length >= min && followsPages(at)).map(([k]) => k));
}
/** Whether every figure in a repeated line is the same throughout, or one is the page number and the others only go up. */
function followsPages(at: readonly { page: number; nums: number[] }[]): boolean {
  const mostly = (values: number[]) => {
    const n = new Map<number, number>();
    for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
    return Math.max(...n.values()) >= values.length * 0.8;
  };
  const columns = (at[0]?.nums ?? []).map((_, i) => at.map((x) => ({ n: x.nums[i] ?? 0, page: x.page }))).filter((c) => !mostly(c.map((x) => x.n)));
  return !columns.length || (columns.some((c) => mostly(c.map((x) => x.n - x.page))) && columns.every((c) => c.every((x, i) => i === 0 || x.n >= (c[i - 1] as { n: number }).n)));
}
const furnitureKey = (t: string) => t.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/** Every passage of the document in reading order. */
export function unitsOf(model: ReadingModel): Unit[] {
  const out: Unit[] = [];
  const skip = furniture(model);
  let under = "";
  for (const page of model.pages) {
    page.blocks.forEach((b, i) => {
      const edge = i === 0 || i === page.blocks.length - 1;
      if (!b.text.trim() || (edge && (isPageNumber(b.text) || skip.has(furnitureKey(b.text))))) return;
      const add = (text: string, over: Partial<Unit> = {}) => {
        if (!text) return;
        out.push({ text, type: b.type, parts: [{ page: page.pageNumber, blockId: b.id, at: 0, text }], page: page.pageNumber, label: page.label, under, ...over });
      };
      switch (b.type) {
        case "heading": { const t = spansText(b.spans); add(t); under = t; return; }
        case "list": for (const item of b.items) add(spansText(item), { lead: leadOf(item) }); return;
        case "table": for (const row of b.rows) { const cells = row.map((c) => spansText(c.spans)); add(cells.filter(Boolean).join(" | "), { cells }); } return;
        case "code": for (const line of b.code.split("\n")) add(line.replace(/\s+/g, " ").trim()); return;
        case "equation": add(b.text.replace(/\s+/g, " ").trim()); return;
        default: {
          const text = spansText(b.spans), last = out.at(-1);
          if (last && FLOWS.has(b.type) && FLOWS.has(last.type) && continues(last.text, text)) {
            // A word cut by a hyphen at the end of the page joins up, as the model joins one cut at the end of a line.
            const cut = /\p{L}-$/u.test(last.text);
            const head = cut ? last.text.slice(0, -1) : `${last.text} `;
            last.parts.push({ page: page.pageNumber, blockId: b.id, at: head.length, text });
            last.text = head + text;
          } else add(text, { lead: leadOf(b.spans) });
        }
      }
    });
  }
  return out;
}

/** The part of `u` that holds offset `at` of its text. */
export function partAt(u: Unit, at: number): UnitPart {
  let hit = u.parts[0] as UnitPart;
  for (const p of u.parts) if (p.at <= at) hit = p;
  return hit;
}

// ---------------------------------------------------------------- sentences

/** Abbreviations whose full stop does not end a sentence. */
const ABBREV = /(?:^|[\s(])(?:no|nos|inc|ltd|co|corp|llc|pvt|mr|mrs|ms|dr|prof|st|vs|etc|e\.g|i\.e|cf|al|art|arts|sec|secs|cl|para|paras|fig|figs|approx|dept|est|rs|p|pp|vol|ed|eds|ref|tel|ph|ext|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|u\.s|u\.k|[a-z])\.$/i;

/** The sentences of `text` as offsets, the white space between them left out. */
export function sentencesOf(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = 0;
  const push = (end: number) => {
    let a = start, b = end;
    while (a < b && /\s/.test(text[a] as string)) a++;
    while (b > a && /\s/.test(text[b - 1] as string)) b--;
    if (b > a) out.push({ start: a, end: b });
    start = end;
  };
  const re = /[.!?]["'”’)\]]*(?=\s+["'“‘([]*[\p{Lu}\p{N}])/gu;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    if (m[0][0] === "." && ABBREV.test(text.slice(Math.max(start, m.index - 12), m.index + 1))) continue;
    push(end);
  }
  push(text.length);
  return out;
}

/** The sentence of `text` round `[from, to)`. */
export function sentenceAt(text: string, from: number, sentences = sentencesOf(text)): { start: number; end: number } {
  return sentences.find((s) => from >= s.start && from < s.end) ?? { start: 0, end: text.length };
}

/** `text` no longer than `max`, cut at words round `[from, to)` with an ellipsis where something was left out. */
export function clipRound(text: string, from: number, to: number, max: number): string {
  if (text.length <= max) return text;
  const room = Math.max(0, max - (to - from));
  let a = Math.max(0, from - Math.floor(room / 2));
  let b = Math.min(text.length, a + max);
  a = Math.max(0, b - max);
  if (a > 0) { const s = text.indexOf(" ", a); if (s >= 0 && s < from) a = s + 1; }
  if (b < text.length) { const s = text.lastIndexOf(" ", b); if (s > to) b = s; }
  return `${a > 0 ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}`;
}

// ---------------------------------------------------------------- keeping the pane responsive

export interface WorkOptions { cancelled?: () => boolean; now?: () => number; pause?: () => Promise<void> }
export class Cancelled extends Error { constructor() { super("Cancelled"); this.name = "AbortError"; } }

/** How long work runs before it lets the pane draw and answer. */
const SLICE_MS = 12;
/** `await breathe()` inside a long loop: it gives the pane a turn when a slice is used up, and stops cancelled work. */
export function breather(o: WorkOptions = {}): () => Promise<void> | undefined {
  const now = o.now ?? (() => Date.now()), pause = o.pause ?? (() => new Promise<void>((r) => { setTimeout(r, 0); }));
  let since = now();
  return () => {
    if (o.cancelled?.()) throw new Cancelled();
    if (now() - since < SLICE_MS) return undefined;
    return pause().then(() => { since = now(); if (o.cancelled?.()) throw new Cancelled(); });
  };
}
