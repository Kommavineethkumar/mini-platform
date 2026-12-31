// "Add to a note" (`notes.append.v1`): where a piece of text goes in a running note. Pure: bundled into worker.js. The worker
// finds or makes the note and saves it with `notes.update.v1`; this only works out the text the note would hold. Everything
// already in the note stays as written: the only thing that changes is what is put in, and the blank lines around it.
import { MAX_TEXT, closeCode, scanLines, titleSpan } from "./core";
import { plainTitle } from "./outline/headings";

export type AppendAt = "end" | "top";
export interface AppendInput { id?: string; title?: string; text: string; heading?: string; at?: AppendAt; replace?: boolean; once?: boolean; expectedWorkspace?: string }
/** What an append was asked for, checked. Exactly one of `id` and `title` is set (the worker checks the id's own shape). */
export interface AppendAsk { id?: unknown; title?: string; text: string; heading?: string; at: AppendAt; replace?: true; once?: true }

/** A title or a heading longer than this is a paragraph sent to the wrong field. */
export const NAME_MAX = 200;
export const NOTE_FULL = `Adding this would make the note too long. A note holds up to ${String(MAX_TEXT).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} characters, so start a new one.`;

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const LIST_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const TABLE_LINE = /^\s*\|/;

/** Words as two names are compared: case and runs of blank space do not count. */
export const foldName = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/** A note's whole first line without its marks, as `foldName` reads it (`titleOf` cuts a long one). "" for an empty note. */
export function foldedTitle(text: string): string {
  const at = titleSpan(text);
  return at ? foldName(text.slice(at.start, at.end)) : "";
}

/** One line of words for a title or a heading; the `#` marks it would get anyway may be there already. */
function nameOf(v: unknown, what: "title" | "heading"): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw Object.assign(new Error(`"${what}" must be a string`), { code: "invalid_input" });
  if (/[\r\n]/.test(v.trim())) throw Object.assign(new Error(`"${what}" must be one line`), { code: "invalid_input" });
  const name = v.trim().replace(/^#{1,6}(?:\s+|$)/, "").replace(/\s+/g, " ");
  if (!name) throw Object.assign(new Error(`"${what}" must have words in it`), { code: "invalid_input" });
  if (name.length > NAME_MAX) throw Object.assign(new Error(`"${what}" is too long (max ${NAME_MAX} characters)`), { code: "invalid_input" });
  return name;
}

export function appendAsk(input: unknown): AppendAsk {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.text !== "string") throw Object.assign(new Error('"text" must be a string'), { code: "invalid_input" });
  if (!i.text.trim()) throw Object.assign(new Error('"text" is empty, so there is nothing to add'), { code: "invalid_input" });
  if (i.text.length > MAX_TEXT) throw Object.assign(new Error(`"text" is too long (max ${MAX_TEXT} characters)`), { code: "invalid_input" });
  if (i.at !== undefined && i.at !== null && i.at !== "end" && i.at !== "top") throw Object.assign(new Error('"at" must be end or top'), { code: "invalid_input" });
  const title = nameOf(i.title, "title");
  const byId = i.id !== undefined && i.id !== null;
  if (byId === (title !== undefined)) throw Object.assign(new Error('Say which note with "id" or "title", one of them'), { code: "invalid_input" });
  const heading = nameOf(i.heading, "heading");
  if (i.replace !== undefined && i.replace !== null && typeof i.replace !== "boolean") throw Object.assign(new Error('"replace" must be true or false'), { code: "invalid_input" });
  if (i.replace === true && heading === undefined) throw Object.assign(new Error('"replace" needs a "heading": it takes the place of what is under it, never of a whole note'), { code: "invalid_input" });
  if (i.once !== undefined && i.once !== null && typeof i.once !== "boolean") throw Object.assign(new Error('"once" must be true or false'), { code: "invalid_input" });
  if (i.once === true && i.replace === true) throw Object.assign(new Error('"once" adds and "replace" does not, so give one of them'), { code: "invalid_input" });
  return { ...(byId ? { id: i.id } : {}), ...(title !== undefined ? { title } : {}), text: i.text, ...(heading !== undefined ? { heading } : {}), at: i.at === "top" ? "top" : "end", ...(i.replace === true ? { replace: true as const } : {}), ...(i.once === true ? { once: true as const } : {}) };
}

/** `once`: the text without the lines the note has already, so a call that is made again (its answer got lost) adds nothing twice. */
export function notYetIn(markdown: string, text: string): string {
  const there = new Set(markdown.split(/\r\n|\r|\n/).map((l) => l.trimEnd()));
  return text.split(/\r\n|\r|\n/).filter((l) => blank(l) || !there.has(l.trimEnd())).join("\n");
}

const blank = (l: string | undefined): boolean => !l?.trim();

/** One piece after another: items of one list and rows of one table stay together, anything else gets one blank line between. */
function join(above: string[], below: string[]): string[] {
  let end = above.length, from = 0;
  while (end > 0 && blank(above[end - 1])) end--;
  while (from < below.length && blank(below[from])) from++;
  if (!end) return below.slice(from);
  if (from === below.length) return above.slice(0, end);
  const last = above[end - 1] ?? "", first = below[from] ?? "";
  const together = [LIST_LINE, TABLE_LINE].some((kind) => kind.test(last) && kind.test(first));
  return [...above.slice(0, end), ...(together ? [] : [""]), ...below.slice(from)];
}

/**
 * `markdown` with `text` added. Without a heading: at the end, or at the top under the note's first line, which is its title.
 * With one: under that heading's own text, above any heading below it (`top`: straight under the heading). When two headings
 * have the same words, `end` takes the last and `top` the first. A heading the note does not have is made, at the end or, for
 * `top`, ahead of the first one, so the newest comes first. Text in code blocks is never read as a heading.
 *
 * `replace` (always with a heading): the text takes the place of all that is under the heading, with the smaller headings
 * inside it, for a list that is written again each time. The rest of the note, above and below, is the person's own and stays.
 */
export const appendText = (markdown: string, ask: Pick<AppendAsk, "text" | "heading" | "at" | "replace">): string => appendPut(markdown, ask).text;

/** What an append made of a note: the text, and which lines of it are the added ones. None when it took the place of others. */
export interface AppendPut { text: string; added?: { line: number; lines: string[]; /** Its first line is a heading that was made for the rest. */ head: boolean } }

/** `appendText`, with where it put the lines (the way back takes exactly those out again, appendUndo.ts). */
export function appendPut(markdown: string, ask: Pick<AppendAsk, "text" | "heading" | "at" | "replace">): AppendPut {
  // Windows line ends stay when all are; in a mix, every line keeps its own.
  const nl = markdown.includes("\r\n") && !/(?:^|[^\r])\n/.test(markdown) ? "\r\n" : "\n";
  const lines = markdown.split(nl);
  // Code that is added and never ended would take all under it with it.
  const added = closeCode(ask.text).split(/\r\n|\r|\n/);
  const end = closeCode(markdown).slice(markdown.length).trim();
  const titleAt = lines.findIndex((l) => !blank(l));
  const code = scanLines(markdown);
  const heads = lines.flatMap((l, line) => {
    const m = code[line]?.code ? null : HEADING.exec(l);
    return m ? [{ line, level: m[1]?.length ?? 1, name: foldName(plainTitle(m[2] ?? "")) }] : [];
  });
  let put: AppendPut["added"];
  const splitAt = (at: number, own: string[], made = false) => {
    // The note ends in code that was never ended: its end goes in with the lines, and out with them again.
    const ends = !!end && at === lines.length, middle = ends ? [end, "", ...own] : own, head = made && !ends;
    const upTo = join(lines.slice(0, at), middle), from = middle.findIndex((l) => !blank(l));
    put = { line: upTo.length - (middle.length - from), lines: join(middle.slice(from), []), head };
    return join(upTo, lines.slice(at));
  };
  let out: string[];
  if (ask.heading === undefined) {
    out = splitAt(ask.at === "top" ? titleAt + 1 : lines.length, added);
  } else {
    const want = foldName(plainTitle(ask.heading));
    const same = heads.filter((h) => h.name === want && !(ask.replace && h.line === titleAt));
    const under = ask.at === "top" ? same[0] : same[same.length - 1];
    // The heading of a part that is replaced stands above every heading in its text, so the next time all of it is found.
    const inside = ask.replace ? scanLines(ask.text).flatMap((l) => { const m = l.code ? null : HEADING.exec(l.text); return m ? [m[1]?.length ?? 1] : []; }) : [];
    const above = inside.length ? Math.max(1, Math.min(...inside) - 1) : 6;
    if (under && ask.replace) {
      const end = heads.find((h) => h.line > under.line && h.level <= under.level)?.line ?? lines.length;
      const line = lines[under.line] ?? "";
      const head = under.level <= above ? line : line.replace(/#+/, "#".repeat(above));
      out = join(join([...lines.slice(0, under.line), head, ""], ["", ...added]), lines.slice(end));
    } else if (under) {
      const next = heads.find((h) => h.line > under.line)?.line ?? lines.length;
      out = splitAt(ask.at === "top" ? under.line + 1 : next, added);
    } else {
      // On the level of the note's other sections; its own title is not one of them.
      const sections = heads.filter((h) => h.line !== titleAt);
      const level = Math.min(above, sections.length ? Math.min(...sections.map((h) => h.level)) : 2);
      const made = join([`${"#".repeat(level)} ${ask.heading}`], added);
      out = splitAt(ask.at === "top" ? sections[0]?.line ?? lines.length : lines.length, made, true);
    }
  }
  const text = out.join(nl);
  if (text.length > MAX_TEXT) throw Object.assign(new Error(NOTE_FULL), { code: "conflict" });
  return { text, ...(put ? { added: put } : {}) };
}

/** The new note an append by title makes when there is none: the title, then the text as it would be added to it. */
export const newRunningNote = (ask: Pick<AppendAsk, "title" | "text" | "heading" | "at">): string => appendText(`# ${ask.title ?? ""}`, ask);
