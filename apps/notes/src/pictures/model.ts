// "Pictures in notes" (labs, `labsPictures`): what a picture is in a note's text, what a new one is called, and where its line
// goes. Pure: no SDK, no DOM. A picture is one ordinary Markdown line, `![label](Pictures/name.png)`, so the note stays text
// that any other program can read; the bytes are kept by Files (`files.picture.keep.v1`).
import type { Edit } from "../insert/rules";

/** A picture named in a note: what it says it is, and its path in the workspace. */
export interface NotePicture { label: string; path: string }

const EXTENSION = /\.(png|jpe?g|webp|gif)$/i;

/**
 * The workspace path a Markdown address names, or null: only a relative path to a picture inside the workspace. A web
 * address, a path from the disk's top, one that climbs out or goes into a hidden folder is never one. Files checks again.
 */
export function picturePath(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 1000 || /^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  let path: string;
  try { path = decodeURIComponent(url); } catch { return null; }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (!EXTENSION.test(path) || /[\\\u0000-\u001f\u007f]/.test(path) || path !== path.trim()) return null;
  // An encoded ":" is no way in either.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  const parts = path.replace(/^\.\//, "").split("/");
  return parts.every((p) => p && !p.startsWith(".")) ? parts.join("/") : null;
}

/** "Kitchen refit 2" for `Pictures/Kitchen refit 2.png`. */
export const pictureName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(EXTENSION, "");

/** The Markdown for a kept picture. Only what would end the address early is encoded, so a name in any language stays readable. */
export function pictureLink(label: string, path: string): string {
  const said = label.replace(/[[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return `![${said}](${path.replace(/[\s%()<>[\]#?"`|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c)))})`;
}

const ONE = /!\[([^\]\n]{0,1000})\]\(([^)\s]+)\)/g;
/** The pictures of a line that holds nothing else, or null. */
export function pictureRow(line: string): NotePicture[] | null {
  if (!line.includes("![")) return null;
  const out: NotePicture[] = [];
  let at = 0;
  for (const m of line.matchAll(ONE)) {
    const path = picturePath(m[2]);
    if (!path || line.slice(at, m.index).trim()) return null;
    out.push({ label: (m[1] ?? "").trim(), path });
    at = (m.index ?? 0) + m[0].length;
  }
  return out.length && !line.slice(at).trim() ? out : null;
}

/** Every picture a note names, in order, each path once. Lines inside a code block are code. */
export function picturesOf(text: string): NotePicture[] {
  if (!text.includes("![")) return [];
  const out: NotePicture[] = [], seen = new Set<string>();
  let fence = "";
  for (const line of text.split("\n")) {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (mark?.[1] && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]?.trim()))) { fence = fence ? "" : mark[1]; continue; }
    if (fence) continue;
    for (const m of line.matchAll(ONE)) {
      const path = picturePath(m[2]);
      if (path && !seen.has(path)) { seen.add(path); out.push({ label: (m[1] ?? "").trim(), path }); }
    }
  }
  return out;
}

// ---------------------------------------------------------------- drawings

/** What the files of drawings begin with (draw/): it is how a note's text says that a picture was drawn in Notes. */
const DRAWN = "Drawing";
/** A drawing is part of Notes also while "Pictures in notes" is off: it is told by its file's name, without reading it. */
export const isDrawing = (path: string): boolean => /^Drawing(?: - .*| \d+)?$/.test(pictureName(path));
/** What a drawing's file is called: "Drawing - Floor plan", or "Drawing" for one without a name. */
export const drawingFileName = (name: string, mark = ""): string => {
  const own = [...name.replace(/\s+/g, " ").trim()].slice(0, 80).join("").trim();
  return [own && own !== DRAWN ? `${DRAWN} - ${own}` : DRAWN, mark].filter(Boolean).join(own || !mark ? " " : " - ");
};
/** A line's pictures, when all of them are shown: with the switch off, only drawings are. */
export const shownRow = (line: string, pictures: boolean): NotePicture[] | null => { const row = pictureRow(line); return row && (pictures || row.every((p) => isDrawing(p.path))) ? row : null; };

/** `text` with every link to the picture at `was` naming the one at `path`, with its new label. Null when none does any more. */
export function swapPicture(text: string, was: string, label: string, path: string): string | null {
  let any = false, fence = "";
  const out = text.split("\n").map((line) => {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (mark?.[1] && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]?.trim()))) { fence = fence ? "" : mark[1]; return line; }
    return fence ? line : line.replace(ONE, (whole, _label, url) => { if (picturePath(url) !== was) return whole; any = true; return pictureLink(label, path); });
  }).join("\n");
  return any ? out : null;
}

// ---------------------------------------------------------------- a new picture

export type PictureType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
/** What the first bytes say a file is: the name and the type a page gives it can both be wrong. */
export function pictureTypeOf(head: Uint8Array): PictureType | null {
  const text = String.fromCharCode(...head.subarray(0, 12));
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(text)) return "image/gif";
  return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP" ? "image/webp" : null;
}

/** Names a clipboard or a phone gives when it has none. */
const NO_NAME = /^(image|picture|photo|clipboard|pasted[ _-]?image|blob|untitled|unnamed|unknown|download)?[ _-]*\(?\d{0,2}\)?$/i;

export const isNoName = (name: string): boolean => NO_NAME.test(name.replace(EXTENSION, "").trim());

/**
 * What a new picture is called: its own file name, or the note it went into for one that has none (a pasted screenshot), so
 * the Pictures folder reads like the notes it came from. In a shared note a short mark is added: the path is looked up on
 * each person's own computer, where the plain name could be another picture.
 */
export function newPictureName(fileName: string, noteTitle: string, mark = ""): string {
  const own = fileName.replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]{2,5}$/, "").trim();
  const title = noteTitle === "Untitled" ? "" : [...noteTitle.replace(/[…]$/, "")].slice(0, 60).join("").trim();
  const name = own && !NO_NAME.test(own) ? own : title || "Picture";
  return mark ? `${name} ${mark}` : name;
}

/** Whether a paste is pictures: files, and no words with them but the files' own names (a spreadsheet copies both a picture and its cells). */
export function pastedPictures<T extends { name: string; type: string }>(files: readonly T[], text: string): T[] {
  const found = files.filter((f) => f.type.startsWith("image/"));
  const said = text.trim();
  return found.length && (!said || said.split(/[\r\n]+/).every((l) => files.some((f) => l.trim().endsWith(f.name)))) ? found : [];
}

// ---------------------------------------------------------------- where its line goes

const IN_LINE = /^\s*(?:>|[-*+]\s|\d{1,9}[.)]\s|\|)/;

/**
 * The edit that puts pictures at `at`. Inside a line of a list, a quote or a table they stay in that line. Anywhere else they
 * get lines of their own with a blank line on each side; several from one paste or drop are neighbours, which show side by side.
 */
export function placePictures(text: string, at: number, links: readonly string[]): Edit {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const to = text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at);
  const before = text.slice(from, at), after = text.slice(at, to);
  if (IN_LINE.test(text.slice(from, to)) && before.trim()) {
    const insert = `${before && !/\s$/.test(before) ? " " : ""}${links.join(" ")}${after && !/^\s/.test(after) ? " " : ""}`;
    return { from: at, to: at, insert, selFrom: at + insert.length, selTo: at + insert.length };
  }
  // A word split by the caret would leave its space behind: the blank around the caret goes with the line break.
  const start = at - (before.length - before.trimEnd().length), end = at + (after.length - after.trimStart().length);
  const head = text.slice(0, start), rest = text.slice(end);
  const lead = !head.trim() ? "" : "\n".repeat(Math.max(0, 2 - (head.match(/\n*$/)?.[0].length ?? 0)));
  // Ready to go on writing under the pictures: before the words that were split off, else on an empty line clear of what follows.
  const written = `${lead}${links.join("\n")}\n\n`, sel = start + written.length;
  return { from: start, to: end, insert: /^\n(?!\n)[^\n]/.test(rest) ? `${written}\n` : written, selFrom: sel, selTo: sel };
}

/** Where `pos` is after the text went from `was` to `now` (typing, a merge): it stays beside the same words. */
export function follow(pos: number, was: string, now: string): number {
  if (was === now) return pos;
  let head = 0;
  const most = Math.min(was.length, now.length);
  while (head < most && was.charCodeAt(head) === now.charCodeAt(head)) head++;
  if (pos <= head) return pos;
  let tail = 0;
  while (tail < most - head && was.charCodeAt(was.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)) tail++;
  return pos >= was.length - tail ? pos + now.length - was.length : head;
}

/** Between which lines a picture dropped on line `line` goes: before it, or after it. Never into the middle of a table. */
export function dropPlace(text: string, line: number, after: boolean): number {
  const lines = text.split("\n");
  let n = Math.min(Math.max(line, 0), lines.length - 1), below = after;
  const table = (i: number) => /^\s*\|/.test(lines[i] ?? "");
  if (table(n) && (below ? table(n + 1) : table(n - 1))) { while (table(n + 1)) n++; below = true; }
  const start = lines.slice(0, n).reduce((sum, l) => sum + l.length + 1, 0);
  return below ? start + (lines[n]?.length ?? 0) : start;
}

// ---------------------------------------------------------------- how it is drawn

/** No picture stands taller than this in the text, so a phone's portrait photo does not push the words off the page. */
export const TALLEST = 440;
/** Pictures on neighbouring lines, in rows of at most three. Four make two rows of two. */
export function rowsOf<T>(pictures: readonly T[]): T[][] {
  const per = pictures.length === 4 ? 2 : 3, out: T[][] = [];
  for (let i = 0; i < pictures.length; i += per) out.push(pictures.slice(i, i + per));
  // One left over sits with the row before it as two and two, not alone under three.
  const last = out.at(-1), prev = out.at(-2);
  if (last?.length === 1 && prev?.length === 3) { const moved = prev.pop(); if (moved !== undefined) last.unshift(moved); }
  return out;
}

/** The room a picture takes: its share of a row, by its shape, so that pictures side by side are equally tall. */
export function shapeOf(w: number, h: number): { ratio: number; widest: number } {
  const ratio = w > 0 && h > 0 ? Math.min(8, Math.max(0.2, w / h)) : 1.5;
  return { ratio, widest: Math.round(w > 0 ? Math.min(w, TALLEST * ratio) : TALLEST * ratio) };
}
