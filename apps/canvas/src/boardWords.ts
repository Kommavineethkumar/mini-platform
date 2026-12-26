// A board's words leave with their sources: the selected shapes, a frame or the whole board as one Markdown text, for "Ask the Agent
// about this" (its panel opens with it attached, and nothing is asked until the person writes a question) and "Send to…". A note is
// written up from its own outline (writeUp.ts), with the source lines made here.
//
// - A frame is a heading, with what it holds under it; what stands outside every frame comes first. Shapes are read top to bottom, then
//   left to right.
// - A shape with a passage as its source is a quote, any other sticky or shape is a bullet, a text box is a paragraph.
// - A source is one line under its words, exactly as Notes writes one (apps/notes/src/core.ts `provenanceLine`, capture/capture.ts
//   `docCitation`), so Notes and its "Kept about this" read it back:
//     > — Source: [Title](https://…) · via Browser
//     > — Source: Title · papers/a.pdf, page 3 · via Reader
//
// Pure; App.tsx reads the board and opens the other app.
import { codePlace, isCodeSource, sourceKey, sourceLabel, type SourceRef } from "@mini/sdk";
import { cut, line } from "./handoff";
import { linkText, siteOf } from "./linkCards";
import { isBox, type Doc, type ParentId, type Rect, type ShapeId, type Tree } from "./model";
import { tableMarkdown, tableOf } from "./table";
import { inReadingOrder } from "./readingFlow";

/** The board as this reads it. */
export interface WordsBoard {
  doc: Doc;
  tree: Tree;
  bounds(id: ShapeId): Rect | undefined;
  sourceOf(id: ShapeId): SourceRef | null;
  /** A frame's name when it has none of its own ("Frame 2"). */
  frameName(id: ShapeId): string;
}

/** What a sent text (`note`) and the Agent take of one text; past it whole shapes are left out and counted. */
export const WORDS_MAX = { note: 90_000, agent: 30_000 } as const;
const TITLE_MAX = 120;

const file = (path: string): string => path.split(/[\\/]/).pop() || path;
const label = (s: string): string => line(s).replace(/\[/g, "(").replace(/\]/g, ")");

/** The line under a quote that says where it came from, in the words Notes writes. */
export function sourceLine(s: SourceRef): string {
  const by = (parts: string[]) => `> — Source: ${parts.filter(Boolean).join(" · ")}`;
  switch (s.kind) {
    case "page": return by([`[${label(s.title ?? "") || siteOf(s.url)}](${s.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`, "via Browser"]);
    case "document": return by([s.title && s.title !== s.path ? label(s.title) : "", s.page ? `${s.path}, page ${s.page}` : s.path, "via Reader"]);
    case "file": return by([s.title && s.title !== file(s.path) ? label(s.title) : "", isCodeSource(s) ? codePlace(s) : s.path, s.line ? "via Editor" : "via Files"]);
    case "note": return by([label(s.title ?? "") || "A note", "via Notes"]);
    case "chat": return by([label(s.title ?? "") || "A chat", "via Agent"]);
    case "task": return by([label(s.title ?? "") || "A task", "via Board"]);
    case "event": return by([label(s.title ?? "") || "An event", s.day, "via Schedule"]);
    case "board": return by([label(s.title ?? "") || "A board", "via Canvas"]);
    case "session": return by([label(s.title ?? "") || "A session", "via Creative"]);
    case "app": return by([label(s.title ?? "") || "An app", "via Builder"]);
  }
}

/**
 * A shape's own words, without the last line that says where they came from (a quote's title and site): the source line says it. A
 * link's card is nothing but that, so it has none.
 */
export function ownWords(text: string, source: SourceRef | null): string {
  const words = text.replace(/\r\n?/g, "\n").trim();
  if (!source) return words;
  if (source.kind === "page") {
    const card = linkText(source.url, source.title);
    if (words === card || words === siteOf(source.url)) return "";
    // A page sent here with an excerpt (sentBoard.ts): the excerpt is what it says.
    if (words.startsWith(`${card}\n\n`)) return words.slice(card.length + 2);
  }
  const rows = words.split("\n"), last = rows.at(-1)?.trim() ?? "";
  const named = [sourceLabel(source), source.title, source.kind === "document" || source.kind === "file" ? file(source.path) : ""].some((n) => !!n && line(n) === line(last));
  return rows.length > 1 && named ? rows.slice(0, -1).join("\n").trim() : words;
}

export interface BoardWords {
  title: string;
  markdown: string;
  /** How many shapes' words are in it, and how many did not fit. */
  shapes: number;
  left: number;
  /** The places the words came from, each once, with the words from there. */
  sources: { source: SourceRef; words: string }[];
}

/** A link's card as a line of its own, for words that go without their source lines. */
export const pageLine = (s: Extract<SourceRef, { kind: "page" }>): string => `- [${label(s.title ?? "") || siteOf(s.url)}](${s.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
/** Whether a shape is a page's card: its title and site, with nothing or an excerpt under them. */
export const isPageCard = (text: string, s: SourceRef | null): s is Extract<SourceRef, { kind: "page" }> =>
  s?.kind === "page" && [linkText(s.url, s.title), siteOf(s.url)].some((card) => text === card || text.startsWith(`${card}\n\n`));

export const quoted = (words: string): string => words.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");
const bullet = (words: string): string => `- ${words.split("\n").map((l) => l.trimEnd()).filter(Boolean).join("\n  ")}`;

/**
 * The words of `ids` (with what frames hold), or null when none has any. The name: `title` when the caller has one (the whole board's),
 * else the one selected frame's, else the first line of a text box that comes first, else "Ideas from the board"; what became the
 * name is not said again under it. Shapes next to each other from one place share one source line. `plain` is the words alone, for an
 * app that makes something of each line (Send to…): no source lines, and a link's card is its link.
 */
export function boardWords(b: WordsBoard, ids: readonly ShapeId[], o: { title?: string; max: number; plain?: boolean }): BoardWords | null {
  const keep = new Set<ShapeId>();
  const take = (id: ShapeId) => { if (keep.has(id) || !b.doc.has(id)) return; keep.add(id); for (const c of b.tree.children.get(id) ?? []) take(c); };
  for (const id of ids) take(id);
  const inOrder = (list: readonly ShapeId[]) => inReadingOrder(list, b.bounds);
  const textAt = (id: ShapeId): string => { const s = b.doc.get(id); return isBox(s) ? (s.text ?? "").trim() : ""; };
  const isFrame = (id: ShapeId) => b.doc.get(id)?.kind === "frame";
  const roots = inOrder([...keep].filter((id) => { const p: ParentId = b.tree.parents.get(id) ?? "root"; return p === "root" || !keep.has(p); }));

  const only = ids.length === 1 && ids[0] && isFrame(ids[0]) ? ids[0] : null;
  const first = roots.find((id) => !isFrame(id) && textAt(id) !== "");
  const heading = !o.title && !only && first && b.doc.get(first)?.kind === "text" && !b.sourceOf(first) ? first : null;
  const named = o.title || (only ? line(textAt(only)) || b.frameName(only) : heading ? textAt(heading).split("\n")[0] : "") || "Ideas from the board";

  const blocks: string[] = [];
  const from = new Map<string, { source: SourceRef; words: string }>();
  let size = 0, shapes = 0, left = 0;
  const say = (block: string, tight = false): boolean => {
    if (size + block.length + 2 > o.max) return false;
    size += block.length + 2;
    // Bullets one after another are one list.
    if (tight && blocks.at(-1)?.startsWith("- ") && !blocks.at(-1)?.includes("\n\n> — Source: ")) blocks[blocks.length - 1] += `\n${block}`; else blocks.push(block);
    return true;
  };
  const shape = (id: ShapeId) => {
    const s = b.doc.get(id);
    if (!isBox(s)) return;
    const t = tableOf(s);
    if (t) {
      if (left) { left++; return; }
      if (!say([line(textAt(id)) ? `**${label(textAt(id))}**` : "", tableMarkdown(t)].filter(Boolean).join("\n\n"))) { left++; return; }
      shapes++;
      return;
    }
    const text = id === heading ? textAt(id).split("\n").slice(1).join("\n").trim() : textAt(id), source = b.sourceOf(id);
    if (!text && !source) return;
    const words = ownWords(text, source);
    if (left) { left++; return; }
    const page = o.plain && isPageCard(text, source) ? pageLine(source) : "";
    const body = page ? `${page}${words ? `\n  ${words.replace(/\n+/g, "\n  ")}` : ""}` : !words ? "" : source?.quote ? quoted(words) : s.kind === "text" ? words : bullet(words);
    const key = source ? sourceKey(source) : "", under = source && !o.plain ? sourceLine(source) : "", list = body.startsWith("- "), last = blocks.at(-1);
    if (under && list && !source?.quote && last?.startsWith("- ") && last.endsWith(`\n\n${under}`) && size + body.length + 1 <= o.max) {
      blocks[blocks.length - 1] = `${last.slice(0, -under.length - 2)}\n${body}\n\n${under}`;
      size += body.length + 1;
    } else if (!say([body, under].filter(Boolean).join("\n\n"), !under && list)) { left++; return; }
    shapes++;
    if (!source) return;
    const was = from.get(key), said = source.quote ?? words;
    from.set(key, was ? { source: was.source, words: [was.words, said].filter(Boolean).join("\n\n") } : { source, words: said });
  };
  const walk = (list: readonly ShapeId[], depth: number) => {
    for (const id of list) if (!isFrame(id)) { shape(id); walk(inOrder(b.tree.children.get(id) ?? []), depth); }
    for (const id of list) {
      if (!isFrame(id)) continue;
      const held = inOrder(b.tree.children.get(id) ?? []);
      if (id === only) { walk(held, depth); continue; }
      const before = shapes, size0 = size, count = blocks.length;
      if (left === 0) say(`${"#".repeat(Math.min(6, depth + 2))} ${line(textAt(id)) || b.frameName(id)}`);
      walk(held, depth + 1);
      // A frame with nothing written in it is not a heading over nothing.
      if (shapes === before && !line(textAt(id)) && blocks.length > count) { blocks.length = count; size = size0; }
    }
  };
  walk(roots, 0);
  if (!blocks.length && !heading) return null;
  if (left) blocks.push(`${left} more ${left === 1 ? "note" : "notes"} on the board did not fit here.`);
  return { title: cut(line(named), TITLE_MAX), markdown: blocks.join("\n\n"), shapes, left, sources: [...from.values()] };
}

// ------------------------------------------------------------------ to the Agent

/** The Agent takes six attachments: the outline, and the places it came from. */
const AGENT_SOURCES = 5;
export interface AgentAttachment { kind: "text" | "page" | "file"; title: string; text: string; url?: string; from?: SourceRef }

/**
 * The Agent's panel with the words as one attachment and each place they came from as another, `from` naming it so the Agent can open it
 * again and cite it. No question and no `send`: the person writes what they want to know.
 */
export function agentParams(w: BoardWords): { source: "canvas"; attachments: AgentAttachment[] } {
  const places = w.sources.slice(0, AGENT_SOURCES).map(({ source: s, words }): AgentAttachment => ({
    kind: s.kind === "page" ? "page" : s.kind === "document" || s.kind === "file" ? "file" : "text",
    title: sourceLabel(s), text: cut(words, 4000) || sourceLabel(s), ...(s.kind === "page" ? { url: s.url } : {}), from: s,
  }));
  return { source: "canvas", attachments: [{ kind: "text", title: `Canvas · ${w.title}`, text: w.markdown || w.title }, ...places] };
}
export const AGENT_PANEL = { view: "panel", slot: "sidebar-panel" } as const;
