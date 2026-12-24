// "Move words to another note" (labs): which lines go, how they read where they arrive, and the note without them. No view and
// no host: text in, text out. A note is worked on line by line with its own line ends, so only what has to change does.
//
// What goes is always whole: a list item with what is set in under it, a table or a code block with all its lines, a heading
// with its part. What arrives fits the place: list marks and numbers go on as the list there does, ticks stay, a heading
// inside goes down a level when it would not stand under the heading it is put under.
import { foldName } from "../append";
import { plainLine, scanLines, titleOf } from "../core";
import { depth, itemOf, renumber, type Item } from "../insert/listRules";
import { headingsOf } from "../outline/headings";
import { levelsOf, openFence } from "../parts/model";

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^(\s{0,3})(#{1,6})(?=\s)/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DEEPEST = 6;

const blank = (line: string | undefined): boolean => !line?.trim();
const levelOf = (line: string): number => HEADING.exec(line)?.[2]?.length ?? 0;
const indentOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? "";
/** An item of a list, never one inside a quote. */
const listItem = (line: string | undefined): Item | null => { const it = line === undefined ? null : itemOf(line); return it && !it.indent.includes(">") ? it : null; };
/** What a text's lines are split and joined with; in a mix each line keeps its own `\r`. */
const eolOf = (text: string): string => (text.includes("\r\n") && !/(?:^|[^\r])\n/.test(text) ? "\r\n" : "\n");
/** As a text box has it. */
export const lf = (s: string): string => (s.includes("\r") ? s.replace(/\r\n?/g, "\n") : s);

// ---------------------------------------------------------------- what goes

type Kind = "title" | "heading" | "item" | "table" | "code" | "quote" | "rule" | "words";
interface Block { kind: Kind; from: number; to: number; level: number; indent: number }

/** The blocks of a note, as the preview draws them, one for each item of a list. */
function blocksOf(lines: readonly string[]): Block[] {
  const code = scanLines(lines.join("\n")), out: Block[] = [];
  const isTable = (i: number) => !!lines[i]?.includes("|") && !!lines[i + 1]?.includes("-") && TABLE_RULE.test(lines[i + 1] ?? "") && !code[i + 1]?.code;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "", from = i;
    if (blank(line)) { i++; continue; }
    const put = (kind: Kind, level = 0) => { out.push({ kind, from, to: i, level, indent: depth(indentOf(line)) }); };
    if (code[i]?.code) {
      // Two blocks that touch are two: each ends where its own mark is closed.
      const mark = FENCE.exec(line)?.[1] ?? "```";
      for (i++; i < lines.length; ) {
        const m = FENCE.exec(lines[i++] ?? "");
        if (m?.[1]?.[0] === mark[0] && (m?.[1]?.length ?? 0) >= mark.length && !m?.[2]?.trim()) break;
      }
      put("code");
    } else if (levelOf(line)) { i++; put("heading", levelOf(line)); }
    else if (RULE.test(line)) { i++; put("rule"); }
    else if (QUOTE.test(line)) { while (i < lines.length && QUOTE.test(lines[i] ?? "")) i++; put("quote"); }
    else if (isTable(i)) { i += 2; while (i < lines.length && lines[i]?.includes("|")) i++; put("table"); }
    else if (listItem(line)) {
      // Lines set in under an item that are no items of their own are its words.
      const at = depth(indentOf(line));
      i++;
      while (i < lines.length && !blank(lines[i]) && !code[i]?.code && !listItem(lines[i]) && depth(indentOf(lines[i] ?? "")) > at) i++;
      put("item");
    } else {
      i++;
      // The first line of a note that starts with plain words is its title, also with more words right under it.
      if (!out.length) { put("title"); continue; }
      while (i < lines.length && !blank(lines[i]) && !code[i]?.code && !levelOf(lines[i] ?? "") && !RULE.test(lines[i] ?? "") && !QUOTE.test(lines[i] ?? "") && !listItem(lines[i]) && !isTable(i)) i++;
      put("words");
    }
  }
  return out;
}

export interface Take {
  /** The lines that go, in the note: `from` up to, not including, `to`. */
  from: number; to: number;
  /** Their words, brought out to the edge. */
  lines: readonly string[];
  /** In words: "3 to-dos", "the part “Costs”". */
  what: string;
  /** Nothing with words stays in the note. */
  all: boolean;
}
export type NoTake = "title" | "nothing";

/** The end of the item block at `i` with everything set in under it, as an index in `blocks`. */
function underItem(blocks: readonly Block[], i: number): number {
  const at = blocks[i]?.indent ?? 0;
  let j = i + 1;
  while (j < blocks.length && (blocks[j]?.indent ?? 0) > at && blocks[j]?.kind !== "heading") j++;
  return j;
}
/** The end of the part the heading block at `i` begins. */
function underHeading(blocks: readonly Block[], i: number): number {
  const level = blocks[i]?.level ?? 1;
  let j = i + 1;
  while (j < blocks.length && !(blocks[j]?.kind === "heading" && (blocks[j]?.level ?? 0) <= level)) j++;
  return j;
}

/**
 * The lines to take for a caret (`from` is `to`) or a selection in `text`, which has the text box's line ends. A caret takes
 * the block it is in, a selection its lines; `blocks`: the whole blocks they are in (chosen in Preview, where lines do not show).
 */
export function takeAt(text: string, from: number, to: number, whole = false): Take | NoTake {
  const lines = text.split("\n"), all = blocksOf(lines);
  const lineAt = (pos: number) => { let n = 0; for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) n++; return n; };
  let a = lineAt(from), b = to > from && text[to - 1] === "\n" ? lineAt(to - 1) : lineAt(to);
  if (to > from) {
    while (a < b && blank(lines[a])) a++;
    while (b > a && blank(lines[b])) b--;
  } else if (blank(lines[a]) && a > 0) { a--; b = a; } // On the empty line right after the words just written.
  if (blank(lines[a])) return "nothing";
  const i = all.findIndex((x) => x.from <= a && a < x.to), j = all.findIndex((x) => x.from <= b && b < x.to);
  const first = all[i], last = all[j];
  if (!first || !last) return "nothing";
  const caret = to <= from, own = first.kind === "title" || (i === 0 && first.kind === "heading" && levelsOf(text).alone);
  // The title stays with its note, unless more than the title was chosen.
  if (own && j === i) return "title";
  let start = first.from, end = last.to;
  if (caret || i === j) {
    if (first.kind === "heading") end = all[underHeading(all, i) - 1]?.to ?? end;
    else if (first.kind === "item") end = all[underItem(all, i) - 1]?.to ?? end;
    else if (!caret && !whole && (first.kind === "words" || first.kind === "quote")) { start = a; end = b + 1; }
  } else {
    const byLine = (x: Block) => !whole && (x.kind === "words" || x.kind === "quote");
    if (byLine(first)) start = a;
    if (last.kind === "item") end = all[underItem(all, j) - 1]?.to ?? end;
    else if (byLine(last)) end = b + 1;
  }
  const lead = lines.slice(0, start).every(blank), rest = lines.slice(end).every(blank);
  const out = broughtOut(lines.slice(start, end));
  return { from: start, to: end, lines: out, what: whatOf(out), all: lead && rest };
}

/** Lines without the room they were set in by; one that stands further out than the first sets the edge for those after it. */
function broughtOut(lines: readonly string[]): string[] {
  let edge = indentOf(lines[0] ?? "");
  return lines.map((line) => {
    if (blank(line)) return "";
    const own = indentOf(line);
    if (depth(own) < depth(edge)) edge = own;
    return line.startsWith(edge) ? line.slice(edge.length) : line.trimStart();
  });
}

const allList = (lines: readonly string[]): boolean => !!listItem(lines[0]) && lines.every((l) => blank(l) || !!listItem(l) || /^[ \t]/.test(l));
const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

function whatOf(lines: readonly string[]): string {
  const blocks = blocksOf(["title", "", ...lines]).slice(1), first = blocks[0];
  if (first?.kind === "heading" && underHeading(blocks, 0) === blocks.length) return `the part “${headingsOf(lines.join("\n"))[0]?.title ?? ""}”`;
  if (allList(lines)) {
    const items = lines.flatMap((l) => listItem(l) ?? []);
    return count(items.length, items.every((it) => it.box) ? "to-do" : "list item");
  }
  if (blocks.length === 1 && first) {
    if (first.kind === "table") return "a table";
    if (first.kind === "code") return "a code block";
    if (first.kind === "quote") return "a quote";
    if (lines.length === 1) return "1 line";
  }
  return blocks.every((b) => b.kind === "words") && blocks.length > 1 ? count(blocks.length, "paragraph") : blocks.length === 1 ? "1 paragraph" : count(lines.filter((l) => !blank(l)).length, "line");
}

/** The first words of what goes, for one line of a sheet. */
export function firstWords(lines: readonly string[], most = 90): string {
  let out = "", n = 0;
  // A part is named by its heading already.
  for (const line of levelOf(lines[0] ?? "") && lines.slice(1).some((l) => !blank(l)) ? lines.slice(1) : lines) {
    const said = plainLine(line);
    if (!said || /^[-|:\s]+$/.test(said)) continue;
    if (n && out.length + said.length > most) return `${out}…`;
    out += `${n ? " · " : ""}${said}`; n++;
    if (out.length > most) return `${out.slice(0, most - 1).trimEnd()}…`;
  }
  return out;
}

/** Where the same lines are in a newer text of the note, when they are there once. Null when they are not, or more than once. */
export function takeAgain(was: string, take: Take, now: string): Take | null {
  const want = lf(was).split("\n").slice(take.from, take.to), lines = lf(now).split("\n");
  let at = -1;
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (!want.every((l, k) => lines[i + k] === l)) continue;
    if (at >= 0) return null;
    at = i;
  }
  if (at < 0) return null;
  const to = at + want.length;
  return { ...take, from: at, to, all: lines.slice(0, at).every(blank) && lines.slice(to).every(blank) };
}

// ---------------------------------------------------------------- the note they leave

export interface Left { text: string; /** Where the caret goes: the words that now stand there. */ at: number }

/** `text` without the lines of `take`; `link`: a link to the note of that title stands in their place. */
export function without(text: string, take: Take, link: string | null = null): Left {
  // A lone \r is a line end to a text box only: then the box's own reading is worked on.
  const raw = lf(text).split("\n").length === text.split("\n").length ? text : lf(text);
  const nl = eolOf(raw), lines = raw.split(nl);
  const head = lines.slice(0, take.from), tail = lines.slice(take.to), first = listItem(lines[take.from]);
  const gone = lines.slice(take.from, take.to), siblings = first ? gone.filter((l) => listItem(l)?.indent === first.indent).length : 0;
  let at: number;
  if (link !== null) {
    const mark = first ? `${first.indent}${first.bullet}${first.gap.length > 4 ? " " : first.gap}` : "";
    if (first && first.num !== null) renumber(tail, 0, first, first.num + siblings, first.num + 1);
    head.push(`${mark}[[${link}]]`);
    at = head.length;
    while (at - head.length < tail.length && blank(tail[at - head.length])) at++;
    lines.splice(0, lines.length, ...head, ...tail);
  } else {
    const above: string[] = [], below: string[] = [], ended = blank(tail[tail.length - 1]) && tail.length > 0;
    while (head.length && blank(head[head.length - 1])) above.unshift(head.pop() ?? "");
    while (tail.length && blank(tail[0])) below.push(tail.shift() ?? "");
    if (first && first.num !== null) renumber(tail, 0, first, first.num + siblings, first.num);
    let gap = above.length >= below.length ? above : below;
    if (!head.length) gap = [];
    else if (!tail.length) gap = ended || above.length > 1 ? [""] : [];
    else if (!gap.length && plain(head[head.length - 1]) && plain(tail[0]) && !plain(gone[0])) gap = [""]; // Two paragraphs a list stood between.
    at = head.length + gap.length;
    lines.splice(0, lines.length, ...head, ...gap, ...tail);
  }
  if (at >= lines.length || blank(lines[at])) { at = Math.min(at, lines.length - 1); while (at > 0 && blank(lines[at])) at--; return { text: lines.join(nl), at: lines.slice(0, at + 1).join(nl).length }; }
  const before = lines.slice(0, at).join(nl);
  return { text: lines.join(nl), at: at ? before.length + nl.length : 0 };
}
const plain = (line: string | undefined): boolean => !!line && !blank(line) && !levelOf(line) && !listItem(line) && !QUOTE.test(line) && !RULE.test(line) && !line.includes("|");

// ---------------------------------------------------------------- the note they go to

/** A place in a note: under a heading, after what is there already, or at one end. A heading is known by its words, and its line tells two alike apart. */
export type At = "start" | "end" | { title: string; line: number };
export interface Spot { at: At; label: string; depth: number }

/** Every place in a note, in the order they stand in it. */
export function spotsOf(text: string): Spot[] {
  const { alone } = levelsOf(text), heads = alone ? headingsOf(text).slice(1) : headingsOf(text);
  return [{ at: "start", label: "At the start", depth: 0 }, ...heads.map((h) => ({ at: { title: h.title, line: h.line }, label: h.title, depth: h.depth })), { at: "end", label: "At the end", depth: 0 }];
}

/** The heading `at` means in a text that may have changed: the nearest with its words. */
function nearest<T extends { title: string; line: number }>(heads: readonly T[], at: { title: string; line: number }): number {
  const want = foldName(at.title);
  let best = -1;
  heads.forEach((h, i) => { if (foldName(h.title) === want && (best < 0 || Math.abs(h.line - at.line) < Math.abs((heads[best]?.line ?? 0) - at.line))) best = i; });
  return best;
}
/** Which of `spots` is `at`; the last one, the end, when its heading is gone. */
export function spotIndex(spots: readonly Spot[], at: At): number {
  if (at === "start") return 0;
  if (at === "end") return spots.length - 1;
  const heads = spots.slice(1, -1).map((s) => s.at as { title: string; line: number }), i = nearest(heads, at);
  return i < 0 ? spots.length - 1 : i + 1;
}
export const sameAt = (a: At, b: At): boolean => (typeof a === "string" || typeof b === "string" ? a === b : foldName(a.title) === foldName(b.title));
export const atWords = (at: At): string => (at === "start" ? "at the start" : at === "end" ? "at the end" : `under “${at.title}”`);

/** `lines` with their headings under one of `level`: down only as far as it takes. */
function sunk(lines: readonly string[], level: number): string[] {
  const code = scanLines(lines.join("\n")), levels = lines.map((l, i) => (code[i]?.code ? 0 : levelOf(l))), found = levels.filter(Boolean);
  const by = level && found.length ? level + 1 - Math.min(...found) : 0;
  if (by <= 0) return [...lines];
  return lines.map((l, i) => (levels[i] ? l.replace(HEADING, (_, room: string, marks: string) => room + "#".repeat(Math.min(DEEPEST, marks.length + by))) : l));
}

/** The list that `lines` end with: its last item at the edge, whether each has an empty line before it, and whether all numbers are the same one. */
function listAtEnd(lines: readonly string[]): { last: Item; loose: boolean; same: boolean } | null {
  let edge: Item | null = null, loose = false, same = false, seen = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? "";
    if (blank(line)) {
      if (!edge || blank(lines[i - 1]) || !(listItem(lines[i - 1]) || /^[ \t]/.test(lines[i - 1] ?? ""))) break;
      loose ||= !seen; continue;
    }
    const it = listItem(line);
    if (!it) { if (/^[ \t]/.test(line)) continue; break; }
    if (!edge || depth(it.indent) < depth(edge.indent)) { edge = it; same = loose = seen = false; }
    else if (it.indent === edge.indent && !seen) {
      // The item before it at its level says how the list goes on; one further out may still come.
      same = it.num !== null && it.num === edge.num; seen = true;
      if (!depth(edge.indent)) break;
    }
  }
  // Words set in with no item over them are no list.
  return edge && (listItem(lines[lines.length - 1]) || /^[ \t]/.test(lines[lines.length - 1] ?? "")) ? { last: edge, loose, same } : null;
}

/** The items of `lines` with the marks of the list they join. `next`: the number the first one gets; `step` 0 for a list of ones. */
function fitted(lines: readonly string[], to: Item, next: number, step: number): string[] {
  let n = next;
  return lines.map((line) => {
    if (blank(line)) return line;
    const it = /^[ \t]/.test(line) ? null : listItem(line);
    if (!it) return to.indent + line;
    const mark = to.num === null ? to.bullet : `${n}${to.delim}`;
    n += step;
    // Among to-dos a plain item is one to do; a to-do among plain items keeps its box, and always its tick.
    return `${to.indent}${mark} ${it.box ? `${it.box.trim()} ` : to.box ? "[ ] " : ""}${line.slice(it.words)}`;
  });
}

export interface Placed { text: string; /** The lines that are new in it: `from` up to, not including, `to`. */ from: number; to: number }

/** `text` with `moved` put at `at`. Null when the heading is not there any more. */
export function placeIn(text: string, at: At, moved: readonly string[]): Placed | null {
  const nl = eolOf(text), lines = text.split(nl), { heads, alone } = levelsOf(text);
  let spot = lines.length, level = alone ? heads[0]?.level ?? 0 : 0;
  if (at === "start") spot = lines.findIndex((l) => !blank(l)) + 1;
  else if (at !== "end") {
    const i = nearest(heads, at), h = heads[i];
    if (!h) return null;
    level = h.level; spot = heads[i + 1]?.line ?? lines.length;
  }
  const above = lines.slice(0, spot), below = lines.slice(spot), ended = lines.length > 1 && blank(lines[lines.length - 1]);
  let gap = 0;
  while (above.length && blank(above[above.length - 1])) { above.pop(); gap++; }
  while (below.length && blank(below[0])) { below.shift(); gap++; }
  // A code block nobody closed would take the words in.
  const unclosed = openFence(above.join("\n"));
  if (unclosed) above.push(unclosed);
  let words = sunk(moved, level);
  const list = allList(words), up = list && !unclosed ? listAtEnd(above) : null, down = list && !up ? listItem(below[0]) : null;
  const items = words.filter((l) => !/^[ \t]/.test(l) && listItem(l)).length;
  if (up) words = fitted(words, up.last, (up.last.num ?? 0) + (up.same ? 0 : 1), up.same ? 0 : 1);
  else if (down) words = fitted(words, down, down.num ?? 0, 1);
  const open = below.length ? openFence(words.join("\n")) : null;
  if (open) words.push(open);
  const beside = below.length && list ? listItem(below[0]) : null;
  const last = up?.last ?? down;
  if (beside && last && beside.num !== null && last.num !== null) renumber(below, 0, beside, beside.num, beside.num + items);
  const out = [...above];
  if (out.length && !(up && !up.loose)) out.push("");
  const from = out.length;
  out.push(...words);
  const to = out.length;
  if (below.length) out.push(...Array<string>(beside ? 0 : Math.max(1, gap)).fill(""), ...below);
  else if (ended) out.push("");
  return { text: out.join(nl), from, to };
}

/** What a new note of `moved` holds. `name`: its title as typed; without one, its first line is. */
export function newNote(moved: readonly string[], name = ""): string {
  const first = moved[0] ?? "", typed = name.replace(/\s+/g, " ").trim();
  if (typed) return [`# ${typed}`, "", ...sunk(moved, 1)].join("\n");
  const level = levelOf(first);
  if (level) {
    const code = scanLines(moved.join("\n"));
    return moved.map((l, i) => (code[i]?.code ? l : l.replace(HEADING, (_, room: string, marks: string) => room + "#".repeat(i ? Math.max(2, marks.length + 1 - level) : 1)))).join("\n");
  }
  // A line of words is a title as it stands. A list, a table or code gets one made of its first words, and stays whole.
  return plain(first) ? moved.join("\n") : [`# ${firstWords(moved, 60).split(" · ")[0] || "New note"}`, "", ...sunk(moved, 1)].join("\n");
}
export const newTitle = (moved: readonly string[], name = ""): string => titleOf(newNote(moved, name));

/** The lines of a note around `from`..`to`, for a look at how it reads there: from the heading above, when it is near. */
export function around(placed: Placed, before = 7, after = 7): { text: string; first: number; from: number; to: number; more: { above: boolean; below: boolean } } {
  const lines = lf(placed.text).split("\n");
  let a = Math.max(0, placed.from - before);
  const code = scanLines(lf(placed.text));
  // Never from the middle of a code block, a table or a paragraph.
  while (a > 0 && (code[a]?.code || !blank(lines[a - 1])) && !(levelOf(lines[a] ?? "") && !code[a]?.code) && placed.from - a < before * 6) a--;
  if (code[a]?.code && a) a = placed.from;
  if (a <= 4) a = 0;
  let b = Math.min(lines.length, placed.to + after);
  while (b < lines.length && !blank(lines[b]) && b - placed.to < after * 6) b++;
  return { text: lines.slice(a, b).join("\n"), first: a, from: placed.from - a, to: placed.to - a, more: { above: lines.slice(0, a).some((l) => !blank(l)), below: lines.slice(b).some((l) => !blank(l)) } };
}
