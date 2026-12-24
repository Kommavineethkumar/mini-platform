// Which files of the workspace folder the places of a pasted text are (@mini/kit/src/places). A log from another computer names
// files by paths that do not exist here, so they are found by the end of their path, and the list says so. A place whose file is
// not found is counted, never guessed from its name alone when the text says which folder it is in. Pure. Loaded with the list.
import type { TextPlace, TextPlaces } from "@mini/kit/src/places";
import { foldersUp, PROJECT_FILES } from "@mini/kit/src/projectScripts";

export interface HerePlace { /** From the workspace folder. */ file: string; line: number; column?: number; words: string; warning: boolean }
export interface PlacesHere {
  /** File by file, in the order the text first names each. */
  list: HerePlace[];
  /** Files that more than one file here could be: how many others there are. */
  others: ReadonlyMap<string, number>;
  /** Some name a path that several projects here have, and it is listed for each. */
  several?: boolean;
  /** Some were named by a path that is not this folder's, and matched by its end. */
  elsewhere: boolean;
  /** Places whose file is not here. */
  missing: number;
  packages: number;
  more: boolean;
}
export interface Where { /** The workspace folder's full path with "/" at the end, when a path of the text is in it. */ root?: string | null; /** The folder the text was printed in, from the workspace folder. */ folder?: string }

const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1), dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
/** How many folders and names two paths share from the end. */
function shared(a: readonly string[], b: readonly string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/** The same path in more packages than this is not listed for each; the count says how many there are. */
const MOST_ALSO = 5;

interface Match { file: string; others: number; /** The same path in other packages: which one is meant only the person can say. */ also?: readonly string[]; /** What the text had in front of the file's own path. */ front?: string; guess: boolean }

function finder(files: readonly string[], where: Where) {
  const all = new Set(files), byName = new Map<string, string[]>(), low = new Map<string, string[]>();
  for (const f of files) {
    const b = baseOf(f), l = b.toLowerCase();
    byName.set(b, [...(byName.get(b) ?? []), f]);
    low.set(l, [...(low.get(l) ?? []), f]);
  }
  /** The package a folder is in, by the project files in and above it; "" when that is the workspace folder, or none has any. */
  const packages = new Map<string, string>();
  const packageOf = (dir: string): string => {
    const known = packages.get(dir) ?? foldersUp(dir).find((d) => PROJECT_FILES.some((f) => all.has(d ? `${d}/${f}` : f))) ?? "";
    packages.set(dir, known);
    return known;
  };
  const home = where.folder ? packageOf(where.folder) : "";
  const best = (path: string, names: readonly string[], fold: boolean): (Match & { weak: boolean }) | null => {
    const want = (fold ? path.toLowerCase() : path).split("/").filter(Boolean);
    const near = names.map((file) => { const own = (fold ? file.toLowerCase() : file).split("/"); return { file, own: own.length, n: shared(own, want) }; });
    // All of the file's own path: a full path, or a tool that ran further out. The longest one shares the most.
    const outer = near.filter((c) => c.n === c.own).sort((a, b) => b.own - a.own)[0];
    if (outer) return { file: outer.file, others: 0, guess: want.length > outer.own, front: want.slice(0, want.length - outer.own).join("/"), weak: outer.own === 1 && want.length > 1 };
    // All of what the text said: a tool that ran in a folder further in. The one nearest to the top when there are several.
    const inner = near.filter((c) => c.n === want.length).sort((a, b) => a.own - b.own || a.file.localeCompare(b.file));
    if (inner[0]) {
      // The package it was printed in comes first. Without one, the same path in several packages is listed for each.
      const own = home ? inner.find((c) => packageOf(dirOf(c.file)) === home) : undefined;
      if (own) return { file: own.file, others: inner.length - 1, guess: false, weak: false };
      const seen = new Set([packageOf(dirOf(inner[0].file))]);
      const also = inner.slice(1).filter((c) => { const p = packageOf(dirOf(c.file)); return !seen.has(p) && seen.add(p); }).map((c) => c.file).slice(0, MOST_ALSO);
      return { file: inner[0].file, others: inner.length - 1, ...(also.length ? { also } : {}), guess: false, weak: false };
    }
    // A folder and the name at least, and only one file it can be: the project's own folder has another name there.
    const top = Math.max(0, ...near.map((c) => c.n)), part = near.filter((c) => c.n === top);
    return top >= 2 && part.length === 1 && part[0] ? { file: part[0].file, others: 0, guess: true, weak: false } : null;
  };
  return (p: TextPlace): (Match & { weak: boolean }) | null => {
    const sure = (file: string) => ({ file, others: 0, guess: false, weak: false });
    if (where.root && p.path.startsWith(where.root)) { const file = p.path.slice(where.root.length); return all.has(file) ? sure(file) : null; }
    const bare = p.path.replace(/^\/+/, "");
    if (!p.full) {
      const inFolder = where.folder ? `${where.folder}/${bare}` : bare;
      if (all.has(inFolder)) return sure(inFolder);
      if (home && all.has(`${home}/${bare}`)) return sure(`${home}/${bare}`); // a tool runs in its package's folder, wherever it was started
      if (all.has(bare)) return sure(bare);
    }
    return best(bare, byName.get(baseOf(bare)) ?? [], false) ?? best(bare, low.get(baseOf(bare).toLowerCase()) ?? [], true);
  };
}

export function placesHere(found: TextPlaces, files: readonly string[], where: Where = {}): PlacesHere {
  const find = finder(files, where), hits = found.places.map((p) => ({ p, m: find(p) }));
  // "/ci/shop/index.ts" is index.ts here only when nothing else in the text shows that the project was somewhere else there.
  const fronts = new Set(hits.flatMap(({ m }) => (m?.guess && !m.weak && m.front !== undefined ? [m.front] : [])));
  const groups = new Map<string, HerePlace[]>(), others = new Map<string, number>();
  let missing = 0, elsewhere = false, several = false;
  for (const { p, m } of hits) {
    if (!m || (m.weak && fronts.size && !fronts.has(m.front ?? ""))) { missing++; continue; }
    if (m.guess) elsewhere = true;
    if (m.also) several = true;
    const left = m.others - (m.also?.length ?? 0);
    for (const file of [m.file, ...(m.also ?? [])]) {
      if (left) others.set(file, left);
      const place = { file, line: p.line, ...(p.column ? { column: p.column } : {}), words: p.words, warning: p.warning };
      groups.set(file, [...(groups.get(file) ?? []), place]);
    }
  }
  return { list: [...groups.values()].flat(), others, elsewhere, ...(several ? { several } : {}), missing, packages: found.packages, more: found.more };
}

// ------------------------------------------------------------------ words

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** Under the list: what it leaves out, and what is a guess in it. */
export function notes(h: PlacesHere): string[] {
  return [
    h.several && "More than one project here has a file with this path, so each is listed.",
    h.packages > 0 && `${h.packages} more in packages.`,
    h.missing > 0 && `${n(h.missing, "place names a file that is", "places name files that are")} not in this folder.`,
    h.elsewhere && "The text names files by another folder, so they were matched by the end of their path.",
    h.more && "The text is long, so not all of it is listed.",
  ].filter((s): s is string => !!s);
}
/** What the list says when nothing of the text is here. */
export const noneWords = (h: PlacesHere): string => (h.missing || h.packages ? "None of the files it names is in this folder." : "It names no file and line.");
