// Clear out copies (Labs): which files the notes, pages and tables of a folder point to, so a file that something links to is
// the one that stays. Pure: the text is handed in.
import { parentPath } from "../policy";
import { nameOf } from "./which";

/** Text files that may point to another file. */
export const POINTS = /\.(md|mdx|markdown|html?|txt|csv|tsv|org|rst)$/i;
const NOTE = /\.(md|mdx|markdown)$/i;
const fold = (text: string) => text.normalize("NFC").toLowerCase();
const wordy = /[\p{L}\p{N}_]/u;
const LONGEST = 255;

/** A link writes a space as %20 and an ampersand as &amp;. */
function readable(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (coded) => { try { return decodeURIComponent(coded); } catch { return coded; } })
    .replace(/&amp;/gi, "&").replace(/&#0?39;/g, "'").replace(/&quot;/gi, "\"").replace(/\\(?=[^\s\w])/g, "").replace(/\\/g, "/");
}

export interface Names { byName: ReadonlyMap<string, readonly string[]>; endings: RegExp | undefined; byStem: ReadonlyMap<string, readonly string[]> }
/** Every file of the folder by its name. A file with no ending is left out: its name is a plain word in most texts. */
export function namesOf(paths: readonly string[]): Names {
  const byName = new Map<string, string[]>(), byStem = new Map<string, string[]>(), endings = new Set<string>();
  const add = (map: Map<string, string[]>, key: string, path: string) => { const at = map.get(key); if (at) at.push(path); else map.set(key, [path]); };
  for (const path of paths) {
    const name = fold(nameOf(path)), dot = name.lastIndexOf(".");
    if (dot <= 0 || !/^\.[a-z0-9]{1,12}$/.test(name.slice(dot))) continue;
    endings.add(name.slice(dot + 1));
    add(byName, name, path);
    if (NOTE.test(name)) add(byStem, name.slice(0, dot), path);
  }
  return { byName, byStem, endings: endings.size ? new RegExp(`\\.(?:${[...endings].sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}\\p{N}_]|\\.[\\p{L}\\p{N}])`, "gu") : undefined };
}

/** How a path reads from inside `folder`: "../Photos/stall.jpg". */
export function relativeFrom(folder: string, path: string): string {
  const from = folder.split("/").filter(Boolean), to = path.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/");
}

/**
 * The files `text`, which is the file `doc`, points to. Each answer is a list: one path where the text says which, several where
 * a bare name fits files in different folders and any of them may be meant.
 */
export function pointsTo(text: string, doc: string, names: Names): string[][] {
  const found = new Map<string, string[]>(), folder = parentPath(doc), own = fold(folder);
  const say = (paths: readonly string[]) => { const others = paths.filter((path) => path !== doc); if (others.length) found.set(others.join("\n"), others); };
  const bare = (paths: readonly string[]) => { const beside = paths.filter((path) => fold(parentPath(path)) === own); say(beside.length ? beside : paths); };
  const read = fold(readable(text));
  if (names.endings) for (const hit of read.matchAll(names.endings)) {
    const end = (hit.index ?? 0) + hit[0].length, least = Math.max(0, end - LONGEST);
    // The longest name that fits, so "My plan.md" is not read as "plan.md".
    let start = -1;
    for (let at = hit.index ?? 0; at >= least; at--) {
      const before = read[at - 1] ?? "";
      if (before === "\n" || before === "/" || at === least || !(wordy.test(before) || before === "-" || before === ".")) {
        if (names.byName.has(read.slice(at, end))) start = at;
      }
      if (before === "\n" || before === "/") break;
    }
    if (start < 0) continue;
    const paths = names.byName.get(read.slice(start, end)) ?? [];
    if (read[start - 1] !== "/") { bare(paths); continue; }
    // With folders in front, only the file those folders lead to: from the text's own folder first, then from the top.
    const lead = read.slice(Math.max(0, start - 1200), start);
    const ends = (way: string) => {
      const dir = way.slice(0, way.lastIndexOf("/") + 1);
      if (!dir) return /(^|[^\p{L}\p{N}_./-])\.\/$/u.test(lead);
      if (!lead.endsWith(dir)) return false;
      const before = lead.slice(0, -dir.length);
      return !before || /[^\p{L}\p{N}_./-]$/u.test(before) || /(^|[^\p{L}\p{N}_./-])\.?\/$/u.test(before);
    };
    const near = paths.filter((path) => ends(fold(relativeFrom(folder, path))));
    if (near.length) { say(near); continue; }
    const whole = paths.filter((path) => { const dir = fold(parentPath(path)); return dir && (ends(fold(path)) || lead.endsWith(`/${dir}/`)); });
    if (whole.length) say(whole);
  }
  // Notes that link to notes by title: [[Plan]], [[Plan|the plan]], [[Trip/Plan#Day one]].
  for (const hit of read.matchAll(/\[\[([^\]\n|#]{1,255})/g)) {
    const title = (hit[1] ?? "").trim(), paths = names.byStem.get(title.slice(title.lastIndexOf("/") + 1));
    if (!paths) continue;
    const lead = title.slice(0, title.lastIndexOf("/") + 1), led = lead ? paths.filter((path) => fold(path).startsWith(lead) || fold(path).includes(`/${lead}`)) : [];
    if (led.length) say(led); else bare(paths);
  }
  return [...found.values()];
}

/** File by file, the texts that point to it. */
export type Links = ReadonlyMap<string, readonly string[]>;
/**
 * `setOf` says which set a file is a copy in. A bare name that fits only copies of one set is met by whichever stays, so it
 * ties none of them down; one that could mean files of different sets ties each of them down.
 */
export function linksOf(said: readonly { doc: string; to: readonly string[][] }[], setOf: (path: string) => string | undefined): Links {
  const links = new Map<string, string[]>();
  for (const { doc, to } of said) for (const paths of to) {
    const sets = new Set(paths.map((path) => setOf(path) ?? path));
    if (paths.length > 1 && sets.size === 1) continue;
    for (const path of paths) { const docs = links.get(path) ?? []; if (!docs.includes(doc)) links.set(path, [...docs, doc]); }
  }
  return links;
}
