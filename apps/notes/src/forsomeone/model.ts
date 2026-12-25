// "A page for someone": one page made from a note and the notes around it, without what is only for the person who wrote them.
// Pure: which notes are offered, their parts, and the page's text. The notes themselves are only read.
import { TAG_BODY, TASK_LINE, WIKI_LINK, backlinksFor, extractTags, extractWikiLinks, findNoteByTitle, hasTag, isTrashed, scanLines, tagCounts, titleOf, uncovered, type Note } from "../core";
import { withoutFilePlaces } from "../files/model";
import { plainTitle } from "../outline/headings";
import { splitTitle, underHeading } from "../picknotes/join";

/** Why a note is offered: it is the open one, the open one links to it, it links to the open one, or it shares its rarest tag. */
export type Why = "open" | "linked" | "back" | "tag";
export interface Piece { id: string; title: string; text: string; why: Why }
export interface Offer {
  pieces: Piece[];
  /** The tag the last pieces share with the open note. */
  tag?: string;
  /** Titles the open note links to that no note here has. */
  missing: string[];
}

const LINKED_MOST = 12, BACK_MOST = 5, TAG_MOST = 6;
/** A tag on more notes than this says little about what belongs to one of them. */
const TAG_WIDEST = 12;

export function offerFor(open: { id: string; text: string }, notes: readonly Note[]): Offer {
  const all = notes.filter((n) => !isTrashed(n) && n.text.trim());
  const pieces: Piece[] = [{ id: open.id, title: titleOf(open.text), text: open.text, why: "open" }], missing: string[] = [];
  const add = (n: Note, why: Why) => { if (!pieces.some((p) => p.id === n.id)) pieces.push({ id: n.id, title: titleOf(n.text), text: n.text, why }); };
  const own = titleOf(open.text).trim().toLowerCase();
  for (const title of extractWikiLinks(open.text).slice(0, LINKED_MOST)) {
    if (title.toLowerCase() === own) continue;
    const note = findNoteByTitle(all, title);
    if (note) add(note, "linked"); else missing.push(title);
  }
  for (const n of backlinksFor(open, all).slice(0, BACK_MOST)) add(n, "back");
  const others = all.filter((n) => n.id !== open.id), mine = extractTags(open.text);
  const near = mine.length ? tagCounts(others).filter((t) => mine.includes(t.tag) && t.count <= TAG_WIDEST) : [];
  const tag = near[near.length - 1]?.tag;
  if (tag) for (const n of others.filter((o) => hasTag(o, tag) && !pieces.some((p) => p.id === o.id)).slice(0, TAG_MOST)) add(n, "tag");
  return { pieces, missing, ...(tag && pieces.some((p) => p.why === "tag") ? { tag } : {}) };
}

export interface Part { key: string; title: string; text: string }

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

/** A note's words under its title, cut at its highest headings. What stands before the first one has no title. */
export function partsOf(piece: Pick<Piece, "id" | "text">): Part[] {
  const lines = scanLines(splitTitle(piece.text).body);
  const levels = lines.flatMap((l) => (l.code ? [] : HEADING.exec(l.text)?.[1]?.length ?? []));
  const top = Math.min(...levels), parts: { title: string; lines: string[] }[] = [{ title: "", lines: [] }];
  for (const l of lines) {
    const h = l.code ? null : HEADING.exec(l.text);
    if (h?.[1]?.length === top) parts.push({ title: plainTitle(h[2] ?? "") || "Untitled part", lines: [] });
    parts[parts.length - 1]?.lines.push(l.text);
  }
  return parts.map((p, i) => ({ key: `${piece.id}/${i}`, title: p.title, text: p.lines.join("\n") })).filter((p) => p.title || p.text.trim());
}

export interface Choice {
  /** The notes on the page. */
  notes: ReadonlySet<string>;
  /** Parts left out, by their keys. */
  partsOff: ReadonlySet<string>;
  ticked: boolean; open: boolean;
}

export const firstChoice = (offer: Offer): Choice => ({ notes: new Set(offer.pieces.filter((p) => p.why === "open" || p.why === "linked").map((p) => p.id)), partsOff: new Set(), ticked: false, open: true });

const LINK = new RegExp(`(\`+)[\\s\\S]*?\\1|${WIKI_LINK}`, "g");
const TAG = new RegExp(`(^|[^\\w&/#])#(${TAG_BODY})`, "gu");
const PUNCTUATION = /[\s,;.·|–-]/g;
const indent = (l: string): number => l.length - l.trimStart().length;

/** A line as somebody without the notes reads it: links as their words, tags without the mark. null: nothing in it is for them. */
function lineFor(line: string, onPage: ReadonlySet<string>): string | null {
  // The mark goes only where a tag really is, not in code or in an address.
  const covered = uncovered(line), at: number[] = [];
  for (const m of covered.matchAll(TAG)) at.push((m.index ?? 0) + (m[1]?.length ?? 0));
  if (at.length && !covered.replace(TAG, "$1").replace(PUNCTUATION, "")) return null;
  let words = line;
  for (const i of at.reverse()) words = words.slice(0, i) + words.slice(i + 1);
  let links = 0, here = 0;
  const said = words.replace(LINK, (all: string, code: string | undefined, title = "", shown?: string) => {
    if (code) return all;
    links++;
    if (onPage.has(title.trim().toLowerCase())) here++;
    return (shown ?? title).trim();
  });
  // A line that only leads to notes that are on the page already.
  if (links && links === here && !words.replace(LINK, "").replace(PUNCTUATION, "")) return null;
  return said;
}

/** A part's text without what is left out. "" when nothing of it stays but its heading. */
function partFor(text: string, choice: Choice, onPage: ReadonlySet<string>): string {
  const out: string[] = [];
  let under = -1; // how far in the to-do stands whose own lines go with it
  for (const { text: line, code } of scanLines(text)) {
    const task = code ? null : TASK_LINE.exec(line);
    if (under >= 0 && line.trim() && indent(line) > under) continue;
    if (line.trim()) under = -1;
    if (task && !(task[2] === " " ? choice.open : choice.ticked)) { under = indent(line); continue; }
    const said = code ? line : lineFor(line, onPage);
    if (said === null || (!code && !said.trim() && !out[out.length - 1]?.trim())) continue;
    out.push(said);
  }
  const made = out.join("\n").trim();
  return out.some((l) => l.trim() && !HEADING.test(l)) ? made : "";
}

/** The page: the open note's title, its words, then each other note under its own title. "" when nothing is left. */
export function pageFor(offer: Offer, choice: Choice): string {
  const on = offer.pieces.filter((p) => choice.notes.has(p.id)), onPage = new Set(on.map((p) => p.title.trim().toLowerCase()));
  const written = on.map((p) => ({ title: p.title, body: partsOf(p).filter((part) => !choice.partsOff.has(part.key)).map((part) => partFor(part.text, choice, onPage)).filter(Boolean).join("\n\n") })).filter((p) => p.body);
  const [first, ...rest] = written;
  if (!first) return "";
  // One title stands over it all, also when the open note itself is left out.
  const title = plainTitle(offer.pieces[0]?.title ?? "") || first.title, lead = on[0]?.why === "open" && first.title === offer.pieces[0]?.title;
  const under = (p: { title: string; body: string }) => `## ${plainTitle(p.title)}\n\n${underHeading(p.body)}`;
  return withoutFilePlaces([`# ${title}`, lead ? first.body : under(first), ...rest.map(under)].join("\n\n"));
}
