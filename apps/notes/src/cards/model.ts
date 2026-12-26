// "See your notes as cards" (labs, `labsCards`): what a card shows of a note, how the cards are grouped, and where each one
// stands. Pure: no SDK, no DOM, so the place of every card is known before any of them is drawn and nothing jumps on a scroll.
import { homeWeek } from "@mini/types/region";
import { folded, searchTerms } from "../accents";
import { NOTE_KINDS, TASK_LINE, extractTags, isPictureLine, kindOf, noteOrder, titleSpan, withoutPictures, type NoteKind, type NoteView } from "../core";
import { saidOrWritten } from "../rich/said";
import { INLINE_RE, trimBareLinkTail } from "../inline";
import { embedOf } from "../liveparts/model";
import { boxHead } from "../rich/box";
import { KIND_PLURAL } from "../kinds";
import { isPictureCover, lookOf, type NoteLook } from "../look/model";
import { picturesOf } from "../pictures/model";
import type { DayStop } from "../timeline/model";

// ---------------------------------------------------------------- the words of a card

/** A run of words with the marks it was written with. `on`: it matches the search. */
export interface Piece { text: string; look?: "strong" | "em" | "code" | "del" | "link" | "tag" }
/** One thing of a note as a card draws it. `line` is the task's 0-based line in the note, for ticking it. */
export type Block =
  | { k: "p" | "h" | "quote"; text: Piece[] }
  | { k: "item"; depth: number; mark: string; text: Piece[] }
  | { k: "task"; depth: number; done: boolean; line: number; raw: string; text: Piece[] }
  | { k: "code"; lines: string[] }
  | { k: "table"; rows: Piece[][][]; wide: boolean };

const MARKS = /[`*_~[\]#]|https?:/;
/** The words of a line without their Markdown marks, each run with how it is written. Nothing here is a link to press. */
export function pieces(raw: string): Piece[] {
  const line = withoutPictures(raw).replace(/\s+/g, " ").trim();
  if (!line) return [];
  if (!MARKS.test(line)) return [{ text: line }];
  const out: Piece[] = [];
  const put = (text: string, look?: Piece["look"]) => { if (text) out.push(look ? { text, look } : { text }); };
  let at = 0;
  for (const m of line.matchAll(INLINE_RE)) {
    const i = m.index ?? 0;
    put(line.slice(at, i));
    at = i + m[0].length;
    if (m[1] !== undefined) put((m[2] ?? "").trim(), "code");
    else if (m[3] !== undefined) put((m[4] ?? m[3]).trim(), "link");
    else if (m[5] !== undefined) put(plain(pieces(m[5] || m[6] || "")), "link");
    else if (m[7] !== undefined || m[13] !== undefined) put(plain(pieces(m[7] ?? m[13] ?? "")), "strong");
    else if (m[8] !== undefined) put(plain(pieces(m[8])), "del");
    else if (m[9] !== undefined || m[14] !== undefined) put(plain(pieces(m[9] ?? m[14] ?? "")), "em");
    else if (m[10] !== undefined) {
      const url = trimBareLinkTail(m[10]);
      put(url.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, ""), "link");
      put(m[10].slice(url.length));
    } else if (m[12] !== undefined) { put(m[11] ?? ""); put(`#${m[12]}`, "tag"); }
    else if (m[16] !== undefined) put(saidOrWritten(m[16]));
    // A footnote's mark says nothing without the line it belongs to, which a card has no room for.
  }
  put(line.slice(at));
  return out;
}
export const plain = (text: readonly Piece[]): string => text.map((p) => p.text).join("");

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_=])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}(?:>\s?)+(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ONLY_TAGS = /^\s*(?:#\p{L}[\p{L}\p{M}\p{N}_/-]*[\s,]*)+$/u;
/** Tags at the end of a line file the note and say nothing in it. */
const LAST_TAGS = /(?:\s+#\p{L}[\p{L}\p{M}\p{N}_/-]*)+\s*$/u;
const cells = (row: string): string[] => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, "|"));
const depthOf = (indent: string): number => Math.min(3, Math.floor(indent.replace(/\t/g, "  ").length / 2));

/** The most blocks a card can show; a note is read no further than that. */
const BLOCKS = 14;
/** What a card asks room for, and the most it shows where its row leaves it more. */
export const CODE_LINES = 4;
const CODE_MOST = 9;
export const TABLE_ROWS = 4;
const TABLE_MOST = 9;
/** A table's columns past these are hinted by a fade. */
const TABLE_COLUMNS = 3;
/** A line longer than this is cut: no card shows more of it, and a pasted page may be one line. */
const LINE_MAX = 400;

/** Where the note's words begin after its title: the line, and what is left of a first line too long to be one. */
function afterTitle(text: string): { line: number; rest: string } {
  const at = titleSpan(text);
  if (!at) return { line: 0, rest: "" };
  const next = text.indexOf("\n", at.end), line = text.slice(0, at.start).split("\n").length - 1;
  // A list that starts with its first item keeps it: the title only repeats its words.
  if (TASK_LINE.test(lineAt(text, at.start))) return { line, rest: "" };
  // A label of a picture stands as the title of a note that is only pictures: there is nothing after it to show.
  return { line: next < 0 ? Number.POSITIVE_INFINITY : line + 1, rest: at.end - at.start > 80 ? `…${text.slice(Math.max(text.lastIndexOf(" ", at.start + 79) + 1, at.start + 60), at.end)}` : "" };
}
function lineAt(text: string, pos: number): string {
  const from = text.lastIndexOf("\n", pos - 1) + 1, to = text.indexOf("\n", pos);
  return text.slice(from, to < 0 ? undefined : to).replace(/\r$/, "");
}

const said = (line: string): string => (ONLY_TAGS.test(line) ? "" : line.replace(LAST_TAGS, ""));
/** The first line past the title that holds a word of the search, or -1. */
function matchLine(lines: readonly string[], from: number, looked: readonly string[]): number {
  for (let i = from; i < lines.length; i++) { const l = folded(said(lines[i] ?? "")); if (looked.some((w) => l.includes(w))) return i; }
  return -1;
}
/** `line` from a little before the first word that was looked for, when that stands too far in for a card to reach. */
function nearMatch(line: string, looked: readonly string[]): string {
  if (!looked.length || line.length < 120) return line;
  const low = folded(said(line)), at = Math.min(...looked.map((w) => low.indexOf(w)).filter((i) => i >= 0));
  if (!Number.isFinite(at) || at < 90) return line;
  const from = line.indexOf(" ", at - 40);
  return `…${line.slice(from > 0 && from < at ? from + 1 : at)}`;
}

/**
 * What a card shows of a note under its title. With words of a search it starts where they are, unless they stand near the top
 * anyway. Tags on a line of their own, or after its last words, are left out: they stand in the card's foot.
 */
export function blocksOf(text: string, looked: readonly string[] = []): Block[] {
  const start = afterTitle(text);
  if (start.line === Number.POSITIVE_INFINITY && !start.rest) return [];
  const lines = (text.length > 60_000 && !looked.length ? text.slice(0, 60_000) : text).split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const out: Block[] = [];
  let i = Math.min(start.line, lines.length);
  if (start.rest) out.push({ k: "p", text: pieces(start.rest.slice(0, LINE_MAX)) });
  if (looked.length) {
    const first = matchLine(lines, i, looked);
    if (first > i + 3) { i = first; out.length = 0; }
  }
  for (; i < lines.length && out.length < BLOCKS; i++) {
    const full = lines[i] ?? "";
    if (!full.trim() || RULE.test(full) || isPictureLine(full) || ONLY_TAGS.test(full)) continue;
    const line = nearMatch(full, looked).slice(0, LINE_MAX);
    const fence = full.match(FENCE);
    if (fence?.[1]) {
      const code: string[] = [], mark = fence[1];
      for (i++; i < lines.length; i++) {
        const close = lines[i]?.match(FENCE);
        if (close?.[1] && close[1][0] === mark[0] && close[1].length >= mark.length && !close[2]?.trim()) break;
        if (code.length < CODE_MOST && (code.length || lines[i]?.trim())) code.push((lines[i] ?? "").slice(0, 120));
      }
      while (code.length && !code.at(-1)?.trim()) code.pop();
      if (code.length) out.push({ k: "code", lines: code });
      continue;
    }
    const h = line.match(HEADING);
    if (h) { put(out, { k: "h", text: pieces(h[1] ?? "") }); continue; }
    if (full.includes("|") && lines[i + 1]?.includes("-") && TABLE_RULE.test(lines[i + 1] ?? "") && cells(lines[i + 1] ?? "").length === cells(full).length) {
      const rows = [cells(full)];
      for (i += 2; i < lines.length && lines[i]?.trim() && lines[i]?.includes("|"); i++) if (rows.length < TABLE_MOST) rows.push(cells(lines[i] ?? ""));
      i--;
      out.push({ k: "table", rows: rows.map((r) => r.slice(0, TABLE_COLUMNS).map((c) => pieces(c.slice(0, 80)))), wide: (rows[0]?.length ?? 0) > TABLE_COLUMNS });
      continue;
    }
    const part = embedOf(full);
    if (part) { put(out, { k: "p", text: pieces(part.label ?? part.link.replace("#", " › ")) }); continue; }
    const quote = line.match(QUOTE);
    // The first line of a box is its title, and the rule between two columns says nothing.
    const head = quote && boxHead(quote[1] ?? "");
    if (quote && (RULE.test(quote[1] ?? "") || (head && !head.title))) continue;
    if (head) { put(out, { k: "quote", text: pieces(head.title) }); continue; }
    if (quote) { put(out, { k: "quote", text: pieces((quote[1] ?? "").replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|^#{1,6}\s+/, "")) }); continue; }
    const task = full.match(TASK_LINE);
    if (task) {
      const raw = (task[3] ?? "").slice(1).trim();
      put(out, { k: "task", depth: depthOf(full.match(/^\s*/)?.[0] ?? ""), done: task[2] !== " ", line: i, raw, text: pieces(raw.slice(0, LINE_MAX)) });
      continue;
    }
    const item = line.match(ITEM);
    if (item) { put(out, { k: "item", depth: depthOf(item[1] ?? ""), mark: /\d/.test(item[2] ?? "") ? (item[2] ?? "").replace(")", ".") : "•", text: pieces(item[3] ?? "") }); continue; }
    put(out, { k: "p", text: pieces(line.replace(LAST_TAGS, "")) });
  }
  return out;
}
const put = (out: Block[], block: Extract<Block, { text: Piece[] }>) => { if (block.text.length) out.push(block); };

/** Everything a card and its place need of a note, worked out once for as long as the note stays the same. */
export interface Card { title: string; /** All it says is its title: a short note, drawn large. */ short: boolean; kind: NoteKind; tags: string[]; blocks: Block[]; open: number; picture: string | null; look: NoteLook }

const cache = new WeakMap<NoteView, { looked: string; card: Card }>();
export function cardOf(note: NoteView, query = ""): Card {
  const had = cache.get(note);
  if (had?.looked === query) return had.card;
  const blocks = blocksOf(note.text, query ? searchTerms(query) : []);
  const picture = note.text.includes("![") ? picturesOf(note.text)[0]?.path ?? null : null;
  const card: Card = {
    title: note.title.replace(/^\[[ xX]\]\s+/, "") || "Untitled", short: !blocks.length && !picture, kind: kindOf(note), tags: extractTags(note.text), blocks, picture, look: lookOf(note),
    open: note.text.includes("[ ]") ? note.text.split("\n").filter((l) => TASK_LINE.exec(l)?.[2] === " ").length : 0,
  };
  cache.set(note, { looked: query, card });
  return card;
}

// ---------------------------------------------------------------- the groups

export type GroupBy = "day" | "month" | "tag" | "kind" | "none";
export const GROUPS: readonly GroupBy[] = ["day", "month", "tag", "kind", "none"];
export const GROUP_LABEL: Record<GroupBy, string> = { day: "Day", month: "Month", tag: "Tag", kind: "Kind", none: "No groups" };
export const groupByOf = (v: unknown): GroupBy => GROUPS.find((g) => g === v) ?? "day";

/** How large the cards are. */
export type CardSize = "s" | "m" | "l";
export const SIZES: readonly CardSize[] = ["s", "m", "l"];
export const SIZE_LABEL: Record<CardSize, string> = { s: "Small", m: "Medium", l: "Large" };
export const sizeOf = (v: unknown): CardSize => SIZES.find((s) => s === v) ?? "m";

export interface Group { id: string; label: string; items: NoteView[]; /** The project whose notes these are: its colour. */ color?: string; /** A day of the timeline. */ stop?: DayStop }

const dayStart = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const shift = (day: number, by: number): number => { const d = new Date(day); d.setDate(d.getDate() + by); return d.getTime(); };
/** The first day of the week where the person is, 0 for Sunday; Monday where the engine does not say. */
export const weekStart = (locale?: string): number => homeWeek(locale).first % 7;

/** Which day group a time falls in: Today, Yesterday, This week, then each month by its name (with its year once that is another one). */
export function dayGroups(now: number, firstDay = weekStart()): (ms: number) => { id: string; label: string } {
  const today = dayStart(now), yesterday = shift(today, -1), week = shift(today, -((new Date(today).getDay() - firstDay + 7) % 7));
  const here = new Date(now), said = new Map<string, { id: string; label: string }>();
  return (ms) => {
    if (!(ms < today)) return { id: "today", label: "Today" };
    if (ms >= yesterday) return { id: "yesterday", label: "Yesterday" };
    if (ms >= week) return { id: "week", label: "This week" };
    const d = new Date(ms), id = `${d.getFullYear()}-${d.getMonth()}`, had = said.get(id);
    if (had) return had;
    const month = d.toLocaleDateString(undefined, d.getFullYear() === here.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" });
    // The month that is still going on holds only what is not above already.
    const made = { id, label: d.getFullYear() === here.getFullYear() && d.getMonth() === here.getMonth() ? `Earlier in ${month}` : month };
    said.set(id, made);
    return made;
  };
}

/** Which month a time falls in, by its name, with its year once that is another one. */
export function monthGroups(now: number): (ms: number) => { id: string; label: string } {
  const year = new Date(now).getFullYear(), said = new Map<string, { id: string; label: string }>();
  return (ms) => {
    const d = new Date(ms), id = `${d.getFullYear()}-${d.getMonth()}`, had = said.get(id);
    if (had) return had;
    const made = { id, label: d.toLocaleDateString(undefined, d.getFullYear() === year ? { month: "long" } : { month: "long", year: "numeric" }) };
    said.set(id, made);
    return made;
  };
}

export interface GroupOptions {
  by: GroupBy; now: number; sort: "recent" | "title";
  /** When a note counts as changed: a card that was opened or ticked here keeps its place while the person goes on. */
  rank?: (note: NoteView) => number;
  /** The project in view, and the ids of its notes: they stand first, under its name. */
  first?: { label: string; color?: string; ids: ReadonlySet<string> };
  firstDay?: number;
}

/** `notes` in one order, pinned ones as they came: a team arranges those itself. */
export function sortCards(notes: readonly NoteView[], sort: "recent" | "title", rank: (n: NoteView) => number, ownPins: boolean): NoteView[] {
  const by = noteOrder<{ id: string; pinned: boolean; updatedAt: number; note: NoteView }>(sort, (r) => r.note.title);
  const ranked = (list: NoteView[]) => list.map((note) => ({ id: note.id, pinned: note.pinned, updatedAt: rank(note), note })).sort(by).map((r) => r.note);
  const pinned = notes.filter((n) => n.pinned);
  return [...(ownPins ? pinned : ranked(pinned)), ...ranked(notes.filter((n) => !n.pinned))];
}

/** The groups of the cards, in the order they stand. `notes` are in their order already; a group keeps it. */
export function groupCards(notes: readonly NoteView[], { by, now, rank = (n) => n.updatedAt, first, firstDay }: GroupOptions): Group[] {
  const top: Group[] = [], inside = first ? notes.filter((n) => first.ids.has(n.id)) : [];
  if (first && inside.length) top.push({ id: "project", label: first.label, items: inside, ...(first.color ? { color: first.color } : {}) });
  const others = first ? notes.filter((n) => !first.ids.has(n.id)) : notes;
  const pinned = others.filter((n) => n.pinned), rest = others.filter((n) => !n.pinned);
  if (pinned.length) top.push({ id: "pinned", label: "Pinned", items: pinned });
  const groups = new Map<string, Group & { last: number }>();
  const add = (id: string, label: string, note: NoteView) => {
    const g = groups.get(id) ?? { id, label, items: [], last: 0 };
    g.items.push(note); g.last = Math.max(g.last, rank(note));
    groups.set(id, g);
  };
  let out: (Group & { last: number })[];
  if (by === "none") {
    // Under pinned ones the others need a name too, or they would read as pinned.
    for (const n of rest) add("all", top.length ? "Other notes" : "", n);
    out = [...groups.values()];
  } else if (by === "day" || by === "month") {
    const of = by === "day" ? dayGroups(now, firstDay) : monthGroups(now);
    for (const n of rest) { const g = of(rank(n)); add(g.id, g.label, n); }
    out = [...groups.values()].sort((a, b) => b.last - a.last);
  } else if (by === "kind") {
    for (const n of rest) { const k = kindOf(n); add(k, KIND_PLURAL[k], n); }
    out = [...groups.values()].sort((a, b) => NOTE_KINDS.indexOf(a.id as NoteKind) - NOTE_KINDS.indexOf(b.id as NoteKind));
  } else {
    // A note with two tags stands under both, as it does behind each tag's own filter.
    for (const n of rest) { const tags = cardOf(n).tags; for (const t of tags) add(`#${t}`, `#${t}`, n); if (!tags.length) add("", "No tag", n); }
    out = [...groups.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || b.items.length - a.items.length || a.label.localeCompare(b.label));
  }
  return [...top, ...out.map(({ last: _last, ...g }) => g)];
}

// ---------------------------------------------------------------- the places

/** Sizes in px at the usual text size. cards.css draws with the same ones: change both. */
export const SIZE = {
  /** The least a column is wide, the most columns, and the most a card is wide. */
  column: 216, columns: 5, widest: 380,
  gap: 12, /* style-ok: counted with, not styled with */ group: 20, head: 34,
  padX: 14, padY: 26, title: 19, titleLines: 2, short: 22, shortLines: 5, line: 18, block: 5, code: 4, bodyTop: 5, footRow: 26,
  /** The most lines of a note on a card, and on one with a picture. */
  lines: 9, linesUnder: 4, picture: 104,
  /** How far the words go down for an icon that stands half on the cover. */
  perch: 12,
  /** On the timeline, over a day: the name of its month, and the words for a stretch without notes. */
  month: 42, quiet: 34,
} as const;
/** What a size changes: how wide a column is at least and at most, the most columns, the lines, and how tall a picture and a plain cover are. */
export const BY_SIZE: Record<CardSize, { column: number; columns: number; widest: number; lines: number; linesUnder: number; picture: number; cover: number; clamp: number }> = {
  s: { column: 164, columns: 8, widest: 260, lines: 4, linesUnder: 2, picture: 76, cover: 40, clamp: 1 },
  m: { column: SIZE.column, columns: SIZE.columns, widest: SIZE.widest, lines: SIZE.lines, linesUnder: SIZE.linesUnder, picture: SIZE.picture, cover: 60, clamp: 1 },
  l: { column: 290, columns: 4, widest: 520, lines: 15, linesUnder: 8, picture: 184, cover: 96, clamp: 2 },
};
/** What stands on top of a card, and how tall it is: its cover, else its first picture. */
export function topOf(card: Card, m: { pictures: boolean; covers?: boolean | undefined; size?: CardSize | undefined }): { cover: string; height: number; at?: number | undefined; own: boolean } | null {
  const by = BY_SIZE[m.size ?? "m"], { cover, at } = card.look;
  if (cover && m.covers !== false) return { cover, at, own: true, height: isPictureCover(cover) ? by.picture : by.cover };
  return card.picture && m.pictures ? { cover: card.picture, own: false, height: by.picture } : null;
}

export interface Metrics { width: number; /** The text size the person chose, 1 for the usual. */ scale: number; pictures: boolean; /** Left out, covers are drawn. */ covers?: boolean; /** "m" when left out. */ size?: CardSize; /** The timeline's dates stand beside the cards, and take no line over them. */ beside?: boolean }

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const THIN = /[iljtfrI.,:;'|!()[\] ]/;
/** About how wide words are, in em: near enough to give a card the lines it needs. */
export function emOf(text: string): number {
  let em = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i), code = text.charCodeAt(i);
    em += code < 128 ? (THIN.test(c) ? .31 : code >= 65 && code <= 90 ? .67 : c === "m" || c === "w" ? .8 : .56) : WIDE.test(c) ? 1 : .56;
  }
  return em;
}
const linesFor = (em: number, room: number, most: number): number => Math.min(most, Math.max(1, Math.ceil((em * 1.05) / Math.max(4, room))));

/** The most lines one block takes before it is cut. */
export const CLAMP: Record<Block["k"], number> = { p: 4, h: 1, quote: 3, item: 2, task: 2, code: CODE_LINES, table: TABLE_ROWS };
export function linesOf(b: Block, em: number, more = 1): number {
  if (b.k === "code") return Math.min(CODE_LINES, b.lines.length);
  if (b.k === "table") return Math.min(TABLE_ROWS, b.rows.length);
  if (b.k === "h") return 1;
  const inset = b.k === "item" || b.k === "task" ? 1.5 + b.depth * 1.2 : b.k === "quote" ? 1 : 0;
  return linesFor(emOf(plain(b.text)), em - inset, CLAMP[b.k] * more);
}
/** Whether a little room stands between two blocks: not inside a list, a quote or a paragraph's own lines. */
export const apart = (a: Block | undefined, b: Block): boolean => !!a && a.k !== "h" && (a.k !== b.k ? !((a.k === "item" || a.k === "task") && (b.k === "item" || b.k === "task")) : b.k === "code" || b.k === "table");

/** How tall a card wants to be at this width, within its limits. */
export function heightOf(note: NoteView, m: { inner: number; scale: number; pictures: boolean; covers?: boolean; size?: CardSize }, query = ""): number {
  const card = cardOf(note, query), s = m.scale, em = m.inner / (12 * s), by = BY_SIZE[m.size ?? "m"], over = topOf(card, m);
  // The icon stands half on what is over it, or in front of the title, which then has that much less room.
  const top = (over?.height ?? 0) + (over && card.look.icon ? SIZE.perch * s : 0), beside = !over && card.look.icon ? 24 * s : 0;
  if (card.short) return Math.ceil(top + SIZE.padY + linesFor(emOf(card.title), (m.inner - beside) / (15 * s), SIZE.shortLines) * SIZE.short * s + SIZE.footRow * s);
  const title = linesFor(emOf(card.title) * 1.06, (m.inner - beside) / (13 * s), SIZE.titleLines);
  let lines = 0, gaps = 0;
  const most = over ? by.linesUnder : by.lines;
  for (let i = 0; i < card.blocks.length && lines < most; i++) {
    const b = card.blocks[i];
    if (!b) break;
    lines += linesOf(b, em, by.clamp);
    if (apart(card.blocks[i - 1], b)) gaps += SIZE.block;
    if (b.k === "code") gaps += SIZE.code;
  }
  lines = Math.min(lines, most);
  return Math.ceil(top + SIZE.padY + title * SIZE.title * s + (lines ? SIZE.bodyTop + lines * SIZE.line * s + gaps : 0) + SIZE.footRow * s);
}

export interface Row { section: number; top: number; height: number; keys: string[]; notes: NoteView[]; /** How much taller the row is than each card asked for. */ spare: number[]; /** The place of the first in its group. */ from: number }
export interface Section { id: string; label: string; color?: string; count: number; top: number; height: number; /** Only its name shows. */ closed?: true; stop?: DayStop }
export interface Layout { sections: Section[]; rows: Row[]; columns: number; columnWidth: number; left: number; height: number; at: Map<string, { row: number; col: number }> }

export const columnsFor = (width: number, scale = 1, size: CardSize = "m"): number => Math.max(1, Math.min(BY_SIZE[size].columns, Math.floor((width + SIZE.gap) / (BY_SIZE[size].column * Math.max(1, scale * .9) + SIZE.gap))));
export const keyOf = (group: string, id: string): string => `${group}\n${id}`;
export const idOf = (key: string): string => key.slice(key.lastIndexOf("\n") + 1);

/**
 * Where every card stands: rows from left to right, so the order that is read is the order that is seen. The cards of a row
 * are as tall as the one that needs the most, and what does not fit its limit fades out.
 */
export function layoutCards(groups: readonly Group[], m: Metrics, query = "", closed: ReadonlySet<string> = NONE_CLOSED): Layout {
  const columns = columnsFor(m.width, m.scale, m.size), room = Math.min(m.width, columns * BY_SIZE[m.size ?? "m"].widest * Math.max(1, m.scale) + (columns - 1) * SIZE.gap);
  const columnWidth = Math.floor((room - (columns - 1) * SIZE.gap) / columns), used = columns * columnWidth + (columns - 1) * SIZE.gap;
  const measure = { inner: columnWidth - 2 * SIZE.padX, scale: m.scale, pictures: m.pictures, ...(m.covers === undefined ? {} : { covers: m.covers }), ...(m.size ? { size: m.size } : {}) };
  const out: Layout = { sections: [], rows: [], columns, columnWidth, left: groups[0]?.stop ? 0 : Math.floor((m.width - used) / 2), height: 0, at: new Map() };
  let top = 0;
  for (const g of groups) {
    if (!g.items.length) continue;
    const section = out.sections.length, start = top, shut = !!g.label && closed.has(g.id);
    if (g.stop) top += Math.round(((g.stop.quiet ? SIZE.quiet : 0) + (g.stop.month ? SIZE.month : 0) + (m.beside ? 0 : SIZE.head)) * m.scale);
    else top += g.label ? Math.round(SIZE.head * m.scale) : SIZE.gap;
    for (let i = 0; i < g.items.length && !shut; i += columns) {
      const notes = g.items.slice(i, i + columns), keys = notes.map((n) => keyOf(g.id, n.id));
      const asked = notes.map((n) => heightOf(n, measure, query)), height = Math.max(...asked);
      keys.forEach((key, col) => { out.at.set(key, { row: out.rows.length, col }); });
      out.rows.push({ section, top, height, keys, notes, spare: asked.map((h) => height - h), from: i });
      top += height + SIZE.gap;
    }
    out.sections.push({ id: g.id, label: g.label, count: g.items.length, top: start, height: top - start, ...(g.color ? { color: g.color } : {}), ...(shut ? { closed: true as const } : {}), ...(g.stop ? { stop: g.stop } : {}) });
    top += shut ? SIZE.gap - 4 : SIZE.group - SIZE.gap;
  }
  out.height = Math.max(0, top - (SIZE.group - SIZE.gap));
  return out;
}
const NONE_CLOSED: ReadonlySet<string> = new Set();

/** The first card of the next group with cards that way, or null at the ends. Up goes to the start of this group first. */
export function groupFrom(l: Layout, key: string, dir: 1 | -1): string | null {
  const at = l.at.get(key), row = at && l.rows[at.row];
  if (!at || !row) return null;
  const firstOf = (section: number) => l.rows.find((r) => r.section === section)?.keys[0] ?? null;
  if (dir < 0 && firstOf(row.section) !== key) return firstOf(row.section);
  const next = dir > 0 ? l.rows.find((r) => r.section > row.section) : l.rows.filter((r) => r.section < row.section).at(-1);
  return next ? firstOf(next.section) : null;
}

/** The rows that meet the part of the page from `from` to `to`: first and last, or null when none does. */
export function rowsIn(rows: readonly Row[], from: number, to: number): [number, number] | null {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const mid = (lo + hi) >> 1, r = rows[mid]; if (r && r.top + r.height < from) lo = mid + 1; else hi = mid; }
  let last = lo;
  while (last < rows.length && (rows[last]?.top ?? 0) <= to) last++;
  return last > lo ? [lo, last - 1] : null;
}

export type Move = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "PageUp" | "PageDown";
export const isMove = (key: string): key is Move => /^(?:Arrow(?:Left|Right|Up|Down)|Home|End|Page(?:Up|Down))$/.test(key);
/** The card an arrow key goes to from `key`, or null when there is none that way. Up and Down keep the column where a row has it. */
export function moveFrom(l: Layout, key: string, move: Move, page: number): string | null {
  const at = l.at.get(key), row = at && l.rows[at.row];
  if (!at || !row) return null;
  const inRow = (r: Row | undefined, col: number) => r?.keys[Math.min(col, r.keys.length - 1)] ?? null;
  const near = (dir: 1 | -1) => {
    let r = at.row + dir;
    while (l.rows[r + dir] && Math.abs((l.rows[r]?.top ?? 0) - row.top) < page - (l.rows[r]?.height ?? 0)) r += dir;
    return inRow(l.rows[Math.max(0, Math.min(r, l.rows.length - 1))], at.col);
  };
  switch (move) {
    case "ArrowLeft": return at.col > 0 ? row.keys[at.col - 1] ?? null : l.rows[at.row - 1]?.keys.at(-1) ?? null;
    case "ArrowRight": return row.keys[at.col + 1] ?? l.rows[at.row + 1]?.keys[0] ?? null;
    case "ArrowUp": return inRow(l.rows[at.row - 1], at.col);
    case "ArrowDown": return inRow(l.rows[at.row + 1], at.col);
    case "Home": return l.rows[0]?.keys[0] ?? null;
    case "End": return l.rows.at(-1)?.keys.at(-1) ?? null;
    case "PageUp": return near(-1);
    case "PageDown": return near(1);
  }
}

/** The card Space ticks: the first to-do on it that is still open. */
export const nextTask = (card: Card): Extract<Block, { k: "task" }> | undefined => card.blocks.find((b): b is Extract<Block, { k: "task" }> => b.k === "task" && !b.done && b.raw !== "");
