// Where a file belongs, going by its name alone: the folder that already holds others named like it ("Northwind Energy bill
// 2026-11.pdf" beside "… 2026-12.pdf"). Pure: it is handed names and places, never what is in a file.
import { MONTHS } from "../tidy/plan";

export interface Known { path: string; mtime?: number | null; size?: number }
export interface Place {
  /** The folder. The workspace folder itself is never one: what lies loose there was not put away. */
  folder: string;
  /** How many files in it are named like this one. */
  like: number;
}

/** Words that say what made a file and not what it is. A name of nothing else says nothing about where it belongs. */
const GENERIC = new Set(("img image images photo photos picture pic pxl dsc dscn dcim vid video mov mvi gopr snapchat whatsapp signal screenshot screen shot scan scanned "
  + "document documents doc file untitled unnamed new copy final draft version download downloads attachment page the and for from with of to at in on by my your am pm").split(" "));
const MONTH_WORDS = new Set(MONTHS.flatMap((month) => [month.toLowerCase(), month.slice(0, 3).toLowerCase()]).concat("sept"));
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const COPY = /(?: ?\(\d{1,3}\)| copy(?: \d{1,3})?)$/i;
const split = (name: string): [stem: string, ending: string] => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot + 1).toLowerCase()] : [name, ""];
};

/** The name without what a second download adds: "bill (1).pdf" is "bill.pdf". */
export function firstName(name: string): string {
  const [stem, ending] = split(name), bare = stem.replace(COPY, "") || stem;
  return ending ? `${bare}.${ending}` : bare;
}

/** What stays the same from one of its kind to the next: its words without numbers, months and copy marks, and its ending. Or nothing. */
export function shapeOf(name: string): string | undefined {
  const [stem, ending] = split(firstName(name));
  const words = (stem.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).filter((word) => !MONTH_WORDS.has(word));
  // One telling word is enough ("Payslip"); a single letter, or what a camera or a scanner calls everything, is not.
  // A word of two is one in scripts that write without spaces, but "v2" and "de" are no reason to move a file.
  const tells = words.some((word) => !GENERIC.has(word) && (word.length >= 3 || (word.length === 2 && /[^\p{Script=Latin}]/u.test(word))));
  return tells ? `${words.join(" ")}.${ending === "jpeg" ? "jpg" : ending}` : undefined;
}

/** The years a name speaks of: "2026", or the start of a date written as 20261204. */
const yearsIn = (text: string) => new Set((text.match(/\d+/g) ?? []).filter((run) => /^(?:19|20)\d\d(?:(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01]))?$/.test(run)).map((run) => run.slice(0, 4)));

/** Fewer than this many alike is chance. */
export const LEAST = 2;
/** A place things pass through is never where a file belongs. */
const PASSING = /^(?:downloads?|desktop|inbox|temp|tmp|trash)$/i;

export interface Shelves { places(path: string): Place[]; /** How many others in the file's own folder are named like it. */ beside(path: string): number }

/** Look through every file once; then ask for one file after the other. */
export function shelvesOf(files: readonly Known[]): Shelves {
  const byShape = new Map<string, Map<string, { names: Set<string>; newest: number }>>();
  for (const file of files) {
    const shape = shapeOf(leaf(file.path));
    if (!shape) continue;
    const folders = byShape.get(shape) ?? new Map<string, { names: Set<string>; newest: number }>(), folder = folderOf(file.path);
    const held = folders.get(folder) ?? { names: new Set<string>(), newest: 0 };
    // A file and its copy are one.
    held.names.add(firstName(leaf(file.path)).toLowerCase()); held.newest = Math.max(held.newest, file.mtime ?? 0);
    folders.set(folder, held); byShape.set(shape, folders);
  }
  const held = (path: string) => byShape.get(shapeOf(leaf(path)) ?? "");
  return {
    places(path) {
      const years = yearsIn(leaf(path)), own = folderOf(path);
      return [...held(path) ?? []]
        .filter(([folder, { names }]) => folder && folder !== own && names.size >= LEAST && !PASSING.test(leaf(folder)))
        .filter(([folder]) => {
          // A folder for one year takes that year's files: "Bills/2025" is no place for a bill of 2026.
          const kept = yearsIn(folder);
          return !kept.size || !years.size || [...years].some((year) => kept.has(year));
        })
        .sort(([a, x], [b, y]) => y.newest - x.newest || y.names.size - x.names.size || (a < b ? -1 : 1))
        .map(([folder, { names }]) => ({ folder, like: names.size }));
    },
    beside: (path) => Math.max(0, (held(path)?.get(folderOf(path))?.names.size ?? 0) - 1),
  };
}

/** The few folders that fit most of `paths`, best first. One that fits under half of them is no help for all. */
export function placesFor(shelves: Shelves, paths: readonly string[], most = 3): Place[] {
  const all = new Map<string, Place & { fits: number; at: number }>();
  for (const path of paths) shelves.places(path).forEach((place, at) => {
    const seen = all.get(place.folder) ?? { ...place, fits: 0, at };
    all.set(place.folder, { ...seen, like: Math.max(seen.like, place.like), at: Math.min(seen.at, at), fits: seen.fits + 1 });
  });
  return [...all.values()].filter((place) => place.fits * 2 >= paths.length).sort((a, b) => b.fits - a.fits || a.at - b.at || b.like - a.like).slice(0, most).map(({ folder, like }) => ({ folder, like }));
}

export interface Away { path: string; name: string; /** Why it is not ticked from the start, in words. */ note?: string }
export interface AwayGroup { folder: string; /** The most files alike that any of these found there. */ like: number; files: Away[] }

/** Each loose file with the folder it belongs in, folder by folder, and the files no folder was found for. */
export function awayPlan(loose: readonly { path: string; name: string; size: number }[], files: readonly Known[]): { groups: AwayGroup[]; none: string[] } {
  const shelves = shelvesOf(files), there = new Map(files.map((file) => [file.path.toLowerCase(), file]));
  const here = new Map(loose.map((file) => [file.name.toLowerCase(), file]));
  const groups = new Map<string, AwayGroup>(), none: string[] = [];
  for (const file of loose) {
    const [best, second] = shelves.places(file.path);
    if (!best) { none.push(file.name); continue; }
    const at = (name: string) => there.get(`${best.folder}/${name}`.toLowerCase());
    const first = firstName(file.name), twin = first !== file.name ? here.get(first.toLowerCase()) : undefined, beside = shelves.beside(file.path);
    const note = at(file.name) ? "The name is there already" : at(first)?.size === file.size || twin?.size === file.size ? "Maybe a copy"
      : beside >= best.like ? "More like it are here" : second ? `Could also go in ${leaf(second.folder)}` : undefined;
    const group = groups.get(best.folder) ?? { folder: best.folder, like: 0, files: [] };
    group.like = Math.max(group.like, best.like);
    group.files.push({ path: file.path, name: file.name, ...(note ? { note } : {}) });
    groups.set(best.folder, group);
  }
  return { groups: [...groups.values()].sort((a, b) => b.files.length - a.files.length || (a.folder < b.folder ? -1 : 1)), none };
}
