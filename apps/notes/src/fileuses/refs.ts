// Where a note points at files of the workspace, and the same text with those places following a file that moved
// (`file.uses`, docs/design/file-uses.md). Pure: bundled into worker.js, and used by the view for the note open in it.
//
// What counts as pointing at a file, outside code blocks (what is in one is code, never a link):
//   ![label](Pictures/a%20b.png)                          a picture (pictures/model.ts writes it, so white space is encoded)
//   [label](docs/plan.md#costs)                           a link
//   > — Source: Title · papers/a.pdf, page 3 · via Reader  a source line (sources/parse.ts)
//   docs/plan.md, or `docs/plan.md`                       the path itself, as a word of its own
//
// A path without a folder ("README.md", "Node.js") may be the file or may just be a word. It is told as a mention (`loose`),
// and never rewritten: only what cannot be anything else is changed in what a person wrote. For the same reason a path inside
// a folder that moved counts in running words only when it ends like a file, so "client/server" stays when "client" is renamed.
import { filePathCovers, movedPath, parseFilePath, type FileMove, type FileUseHow } from "@mini/sdk/fileUses";
import { PATH_AFTER, PATH_BEFORE } from "../about/match";
import { addressOf, picturePath } from "../pictures/model";

export interface FileRef {
  /** The file it names. */
  path: string;
  how: Extract<FileUseHow, "shows" | "names">;
  /** 0-based line of the note. */
  line: number;
  /** The characters that say it, in the whole text. */
  from: number;
  to: number;
  /** Possibly only a word: told, never rewritten. */
  loose?: true;
  /** The same characters for when `at` (a file, or a folder around it) has become `now`. */
  become: (at: string, now: string) => string;
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
/** `](address`: the address, between angle brackets or with its own round brackets in pairs. */
const ADDRESS = /\]\(\s*(<[^<>]*>|[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)/g;
const SOURCE = /^\s{0,3}>\s*(?:—|–|--)\s*Source:\s*/;
const WEB = /[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi;
const CODE = /(`+)([^`]+)\1(?!`)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const FILE_END = /\.[A-Za-z][A-Za-z0-9]{0,9}$/;
/** What follows a folder in running words, when it is a file in it. */
const INSIDE = /^\/[^\s<>"'`|()[\],;]*\.[A-Za-z][A-Za-z0-9]{0,9}(?![A-Za-z0-9/])/;

/** The longest piece of a path that every way of writing it leaves as it is: what a note must hold to name it. "" for none. */
export function plainPiece(path: string): string {
  return path.split(/[^A-Za-z0-9._~/-]+/).reduce((best, piece) => (piece.length > best.length ? piece : best), "");
}

/** An address as the path it names, with its parts as written. Null for the web, the disk's top, or anything that is no path. */
function readAddress(raw: string): { path: string; lead: string; parts: string[]; tail: string } | null {
  const cut = raw.search(/[?#]/), body = cut < 0 ? raw : raw.slice(0, cut), tail = cut < 0 ? "" : raw.slice(cut);
  if (!body || SCHEME.test(body)) return null;
  const lead = body.startsWith("./") ? "./" : "", parts = body.slice(lead.length).split("/");
  const plain = parts.map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  if (plain.some((part) => part.includes("/"))) return null;
  const path = parseFilePath(plain.join("/"));
  return path ? { path, lead, parts, tail } : null;
}

/** Every place `text` points at one of `targets`, or at something inside one, in order. No two share a character. */
export function fileRefs(text: string, targets: readonly string[]): FileRef[] {
  const wanted = targets.filter((t) => t && text.includes(plainPiece(t))).sort((a, b) => b.length - a.length);
  if (!wanted.length) return [];
  // In running words a path stands as it is, so only the ones that do are looked for there.
  const spoken = wanted.filter((t) => text.includes(t));
  const about = (path: string) => wanted.some((t) => filePathCovers(t, path));
  const out: FileRef[] = [];
  let fence: string | null = null, begin = 0;
  for (const [line, row] of text.split("\n").entries()) {
    const start = begin;
    begin += row.length + 1;
    const raw = row.endsWith("\r") ? row.slice(0, -1) : row, mark = FENCE.exec(raw);
    if (fence) { if (mark?.[1]?.[0] === fence[0] && mark[1].length >= fence.length && !mark[2]?.trim()) fence = null; continue; }
    if (mark?.[1]) { fence = mark[1]; continue; }
    const taken: [number, number][] = [];
    const free = (from: number, to: number) => taken.every(([a, b]) => to <= a || from >= b);
    const add = (from: number, to: number, ref: Pick<FileRef, "path" | "how" | "become"> & { loose?: boolean }) => {
      taken.push([from, to]);
      const { loose, ...rest } = ref;
      out.push({ ...rest, line, from: start + from, to: start + to, ...(loose ? { loose: true as const } : {}) });
    };
    const asWritten = (path: string) => (at: string, now: string) => now + path.slice(at.length);

    for (const m of raw.matchAll(ADDRESS)) {
      const given = m[1] ?? "", angle = given.startsWith("<"), to = m.index + m[0].length, from = to - given.length;
      const address = angle ? given.slice(1, -1) : given, read = readAddress(address);
      // Whatever it is, an address is not running words.
      if (!read || !about(read.path)) { taken.push([from, to]); continue; }
      const label = raw.slice(0, m.index), open = label.lastIndexOf("["), nested = label.slice(open).includes("](");
      const drawn = !nested && open > 0 && raw[open - 1] === "!" && picturePath(address) !== null;
      add(from, to, {
        path: read.path, how: drawn ? "shows" : "names",
        become: (at, now) => {
          const say = angle ? now.replace(/[%<>?#]/g, encodeURIComponent) : addressOf(now);
          // What is inside a folder that moved keeps the letters it was written with.
          const next = [say, ...read.parts.slice(at.split("/").length)].join("/");
          const whole = `${read.lead || (SCHEME.test(next) ? "./" : "")}${next}${read.tail}`;
          return angle ? `<${whole}>` : whole;
        },
      });
    }
    for (const m of raw.matchAll(WEB)) if (!/^file:/i.test(m[0])) taken.push([m.index, m.index + m[0].length]);

    const head = SOURCE.exec(raw)?.[0];
    if (head) {
      const parts = raw.slice(head.length).trimEnd().split(" · ");
      const via = parts.length > 1 && parts.at(-1)?.startsWith("via ") ? parts.pop() : undefined;
      const from = head.length + parts.slice(0, -1).reduce((n, part) => n + part.length + 3, 0);
      const [, name = "", page] = /^(.*?)(, page \d{1,6})?$/.exec(parts.at(-1) ?? "") ?? [];
      // A file's name alone is a title (sources/parse.ts `readSource`), and a chat may be called like a file.
      const path = via !== "via Agent" && (page || parts.length > 1 || name.includes("/")) ? parseFilePath(name) : null;
      if (path && about(path) && free(from, from + name.length)) add(from, from + name.length, { path, how: "names", become: asWritten(path) });
    }

    for (const m of raw.matchAll(CODE)) {
      const inner = m[2] ?? "", name = inner.trim(), path = parseFilePath(name), from = m.index + (m[1]?.length ?? 0) + inner.indexOf(name);
      if (path && about(path) && (wanted.includes(path) ? path.includes("/") : FILE_END.test(path)) && free(from, from + name.length)) add(from, from + name.length, { path, how: "names", become: asWritten(path) });
    }

    for (const target of spoken) {
      for (let at = raw.indexOf(target); at >= 0; at = raw.indexOf(target, at + 1)) {
        const before = raw.slice(0, at), after = raw.slice(at + target.length);
        if (at > 0 && !PATH_BEFORE.test(before) && !/file:\/\/$/i.test(before)) continue;
        const inside = INSIDE.exec(after)?.[0] ?? "";
        const path = inside ? parseFilePath(target + inside) : PATH_AFTER.test(after) || PATH_AFTER.test(after.replace(/^\//, "")) ? target : null;
        if (!path || !free(at, at + path.length)) continue;
        const loose = !path.includes("/");
        if (loose && !FILE_END.test(path)) continue;
        add(at, at + path.length, { path, how: "names", loose, become: asWritten(path) });
      }
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/** `text` with every place that points at something `moves` moved saying where it is now. The same text when there is none. */
export function followMoves(text: string, moves: readonly FileMove[]): string {
  let out = "", done = 0;
  for (const ref of fileRefs(text, moves.map((m) => m.from))) {
    if (ref.loose) continue;
    const move = moves.filter((m) => filePathCovers(m.from, ref.path)).sort((a, b) => b.from.length - a.from.length)[0];
    if (!move || movedPath(ref.path, moves) === null) continue;
    out += text.slice(done, ref.from) + ref.become(move.from, move.to);
    done = ref.to;
  }
  return done ? out + text.slice(done) : text;
}

const LINE_MAX = 160;
/** The line a reference is on, as words: links by what they are called, no list, quote or heading marks. */
export function refLine(text: string, ref: Pick<FileRef, "from" | "path">): string {
  const start = text.lastIndexOf("\n", ref.from - 1) + 1, end = text.indexOf("\n", ref.from);
  const words = text.slice(start, end < 0 ? text.length : end)
    .replace(/!?\[((?:\\.|[^\\\]])*)\]\((?:<[^<>]*>|[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)[^)]*\)/g, (_all, label: string) => label.trim() || ref.path.slice(ref.path.lastIndexOf("/") + 1))
    .replace(/^\s*(?:(?:>|#{1,6}|[-*+]|\d{1,9}[.)])\s+)*(?:\[[ xX]\]\s+)?/, "").replace(/[`*]+/g, "").replace(/\s+/g, " ").trim();
  if (words.length <= LINE_MAX) return words;
  // A long line is shown from a little before the place.
  const at = Math.max(0, words.indexOf(ref.path)), from = at > LINE_MAX - 40 ? words.indexOf(" ", at - 60) + 1 : 0;
  return `${from ? "…" : ""}${words.slice(from, from + LINE_MAX)}${from + LINE_MAX < words.length ? "…" : ""}`;
}
