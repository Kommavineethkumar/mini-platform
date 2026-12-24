// "See what a reference points to" (Labs, `labsReferences`): "see Table 3", "Section 4.2", "Appendix B", "footnote 7" or "[12]",
// matched to the one caption, heading, note or reference entry of this PDF that carries that label. Strict on purpose: a label
// found nowhere, found twice, or that names another document ("section 12 of the Act") points to nothing and gets no card.
// A reference is a Term whose one definition is its target, so the card, the marks and the way back are those of Terms explained
// (TermLayer.tsx), and the two tools share one card. Pure: no DOM, no SDK.
import type { Block, ReadingModel, Span } from "../reading/model";
import { chapterOfLaw, chapterSigns } from "./chapters";
import { indexFrom, type Definition, type Term, type TermIndex, type TermUse } from "./terms";
import { breather, clipRound, partAt, unitsOf, type Unit, type WorkOptions } from "./units";

/** Each word a reference opens with, and the plural that may name several ("Tables 3 and 4"). */
const WORDS: Record<string, readonly string[]> = {
  Table: ["table", "tables"], Figure: ["figure", "figures", "fig", "figs"], Chart: ["chart", "charts"], Box: ["box", "boxes"],
  Section: ["section", "sections", "sec", "secs", "sect", "§", "§§"], Clause: ["clause", "clauses"], Article: ["article", "articles"], Chapter: ["chapter", "chapters"],
  Appendix: ["appendix", "appendices"], Annex: ["annex", "annexes"], Annexure: ["annexure", "annexures"], Schedule: ["schedule", "schedules"], Exhibit: ["exhibit", "exhibits"], Attachment: ["attachment", "attachments"],
  Footnote: ["footnote", "footnotes", "fn"], Endnote: ["endnote", "endnotes"], Note: ["note", "notes"],
};
const CAPTIONS = new Set(["Table", "Figure", "Chart", "Box"]), PARTS = new Set(["Appendix", "Annex", "Annexure", "Schedule", "Exhibit", "Attachment"]), NOTES = new Set(["Footnote", "Endnote", "Note"]);
/** Parts of a document that carry a number with no word of their own ("4.2 Fees"). Articles are left out: a bare number is rarely one. */
const NUMBERED = ["Section", "Clause", "Chapter"];
const KIND = new Map(Object.entries(WORDS).flatMap(([kind, words]) => words.map((w) => [w, kind] as const)));
const MANY = new Set(Object.values(WORDS).map((w) => w[1] as string).concat("figs", "secs", "§§"));

const NUM = "(?:[A-Z]?\\.?\\d{1,3}(?:[.-]\\d{1,3})*[a-z]?|[IVXLC]{1,5}|[A-Z](?:\\.\\d{1,3})*)";
const END = "(?![\\p{L}\\p{N}])";
const forms = [...KIND.keys()].filter((w) => !w.startsWith("§")).sort((a, b) => b.length - a.length).flatMap((w) => [w, w[0]?.toUpperCase() + w.slice(1), w.toUpperCase()]).join("|");
const LABEL = new RegExp(`(?:(?<![\\p{L}\\p{N}-])(${forms})\\.?\\s+|(§§?)\\s*)(${NUM})${END}`, "gu");
const AND = new RegExp(`^(\\s*(?:,\\s*(?:and|or)?|and|or|to|&|–|—)\\s*)(${NUM})${END}`, "u");
const CITED = /\[(\d{1,3}(?:\s*[,;–—-]\s*\d{1,3})*)\]/gu;

/** What follows a reference to another document: "of the Act", "in [12]", "to the Agreement". */
const ELSEWHERE_AFTER = /^(?:\s*\([^()]{1,50}\))*\s*,?\s*(?:of\s+(?!(?:this|these|our)\b)|(?:in|under)\s+(?:\[|(?:the\s+)?(?!(?:Appendix|Annex|Annexure|Schedule|Section|Chapter|Part|Exhibit)\b)\p{Lu})|there(?:of|in|to)\b)/u;
/** "(1) or (2)", and then the next of its kind: "section 12 and section 13 of the Act" and "section 12 or 13 of the Act" put both in the Act. */
const THEN = new RegExp(`^((?:\\s*(?:,?\\s*(?:and|or|to)\\s*|,\\s*)?\\([\\p{L}\\p{N}]{1,4}\\))*)(?:\\s*(?:,\\s*(?:and|or)?|and|or|to)\\s*(?:(${forms})\\.?\\s+)?(${NUM})${END})?`, "u");
/** Between "section 12" and "section 13" in "the Companies Act 2006, section 12 and section 13". */
const JOINED = /^(?:\s*\([\p{L}\p{N}]{1,4}\))*\s*(?:,\s*(?:and|or)?|and|or|to|&)\s*$/u;
/** "Article 6 GDPR", "section 12 Companies Act 2006". */
const LAW_AFTER = /^(?:\([\p{L}\p{N}]{1,4}\))*(?:\s+(?!\p{Lu}+\s+\p{Lu}{2,})\p{Lu}{3,}\b|,?\s+(?:\p{Lu}[\p{L}-]*\s+(?:(?:and|of|on)\s+)?){1,6}(?:Act|Regulations?|Directive|Code)\b)/u;
/** "Schedule 2 to the Act"; "clause 4 to the extent" and "Table 3 to the left" are this document's. */
const PART_OF_ANOTHER = /^\s+to\s+(?:the|that|an?|\p{Lu})/u;
/** What stands before one: "the Companies Act 2006, section 12", "Smith's Table 3", "(Smith, 2019, Table 3)", "[12, Section 4]". */
const ELSEWHERE_BEFORE = /(?:\b(?:Act|Regulations?|Code|Directive|Rules?|Laws?|Statutes?|Constitution|Treaty|Convention|GDPR|Agreement|Regs?\.|U\.?S\.?C\.?|C\.?F\.?R\.?)(?:\s+\(?\d{4}\)?)?,?\s*\(?|\p{L}['’]s\s+|\((?:[^()]*\s)?\d{4}[a-z]?,\s*|et al\.?,?\s*(?:\(?\d{4}\)?,?\s*)?|\[\d{1,3},\s*)$/u;
/** "In this section I describe": the writer, not a numeral. */
const WRITER = /\b(?:this|that|the|each|next|last|first|second|third|final|previous|preceding|following|present)\s+$/iu;
/** "The study notes 3 outcomes": a plural before one number and a thing counted is a verb. */
const COUNTED = /^\s+(?!(?:and|or|to|through)\b)\p{Ll}/u;

// ---------------------------------------------------------------- what can be pointed to

interface Found { text: string; long?: string; on: string; page: number; label: string; blockId: string; soft: boolean; contents: boolean; inPart: boolean }

/** After a label at the start of a line: a separator, a name, or nothing. Running text ("Table 3 shows …") goes on in small letters. */
const NAMED = /^\s*(?:$|[:.–—|-]\s*(?:\S|$)|[\p{Lu}“"(])/u;
const OPENS_WITH_LABEL = new RegExp(`^(${Object.values(WORDS).flat().filter((w) => !w.startsWith("§")).flatMap((w) => [w[0]?.toUpperCase() + w.slice(1), w.toUpperCase()]).sort((a, b) => b.length - a.length).join("|")})\\.?\\s+(${NUM})${END}`, "u");
const OPENS_WITH_NUMBER = /^((?:\d{1,3}|[A-Z](?=\.\d))(?:\.\d{1,3})*)\.?\s+(?=[\p{Lu}“"])/u;
const OPENS_WITH_ENTRY = /^\[(\d{1,3})\]\s*(?=\S)/u;
const CONTINUED = /^\W*\(?(?:continued|cont(?:'|’)?d|cont\.)\b/iu;
const LEADERS = /(?:\.\s?){4,}|…{2,}|_{4,}/u;
const ENDS_IN_PAGE = /\s(?:\d{1,4}|[ivxl]{1,6})$/u;
const CONTENTS = /^(?:table of )?contents$|^list of (?:tables|figures|charts|boxes|appendices|annexes|illustrations)$/i;
const ENTRIES = /^(?:\d{1,2}\.?\s+)?(?:references?|bibliography|works cited|literature(?: cited)?|reference list)$/i;
const NOTES_HEAD = /^(?:foot|end)?notes$/i;
const ACCOUNTS = /^(?:[\dA-Z]{1,2}\.?\s+)?notes\s+(?:to|on|forming)\b/i;
/** A line that a sentence broke off before: what follows it is that sentence, not a label. */
const BROKEN_OFF = new RegExp(`(?:,|\\b(?:and|or|to|in|see|of|with|the|by|under|from|per|as|${[...KIND.keys()].filter((w) => !w.startsWith("§")).join("|")})|\\b(?:figs?|sect?|secs)\\.)$`, "iu");

const TEXT_MAX = 320;
const cut = (s: string) => clipRound(s.trim(), 0, 1, TEXT_MAX);

/** A passage split where the next number of a run opens another entry: "[1] … [2] …", "12.1 … 12.2 …", or the notes at the foot of
 *  a page, set without a gap. */
function entriesIn(text: string, small: boolean): { n: string; bracket: boolean; at: number; end: number }[] {
  const first = OPENS_WITH_ENTRY.exec(text) ?? OPENS_WITH_NUMBER.exec(text);
  if (!first) return [];
  const bracket = text.startsWith("["), out = [{ n: first[1] as string, bracket, at: 0, end: text.length }];
  if (!bracket && !small && !(first[1] as string).includes(".")) return out;
  for (;;) {
    const last = out.at(-1) as { n: string; at: number; end: number }, next = nextOf(last.n);
    const re = new RegExp(bracket ? `\\s\\[${next}\\]\\s*(?=\\S)` : `[.;:]\\s+(?=${next.replace(/\./g, "\\.")}\\.?\\s+[\\p{Lu}“"])`, "u");
    const m = re.exec(text.slice(last.at + 1));
    if (!m) return out;
    const at = last.at + 1 + m.index + (bracket ? 1 : m[0].length);
    last.end = at;
    out.push({ n: next, bracket, at, end: text.length });
  }
}
const stepped = (n: string, by: number) => { const parts = n.split("."), last = Number(parts.pop()) + by; return [...parts, String(last)].join("."); };
const nextOf = (n: string) => stepped(n, 1);

const allBold = (spans: readonly Span[]) => spans.some((s) => s.t.trim()) && spans.every((s) => s.b || !s.t.trim());

/** Every caption, heading, note and entry of the document that a reference could mean, by its label. */
export async function findReferences(model: ReadingModel, opts: WorkOptions = {}): Promise<Term[]> {
  const breathe = breather(opts), units = unitsOf(model), blocks = new Map(model.blocks.map((b) => [b.id, b] as const));
  const worded = new Map<string, Found[]>(), bare = new Map<string, Found[]>(), listed = new Map<string, Found[]>(), entries = new Map<string, Found[]>(), notes = new Map<string, Found[]>();
  const add = (to: Map<string, Found[]>, key: string, f: Found) => { const l = to.get(key); if (l) l.push(f); else to.set(key, [f]); };

  // The pages of a table of contents name everything once more.
  const contents = new Set<number>(), ends = new Map<number, number>();
  for (const u of units) {
    if (CONTENTS.test(u.text)) contents.add(u.page);
    if (LEADERS.test(u.text)) { const n = (ends.get(u.page) ?? 0) + 1; ends.set(u.page, n); if (n >= 4) contents.add(u.page); }
  }

  // One that runs over to the next page has its heading on the first alone.
  const listing = new Map<number, number>();
  for (const u of units) if (u.text.length <= 120 && ENDS_IN_PAGE.test(u.text) && (OPENS_WITH_LABEL.test(u.text) || OPENS_WITH_NUMBER.test(u.text))) listing.set(u.page, (listing.get(u.page) ?? 0) + 1);
  for (const [page, n] of listing) if (n >= 4 && contents.has(page - 1)) contents.add(page);
  // "Note 5" in a set of accounts is the fifth of the Notes to the accounts, not a footnote.
  const accounts = units.some((u) => ACCOUNTS.test(u.text));

  const itemAt = new Map<string, number>();
  // A schedule's "1 Definitions" is not clause 1 when the clauses before it are a plain numbered list, which is not pointed to.
  const plainly = new Set<string>();
  let inEntries = false, inNotes = false, inPart = false;
  for (const [i, u] of units.entries()) {
    const wait = breathe(); if (wait) await wait;
    if (u.type === "code" || u.type === "equation" || u.cells) continue;
    const text = u.text, part = partAt(u, 0), block = blocks.get(part.blockId) as Block;
    let item = -1;
    if (block.type === "list") { item = itemAt.get(block.id) ?? 0; itemAt.set(block.id, item + 1); }
    if (ENTRIES.test(text)) { inEntries = true; inNotes = false; continue; }
    if (NOTES_HEAD.test(text)) { inNotes = true; inEntries = false; continue; }
    if (u.type === "heading" && !text.startsWith("[")) inEntries = inNotes = false;
    if (LEADERS.test(text) || (units[i - 1]?.type !== "heading" && BROKEN_OFF.test(units[i - 1]?.text ?? ""))) continue;
    const here = (at: number, end: number) => ({ page: part.page, label: u.label, blockId: part.blockId, on: part.text.slice(at, Math.min(end, part.text.length)).trim(), soft: ENDS_IN_PAGE.test(text), contents: contents.has(u.page), inPart });

    // An ordered list's numbers are not in its words.
    if (block.type === "list") {
      if (!block.ordered) continue;
      const n = String(block.numbers?.[item] ?? item + 1), f: Found = { text: cut(text), ...here(0, text.length) };
      if (inEntries) add(entries, n, f);
      else if (inNotes) add(notes, n, f);
      else if (allBold(block.items[item] ?? []) || (block.items.length === 1 && text.length <= 80 && /^\p{Lu}/u.test(text) && !/[.;:,]$/.test(text))) add(bare, n, { ...f, long: `${n}. ${text}`, text: bodyAfter(units, i, n) });
      else if (!inPart) plainly.add(n);
      continue;
    }

    const label = OPENS_WITH_LABEL.exec(text);
    if (label) {
      const kind = KIND.get((label[1] as string).toLowerCase()) as string, n = label[2] as string, rest = text.slice(label[0].length), bold = !!u.lead && u.lead.startsWith(label[0]);
      if (CONTINUED.test(rest) || !(NAMED.test(rest) || bold)) continue;
      const f: Found = { text: cut(text), ...here(0, text.length) };
      const only = !/[\p{L}\p{N}]/u.test(rest);
      if (CAPTIONS.has(kind) || NOTES.has(kind)) {
        // A label alone on its line: the name is on the next.
        const after = units[i + 1];
        add(worded, `${kind} ${n}`, only && after && !after.cells && after.type !== "heading" ? { ...f, text: cut(`${text.replace(/[\s:.–—-]+$/u, "")}: ${after.text}`) } : f);
      } else if (u.type === "heading" || only || text.length <= 120) { add(worded, `${kind} ${n}`, { ...f, long: text, text: bodyAfter(units, i, n) }); if (PARTS.has(kind) && !f.contents) inPart = true; }
      continue;
    }
    const found = entriesIn(text, u.type === "small");
    if (found.length) {
      for (const e of found) {
        const own = text.slice(e.at, e.end).trim(), f: Found = { text: cut(own), ...here(e.at, e.end), ...(e.at >= part.text.length ? placeOf(model, u, e.at) : {}) };
        if (e.bracket) { if (inNotes) add(notes, e.n, f); else add(inEntries ? entries : listed, e.n, f); continue; }
        if (inEntries && !e.n.includes(".")) { add(entries, e.n, f); continue; }
        if (!e.n.includes(".") && (inNotes || (u.type === "small" && !CONTENTS.test(u.under)))) { add(notes, e.n, f); continue; }
        if (u.type === "heading") {
          const body = bodyAfter(units, i, e.n);
          // A clause whose first line was short enough to pass for a heading reads on.
          add(bare, e.n, /^\p{Ll}/u.test(body) ? { ...f, text: cut(`${own} ${body}`) } : { ...f, long: own, text: body });
        } else if (e.n.includes(".")) add(bare, e.n, f);
      }
      continue;
    }
    // A footnote's own sign can sit right against its first word.
    const note = u.type === "small" ? /^(\d{1,3})(?=[\p{Lu}“"])/u.exec(text) : null;
    if (note) add(notes, note[1] as string, { text: cut(`${note[1]} ${text.slice(note[0].length)}`), ...here(0, text.length) });
  }

  const out: Term[] = [];
  const make = (name: string, f: Found | null) => {
    if (!f) return;
    const d: Definition = { page: f.page, label: f.label, blockId: f.blockId, text: f.text, on: f.on, ...(f.long ? { long: f.long } : {}) };
    out.push({ key: `ref:${name}`, term: name, short: false, reference: true, definitions: [d] });
  };
  for (const [name, all] of worded) make(name, theOne(all));
  // A bare number is a section only in a run of them: "4.2 GHz" at the start of a line has no 4.1, 4.3, 4 or 4.2.1 beside it.
  const run = (n: string) => [stepped(n, -1), stepped(n, 1), n.replace(/\.?[^.]+$/, ""), `${n}.1`].some((x) => x !== "" && bare.has(x));
  const signs = chapterSigns(), whole = [...bare.keys()].filter((n) => !n.includes("."));
  if (whole.length && units.some((u) => /\bchapters?\s+\d/i.test(u.text))) for (const u of units) {
    const wait = breathe(); if (wait) await wait;
    signs.read(u.text, () => referencesIn(u.text).map((r) => r.names[0] as string));
  }
  const chapters = signs.chapters(new Set(whole));
  for (const [n, all] of bare) if (run(n)) for (const kind of NUMBERED) {
    if ((kind === "Chapter" && (n.includes(".") || !chapters)) || worded.has(`${kind} ${n}`)) continue;
    const one = theOne(all);
    make(`${kind} ${n}`, one?.inPart && plainly.has(n) ? null : one);
  }
  for (const [n, all] of notes) for (const kind of NOTES) if (!worded.has(`${kind} ${n}`) && !(accounts && kind === "Note")) make(`${kind} ${n}`, theOne(all));
  // Entries under a references heading; without one, bracketed numbers that open passage after passage.
  const cited = entries.size ? entries : new Map([...listed].filter(([n]) => listed.has(stepped(n, -1)) || listed.has(stepped(n, 1))));
  for (const [n, all] of cited) make(`[${n}]`, theOne(all));
  return out;
}

function placeOf(model: ReadingModel, u: Unit, at: number): Pick<Found, "page" | "label" | "blockId" | "on"> {
  const p = partAt(u, at);
  return { page: p.page, label: model.pages[p.page - 1]?.label ?? String(p.page), blockId: p.blockId, on: p.text.slice(Math.max(0, at - p.at)).trim() };
}

/** The first words under the heading at `i`: its own, or else those of its first part. */
function bodyAfter(units: readonly Unit[], i: number, n: string): string {
  for (let k = i + 1; k < Math.min(units.length, i + 6); k++) {
    const u = units[k] as Unit;
    if (u.type === "heading") { if (u.text.startsWith(`${n}.`)) continue; return ""; }
    if (u.cells || u.type === "code" || u.type === "equation") continue;
    return cut(u.text);
  }
  return "";
}

const plain = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The only thing that carries a label, once its line in a table of contents is set aside; null when that leaves none or several. */
function theOne(all: readonly Found[]): Found | null {
  let left = all.filter((f) => !(f.soft && f.contents));
  // A number that opens something on every page of a long PDF names nothing, and is not worth weighing against itself.
  if (left.length > 12) return null;
  if (left.length > 1) left = left.filter((f) => !(f.soft && left.some((o) => o !== f && plain(o.on) === plain(f.on.replace(ENDS_IN_PAGE, "")))));
  if (left.length > 1) left = left.filter((f) => !f.contents);
  return left.length === 1 ? (left[0] as Found) : null;
}

// ---------------------------------------------------------------- where something is referred to

/** Whether what follows a reference names another document. */
const elsewhere = (after: string, kind: string) => ELSEWHERE_AFTER.test(after) || ((kind === "Article" || kind === "Section") && LAW_AFTER.test(after));

/** Whether what follows a reference goes on to others of its kind and only then names their document. */
function othersAct(after: string, kind: string): boolean {
  for (let rest = after, i = 0; i < 6; i++) {
    const m = THEN.exec(rest), next = m?.[2];
    if (!m?.[0]) return false;
    rest = rest.slice(m[0].length);
    if (next && KIND.get(next.toLowerCase()) !== kind) return false;
    if (elsewhere(rest, kind)) return true;
    if (!m[3]) return false;
  }
  return false;
}

/** `law`: "Chapter 11 case", which may be the bankruptcy code's (chapters.ts). */
interface Reference { start: number; end: number; names: string[]; law?: true }

/** The references in `text`, each with the label it names, whether or not this document has it. */
export function referencesIn(text: string): Reference[] {
  const out: Reference[] = [];
  let foreign = { kind: "", end: 0 };
  for (const m of text.matchAll(LABEL)) {
    const word = (m[1] ?? m[2] as string).toLowerCase(), kind = KIND.get(word) as string, end = m.index + m[0].length;
    const mine = [{ start: m.index, end, n: m[3] as string }];
    if (MANY.has(word)) for (let at = end; ;) {
      const more = AND.exec(text.slice(at, at + 40));
      if (!more) break;
      mine.push({ start: at + (more[1] as string).length, end: at + more[0].length, n: more[2] as string });
      at += more[0].length;
    }
    const tail = (mine.at(-1) as { end: number }).end;
    const after = text.slice(tail, tail + 100), before = text.slice(Math.max(0, m.index - 60), m.index);
    if ((m[3] === "I" && WRITER.test(before)) || (MANY.has(word) && mine.length === 1 && !/[§-]/.test(m[0]) && COUNTED.test(after))) continue;
    const joined = foreign.kind === kind && m.index - foreign.end < 40 && JOINED.test(text.slice(foreign.end, m.index));
    if (joined || elsewhere(after, kind) || (!CAPTIONS.has(kind) && othersAct(text.slice(tail, tail + 160), kind)) || (PARTS.has(kind) && PART_OF_ANOTHER.test(after)) || ELSEWHERE_BEFORE.test(before)) { foreign = { kind, end: tail }; continue; }
    for (const r of mine) {
      // "Figure 2a" may be a part of Figure 2, and "Tables 3-5" a run that starts at Table 3; "Table 2-1" is a label of its own.
      const run = MANY.has(word) ? /^(\d+)-(\d+)$/.exec(r.n) : null;
      const names = [r.n, r.n.replace(/(?<=\d)[a-z]$/, ""), run && Number(run[1]) < Number(run[2]) ? run[1] as string : r.n];
      // "Appendix A.2" is headed "A.2".
      out.push({ start: r.start, end: r.end, names: [...new Set([...names.map((n) => `${kind} ${n}`), ...(/^[A-Z]\.\d/.test(r.n) ? [`Section ${r.n}`] : [])])], ...(kind === "Chapter" && chapterOfLaw(before, r.n, after) ? { law: true as const } : {}) });
    }
  }
  for (const m of text.matchAll(CITED)) {
    // "Smith[12]" cites; "x[12]", "row_2[1]" and "a[1][2]" are places in an array.
    const before = /[\p{L}\p{N}_\])]+$/u.exec(text.slice(Math.max(0, m.index - 40), m.index))?.[0] ?? "";
    if (before && !/^\p{L}{3,}$/u.test(before)) continue;
    const numbers = [...(m[1] as string).matchAll(/\d+/g)];
    // "in the range [0, 1]".
    if (numbers.length > 1 && numbers.some((n) => Number(n[0]) === 0)) continue;
    for (const n of numbers) out.push(numbers.length === 1 ? { start: m.index, end: m.index + m[0].length, names: [`[${n[0]}]`] } : { start: m.index + 1 + n.index, end: m.index + 1 + n.index + n[0].length, names: [`[${n[0]}]`] });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Whether the label at `use` is the target's own: its caption, heading or entry, read on from there. */
function isTarget(text: string, use: { start: number; end: number }, d: Definition): boolean {
  const label = plain(text.slice(use.start, use.end)).length, here = plain(text.slice(use.start, use.start + 160)), there = plain(d.long ?? d.text);
  if (!text.slice(0, use.start).trim() && here.length === label) return true;
  let n = 0;
  while (n < here.length && n < there.length && here[n] === there[n]) n++;
  return n >= label && there.length > label && n >= Math.min(there.length, here.length, label + 8) && here.length > label;
}

export function indexReferences(targets: readonly Term[]): TermIndex {
  const by = new Map(targets.map((t) => [t.term, t]));
  const index = indexFrom(targets, (text) => {
    if (!by.size) return [];
    const out: TermUse[] = [];
    for (const r of referencesIn(text)) {
      const name = r.names.find((n) => by.has(n)), term = name === undefined ? undefined : by.get(name);
      const d = term?.definitions[0];
      // A heading that says "Chapter 11" itself is this document's; a plain "11 Remedies" is not what a Chapter 11 case is about.
      if (r.law && d && !/^chapter\b/i.test(d.on)) continue;
      if (term && d && !isTarget(text, r, d)) out.push({ start: r.start, end: r.end, term });
    }
    return out;
  });
  return { ...index, with: (terms) => indexFrom([...targets, ...terms.terms], (text) => mergeUses(index.uses(text), terms.uses(text))) };
}

/** Both kinds of use in the order they stand; where two overlap ("Schedule 1" that is a term too), the first list's. */
export function mergeUses(first: readonly TermUse[], second: readonly TermUse[]): TermUse[] {
  return [...first, ...second.filter((u) => !first.some((r) => r.start < u.end && u.start < r.end))].sort((a, b) => a.start - b.start);
}
