// About this file (Labs): the links in a text that lead to files, and what they should say after a file moved. Pure: the text and
// the names are handed in. A link is changed only where it is sure which file it means.
import { relativeFrom } from "../copies/links";
import { parentPath } from "../policy";

export type How = "markdown" | "html" | "plain";
/** How a text file writes links. A table (CSV) and code only name files, so nothing in them is ever rewritten. */
export const howOf = (path: string): How | null => (/\.(md|mdx|markdown)$/i.test(path) ? "markdown" : /\.html?$/i.test(path) ? "html" : /\.(txt|org|rst)$/i.test(path) ? "plain" : null);

type Form = "paren" | "angle" | "attr" | "wiki";
interface Address { start: number; end: number; form: Form }
const MOST = 2000, LONGEST = 1200;
const blank = (text: string) => text.replace(/[^\n]/g, " ");
/** Code says what a link looks like; it is none. `inline`: also code inside a line. The text keeps its length. */
function withoutCode(text: string, inline: boolean): string {
  if (!/[`~]/.test(text)) return text;
  let fence = "";
  return text.split("\n").map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})([^\r]*)/.exec(line);
    if (fence) { if (mark?.[1]?.startsWith(fence) && !mark[2]?.trim()) fence = ""; return blank(line); }
    if (mark?.[1] && !(mark[1].startsWith("`") && mark[2]?.includes("`"))) { fence = mark[1]; return blank(line); }
    // A line this long is data; its links are read as they stand.
    if (!inline || line.length > 5000 || !line.includes("`")) return line;
    const runs = [...line.matchAll(/`+/g)];
    let out = "", at = 0;
    for (let i = 0; i < runs.length; i++) {
      const open = runs[i], end = open && runs.findIndex((run, n) => n > i && run[0].length === open[0].length);
      if (!open || !end || end < 0) continue;
      const stop = (runs[end]?.index ?? 0) + open[0].length;
      out += line.slice(at, open.index) + blank(line.slice(open.index, stop)); at = stop; i = end;
    }
    return out + line.slice(at);
  }).join("\n");
}

function addressesIn(text: string, how: How): Address[] {
  const out: Address[] = [];
  const take = (re: RegExp, form: Form, group: number) => {
    for (const hit of text.matchAll(re)) {
      const said = hit[group], start = hit.indices?.[group]?.[0];
      if (!said || start === undefined || out.length >= MOST) continue;
      const angle = said.startsWith("<") && said.endsWith(">");
      out.push(angle ? { start: start + 1, end: start + said.length - 1, form: "angle" } : { start, end: start + said.length, form });
    }
  };
  if (how === "markdown") {
    take(/\]\([ \t]*(<[^<>\n]{1,1200}>|(?:[^\s()<>]|\([^\s()<>]{0,300}\)){1,1200})/dg, "paren", 1);
    take(/^ {0,3}\[[^\]\n]{1,200}\]:[ \t]*(<[^<>\n]{1,1200}>|[^\s<>]{1,1200})/dgm, "paren", 1);
    take(/\[\[([^[\]\n|#]{1,255})([#|][^\]\n]{0,300})?\]\]/dg, "wiki", 1);
  }
  if (how !== "plain") {
    take(/\b(?:href|src|poster)\s{0,4}=\s{0,4}"([^"\n]{1,1200})"/dgi, "attr", 1);
    take(/\b(?:href|src|poster)\s{0,4}=\s{0,4}'([^'\n]{1,1200})'/dgi, "attr", 1);
  }
  return out.sort((a, b) => a.start - b.start);
}

const fold = (text: string) => text.normalize("NFC").toLowerCase();
const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };

/** The files that are there. A name spelled with other capitals is the same file only where no file has the exact name. */
export interface Places { find(path: string): string | undefined; has(path: string): boolean; /** Every file with this name, wherever it is. */ named(name: string): readonly string[]; all: readonly string[] }
export function placesOf(paths: readonly string[]): Places {
  const all = new Set(paths), folded = new Map<string, string>();
  for (const path of all) { const key = fold(path); if (!folded.has(key)) folded.set(key, path); }
  let names: Map<string, string[]> | undefined;
  return {
    all: paths, has: (path) => all.has(path), find: (path) => (all.has(path) ? path : folded.get(fold(path))),
    named(name) {
      if (!names) { names = new Map(); for (const path of all) { const key = fold(path.slice(path.lastIndexOf("/") + 1)), at = names.get(key); if (at) at.push(path); else names.set(key, [path]); } }
      return names.get(fold(name)) ?? [];
    },
  };
}

/** What moved: `to` is null for what went to Trash. A folder takes along what is in it. */
export interface Moved { from: string; to: string | null }
export interface Moves { now(path: string): string | null | undefined; before(path: string): string; list: readonly Moved[] }
const under = (path: string, top: string) => path === top || path.startsWith(`${top}/`);
export function movesOf(list: readonly Moved[]): Moves {
  // The whole path first: a file renamed inside a folder that moved too is told by its own line.
  const near = [...list].sort((a, b) => b.from.length - a.from.length);
  return {
    list,
    now(path) {
      const hit = near.find((m) => under(path, m.from)) ?? near.find((m) => under(fold(path), fold(m.from)));
      return hit && (hit.to === null ? null : hit.to + path.slice(hit.from.length));
    },
    before(path) { const hit = near.find((m) => m.to !== null && under(path, m.to)); return hit ? hit.from + path.slice(hit.to?.length) : path; },
  };
}
export const NO_MOVES = movesOf([]);

/** `path` as seen from `folder`, or null when it climbs out of the workspace. */
function within(folder: string, path: string): string | null {
  const parts = folder.split("/").filter(Boolean);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(part);
  }
  return parts.join("/") || null;
}

/** Where a link stands and which file it means: `at` is that file's path before anything moved, `to` where it is now. */
export interface Ref { start: number; end: number; form: Form | "words"; at: string; to: string | null; /** It counts from the top of the workspace, not from the text's own folder. */ top: boolean; bare?: boolean; tail: string }

/** A text: a file, by its path now, or (null) a note, which lies in no folder. */
export function refsIn(text: string, how: How, doc: string | null, places: Places, moves: Moves = NO_MOVES): Ref[] {
  const readable = withoutCode(text, true), folder = doc === null ? "" : parentPath(moves.before(doc)), out: Ref[] = [];
  const meant = (path: string): { at: string; to: string | null } | undefined => {
    const now = places.has(path) ? undefined : moves.now(path);
    if (now !== undefined) return { at: path, to: now };
    const found = places.find(path);
    return found === undefined ? undefined : { at: moves.before(found), to: found };
  };
  for (const { start, end, form } of addressesIn(readable, how)) {
    const raw = text.slice(start, end).replace(/&amp;/gi, "&").replace(/\\(?=[!-/:-@[-`{-~])/g, "");
    if (form !== "wiki" && (/^[a-z][a-z0-9+.-]{1,30}:/i.test(raw) || raw.startsWith("//") || raw.startsWith("#"))) continue;
    // A "#" may begin a place in the file or be part of its name: the whole name is tried first.
    const cuts = [raw.length, raw.indexOf("#"), raw.search(/[?#]/)].filter((at, i, all) => at > 0 && all.indexOf(at) === i);
    for (const cut of cuts) {
      const said = raw.slice(0, cut), path = (form === "wiki" ? said : decode(said)).trim().replace(/\\/g, "/"), tail = raw.slice(cut);
      if (!path || /\p{Cc}/u.test(path) || /^[a-z][a-z0-9+.-]{1,30}:/i.test(path)) continue;
      const near = doc === null || path.startsWith("/") ? null : within(folder, path), far = within("", path);
      const hit = (near && meant(near)) || (far && meant(far)) || undefined;
      if (hit) { out.push({ start, end, form, ...hit, top: !(near && meant(near)), tail }); break; }
      if (form !== "wiki") continue;
      // [[Plan]] is the note Plan.md, and a bare name in double brackets is that file wherever it lies.
      const named = [path, `${path}.md`].map((name) => (near && meant(within(folder, name) ?? "")) || (far && meant(within("", name) ?? ""))).find(Boolean);
      if (named) { out.push({ start, end, form, ...named, top: true, bare: !path.includes("/"), tail }); break; }
      const gone = moves.list.filter((m) => [path, `${path}.md`].some((name) => fold(name) === fold(m.from.slice(m.from.lastIndexOf("/") + 1)))), [only] = gone, there = [path, `${path}.md`].flatMap((name) => places.named(name));
      if (path.includes("/")) break;
      if (only && gone.length === 1 && !there.length) out.push({ start, end, form, at: only.from, to: only.to, top: true, bare: true, tail });
      else if (there.length === 1 && there[0]) out.push({ start, end, form, at: moves.before(there[0]), to: there[0], top: true, bare: true, tail });
      break;
    }
  }
  return out;
}

const PATH_BEFORE = /[\s([<{"'`*_~|“‘«:,;]$/, PATH_AFTER = /^(?:[\s)\]>}"'`*_~|,;:#?!”’»]|\.(?:\s|$)|$)/;
/** Where `text` writes the whole path `path` as words of its own. One without a folder is only a name, and counts only in the line that says where a quote is from. */
export function wordsAt(text: string, path: string): number[] {
  const out: number[] = [];
  if (!path || !text.includes(path)) return out;
  for (let at = text.indexOf(path); at >= 0 && out.length < 200; at = text.indexOf(path, at + path.length)) {
    if ((at && !PATH_BEFORE.test(text.slice(at - 1, at))) || !PATH_AFTER.test(text.slice(at + path.length, at + path.length + 2))) continue;
    if (!path.includes("/") && !/^\s*>\s*—\s*Source:/.test(text.slice(text.lastIndexOf("\n", at) + 1, at))) continue;
    out.push(at);
  }
  return out;
}

/** The links of a text that no longer lead where they did, because of `moves`. */
export function brokenIn(text: string, how: How, doc: string | null, places: Places, moves: Moves): Ref[] {
  const before = doc === null ? null : moves.before(doc), refs = refsIn(text, how, doc, places, moves);
  const out = refs.filter((ref) => {
    if (ref.to === null) return true;
    if (ref.bare) return base(ref.at) !== base(ref.to);
    if (ref.top) return ref.at !== ref.to;
    return doc !== null && before !== null && relativeFrom(parentPath(before), ref.at) !== relativeFrom(parentPath(doc), ref.to);
  });
  const open = withoutCode(text, false);
  for (const [from, to] of filesMoved(moves, places)) for (const start of wordsAt(open, from)) {
    if (!refs.some((ref) => start < ref.end && start + from.length > ref.start)) out.push({ start, end: start + from.length, form: "words", at: from, to, top: true, tail: "" });
  }
  // One path may lie inside another ("Trip/a.pdf" in "Old Trip/a.pdf" is refused above): the first of two that meet stands.
  return out.sort((a, b) => a.start - b.start).filter((ref, i, all) => !i || ref.start >= (all[i - 1]?.end ?? 0));
}
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const MOVED_FILES = 1000;
/** File by file what moved: a folder's files are the ones that are under its new name now. */
function filesMoved(moves: Moves, places: Places): [from: string, to: string | null][] {
  const out: [string, string | null][] = [];
  for (const { from, to } of moves.list) {
    out.push([from, to]);
    if (to !== null && !places.has(to)) for (const path of places.all) { if (out.length >= MOVED_FILES) break; if (path.startsWith(`${to}/`)) out.push([from + path.slice(to.length), path]); }
  }
  return out;
}

/** An address as its kind of link writes it. Only what would end it early is coded, so a name in any language stays readable, unless the link was coded throughout. */
function write(path: string, form: Ref["form"], was: string): string | null {
  if (form === "words") return path;
  if (form === "wiki") return /[[\]|#\n]/.test(path) ? null : path;
  if (/%[c-f][0-9a-f]/i.test(was)) return path.split("/").map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
  if (form === "angle") return path.replace(/[%<>\n]/g, (c) => encodeURIComponent(c));
  const coded = path.replace(/[\s%()<>[\]#?"'`|\\]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : c === "'" ? "%27" : encodeURIComponent(c)));
  return form === "attr" ? coded.replace(/&/g, "&amp;") : coded;
}

export interface Mended { text: string; count: number; /** Links that could not be written with the new name. */ left: number }
/** The text with each broken link leading to where its file is now. What went to Trash has no new place, so its links stay. */
export function mend(text: string, how: How, doc: string | null, places: Places, moves: Moves): Mended {
  let out = "", at = 0, count = 0, left = 0;
  for (const ref of brokenIn(text, how, doc, places, moves)) {
    if (ref.to === null) { left++; continue; }
    const was = text.slice(ref.start, ref.end), plain = was.slice(0, was.length - (was.endsWith(ref.tail) ? ref.tail.length : 0));
    let path = ref.form === "words" || ref.top || doc === null ? ref.to : relativeFrom(parentPath(doc), ref.to);
    if (ref.bare) path = base(ref.to);
    if (ref.form === "wiki" && !/\.md$/i.test(plain)) path = path.replace(/\.md$/i, "");
    if (ref.form !== "words" && ref.form !== "wiki") {
      if (plain.startsWith("/")) path = `/${path}`;
      else if (plain.startsWith("./") && !path.startsWith("..")) path = `./${path}`;
      // "a:b.pdf" alone would read as a kind of address.
      else if (/^[^/]*:/.test(path)) path = `./${path}`;
    }
    const next = path.length > LONGEST ? null : write(path, ref.form, plain);
    if (next === null) { left++; continue; }
    out += text.slice(at, ref.start) + next + ref.tail; at = ref.end; count++;
  }
  return { text: out + text.slice(at), count, left };
}

/** The line a place stands on, as a person reads it: without marks, and short, with `at` in sight. */
export function lineAt(text: string, at: number, max = 110): { line: number; words: string; said: string } {
  const start = text.lastIndexOf("\n", at - 1) + 1, stop = text.indexOf("\n", at), raw = text.slice(start, stop < 0 ? text.length : stop).slice(0, 4000);
  const before = plainLine(raw.slice(0, at - start)), all = plainLine(raw);
  let words = all;
  if (all.length > max) {
    const from = Math.max(0, Math.min(before.length - Math.round(max / 3), all.length - max)), cut = from ? all.indexOf(" ", from) + 1 || from : 0;
    words = `${cut ? "…" : ""}${all.slice(cut, cut + max).trim()}${cut + max < all.length ? "…" : ""}`;
  }
  return { line: text.slice(0, start).split("\n").length - 1, words, said: raw.replace(/\r$/, "") };
}
const plainLine = (raw: string) => raw.replace(/<[^<>]{0,300}>/g, " ").replace(/!?\[([^\]]{0,500})\]\((?:[^()\n]|\([^()\n]*\)){0,1200}\)?/g, "$1").replace(/\[\[([^\]|]{1,255})(?:\|([^\]]{0,300}))?\]\]/g, (_, a: string, b?: string) => b || a)
  .replace(/^\s*(?:#{1,6}\s|>\s?|[-*+]\s(?:\[[ x]\]\s)?|\d{1,3}[.)]\s|\|)/i, "").replace(/\s*\|\s*/g, " · ").replace(/[*`~]+/g, "").replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/(?:\s*·)+\s*$/, "").replace(/\s+/g, " ").trim();
