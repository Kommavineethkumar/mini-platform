// "Ask your notes" (labs, `labsAsk`): finding, on this device, the lines that may answer a question. No view, no model.
//
// Notes are cut into lines (a long paragraph into a few sentences), each with the note and the heading it stands under. A line
// scores for each word of the question by where the word is: in the line, its heading or title, or the lines beside it. Words that
// few notes have count for more. Words are found in any script; where a script has no spaces, pairs of characters stand for them.
import { boxText } from "../find/matches";
import { TASK_LINE, extractTags, plainLine, scanLines, titleOf } from "../core";
import { rootOf } from "../related/model";
import { dueOf } from "../todos/model";

/** What is asked of a note. */
export interface NoteIn { id: string; text: string; updatedAt: number }

export interface Passage {
  /** Its note and where it starts there. */
  key: string;
  noteId: string;
  /** The note's title: as people read it, and as a [[link]] names it. */
  note: string; title: string;
  updatedAt: number;
  /** The heading it stands under, as people read it; "" with none. */
  heading: string;
  /** For a row of a table: the names of its columns. */
  columns?: string;
  /** Exactly as the note has it (line breaks as a text box holds them), and where that starts. */
  raw: string;
  from: number;
  /** `raw` is all of its line, and not a few sentences of a long one. */
  whole: boolean;
  /** As people read it: no markdown marks. */
  shown: string;
  todo?: "open" | "done";
}

/** The last line of a note saved from an answer. A note that has it is left out: an answer must not become its own source. */
export const MADE_WITH = "Made with Ask your notes on ";
const MADE = new RegExp(`^${MADE_WITH}`, "m");

/** A longer line is cut where a sentence ends. */
const PIECE = 320;
/** The most lines sent, and their characters together. */
export const MOST_LINES = 60, MOST_CHARS = 16_000;
/** The most of one note, before the lines beside them are added, and of all notes. */
const PER_NOTE = 10, SEEDS = 30;
/** A question is one short text. */
export const QUESTION_MAX = 400;
export const cleanQuestion = (q: string): string => q.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, QUESTION_MAX);

// ---- words

// Scripts written without spaces between words. Hangul has spaces but joins small words to the ones they belong to.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Hangul}\u30FC]+/gu;
const WORD = /\p{N}+(?:[.,:'’\u00a0]\p{N}+)*|\p{L}[\p{L}\p{M}\p{N}]*(?:[-'’]\p{L}[\p{L}\p{M}\p{N}]*)*/gu;
/** "Café" is found by "cafe": the marks Latin, Greek and Cyrillic letters carry. Other scripts keep theirs. */
const fold = (w: string): string => w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
/** Digits of other scripts as 0 to 9. */
export const digits = (s: string): string => s.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\uFF10-\uFF19]/g, (c) => {
  const n = c.charCodeAt(0);
  return String(n - (n >= 0xff10 ? 0xff10 : n >= 0x0966 ? 0x0966 : n >= 0x06f0 ? 0x06f0 : 0x0660));
});
/** One way to write a number: 1,200 and 1.200 and 1 200 are 1200, 3,5 is 3.5, 09:30 is 9:30. */
export function plainNumber(s: string): string {
  const n = digits(s).replace(/([0-9])[.,'’\u00a0 ](?=[0-9]{3}(?![0-9]))/g, "$1").replace(/,/g, ".").replace(/['’\u00a0]/g, "");
  return n.replace(/^0+(?=[0-9])/, "");
}

/** The words of a text as they are compared: folded, without plural endings, each once. */
export function wordsOf(text: string): string[] {
  const out = new Set<string>();
  const spaced = text.replace(UNSPACED, (run) => {
    const cs = [...run];
    if (cs.length === 1) out.add(run);
    for (let i = 1; i < cs.length; i++) out.add(`${cs[i - 1]}${cs[i]}`);
    return " ";
  });
  for (const [w] of spaced.matchAll(WORD)) {
    if (/^\p{N}/u.test(w)) { const n = plainNumber(w); out.add(n); if (n.endsWith(":00")) out.add(n.slice(0, -3)); continue; }
    const parts = w.split("-");
    out.add(rootOf(fold(parts.join(""))));
    if (parts.length > 1) for (const p of parts) if (p) out.add(rootOf(fold(p)));
  }
  return [...out];
}

// Words that ask rather than say what about. English, and the smallest words of a few more languages; any other language's small
// words are in many notes, so they count for little on their own.
const ASKING = new Set(`a an the is are was were be been being am do does did done doing have has had having i me my mine myself we us our ours you your yours he him his she her hers it its they them
their theirs this that these those there here what when where which who whom whose why how if then than as at by for from in into of off on onto or and but nor not no to too up out over about with without
can could should would will shall may might must need needs any some anything something ever yet still again also just only very much many more most lot long often please tell show find know say says said
again get got getting go going gone give gave put see let s t re ve ll d m st nd rd th note notes write wrote written people person thing things supposed actually really exactly
der die das den dem des ein eine einen einem einer ist sind war waren sein ich wir ihr sie er es mein meine unser unsere und oder aber nicht was wann wer wen wem wo wie warum welche welcher welches zu zum zur im in am an auf mit von vom fur bei hat haben habe
le la les l un une des du de et ou est sont etait qui que quoi quand comment pourquoi combien quel quelle quels quelles je j nous vous il elle ils elles mon ma mes notre nos dans sur avec pour par au aux ce cette ces a ai avons
el los las uno una unos unas y o es son era fue que quien cuando donde como cual cuales cuanto cuanta cuantos por para con sin en del al mi mis nuestro nuestra yo tu se lo hay
il gli uno e sono che chi quando dove come perche quale quanto mio mia nostro nel nella con per di da
o os as um uma e sao que quem quando onde como qual quanto meu minha nosso nossa no na do da em com para por
de het een is zijn was wat wanneer wie waar hoe welke mijn onze en of niet van voor met op aan`.split(/\s+/).map((w) => rootOf(w)));

/** How much a note's word counts for one of the question's: the same is 1, one that starts the same way ("invite", "inviting") less. */
export function alike(asked: string, word: string): number {
  if (asked === word) return 1;
  const a = asked.length, b = word.length, less = Math.min(a, b), more = Math.max(a, b);
  if (less < 4 || asked.charCodeAt(0) !== word.charCodeAt(0) || /\p{N}/u.test(asked + word)) return 0;
  let same = 1;
  while (same < less && asked.charCodeAt(same) === word.charCodeAt(same)) same++;
  if (same === less) return more - less <= 3 ? 0.8 : more - less <= 5 && less >= 5 ? 0.5 : 0;
  return same >= 4 && same >= more * 0.6 && more - same <= 4 ? 0.6 : 0;
}

// ---- cutting notes into lines

interface Line extends Passage {
  words: string[];
  /** Lines with no blank line between them share it. */
  block: number;
  head: boolean;
  /** The heading's words, with the column names'. */
  over: readonly string[];
}
export interface Doc { text: string; lines: Line[]; title: readonly string[]; tags: readonly string[]; all: ReadonlySet<string> }

const HEADING = /^ {0,3}#{1,6}[ \t]+\S/;
const TABLE_RULE = /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/;

/** A long line as pieces that end where a sentence does, each with where it starts. */
function pieces(line: string): { from: number; text: string }[] {
  if (line.length <= PIECE) return [{ from: 0, text: line }];
  const out: { from: number; text: string }[] = [];
  let at = 0;
  while (at < line.length) {
    let end = line.length;
    if (end - at > PIECE) {
      const part = line.slice(at, at + PIECE);
      let stop = -1;
      for (const m of part.matchAll(/[.!?…]["'”’)]*(?=\s)|[。！？]/g)) stop = m.index + m[0].length;
      if (stop < PIECE / 4) stop = part.lastIndexOf(" ");
      end = at + (stop > 0 ? stop : /[\uD800-\uDBFF]$/.test(part) ? PIECE - 1 : PIECE);
    }
    const text = line.slice(at, end), lead = text.length - text.trimStart().length;
    if (text.trim()) out.push({ from: at + lead, text: text.trim() });
    at = end;
  }
  return out;
}

/** A note as lines ready to be looked through. Yields now and then, so that a long one can be read in small slices. */
export function* readNote(note: NoteIn): Generator<void, Doc> {
  const text = boxText(note.text), title = titleOf(text), name = plainLine(title) || title;
  const lines: Line[] = [];
  if (MADE.test(text)) return { text: note.text, lines, title: [], tags: [], all: new Set() };
  let at = 0, block = 0, heading = "", columns: string | undefined, over: readonly string[] = [], before = "", first = true, n = 0;
  const all = scanLines(text);
  for (const [i, { text: line, code }] of all.entries()) {
    const start = at;
    at += line.length + 1;
    if (++n % 100 === 0) yield;
    if (!line.trim()) { block++; columns = undefined; before = ""; continue; }
    const fence = code && /^\s*(`{3,}|~{3,})/.test(line), head = !code && HEADING.test(line);
    if (fence) continue;
    const shownLine = code ? line.trim() : plainLine(line);
    // A table's columns are named by the row over its rule, and say what the numbers under them are.
    if (!code && TABLE_RULE.test(line) && before.includes("|")) { columns = plainLine(before); over = wordsOf(`${heading} ${columns}`); continue; }
    if (columns && !line.includes("|")) { columns = undefined; over = wordsOf(heading); }
    before = line;
    if (!shownLine) continue;
    if (head) { heading = ""; over = []; }
    const task = code ? null : line.match(TASK_LINE), lead = line.length - line.trimStart().length;
    const cut = code ? [{ from: lead, text: line.trim() }] : pieces(line.trimEnd());
    for (const p of cut) {
      const shown = code ? p.text : plainLine(p.text);
      if (!shown) continue;
      // The names of a table's columns are with every row of it already.
      if (!code && TABLE_RULE.test(all[i + 1]?.text ?? "") && line.includes("|")) continue;
      lines.push({
        key: `${note.id}:${start + p.from}`, noteId: note.id, note: name, title, updatedAt: note.updatedAt, heading: first ? "" : heading, ...(columns ? { columns } : {}),
        raw: p.text, from: start + p.from, whole: cut.length === 1, shown, ...(task ? { todo: task[2] === " " ? "open" as const : "done" as const } : {}),
        words: wordsOf(shown), block, head, over,
      });
    }
    // The note's own title is over every line of it already.
    if (head && !first) { heading = shownLine; over = wordsOf(heading); }
    first = false;
  }
  const titleWords = wordsOf(name), tags = extractTags(text).flatMap((t) => wordsOf(t.replace(/[/_]/g, " ")));
  return { text: note.text, lines, title: titleWords, tags, all: new Set([...titleWords, ...tags, ...lines.flatMap((l) => l.words)]) };
}

// ---- ranking

const WHEN = /\b(when|what (?:day|date|time)|which (?:day|date)|deadline|wann|quand|cu[aá]ndo|quando|wanneer)\b|когда|いつ|什么时候|什麼時候|何时|언제/iu;
const MUCH = /\b(how (?:much|many|long|far|old|big|tall|wide|heavy)|what (?:number|size|price|cost|code|pin)|cost|price|budget|combien|wie ?viele?|cu[aá]nt[oa]s?|quant[oaie]|hoeveel)\b|сколько|多少|几|いくら|いくつ|얼마/iu;
const WHO = /\b(who|whom|whose|wer|wen|wem|qui[eé]n(?:es)?|qui|chi|quem|wie is)\b|кто|谁|誰|だれ|누구/iu;
const HAS_WHEN = /\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}(?!\d)|\b\d{1,2}(?:st|nd|rd|th|\s?[ap]m)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)(?:[a-z]{0,6})\b|[年月日時时]/iu;
const HAS_NAME = /[\p{L}\p{N},;:&)] \p{Lu}\p{Ll}/u;

/** How much a line's own places count for a word of the question. */
const IN_LINE = 1, IN_TITLE = 0.62, IN_TAG = 0.62, OVER = 0.62, BESIDE = 0.35, IN_NOTE = 0.12;

export interface Found {
  /** The lines that fit best, best first. */
  lines: Passage[];
  /** Those with the lines beside them, note by note in the order they stand there: what a model is sent. */
  sent: Passage[];
  /** How much of what was asked the best line covers, 0 to 1. */
  covers: number;
  /** How many notes were looked through. */
  looked: number;
}

const passage = ({ words: _w, block: _b, head: _h, over: _o, ...p }: Line): Passage => p;

/**
 * The lines of `docs` that may answer `question`. `also` are other words to look for (from the model), which count for a little
 * less than the person's own. `today` (YYYY-MM-DD) says which year a date without one is in.
 */
export function* findLines(docs: readonly { doc: Doc }[], question: string, also: readonly string[], today: string): Generator<void, Found> {
  const own = wordsOf(question), said = own.filter((w) => !ASKING.has(w));
  // A question made of small words only ("what is it about") is looked for as it is.
  const asked = (said.length ? said : own).map((w) => ({ w, by: 1 }));
  const more = [...new Set(also.flatMap((a) => wordsOf(a)))].filter((w) => !ASKING.has(w) && !asked.some((q) => q.w === w)).map((w) => ({ w, by: 0.75 }));
  const terms = [...asked, ...more], day = dueOf(question, today);
  const none: Found = { lines: [], sent: [], covers: 0, looked: docs.length };
  if (!terms.length) return none;
  /** Each word met in the notes, with what it counts for: found once for all of them. */
  const met = new Map<string, readonly number[] | null>();
  const look = (word: string): readonly number[] | null => {
    let hit = met.get(word);
    if (hit === undefined) { const by = terms.map((t) => alike(t.w, word)); hit = by.some(Boolean) ? by : null; met.set(word, hit); }
    return hit;
  };
  const best = (words: Iterable<string>, into: number[], times: number) => { for (const w of words) { const hit = look(w); if (hit) for (let i = 0; i < hit.length; i++) { const v = (hit[i] ?? 0) * times; if (v > (into[i] ?? 0)) into[i] = v; } } };

  const held = terms.map(() => 0);
  const near: { doc: Doc; inNote: number[] }[] = [];
  let n = 0;
  for (const { doc } of docs) {
    if (++n % 50 === 0) yield;
    const inNote = terms.map(() => 0);
    best(doc.all, inNote, 1);
    if (!inNote.some(Boolean)) continue;
    for (const [i, v] of inNote.entries()) if (v >= 0.5) held[i] = (held[i] ?? 0) + 1;
    near.push({ doc, inNote });
  }
  const count = docs.length;
  // A word in no note says that something asked for may be missing, but a word of chatter must not say it too loudly.
  const worth = terms.map((t, i) => { const h = held[i] ?? 0; return t.by * (h ? Math.log(1 + (count + 1) / (h + 0.5)) : 0.6 * Math.log(1 + (count + 1) / 1.5)); });
  const total = asked.reduce((sum, _t, i) => sum + (worth[i] ?? 0), 0);
  const wantsWhen = WHEN.test(question), wantsMuch = MUCH.test(question), wantsWho = WHO.test(question);

  const scored: { line: Line; doc: Doc; at: number; score: number; covers: number }[] = [];
  for (const { doc, inNote } of near) {
    const about = terms.map(() => 0);
    best(doc.title, about, IN_TITLE); best(doc.tags, about, IN_TAG);
    const mine = doc.lines.map((l) => { const v = terms.map(() => 0); best(l.words, v, IN_LINE); return v; });
    for (const [at, line] of doc.lines.entries()) {
      if (++n % 400 === 0) yield;
      const over = terms.map(() => 0);
      best(line.over, over, OVER);
      const beside = [at - 1, at + 1].map((i) => (doc.lines[i]?.block === line.block ? mine[i] : undefined));
      let got = 0, cover = 0, extra = 0, own = 0;
      for (let i = 0; i < terms.length; i++) {
        const w = worth[i] ?? 0, here = mine[at]?.[i] ?? 0;
        const v = Math.max(here, about[i] ?? 0, over[i] ?? 0, BESIDE * Math.max(beside[0]?.[i] ?? 0, beside[1]?.[i] ?? 0), IN_NOTE * (inNote[i] ?? 0));
        got += w * v;
        own += w * here;
        extra += w * Math.min(here, (about[i] ?? 0) + (over[i] ?? 0));
        if (i < asked.length) cover += w * Math.min(1, v / IN_TITLE);
      }
      // Other words the model named stand for the person's, so a line that has them covers what was asked too.
      const covers = Math.min(1, Math.max(cover, more.length ? got : 0) / total);
      let score = (got + 0.15 * extra) * (0.45 + 0.55 * Math.min(1, got / total));
      const sameDay = day !== null && dueOf(line.shown, today) === day;
      if (sameDay) score += total * 0.8;
      if (score <= 0 || (own === 0 && got < total * 0.3 && !sameDay)) continue;
      if (wantsWhen && HAS_WHEN.test(line.shown)) score *= 1.3;
      if (wantsMuch && /\p{N}/u.test(line.shown)) score *= 1.3;
      if (wantsWho && HAS_NAME.test(` ${line.shown}`)) score *= 1.15;
      // A title or heading names the answer more often than it is one.
      if (line.head || at === 0) score *= doc.lines.length > 1 ? 0.8 : 1;
      scored.push({ line, doc, at, score, covers: Math.max(covers, sameDay ? 0.6 : 0) });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.line.updatedAt - a.line.updatedAt || a.line.from - b.line.from);
  const top = scored[0];
  if (!top) return none;
  const per = new Map<string, number>(), same = new Set<string>(), seeds: typeof scored = [];
  for (const s of scored) {
    if (seeds.length >= SEEDS || s.score < top.score * 0.25) break;
    const words = s.line.shown.toLowerCase(), had = per.get(s.line.noteId) ?? 0;
    if (had >= PER_NOTE || same.has(words)) continue;
    same.add(words); per.set(s.line.noteId, had + 1); seeds.push(s);
  }
  // The lines beside the best ones belong to them: "Wi-fi:" is answered by the line under it.
  const take = new Map<string, { line: Line; rank: number }>();
  let chars = 0;
  const add = (line: Line | undefined, rank: number) => {
    if (!line || take.has(line.key) || take.size >= MOST_LINES || chars + line.shown.length > MOST_CHARS) return;
    take.set(line.key, { line, rank }); chars += line.shown.length;
  };
  for (const [rank, s] of seeds.entries()) add(s.line, rank);
  for (const [rank, { line, doc, at }] of seeds.slice(0, 12).entries()) {
    const leads = line.head || at === 0 || /[:：]$/.test(line.shown);
    for (let i = 1; i <= (leads ? 4 : 1); i++) { const next = doc.lines[at + i]; if (!next || next.head || (!leads && next.block !== line.block)) break; add(next, rank); }
    const prev = doc.lines[at - 1];
    if (prev && prev.block === line.block) add(prev, rank);
  }
  const first = new Map<string, number>();
  for (const { line, rank } of take.values()) first.set(line.noteId, Math.min(first.get(line.noteId) ?? rank, rank));
  const sent = [...take.values()].sort((a, b) => (first.get(a.line.noteId) ?? 0) - (first.get(b.line.noteId) ?? 0) || a.line.from - b.line.from).map((t) => passage(t.line));
  // What a person is shown: under a title or a heading that fits, the lines it stands over, for it says nothing itself.
  const lines = new Map<string, Passage>();
  for (const { line, doc, at } of seeds) {
    const under = line.head || (at === 0 && doc.lines.length > 1) ? doc.lines.slice(at + 1, at + 4) : [line];
    for (const l of under) if (!l.head) lines.set(l.key, passage(l));
  }
  return { lines: [...lines.values()], sent, covers: Math.max(...seeds.slice(0, 5).map((s) => s.covers)), looked: count };
}

/** Too little was found to answer from: other words may find more. */
export const isThin = (f: Found): boolean => f.covers < 0.66;

/** The words worth looking up one by one in a library larger than what can be read at once. */
export function rareWords(question: string, most = 5): string[] {
  const out = new Set<string>();
  for (const [w] of question.matchAll(WORD)) if (w.length > 2 && !ASKING.has(rootOf(fold(w)))) out.add(w.toLowerCase());
  return [...out].sort((a, b) => b.length - a.length).slice(0, most);
}

/** Run a slow generator to its end at once (tests, and work that is small). */
export function runNow<T>(work: Generator<void, T>): T {
  for (;;) { const step = work.next(); if (step.done) return step.value; }
}

/** Where a passage is in its note as it reads now: its own place when its words are still there, else the nearest one; -1 when gone. */
export function placeOf(text: string, p: Pick<Passage, "raw" | "from" | "whole">): number {
  const now = boxText(text);
  let best = -1;
  for (let i = now.indexOf(p.raw); i >= 0; i = now.indexOf(p.raw, i + 1)) {
    // "Milk" is not "Oat milk": a whole line has to be one still.
    if (p.whole && (now.slice(now.lastIndexOf("\n", i - 1) + 1, i).trim() || (now.slice(i + p.raw.length).split("\n", 1)[0] ?? "").trim())) continue;
    if (best < 0 || Math.abs(i - p.from) < Math.abs(best - p.from)) best = i;
  }
  return best;
}
