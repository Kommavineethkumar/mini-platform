// Read aloud (aloud/): a note's Markdown as the sentences a voice says, each letter with its place in the note, so that the word being
// spoken can be marked where it is written. What only means something to the eye (marks, addresses, a table's lines, code) is not
// said. The note is cut into blocks as the preview draws it (markdown.tsx), so a sentence is also found there. No view and no host.
import { codeBlocks } from "../code/block";
import { TASK_LINE } from "../core";
import { NOTE_LINE, footnotesOf } from "../facts/footnotes";
import { INLINE_RE, trimBareLinkTail } from "../inline";
import { isDiagram } from "../rich/diagram";
import { boxHead } from "../rich/box";
import { formulaAt, isMathCode, startsFormula } from "../rich/read";

export interface Span { from: number; to: number }
export type Kind = "title" | "heading" | "text" | "item" | "row" | "other";
export interface Sentence extends Span {
  /** What the voice says. */
  say: string;
  /** For each letter of `say`, the stretch of the note it stands for: from `a` up to `b`. -1: said, but not written there. */
  a: number[]; b: number[];
  /** How many letters at its start the preview does not draw as words: the number of a list item. */
  lead: number;
  /** The line of the block it is drawn in (`data-block-line` in the preview). */
  line: number;
  kind: Kind;
  /** Silence after it, in thousandths of a second at the usual speed. */
  rest: number;
}
/** What is said in the place of things that have no words, in the note's own language. Null: they are passed over. */
export interface Names { picture: string; code: string; diagram: string; formula: string }
export const ENGLISH: Names = { picture: "Picture", code: "Code, not read", diagram: "Diagram", formula: "Formula" };

const REST: Record<Kind, number> = { title: 650, heading: 500, text: 320, item: 220, row: 260, other: 300 };
const BETWEEN = 60;
/** Engines break off in the middle of something long (Chrome after about 15 seconds), so nothing longer than this is handed over. */
const LONGEST = 200;

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^(\s{0,3}#{1,6}\s+)(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const TITLE_MAX = 80;
const FILE_NAME = /^\S+\.(?:png|jpe?g|gif|webp|svg|heic|avif|pdf)$/i;
/** Pictures of the keyboard with what joins and colours them; a voice would spell out their names. Signs that are words (© ® ™) stay. */
const EMOJI = /(?![©®™‼⁉↔-↪])\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\u200d|\ufe0e|\ufe0f|\u20e3/gu;
const UNSAID = /[\u00ad\u200b\u2060\ufeff\ufffc]/;
const TAGS = /<\/?(?:br|b|i|u|s|em|strong|sup|sub|kbd|mark|p|div|span|small)\b[^>\n]*>/gi;

/** Letters to say, each with its place. */
class Said {
  text = ""; a: number[] = []; b: number[] = []; lead = 0;
  /** Letters of the note from `at`, as they are. */
  put(words: string, at: number): void {
    const gone = new Set<number>();
    for (const re of [EMOJI, TAGS]) for (const m of words.matchAll(re)) for (let k = 0; k < m[0].length; k++) gone.add(m.index + k);
    for (let i = 0; i < words.length; i++) {
      const ch = words.charAt(i);
      if (gone.has(i)) { if (words[i] === "<" || !gone.has(i + 1)) this.add(" "); continue; }
      if (UNSAID.test(ch) || (ch === "\\" && /[\\|*_#`[\]~]/.test(words.charAt(i + 1)))) continue;
      this.one(/\s/.test(ch) ? " " : ch, at + i, at + i + 1);
    }
  }
  /** The end of a line inside a paragraph. */
  space(at: number): void { this.one(" ", at, at + 1); }
  /** Words that are not written there. */
  add(words: string): void { for (const ch of words) this.one(ch, -1, -1); }
  /** Words that stand for a whole stretch. */
  stand(words: string, from: number, to: number): void { for (const ch of words) this.one(ch, from, to); }
  private one(ch: string, a: number, b: number): void {
    // One space at a time, and none at the start.
    if (ch === " " && (!this.text || this.text.endsWith(" "))) return;
    this.text += ch; this.a.push(a); this.b.push(b);
  }
}

/** The words of one line, without its marks. `at`: where `text` stands in the note. */
function inline(text: string, at: number, out: Said, names: Names | null): void {
  let done = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index, all = m[0], from = at + i;
    // "![[A note]]": the mark of a part shown in place goes with it.
    const plain = text.slice(done, m[3] !== undefined && text[i - 1] === "!" ? i - 1 : i);
    if (plain) out.put(plain, at + done);
    done = i + all.length;
    if (m[1] !== undefined) out.put(m[2] ?? "", from + m[1].length);
    else if (m[3] !== undefined) { if (m[4] !== undefined) out.put(m[4], from + 3 + m[3].length); else out.put(m[3], from + 2); }
    else if (m[5] !== undefined) {
      const picture = all.startsWith("!"), start = from + (picture ? 2 : 1), label = m[5].trim();
      if (picture) {
        if (label && !FILE_NAME.test(label)) { if (names) out.add(`${names.picture}: `); inline(m[5], start, out, names); }
      } else if (label) inline(m[5], start, out, names);
      else host(m[6] ?? "", start + m[5].length + 2, out);
    }
    else if (m[7] !== undefined) inline(m[7], from + 2, out, names);
    else if (m[8] !== undefined) inline(m[8], from + 2, out, names);
    else if (m[9] !== undefined) inline(m[9], from + 1, out, names);
    else if (m[10] !== undefined) { const url = trimBareLinkTail(m[10]); host(url, from, out); out.put(m[10].slice(url.length), from + url.length); }
    else if (m[12] !== undefined) { const before = (m[11] ?? "").length; out.put(all.slice(0, before), from); out.put(m[12].replace(/_/g, " "), from + before + 1); }
    else if (m[13] !== undefined) inline(m[13], from + 2, out, names);
    else if (m[14] !== undefined) inline(m[14], from + 1, out, names);
    else if (m[15] !== undefined) { /* the mark of a footnote */ }
    else if (m[16] !== undefined) { if (/^[\p{L}\p{N}.,%]+$/u.test(m[16])) out.put(m[16], from + 1); else if (names) out.stand(names.formula.toLowerCase(), from, from + all.length); }
  }
  if (done < text.length) out.put(text.slice(done), at + done);
}
/** Of an address only the site is said: "example.org". */
function host(url: string, at: number, out: Said): void {
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/?#:\s]+)/i.exec(url);
  if (m?.[1] && /\./.test(m[1])) out.put(m[1], at + m[0].length - m[1].length);
}

const segmenters = new Map<string, Intl.Segmenter | null>();
function segmenter(lang: string, granularity: "sentence" | "word"): Intl.Segmenter | null {
  const key = `${granularity} ${lang}`;
  let s = segmenters.get(key);
  if (s === undefined) { try { s = new Intl.Segmenter(lang || undefined, { granularity }); } catch { s = null; } segmenters.set(key, s); }
  return s;
}
/** A point after one of these ends no sentence. */
const SHORT = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|No|Nr|vs|approx|ca|bzw|usw|e\.g|i\.e|z\.\s?B|u\.\s?a|Sr|Sra|M|Mme|\p{L})\.\s*$/u;
const WORDS = /[\p{L}\p{N}]/u;

/** Where `text` is cut: after each sentence, and inside one that is too long to hand over at once. */
export function cutsOf(text: string, lang = ""): number[] {
  const s = segmenter(lang, "sentence"), ends: number[] = [];
  const parts = s ? [...s.segment(text)].map((x) => x.segment) : text.match(/[^.!?…。！？।]+[.!?…。！？।]*["'”’»)\]」』]*\s*|[.!?…。！？।]+\s*/gu) ?? [text];
  let at = 0;
  parts.forEach((p, i) => { at += p.length; if (i === parts.length - 1 || !SHORT.test(text.slice(ends.at(-1) ?? 0, at))) ends.push(at); });
  const out: number[] = [];
  let from = 0;
  for (const end of ends) {
    while (end - from > LONGEST) {
      const part = text.slice(from, from + LONGEST), soft = Math.max(...[", ", "; ", ": ", "、", "，", " – ", "،"].map((x) => { const k = part.lastIndexOf(x); return k < 0 ? -1 : k + x.length; })), space = part.lastIndexOf(" ") + 1;
      from += soft > LONGEST * 0.4 ? soft : space > 0 ? space : /[\ud800-\udbff]$/.test(part) ? LONGEST - 1 : LONGEST;
      out.push(from);
    }
    out.push(end); from = end;
  }
  return out;
}

interface Line { text: string; n: number; at: number }
interface Cell { from: number; to: number }
/** The cells of a table's row, as places in it. */
function cellsOf(row: string): Cell[] {
  let from = row.length - row.trimStart().length, to = row.trimEnd().length;
  if (row[from] === "|") from++;
  if (to > from && row[to - 1] === "|" && row[to - 2] !== "\\") to--;
  const out: Cell[] = [];
  for (let i = from, start = from; i <= to; i++) if (i === to || (row[i] === "|" && row[i - 1] !== "\\")) { out.push({ from: start, to: i }); start = i + 1; }
  return out;
}
const isTable = (lines: readonly Line[], i: number): boolean => {
  const a = lines[i]?.text ?? "", b = lines[i + 1]?.text;
  return a.includes("|") && !!b?.includes("-") && TABLE_RULE.test(b) && cellsOf(a).length === cellsOf(b).length;
};
const starts = (lines: readonly Line[], i: number): boolean => {
  const t = lines[i]?.text ?? "";
  return FENCE.test(t) || HEADING.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t) || isTable(lines, i) || (startsFormula(t) && !!formulaAt((k) => lines[k]?.text, i));
};

/** The sentences of a note, from its title to its end. `lang` helps to tell where a sentence ends. */
export function sentencesOf(text: string, { lang = "", names = null }: { lang?: string; names?: Names | null } = {}): Sentence[] {
  const out: Sentence[] = [];
  let at = 0;
  let lines: Line[] = text.split("\n").map((t, n) => { const l = { text: t.endsWith("\r") ? t.slice(0, -1) : t, n, at }; at += t.length + 1; return l; });
  // What footnotes say stands at the end of the drawn note; it is where things are from, not what the note tells.
  const foot = text.includes("[^") ? footnotesOf(lines.map((l) => l.text)) : null;
  if (foot) lines = lines.filter((l) => !foot.lines.has(l.n) && !NOTE_LINE.test(l.text));
  const cards = new Map(text.includes(">") ? codeBlocks(text).map((b) => [b.from, b.to]) : []);

  const give = (said: Said, line: number, kind: Kind, whole = false) => {
    const words = said.text, ends = whole && words.length <= LONGEST ? [words.length] : cutsOf(words, lang), first = out.length;
    let from = 0;
    for (const end of ends) {
      let a = from, b = end;
      while (a < b && words[a] === " ") a++;
      while (b > a && words[b - 1] === " ") b--;
      const lead = Math.max(0, said.lead - a);
      from = end;
      const say = words.slice(a, b), as = said.a.slice(a, b), bs = said.b.slice(a, b), real = as.filter((x) => x >= 0);
      if (!WORDS.test(say) || !real.length) continue;
      out.push({ say, a: as, b: bs, lead, line, kind, from: Math.min(...real), to: Math.max(...bs), rest: BETWEEN });
    }
    const last = out.at(-1);
    if (last && out.length > first) last.rest = REST[kind];
  };
  const words = (l: Line, from: number, to: number, said = new Said()): Said => { inline(l.text.slice(from, to), l.at + from, said, names); return said; };
  const stand = (name: string | undefined, a: Line, b: Line) => { if (!name) return; const s = new Said(); s.stand(name, a.at, b.at + b.text.length); give(s, a.n, "other", true); };

  const read = (all: readonly Line[], note: boolean) => {
    let i = 0;
    if (note) {
      while (all[i] && !all[i]?.text.trim()) i++;
      const l = all[i];
      if (l && l.text.trim().length <= TITLE_MAX && !starts(all, i) && !/^\s*!\[/.test(l.text)) { give(words(l, 0, l.text.length), l.n, "title"); i++; }
    }
    while (i < all.length) {
      const l = all[i] as Line, { text: t } = l;
      if (!t.trim()) { i++; continue; }
      const fence = FENCE.exec(t);
      if (fence) {
        const mark = fence[1] ?? "", lang = (fence[2] ?? "").trim().split(/\s+/)[0] ?? "";
        let end = i + 1;
        for (; end < all.length; end++) { const c = FENCE.exec(all[end]?.text ?? ""); if (c?.[1] && c[1][0] === mark[0] && c[1].length >= mark.length && !c[2]?.trim()) break; }
        stand(isDiagram(lang) ? names?.diagram : isMathCode(lang) ? names?.formula : names?.code, l, all[Math.min(end, all.length - 1)] ?? l);
        i = end + 1; continue;
      }
      const formula = startsFormula(t) ? formulaAt((k) => all[k]?.text, i) : null;
      if (formula) { stand(names?.formula, l, all[formula.to - 1] ?? l); i = formula.to; continue; }
      const h = HEADING.exec(t);
      if (h) { const from = (h[1] ?? "").length; give(words(l, from, from + (h[2] ?? "").length), l.n, out.length ? "heading" : "title"); i++; continue; }
      if (RULE.test(t)) { const last = out.at(-1); if (last) last.rest = Math.max(last.rest, REST.title); i++; continue; }
      if (QUOTE.test(t)) {
        const card = cards.get(l.n);
        if (card !== undefined) { const from = i; while (all[i] && (all[i]?.n ?? 0) <= card) i++; stand(names?.code, l, all[Math.max(from, i - 1)] ?? l); continue; }
        const inner: Line[] = [];
        for (let q = QUOTE.exec(t); q; q = QUOTE.exec(all[++i]?.text ?? "")) { const own = all[i] as Line, body = q[1] ?? ""; inner.push({ text: body, n: own.n, at: own.at + own.text.length - body.length }); }
        const top = inner[0], head = top && boxHead(top.text);
        if (top && head) {
          const title = head.title ? top.text.lastIndexOf(head.title) : top.text.indexOf("!") + 1, s = new Said();
          if (head.title) inline(head.title, top.at + title, s, names); else s.put(head.word.replace(/[_-]/g, " "), top.at + title);
          give(s, top.n, "heading");
          inner.shift();
        }
        read(inner, false);
        continue;
      }
      if (isTable(all, i)) {
        for (let r = i; ; r++) {
          const row = all[r];
          if (r === i + 1) continue;
          if (!row?.text.trim() || !row.text.includes("|")) { i = r; break; }
          const s = new Said();
          for (const c of cellsOf(row.text)) {
            const cell = words(row, c.from, c.to), trimmed = cell.text.trim();
            if (!WORDS.test(trimmed)) continue;
            // A short stop between two cells.
            if (s.text) s.add(/[,;:.!?…。！？]\s?$/.test(s.text) ? " " : ", ");
            words(row, c.from, c.to, s);
            while (s.text.endsWith(" ")) { s.text = s.text.slice(0, -1); s.a.pop(); s.b.pop(); }
          }
          give(s, l.n, "row", true);
        }
        continue;
      }
      const item = ITEM.exec(t);
      if (item) {
        const mark = item[2] ?? "", s = new Said(), task = TASK_LINE.exec(t);
        if (/\d/.test(mark)) { s.put(mark.slice(0, -1), l.at + (item[1] ?? "").length); s.add(", "); s.lead = s.text.length; }
        const from = task ? (task[1] ?? "").length + 2 : t.length - (item[3] ?? "").length;
        const own = words(l, from, t.length, s);
        if (own.text.length > own.lead) give(own, l.n, "item");
        i++; continue;
      }
      // Lines written together are one paragraph. A short line before a capital is a line of its own, as in an address or a poem.
      let s = new Said();
      do {
        const row = all[i] as Line, next = all[++i], on = !!next?.text.trim() && !starts(all, i);
        words(row, 0, row.text.length, s);
        if (!on) break;
        const flows = /[,;:\-–]$/.test(row.text.trim()) || row.text.trim().length >= 60 || /^\s*\p{Ll}/u.test(next?.text ?? "");
        if (flows) s.space(row.at + row.text.length);
        else { give(s, l.n, "text"); s = new Said(); }
      } while (i < all.length);
      give(s, l.n, "text");
    }
  };
  read(lines, true);
  return out;
}

/** The word of a sentence that holds the letter `at`, as places in `say`. `length`: how long the engine says it is. */
export function wordIn(say: string, at: number, length = 0, lang = ""): Span | null {
  let from = Math.max(0, Math.min(at, say.length));
  while (from < say.length && /[\s\p{Ps}\p{Pi}"'¿¡]/u.test(say[from] ?? "")) from++;
  if (from >= say.length) return null;
  let to = length > 0 ? at + length : 0;
  if (to <= from) {
    const s = segmenter(lang, "word")?.segment(say).containing(from);
    if (s) { from = s.index; to = s.index + s.segment.length; } else { const m = /^\S+/.exec(say.slice(from)); to = from + (m?.[0].length ?? 1); }
  }
  to = Math.min(to, say.length);
  while (to > from + 1 && /[\s\p{Po}\p{Pe}\p{Pf}]/u.test(say[to - 1] ?? "")) to--;
  return { from, to };
}
/** Where letters of a sentence are written in the note; null when they are said only. */
export function placeOf(s: Sentence, w: Span): Span | null {
  let from = -1, to = -1;
  for (let i = w.from; i < w.to; i++) { const a = s.a[i] ?? -1, b = s.b[i] ?? -1; if (a < 0) continue; if (from < 0 || a < from) from = a; if (b > to) to = b; }
  return from < 0 ? null : { from, to };
}

/** The first sentence that is not over at `pos`; the start of the note when nothing follows. */
export function startAt(list: readonly Sentence[], pos: number): number { return Math.max(0, list.findIndex((s) => s.to > pos)); }

/** Only what is said of the note between two places: the words that were chosen. A word that is cut is said whole. */
export function between(list: readonly Sentence[], from: number, to: number, lang = ""): Sentence[] {
  return list.flatMap((s) => {
    if (s.to <= from || s.from >= to) return [];
    if (s.from >= from && s.to <= to) return [s];
    let first = -1, last = -1;
    s.a.forEach((a, i) => { if (a >= 0 && (s.b[i] ?? 0) > from && a < to) { if (first < 0) first = i; last = i; } });
    if (first < 0) return [];
    if (!/\s/.test(s.say[first] ?? "")) first = wordIn(s.say, first, 0, lang)?.from ?? first;
    if (!/\s/.test(s.say[last] ?? "")) last = Math.max(last, (wordIn(s.say, last, 0, lang)?.to ?? last + 1) - 1);
    while (s.say[first] === " ") first++;
    while (last > first && s.say[last] === " ") last--;
    const say = s.say.slice(first, last + 1), a = s.a.slice(first, last + 1), b = s.b.slice(first, last + 1), real = a.filter((x) => x >= 0);
    return WORDS.test(say) && real.length ? [{ ...s, say, a, b, lead: Math.max(0, s.lead - first), from: Math.min(...real), to: Math.max(...b) }] : [];
  });
}

/** How long a text is for a voice, in letters of an alphabet: a Chinese or Japanese one takes about as long as three. */
export function weight(say: string): number { return say.length + (say.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0) * 2 + (say.match(/\p{Script=Hangul}/gu)?.length ?? 0); }
/** Letters a voice says in a second at its usual speed. */
export const PACE = 14.5;
/** Seconds that are left from a letter of a sentence on. */
export function secondsLeft(list: readonly Sentence[], index: number, letter: number, rate: number, pace = PACE): number {
  let n = 0, still = 0;
  for (let i = index; i < list.length; i++) { const s = list[i]; if (!s) break; n += weight(i === index ? s.say.slice(letter) : s.say); still += s.rest; }
  return n / (pace * rate) + still / 1000 / Math.max(1, rate);
}
/** The same, roughly and in words. */
export function leftWords(seconds: number): string {
  if (seconds < 50) return "Under a minute left";
  const min = Math.round(seconds / 60);
  if (min < 60) return `About ${Math.max(1, min)} min left`;
  const h = Math.floor(min / 60), rest = Math.round((min % 60) / 5) * 5;
  return `About ${h} h${rest && rest < 60 ? ` ${rest} min` : ""} left`;
}
