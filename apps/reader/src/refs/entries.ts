// The reference section of a PDF, cut into its entries: the lines of its pages in, one text for each entry out. It reads where the
// lines stand, not only what they say, because the layout is what tells two entries apart: a number at the margin ("[12]", "12.",
// "[Vas17]"), a first line that hangs out, a gap, or, with none of these, a line that opens with names after one that ended.
// Columns and page breaks are followed, so an entry that runs over either comes out whole. Strict on purpose: a section whose
// entries do not look like references (a table of contents, an appendix) gives no list at all. Pure: no DOM, no SDK, no pdf.js.
import { isReferencesHeading } from "./heading";

/** One line of a page as it is set: baseline `y` from the foot of the page, and the column it stands in. */
export interface RefLine { page: number; x0: number; x1: number; y: number; h: number; text: string; side: "one" | "left" | "right"; bold?: boolean }

export interface RefEntry {
  /** "12" or "Vas17": what the PDF cites it by. Absent in a list by author and year. */
  label?: string;
  /** The entry's own words without its label, its lines joined. */
  text: string;
  page: number;
  /** Its words on `page`, for lighting them there. */
  on: string;
  lines: RefLine[];
}
export interface RefSection {
  entries: RefEntry[];
  /** Whether it numbers its entries. */
  labels: "number" | "name" | "none";
  /** The heading as it stands, and the page it is on. */
  heading: string; page: number;
  /** The page of its last entry, and the heading that ended it, if one did. */
  last: number; ended?: string;
}

/** What comes after a list of references. */
const AFTER = /^(?:(?:\d{1,2}|[IVX]{1,5}|[A-Z])[.:)]?\s+)?(?:appendix|appendices|annex|acknowledge?ments?|supplement(?:ary|al)|supporting information|about the authors?|authors?['’]? (?:contributions?|information|details|biograph)|biograph(?:y|ies)|conflicts? of interest|competing interests|data availability|funding|index|glossary|endnotes|figure legends?|(?:neurips |paper )?checklist|publisher['’]s note)\b/i;
const HEADED = /^(?:[A-Z]|\d{1,2})(?:\.\d{1,2})*\.?\s+\p{Lu}/u;

const LABEL = { bracket: /^\[(\d{1,4})\]\s*/, dot: /^(\d{1,4})[.)]\s+/, bare: /^(\d{1,4})\s+(?=["“‘']?\p{Lu})/u, name: /^\[(\p{L}[^\][\s]{1,18})\]\s*/u };
type Kind = keyof typeof LABEL;
const YEAR = /(?:^|[^\d])(?:1[6-9]|20)\d{2}(?!\d)/, UNDATED = /\b(?:n\.\s?d\.|in press|forthcoming|to appear|under review)/i, LINKED = /https?:\/\/|www\.|\b10\.\d{4,9}\/|arxiv/i;
const datable = (t: string) => YEAR.test(t) || UNDATED.test(t) || LINKED.test(t);

const middle = (v: number[], other: number): number => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : other; };
const groupOf = (l: RefLine) => `${l.page}:${l.side}`;
/** How far `l` stands under the line before it, when both are in one column. */
const under = (a: RefLine | undefined, l: RefLine): number | null => (a && groupOf(a) === groupOf(l) && a.y > l.y ? a.y - l.y : null);

/** An entry longer than this is more than an entry. */
const LONGEST = 1500;

/** Every reference section in `lines`, which are in reading order and may start before the first. `words`: the PDF's own text, for a word cut at a line's end. */
export function sectionsOf(lines: readonly RefLine[], words = ""): RefSection[] {
  const out: RefSection[] = [];
  const known = words.toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    if (!isReferencesHeading(lines[i].text)) continue;
    const got = sectionAt(lines, i, known);
    if (!got) continue;
    out.push(got.section);
    i = got.next - 1;
  }
  return out;
}

function sectionAt(lines: readonly RefLine[], at: number, known: string): { section: RefSection; next: number } | null {
  const heading = lines[at], body: RefLine[] = [];
  const h = middle(lines.slice(at + 1, at + 40).map((l) => l.h), heading.h);
  let next = at + 1, ended: string | undefined;
  for (; next < lines.length; next++) {
    const l = lines[next];
    // The heading again is a running head of the same section.
    if (isReferencesHeading(l.text)) continue;
    const short = l.text.length <= 90 && !datable(l.text);
    if (short && body.length && ((l.text.length <= 60 && AFTER.test(l.text)) || (HEADED.test(l.text) && l.bold && !LABEL.dot.test(l.text)) || l.h >= h * 1.17)) { ended = l.text; break; }
    body.push(l);
  }
  body.push(...besideEnd(lines, next, body));
  const cut = numbered(body) ?? named(body) ?? unnumbered(body);
  if (!cut) return null;
  const entries = cut.groups.flatMap((g): RefEntry[] => {
    const text = textOf(g.lines, g.strip, known);
    if (!text || !g.lines.length) return [];
    const page = g.lines[0].page;
    return [{ ...(g.label ? { label: g.label } : {}), text, page, on: textOf(g.lines.filter((l) => l.page === page), g.strip, known), lines: g.lines }];
  });
  const good = entries.filter((e) => datable(e.text) && e.text.length >= 20).length;
  if (entries.length < 2 || good < entries.length * 0.6 || middle(entries.map((e) => e.text.length), 0) > 700) return null;
  return { section: { entries, labels: cut.labels, heading: heading.text, page: heading.page, last: entries[entries.length - 1].lines.reduce((n, l) => Math.max(n, l.page), 0), ...(ended ? { ended } : {}) }, next };
}

/** A heading across the page is read with the left column, so the right column above it comes after: it is the list's when it goes on with the next number. */
function besideEnd(lines: readonly RefLine[], end: number, body: readonly RefLine[]): RefLine[] {
  const over = lines[end];
  if (over?.side !== "left") return [];
  const rest = lines.slice(end + 1).filter((l) => l.page === over.page && l.side === "right" && l.y > over.y);
  const numberOf = (l: RefLine | undefined) => Number((l && (LABEL.bracket.exec(l.text) ?? LABEL.dot.exec(l.text)))?.[1] ?? Number.NaN);
  const last = Math.max(0, ...body.map(numberOf).filter((n) => !Number.isNaN(n)));
  return last && rest.slice(0, 4).some((l) => numberOf(l) === last + 1) ? rest : [];
}

interface Group { label?: string; strip?: RegExp; lines: RefLine[] }
interface Cut { labels: RefSection["labels"]; groups: Group[] }

/** Lines that open with the next number. A number out of turn at the start of a line ("12. Springer") opens nothing. */
function numbered(body: readonly RefLine[]): Cut | null {
  for (const kind of ["bracket", "dot", "bare"] as Kind[]) {
    const re = LABEL[kind], first = body.findIndex((l) => re.test(l.text));
    if (first < 0 || first > 3) continue;
    const starts: { at: number; n: number }[] = [];
    body.forEach((l, at) => {
      const n = Number(re.exec(l.text)?.[1] ?? Number.NaN), was = starts[starts.length - 1];
      if (Number.isNaN(n)) return;
      // The number a line goes on with is far from the margin its column's numbers stand at.
      if (!was ? at === first : n === was.n + 1 || (kind === "bracket" && n > was.n && n <= was.n + 3 && !body.slice(at + 1).some((x) => Number(re.exec(x.text)?.[1]) === was.n + 1))) starts.push({ at, n });
    });
    if (starts.length < 2) continue;
    return { labels: "number", groups: starts.map((s, i) => ({ label: String(s.n), strip: re, lines: closed(body.slice(s.at, starts[i + 1]?.at ?? body.length), i === starts.length - 1) })) };
  }
  return null;
}
/** "[Vas17] …", as BibTeX's alpha style sets them. */
function named(body: readonly RefLine[]): Cut | null {
  const starts = body.flatMap((l, at) => { const m = LABEL.name.exec(l.text); return m && /\d|\+/.test(m[1]) ? [{ at, label: m[1] }] : []; });
  if (starts.length < 2 || starts[0].at > 1) return null;
  return { labels: "name", groups: starts.map((s, i) => ({ label: s.label, strip: LABEL.name, lines: closed(body.slice(s.at, starts[i + 1]?.at ?? body.length), i === starts.length - 1) })) };
}

/** The lines of one entry: a far gap ends the last one, and a runaway ends anywhere. */
function closed(lines: RefLine[], last: boolean): RefLine[] {
  let chars = 0;
  const step = middle(lines.flatMap((l, i) => under(lines[i - 1], l) ?? []), 0);
  for (const [i, l] of lines.entries()) {
    const gap = under(lines[i - 1], l);
    chars += l.text.length;
    if (i && (chars > LONGEST || (last && gap !== null && gap > Math.max(l.h * 2.2, step * 1.7)))) return lines.slice(0, i);
  }
  return lines;
}

const TERMINAL = /[.)\]\d/”"]$/;
/** Opens the way an entry does: a family name with initials or a first name after it, initials with one after them, or a dash for the same names again. */
const OPENS = /^(?:["“]?\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?,?\s+(?:\p{Lu}\.?[-\s,.]|\p{Lu}[\p{L}'’-]+)|\p{Lu}\.[\s-]?(?:\p{Lu}\.[\s-]?)*\p{Lu}[\p{L}'’-]+|[—–-]{2,}|(?:van|von|de|der|den|di|le|la)\s+\p{Lu})/u;

/** A list by author and year. */
function unnumbered(body: readonly RefLine[]): Cut | null {
  if (body.length < 2) return null;
  const groups = new Map<string, RefLine[]>();
  for (const l of body) { const k = groupOf(l), g = groups.get(k); if (g) g.push(l); else groups.set(k, [l]); }
  const margin = new Map([...groups].map(([k, g]) => [k, Math.min(...g.map((l) => l.x0))]));
  const off = (l: RefLine) => l.x0 - (margin.get(groupOf(l)) ?? l.x0);
  const inset = body.map(off).filter((d) => d > 4 && d < 90), step = middle(inset, 0), firstIn = off(body[0]) > 4;
  let opens: (l: RefLine, i: number) => boolean;
  if (inset.length >= body.length * 0.15 && step) {
    // A column that holds only the rest of an entry starts at the inset: its margin is where the other columns' is.
    const both = [...groups].filter(([, g]) => g.some((l) => off(l) > 4));
    for (const [k, g] of groups) {
      const m = margin.get(k) ?? 0;
      if (g.some((l) => off(l) > 4) || !both.some(([o]) => o.split(":")[1] === k.split(":")[1] && Math.abs(m - step - (margin.get(o) ?? 0)) < 3)) continue;
      margin.set(k, m - step);
    }
    opens = firstIn ? (l) => off(l) > 4 : (l) => off(l) <= 4;
  } else {
    const drops = body.flatMap((l, i) => under(body[i - 1], l) ?? []), line = middle(drops, 0), tight = [...drops].sort((a, b) => a - b)[Math.floor(drops.length * 0.1)] ?? line;
    const wide = drops.filter((d) => d > tight * 1.22).length, spaced = wide >= 2 && wide < drops.length;
    let dated = false;
    opens = (l, i) => {
      const before = body[i - 1], gap = under(before, l);
      const yes = !before || (gap !== null && spaced ? gap > tight * 1.22 : dated && TERMINAL.test(before.text) && OPENS.test(l.text));
      dated = datable(l.text) || (!yes && dated);
      return yes;
    };
  }
  const out: Group[] = [];
  body.forEach((l, i) => { if (opens(l, i) || !out.length) out.push({ lines: [l] }); else out[out.length - 1].lines.push(l); });
  return { labels: "none", groups: out.map((g, i) => ({ lines: closed(g.lines, i === out.length - 1) })) };
}

// ---------------------------------------------------------------- lines into one text

const ADDRESS_END = /(?:https?:\/\/|www\.|doi\.org\/|\b10\.\d{4,9}\/|arxiv\.org\/)\S*$/i;
const SENTENCE = /^(?:accessed|retrieved|last|and|in|pp?|vol|url|doi|isbn|issn|visited|available|arxiv|online|cited|on|from)\b/i;
/** Parts of a word that keep their hyphen: "self-attention". */
const PREFIX = /(?:^|[^\p{L}])(?:self|non|pre|post|multi|co|semi|cross|well|large|high|low|long|short|end|to|real|state|of|the|art|fine|zero|one|few|two|three|single|open|human|machine|data|time|x|t|k|n)-$/iu;

/** `b` after `a`, as one was set under the other. `full`: `a` ran to the end of its line. */
export function joinRef(a: string, b: string, full: boolean, known = ""): string {
  if (!a || !b) return a || b;
  const next = b.split(/\s/, 1)[0];
  if (ADDRESS_END.test(a)) {
    const cut = /[/_=&?%#~:-]$/.test(a) || /^[/_=&?%#~.-]\S/.test(next) || (/\.$/.test(a) && /^\d[\w().-]*[./-]\w/.test(next));
    const on = full && !/[.,;]$/.test(a) && /^[a-z0-9]/.test(next) && !SENTENCE.test(next) && !/^(?:1[6-9]|20)\d{2}[a-z]?[.,;)]*$/.test(next) && (/[\d/_%=-]/.test(next) || b === next);
    return cut || on ? a + b : `${a} ${b}`;
  }
  if (/arxiv:\s*\d{4}\.$/i.test(a) && /^\d/.test(b)) return a + b;
  if (/\p{L}-$/u.test(a)) {
    if (!/^\p{Ll}/u.test(b)) return a + b;
    const left = /[\p{L}-]*$/u.exec(a)?.[0].toLowerCase() ?? "", right = /^\p{L}*/u.exec(b)?.[0].toLowerCase() ?? "";
    const kept = known.includes(left + right) || (!known.includes(left.slice(0, -1) + right) && PREFIX.test(a));
    return kept ? a + b : a.slice(0, -1) + b;
  }
  return /\d[-–—]$/.test(a) && /^\d/.test(b) ? a + b : `${a} ${b}`;
}

function textOf(lines: readonly RefLine[], strip: RegExp | undefined, known: string): string {
  const right = Math.max(0, ...lines.map((l) => l.x1));
  let out = "";
  lines.forEach((l, i) => { out = joinRef(out, i || !strip ? l.text : l.text.replace(strip, ""), i > 0 && lines[i - 1].x1 > right - Math.max(24, (right - lines[i - 1].x0) * 0.14), known); });
  return out.replace(/\s+/g, " ").trim();
}
