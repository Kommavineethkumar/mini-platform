// Clear out copies (Labs): which file of a set should stay, and why, in a few words. Pure.
import { parentPath } from "../policy";

export interface CopyFile { path: string; size: number; mtime?: number; /** A picture's own size in pixels. */ w?: number; h?: number }

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stemOf = (name: string) => { const dot = name.lastIndexOf("."); return dot > 0 ? name.slice(0, dot) : name; };
/** Words only, so "logo_old-v2" reads as "logo old v2". */
const wordsOf = (text: string) => text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}()]+/u).filter(Boolean).join(" ");

const NUMBERED = /\s?\((\d{1,3})\)$/;
/** What in a name says it is a copy, as the person reads it, or nothing. */
export function copySign(text: string): string | undefined {
  const words = wordsOf(text), number = NUMBERED.exec(text.trim());
  if (/(^| )\(?(copy|copie|kopie|copia|kopia|cópia)\)?( \(?\d{1,3}\)?)?$/.test(words) || /^(copy|copie|kopie|copia|cópia) (of|de|von|di) /.test(words)) return "copy";
  if (number) return `(${number[1]})`;
  if (/(^| )(backups?|bak)( |$)/.test(words)) return "backup";
  if (/(^| )old( (version|versions|files|stuff))?( \d{1,3})?$/.test(words)) return "old";
  return undefined;
}

/** The name without what marks it as a copy, so "Plan (1).md" and "Plan copy.md" both read "plan.md". */
export function plainName(name: string): string {
  const stem = stemOf(name), ending = name.slice(stem.length).toLowerCase();
  const bare = stem.normalize("NFC").toLowerCase().replace(NUMBERED, "").replace(/^copy of /, "").replace(/[\s_-]+\(?copy\)?( \d{1,3})?$/, "").trim();
  return (bare || stem.toLowerCase()) + ending;
}

export interface Marked { sign: string; /** The folder that says it; without one it is the name. */ folder?: string }
/** Why a file looks like the copy: its own name, or a folder between `root` and it. `among` holds the names beside it in the set. */
export function markedAsCopy(path: string, root = "", among: readonly string[] = []): Marked | undefined {
  const name = nameOf(path), stem = stemOf(name), sign = copySign(stem);
  if (sign) return { sign };
  // "Plan 2" is a copy only next to "Plan": alone it may well be the second plan.
  const second = /^(.+?)[ _-](\d{1,2})$/.exec(stem);
  if (second?.[1] && among.some((other) => stemOf(other).toLowerCase() === second[1]?.toLowerCase())) return { sign: second[2] ?? "" };
  const folders = parentPath(path).slice(root ? root.length + 1 : 0).split("/").filter(Boolean);
  for (const folder of folders) {
    const said = copySign(folder) ?? (/^downloads?$/i.test(folder) ? folder : undefined);
    if (said) return { sign: said, folder };
  }
  return undefined;
}

const CAMERA = /^(img|dsc|dscn|dscf|pxl|mvi|vid|gopr|image|photo|picture|scan|scanned|document|doc|file|untitled|unnamed|download|screenshot|screen shot|whatsapp image|new)$/;
/** True for a name that tells a person something: "Stall front", not "IMG_2041" or "8f3a90c2". */
export function saysSomething(name: string): boolean {
  const stem = stemOf(name).replace(NUMBERED, "");
  if (/^[0-9a-f-]{8,}$/i.test(stem) && /\d/.test(stem)) return false;
  const letters = stem.toLowerCase().replace(/\b(at|am|pm|wa\d*)\b/g, " ").replace(/[^\p{L}]+/gu, " ").trim();
  return letters.replace(/ /g, "").length >= 3 && !CAMERA.test(letters);
}

export interface About { root?: string; /** The files that stay and point to this one. */ linkedFrom: (path: string) => readonly string[] }
const depthOf = (path: string) => path.split("/").length;
const HTML_OR_NOTE = /\.(md|mdx|markdown|html?|org|rst)$/i;
/** A copied file keeps its time on some disks and is off by a moment on others. */
const older = (a: CopyFile, b: CopyFile) => !!a.mtime && !!b.mtime && b.mtime - a.mtime > 2000;

/** The files with the one to keep first: linked, not marked as a copy, a name that says something, older, then nearer the top. */
export function rank(files: readonly CopyFile[], { root = "", linkedFrom }: About): CopyFile[] {
  const names = files.map((file) => nameOf(file.path));
  const facts = new Map(files.map((file) => [file.path, {
    linked: linkedFrom(file.path).length > 0, marked: !!markedAsCopy(file.path, root, names), says: saysSomething(nameOf(file.path)),
  }]));
  // Times closer than two seconds count as one, so they are ranked by group first: a plain comparison would not be a steady order.
  const times = new Map<string, number>();
  let last: CopyFile | undefined, step = 0;
  for (const file of [...files].sort((a, b) => (a.mtime || Infinity) - (b.mtime || Infinity) || (a.path < b.path ? -1 : 1))) {
    if (last && (older(last, file) || (!!last.mtime && !file.mtime))) step++;
    times.set(file.path, step);
    last = file;
  }
  // A file whose time is not known is neither older nor newer.
  const timed = files.every((file) => file.mtime);
  return [...files].sort((a, b) => {
    const x = facts.get(a.path), y = facts.get(b.path);
    return Number(y?.linked) - Number(x?.linked) || Number(x?.marked) - Number(y?.marked) || Number(y?.says) - Number(x?.says)
      || (timed ? (times.get(a.path) ?? 0) - (times.get(b.path) ?? 0) : 0)
      || depthOf(a.path) - depthOf(b.path) || a.path.length - b.path.length || (a.path < b.path ? -1 : 1);
  });
}

/** "Linked from Plan.md and 2 more". */
export function linkedWords(docs: readonly string[]): string {
  const first = docs[0];
  if (!first) return "";
  return `${HTML_OR_NOTE.test(first) ? "Linked from" : "Named in"} ${nameOf(first)}${docs.length > 1 ? ` and ${docs.length - 1} more` : ""}`;
}

/** Why `keep` is the one that stays, said only where it is true of every other file in the set. */
export function whyKeep(keep: CopyFile, files: readonly CopyFile[], { root = "", linkedFrom }: About): string {
  const others = files.filter((file) => file.path !== keep.path), docs = linkedFrom(keep.path);
  if (docs.length) return linkedWords(docs);
  const names = files.map((file) => nameOf(file.path)), marks = others.map((file) => markedAsCopy(file.path, root, names));
  if (!markedAsCopy(keep.path, root, names) && marks.every(Boolean)) {
    const [only] = marks;
    if (marks.length > 1 || !only) return "The others look like copies";
    return only.folder !== undefined ? `The other is in “${only.folder}”` : `The other has “${only.sign}” in its name`;
  }
  if (saysSomething(nameOf(keep.path)) && others.every((file) => !saysSomething(nameOf(file.path)))) return "The clearer name";
  if (others.every((file) => older(keep, file))) return others.length > 1 ? "The oldest" : "The older one";
  if (others.every((file) => depthOf(keep.path) < depthOf(file.path))) return "Nearest the top folder";
  if (!markedAsCopy(keep.path, root, names) && marks.some(Boolean)) return "Not marked as a copy";
  return "No clear difference";
}

/** Of pictures that look alike: the most pixels, then the most bytes, then as for any copy. */
export function largest(files: readonly CopyFile[], about: About): CopyFile[] {
  const order = new Map(rank(files, about).map((file, i) => [file.path, i])), pixels = (file: CopyFile) => (file.w ?? 0) * (file.h ?? 0);
  return [...files].sort((a, b) => pixels(b) - pixels(a) || b.size - a.size || (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
}
export function whyLargest(keep: CopyFile, files: readonly CopyFile[]): string {
  const others = files.filter((file) => file.path !== keep.path), pixels = (file: CopyFile) => (file.w ?? 0) * (file.h ?? 0);
  if (others.every((file) => pixels(file) < pixels(keep))) return "The largest";
  return others.every((file) => pixels(file) < pixels(keep) || file.size < keep.size) ? "Saved with the most detail" : "No clear difference";
}
