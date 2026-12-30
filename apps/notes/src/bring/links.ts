// The links and pictures in another tool's Markdown, as a note can keep them. A link to another file of the same export becomes
// `[[its title]]`; a picture or a file that stays behind leaves its name in the text; an address that is not on the web or a mail
// address leaves its words. Code is not touched. Pure.
import { safeUrl, scanLines } from "../core";

export const PICTURE = /\.(png|jpe?g|gif|webp|heic|heif|svg|bmp|tiff?|avif|ico)$/i;
const NOTE_FILE = /\.(md|markdown|html?|csv|txt)$/i;

export interface Mentions {
  pictures: number;
  files: number;
  /** Pictures on the web, which stay links. */
  web?: number;
  /** Pictures written inside the page or the export's one file, whose bytes are there. */
  inside?: number;
  /** Set while pictures come along: what stands in the text for the picture at `src`, in place of its words. */
  picture?: (src: string, label: string, words: string) => string;
}
/** The title of the note a link's target became, or null. `from`: the folders of the note the link is in. */
export type Finder = (target: string, from: readonly string[]) => string | null;

const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const said = (words: string): string => words.replace(/[[\]()\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
export const pictureWords = (name: string): string => (said(name) ? `(Picture: ${said(name)})` : "(Picture)");
/** A picture the text names, counted: its place when pictures come along, else its words. */
export function pictureHere(seen: Mentions, src: string, label: string, words: string): string {
  seen.pictures++;
  if (/^(data:|[0-9a-f]{32}$)/i.test(src.length > 32 ? src.slice(0, 5) : src)) seen.inside = (seen.inside ?? 0) + 1;
  return seen.picture?.(src, label, words) ?? words;
}
export const fileWords = (name: string): string => (said(name) ? `(File: ${said(name)})` : "(File)");

/** `[[title]]`, with the words the link had when they are others. Words alone for a title a link cannot hold. */
export function wiki(title: string, label: string): string {
  const words = label.replace(/[[\]\r\n|]+/g, " ").replace(/\s+/g, " ").trim();
  if (!title.trim() || /[[\]|\n]/.test(title)) return words || title;
  return words && words.toLowerCase() !== title.trim().toLowerCase() ? `[[${title}|${words}]]` : `[[${title}]]`;
}

const LINKS = new RegExp([
  "(`+)[^\\n]*?\\1", // 1: code
  "(!?)\\[\\[([^[\\]|\\n#^]*)([#^][^[\\]|\\n]*)?(?:\\\\?\\|([^[\\]\\n]*))?\\]\\]", // 2 3 4 5: [[file#part|words]]
  "(!?)\\[([^[\\]\\n]*)\\]\\((?:<([^<>\\n]*)>|([^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*))(?:[ \\t]+\"[^\"\\n]*\")?\\)", // 6 7 8 9: [words](address "title")
].join("|"), "g");
/** Longer lines are nobody's writing: they are kept as they are, so that no file can hold the window up. */
const LINE_MOST = 50_000, CODE_LINE_MOST = 8_000;

const DATA_PICTURE = /!\[([^[\]\n]*)\]\((data:[^()\s]*)\)/g;

export function mapLinks(text: string, from: readonly string[], find: Finder, seen: Mentions): string {
  if (!text.includes("](") && !text.includes("[[")) return text;
  const clean = text.includes("](data:") ? text.replace(DATA_PICTURE, (_, label: string, src: string) => pictureHere(seen, src, label, pictureWords(label))) : text;
  return scanLines(clean).map(({ text: line, code }) => {
    if (code || !line.includes("[") || line.length > (line.includes("`") ? CODE_LINE_MOST : LINE_MOST)) return line;
    return line.replace(LINKS, (all: string, tick?: string, embed?: string, file?: string, part?: string, alias?: string, bang?: string, label?: string, angled?: string, bare?: string) => {
      if (tick !== undefined) return all;
      if (embed !== undefined) {
        const target = file?.trim() ?? "", words = alias?.trim() ?? "";
        if (embed && PICTURE.test(target)) return pictureHere(seen, target, words, pictureWords(nameOf(target)));
        const title = target ? find(target, from) : null;
        if (!title && /\.[a-z0-9]{2,5}$/i.test(target) && !NOTE_FILE.test(target)) { seen.files++; return fileWords(nameOf(target)); }
        const heading = part?.replace(/^[#^]+/, "").replace(/[#^]+/g, " ").trim() ?? "";
        // A link inside its own note has nowhere to point here.
        if (!target) return words || heading;
        const name = nameOf(target).replace(NOTE_FILE, "");
        return wiki(title && title.normalize("NFC") !== name.normalize("NFC") ? title : name, words || (heading && part?.startsWith("#") && !part.startsWith("#^") ? `${name}, ${heading}` : name));
      }
      const address = (angled ?? bare ?? "").trim(), words = label ?? "";
      if (bang && /^https?:/i.test(address)) seen.web = (seen.web ?? 0) + 1;
      if (/^(https?:|mailto:)/i.test(address)) return safeUrl(address) ? all : words;
      if (address.startsWith("#")) return words;
      if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith("//")) return bang ? pictureWords(words) : words;
      const target = decode(address.replace(/[?#].*$/, ""));
      if (bang) return pictureHere(seen, target, words, pictureWords(words || nameOf(target)));
      const title = target ? find(target, from) : null;
      if (title) return wiki(title, words);
      if (!target || NOTE_FILE.test(target) || !/\.[a-z0-9]{2,5}$/i.test(target)) return words || nameOf(target);
      seen.files++;
      return words && words !== nameOf(target) ? `${words} ${fileWords(nameOf(target))}` : fileWords(nameOf(target));
    });
  }).join("\n");
}

/** Finds a note by the path a link names: from the note's own folder, from the top, or (as Obsidian does) by its name alone. */
export function finder(notes: readonly { path: string; name: string; title: string }[]): Finder {
  const byPath = new Map<string, string>(), byName = new Map<string, string>();
  const key = (path: string): string => path.normalize("NFC").toLowerCase().replace(NOTE_FILE, "");
  for (const n of notes) {
    if (!byPath.has(key(n.path))) byPath.set(key(n.path), n.title);
    if (!byName.has(key(n.name))) byName.set(key(n.name), n.title);
  }
  return (target, from) => {
    const up: string[] = [...from];
    for (const part of target.replaceAll("\\", "/").split("/")) {
      if (part === "..") up.pop();
      else if (part && part !== ".") up.push(part);
    }
    const plain = target.replace(/^[./\\]+/, "");
    return byPath.get(key(up.join("/"))) ?? byPath.get(key(plain)) ?? byName.get(key(nameOf(plain))) ?? null;
  };
}
