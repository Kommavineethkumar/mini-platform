// A board written up as a note ("Write up as a note", WriteUpDialog.tsx): where shapes stand becomes an outline, and the outline the note's
// Markdown. Pure: App.tsx reads the board, the dialog shows the outline and lets the person leave parts out or put them in another
// order, and Notes keeps the note.
//
// - A frame is a part with a heading, in reading order (readingFlow.ts). A frame inside a frame is a smaller heading.
// - What stands outside every frame comes first, without a heading. A short text box right above other shapes, or above a frame, heads a
//   part of its own, in its place among the frames: columns of stickies under "To do" and "Doing" stay two lists.
// - A sticky or shape is a list item, and its own bullets and ticks stay bullets and ticks. A text box is a paragraph. A link's card is
//   the link. A mind map is one list, a level for each branch. Vote counts that show on the board go behind the words.
// - A passage is a quote with the source line Notes writes itself (boardWords.ts `sourceLine`), so Notes can open it again. Words that
//   came from a note or a chat name it once, at the end.
// - An arrow between two shapes that both have words is a line "A → B". A line without a head says nothing that can be written down.
// - Shapes hidden in Layers are not on the board a person sees, so they are left out. Shapes with no words are counted, not named.
import { sourceLabel, type SourceRef } from "@mini/sdk";
import { isPageCard, ownWords, quoted, sourceLine, type WordsBoard } from "./boardWords";
import { isSourceLine } from "./fromLine";
import { cut, line } from "./handoff";
import { offBoard } from "./layerFlags";
import { mindForest } from "./mindTree";
import { tableMarkdown, tableOf } from "./table";
import { attached, isBox, isConnector, textOf, type ParentId, type ShapeId } from "./model";
import { inReadingOrder } from "./readingFlow";

/** One line of a list. `tick` when it is a box to tick, ticked or not; `url` when its first line is a link. */
export interface WriteRow { text: string; depth: number; tick?: boolean; url?: string }
export type WriteBlock =
  | { kind: "heading"; text: string; depth: number }
  | { kind: "text"; text: string; from?: SourceRef[] }
  | { kind: "quote"; texts: string[]; from: SourceRef[] }
  | { kind: "list"; rows: WriteRow[]; from?: SourceRef[] };
/** An arrow, and the part its other end is in when that is not this one: without that part it is left out too. */
export interface WriteArrow { text: string; other: string | null }
export interface WritePart {
  id: string;
  /** The heading; null for what stands outside every frame. */
  title: string | null;
  blocks: WriteBlock[];
  arrows: WriteArrow[];
  /** How many shapes' words are in it. */
  count: number;
}
export interface WriteUp {
  title: string;
  parts: WritePart[];
  /** Notes and chats the words came from. */
  origins: SourceRef[];
  /** Shapes left out because nothing is written on them. */
  wordless: number;
}

/** The most a note takes from a board; past it whole blocks are left out and counted. */
export const WRITE_UP_MAX = 90_000;
/** The heading of what stands outside the frames, when it does not come first. */
export const LOOSE_TITLE = "Outside the frames";
const TITLE_MAX = 120, HEAD_MAX = 60, NAME_MAX = 80, ARROWS_MAX = 200;

const TICK = /^(?:[-*+•]\s+)?(?:\[([ xX])\]|([☐☑✅✔✓])\uFE0F?)\s+(.*)$/u;
const BULLET = /^[-*+•]\s+(.*)$/;
const VOTES = /\n\s*(\d+) votes?\s*$/;
const DONE = /[xX☑✅✔✓]/u;

/** The lines of a sticky as list items: a plain one is one item however many lines it has; bullets and ticks on it stay items. */
export function rowsOf(words: string): WriteRow[] {
  const rows: WriteRow[] = [];
  let under = 0;
  for (const raw of words.split("\n")) {
    const l = raw.trim(), tick = TICK.exec(l), text = tick?.[3] ?? BULLET.exec(l)?.[1];
    if (!l) continue;
    if (text !== undefined) rows.push({ text, depth: rows.length ? under : 0, ...(tick ? { tick: DONE.test(tick[1] ?? tick[2] ?? "") } : {}) });
    else {
      const last = rows.at(-1);
      if (last) last.text += `\n${l}`; else { rows.push({ text: l, depth: 0 }); under = 1; }
    }
  }
  return rows;
}

/** The passage in what a sticky with a quote says (the SDK's `boardQuote` puts it in quotation marks), and the person's own words around it. */
export function passageOf(words: string): { before: string; quote: string; after: string } {
  const paras = words.split(/\n{2,}/), from = paras.findIndex((p) => p.startsWith("“")), to = paras.reduce((last, p, i) => (p.endsWith("”") ? i : last), -1);
  if (from < 0 || to < from) return { before: "", quote: words, after: "" };
  return { before: paras.slice(0, from).join("\n\n"), quote: paras.slice(from, to + 1).join("\n\n").slice(1, -1).trim(), after: paras.slice(to + 1).join("\n\n") };
}

const sameSource = (a: readonly SourceRef[] | undefined, b: readonly SourceRef[] | undefined): boolean =>
  (a ?? []).map(sourceLine).join("\n") === (b ?? []).map(sourceLine).join("\n");

/** A part's blocks as they are added: list items one after another are one list, and quotes from one place share its source line. */
function add(blocks: WriteBlock[], b: WriteBlock): void {
  const last = blocks.at(-1);
  if (b.kind === "list" && last?.kind === "list" && sameSource(last.from, b.from)) last.rows.push(...b.rows);
  else if (b.kind === "quote" && last?.kind === "quote" && sameSource(last.from, b.from)) last.texts.push(...b.texts);
  else blocks.push(b);
}

export interface WriteUpOptions {
  /** The board's name, when the whole board is written up. */
  title?: string;
  /** That name is the person's own, so it stands before a heading on the board. */
  named?: boolean;
  /** Votes that show on the board now, by shape. */
  votes?: ReadonlyMap<ShapeId, number>;
}

/** What is written on `ids` (with what frames hold) as an outline, or null when nothing is. */
export function writeUp(b: WordsBoard, ids: readonly ShapeId[], o: WriteUpOptions = {}): WriteUp | null {
  const { doc, tree } = b, off = offBoard(doc, tree), keep = new Set<ShapeId>();
  const take = (id: ShapeId) => { if (keep.has(id) || off.has(id) || !doc.has(id)) return; keep.add(id); for (const c of tree.children.get(id) ?? []) take(c); };
  for (const id of ids) take(id);
  const order = (list: readonly ShapeId[]) => inReadingOrder(list.filter((id) => keep.has(id) && isBox(doc.get(id))), b.bounds);
  const text = (id: ShapeId): string => { const s = doc.get(id); return isBox(s) && !isSourceLine(s) ? (s.text ?? "").replace(/\r\n?/g, "\n").trim() : ""; };
  const isFrame = (id: ShapeId) => doc.get(id)?.kind === "frame";
  const frameTitle = (id: ShapeId) => cut(line(text(id)), TITLE_MAX) || b.frameName(id);
  const kidsOf = (id: ShapeId) => order(tree.children.get(id) ?? []);
  let roots = order([...keep].filter((id) => { const p: ParentId = tree.parents.get(id) ?? "root"; return p === "root" || !keep.has(p); }));
  // One frame alone names the note, and what it holds is the note.
  const only = roots.length === 1 && roots[0] && isFrame(roots[0]) ? roots[0] : null;
  if (only) roots = kidsOf(only);

  const words = new Map<ShapeId, { own: string; votes: number }>();
  const wordsOf = (id: ShapeId) => {
    const had = words.get(id);
    if (had) return had;
    const said = text(id), cast = VOTES.exec(said), bare = cast && said.slice(0, cast.index).trim() ? said.slice(0, cast.index).trim() : said;
    const got = { own: ownWords(bare, b.sourceOf(id)), votes: o.votes?.get(id) ?? (cast && bare !== said ? Number(cast[1]) : 0) };
    words.set(id, got);
    return got;
  };
  const voted = (s: string, n: number) => {
    if (!n) return s;
    const [first = "", ...rest] = s.split("\n");
    return [`${first} (${n} ${n === 1 ? "vote" : "votes"})`, ...rest].join("\n");
  };

  const forest = mindForest(doc), drawn = new Set<ShapeId>(), origins = new Map<string, SourceRef>();
  const partOf = new Map<ShapeId, string>(), at = new Map<ShapeId, number>();
  let wordless = 0;
  /** A place a person can open from the note goes under the words; a note or chat they came from is named once, at the end. */
  const under = (s: SourceRef | null): SourceRef[] => {
    if (!s) return [];
    if (s.kind === "page" || s.kind === "document" || s.quote) return [s];
    origins.set(sourceLine(s), s);
    return [];
  };
  const seen = (id: ShapeId, part: WritePart) => { drawn.add(id); partOf.set(id, part.id); at.set(id, at.size); };

  const map = (root: ShapeId, part: WritePart) => {
    const rows: WriteRow[] = [], from = new Map<string, SourceRef>(), stack: [ShapeId, number][] = [[root, 0]];
    for (let top = stack.pop(); top; top = stack.pop()) {
      const [id, depth] = top, node = forest.nodes.get(id), kept = keep.has(id) && !drawn.has(id), { own, votes } = wordsOf(id);
      if (kept) {
        seen(id, part);
        if (own) { rows.push({ text: voted(line(own), votes), depth }); part.count++; for (const s of under(b.sourceOf(id))) from.set(sourceLine(s), s); } else wordless++;
      }
      for (const c of [...(node?.children ?? [])].reverse()) stack.push([c, kept && own ? depth + 1 : depth]);
    }
    if (rows.length) part.blocks.push({ kind: "list", rows, ...(from.size ? { from: [...from.values()] } : {}) });
  };
  const shape = (id: ShapeId, part: WritePart) => {
    const s = doc.get(id);
    if (drawn.has(id) || !isBox(s)) return;
    const node = forest.nodes.get(id);
    if (node && node.children.length + (node.parent ? 1 : 0) > 0) {
      let root = id;
      for (let up = node.parent; up && keep.has(up) && !drawn.has(up); up = forest.nodes.get(up)?.parent ?? null) root = up;
      map(root, part);
      return;
    }
    seen(id, part);
    if (isSourceLine(s) || s.kind === "drawing") return;
    const cells = tableOf(s);
    if (cells) {
      // A table goes in as one, its name over it.
      if (line(text(id))) part.blocks.push({ kind: "text", text: `**${line(text(id))}**` });
      part.blocks.push({ kind: "text", text: tableMarkdown(cells) });
      part.count++;
      return;
    }
    const source = b.sourceOf(id), { own, votes } = wordsOf(id);
    if (!own && !source) { wordless++; return; }
    part.count++;
    if (isPageCard(text(id), source)) {
      add(part.blocks, { kind: "list", rows: [{ text: voted(line(source.title ?? "") || sourceLabel(source), votes) + (own ? `\n${own}` : ""), depth: 0, url: source.url }] });
      return;
    }
    const from = under(source), kept = from.length ? { from } : {};
    if (source?.quote && own) {
      const { before, quote, after } = passageOf(own);
      if (before) add(part.blocks, { kind: "text", text: before });
      add(part.blocks, { kind: "quote", texts: [voted(quote, votes)], from });
      if (after) add(part.blocks, { kind: "text", text: after });
    }
    else if (own && s.kind !== "text") add(part.blocks, { kind: "list", rows: rowsOf(voted(own, votes)), ...kept });
    else if (own || from.length) add(part.blocks, { kind: "text", text: voted(own, votes), ...kept });
  };
  const fill = (list: readonly ShapeId[], part: WritePart, depth: number) => {
    // What a frame holds besides frames comes before the frames in it, so nothing lands under a heading it is not in.
    for (const id of list) if (!isFrame(id)) { shape(id, part); fill(kidsOf(id), part, depth); }
    for (const id of list) if (isFrame(id)) {
      seen(id, part);
      const head: WriteBlock = { kind: "heading", text: frameTitle(id), depth }, before = part.blocks.length;
      part.blocks.push(head);
      fill(kidsOf(id), part, depth + 1);
      if (part.blocks.length === before + 1 && !text(id)) part.blocks.pop();
    }
  };

  /** A short text box right above what follows it heads that. */
  const heads = (id: ShapeId, next: ShapeId | undefined): boolean => {
    const s = doc.get(id), said = text(id), a = b.bounds(id), c = next && b.bounds(next);
    return !!s && s.kind === "text" && !!said && said.length <= HEAD_MAX && !/\n|[.;,?…]$/.test(said) && !b.sourceOf(id) && !BULLET.test(said) && !TICK.test(said)
      && !!a && !!c && a.y + a.h <= c.y + 8 && a.x < c.x + c.w && c.x < a.x + a.w;
  };
  // The line under an arrival's title only says where it came from: what the title heads is after it.
  const said = roots.filter((id) => !isSourceLine(doc.get(id)));
  const loose: WritePart = { id: "loose", title: null, blocks: [], arrows: [], count: 0 }, parts: WritePart[] = [];
  let title = o.named ? line(o.title ?? "") : only ? frameTitle(only) : "", now = loose;
  for (const [i, id] of said.entries()) {
    if (isFrame(id)) {
      const part: WritePart = { id, title: frameTitle(id), blocks: [], arrows: [], count: 0 };
      seen(id, part);
      fill(kidsOf(id), part, 3);
      // A frame with no name and nothing written in it is not a heading over nothing.
      if (part.blocks.length || text(id)) parts.push(part);
      now = loose;
      continue;
    }
    const first = i === 0 && doc.get(id)?.kind === "text" && !b.sourceOf(id) && !!text(id), head = heads(id, said[i + 1]);
    if (first && (!title || line(text(id)) === title) && (head || !o.title) && text(id).split("\n", 1)[0]) {
      const [name = "", ...rest] = text(id).split("\n");
      title = line(name);
      seen(id, loose);
      const more = rest.join("\n").trim();
      if (more) { loose.blocks.push({ kind: "text", text: more }); loose.count++; }
      continue;
    }
    if (head) {
      now = { id, title: line(text(id)), blocks: [], arrows: [], count: 0 };
      seen(id, now);
      parts.push(now);
      continue;
    }
    shape(id, now);
    fill(kidsOf(id), now, 3);
  }
  if (loose.blocks.length) parts.unshift(loose);
  title = cut(title || line(o.title ?? "") || "Ideas from the board", TITLE_MAX);
  if (!parts.length && title === "Ideas from the board") return null;

  // Arrows last, once every shape has its part. A line counts between two kept shapes even when it was not selected itself.
  const branches = new Set([...forest.nodes.values()].flatMap((n) => (n.line ? [n.line] : [])));
  const name = (id: ShapeId): string => cut(isFrame(id) ? line(text(id)) : line(wordsOf(id).own.split("\n")[0] ?? "") || line(b.sourceOf(id)?.title ?? ""), NAME_MAX);
  const arrows: { from: ShapeId; to: ShapeId; text: string }[] = [], written = new Set<string>();
  for (const [id, s] of doc) {
    if (!isConnector(s) || off.has(id) || branches.has(id) || !attached(s.from) || !attached(s.to)) continue;
    const [from, to] = s.toHead !== "none" ? [s.from.shape, s.to.shape] : [s.to.shape, s.from.shape];
    if ((s.toHead === "none" && s.fromHead === "none") || !partOf.has(from) || !partOf.has(to)) continue;
    const a = name(from), z = name(to), label = cut(line(textOf(s) ?? ""), NAME_MAX);
    if (!a || !z) continue;
    const words = `${a} ${s.toHead !== "none" && s.fromHead !== "none" ? "↔" : "→"} ${z}${label ? `: ${label}` : ""}`;
    if (written.has(words)) continue;
    written.add(words);
    arrows.push({ from, to, text: words });
  }
  arrows.sort((x, y) => (at.get(x.from) ?? 0) - (at.get(y.from) ?? 0) || (at.get(x.to) ?? 0) - (at.get(y.to) ?? 0));
  for (const a of arrows.slice(0, ARROWS_MAX)) {
    const mine = partOf.get(a.from), other = partOf.get(a.to), part = parts.find((p) => p.id === mine);
    part?.arrows.push({ text: a.text, other: other === mine ? null : other ?? null });
  }
  return { title, parts, origins: [...origins.values()], wordless };
}

/** The outline as the person left it: the parts they kept, in their order, with the arrows both of whose ends are still there. */
export function chosen(w: WriteUp, order: readonly string[]): WritePart[] {
  const kept = new Set(order);
  return order.flatMap((id) => {
    const p = w.parts.find((x) => x.id === id);
    if (!p) return [];
    const arrows = p.arrows.filter((a) => a.other === null || kept.has(a.other));
    return [{ ...p, blocks: arrows.length ? [...p.blocks, { kind: "list" as const, rows: arrows.map((a) => ({ text: a.text, depth: 0 })) }] : p.blocks }];
  });
}

/**
 * The heading a part has where it stands under the note's title: what is outside the frames needs one only when something comes before
 * it, and a first frame called what the note is called says it once.
 */
export const partHeading = (p: WritePart, i: number, title: string): string | null => (i ? p.title ?? LOOSE_TITLE : p.title === title ? null : p.title);

const label = (s: string): string => line(s).replace(/\[/g, "(").replace(/\]/g, ")");
const row = (r: WriteRow): string => {
  const [first = "", ...rest] = r.text.split("\n"), pad = "  ".repeat(r.depth);
  const said = r.url ? `[${label(first)}](${r.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : first;
  return [`${pad}- ${r.tick === undefined ? "" : r.tick ? "[x] " : "[ ] "}${said}`, ...rest.map((l) => `${pad}  ${l}`)].join("\n");
};
/** One block as Notes reads it, its source line under it. */
export function blockText(b: WriteBlock): string {
  if (b.kind === "heading") return `${"#".repeat(Math.min(6, b.depth))} ${b.text}`;
  const body = b.kind === "text" ? b.text : b.kind === "quote" ? b.texts.map(quoted).join("\n\n") : b.rows.map(row).join("\n");
  return [body, ...(b.from ?? []).map(sourceLine)].filter(Boolean).join("\n\n");
}

/** The part of a list or of several quotes that is at most `room` long, and how many of its items that leaves out. */
function fitting(b: WriteBlock, room: number): { text: string; left: number } {
  const whole = blockText(b), n = b.kind === "list" ? b.rows.length : b.kind === "quote" ? b.texts.length : 1;
  if (whole.length <= room) return { text: whole, left: 0 };
  // Halved until it fits: a list of thousands is written out a dozen times at most.
  let least = 0, most = n;
  const first = (k: number) => blockText(b.kind === "list" ? { ...b, rows: b.rows.slice(0, k) } : b.kind === "quote" ? { ...b, texts: b.texts.slice(0, k) } : b);
  while (n > 1 && most - least > 1) { const k = (least + most) >> 1; if (first(k).length <= room) least = k; else most = k; }
  return { text: least ? first(least) : "", left: n - least };
}

/** The note's text under its title, and how many items did not fit. Past the first that does not, nothing more is taken.
 * `level` is how deep a part's heading is. */
export function writeUpText(title: string, parts: readonly WritePart[], origins: readonly SourceRef[] = [], max = WRITE_UP_MAX, level = 2): { text: string; left: number } {
  const out: string[] = [];
  let size = 0, left = 0;
  for (const [i, p] of parts.entries()) {
    const head = partHeading(p, i, title), blocks: WriteBlock[] = head ? [{ kind: "heading", text: head, depth: 2 }, ...p.blocks] : p.blocks;
    for (const block of blocks) {
      const b = block.kind === "heading" ? { ...block, depth: block.depth + level - 2 } : block;
      const fit = fitting(b, left ? 0 : max - size - 2);
      if (fit.text) { out.push(fit.text); size += fit.text.length + 2; }
      if (b.kind !== "heading") left += fit.left;
    }
  }
  if (left) out.push(`${left} more ${left === 1 ? "note" : "notes"} on the board did not fit here.`);
  out.push(...origins.map(sourceLine));
  return { text: out.join("\n\n"), left };
}
