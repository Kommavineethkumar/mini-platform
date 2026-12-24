// Photos of papers to a PDF (Labs): which photos, in what order, what the PDF is called, and the words that say it. Pure.
import { formatBytes, nextFreeName } from "../core";
import { dayInName, type Day } from "../inside/dates";
import { suggest } from "../inside/style";
import { weakStem } from "../inside/weak";
import { parentPath, pathSafety, requireLeafName } from "../policy";
import { splitEnding } from "../pick/names";
import { turned, type Quad, type Turn } from "./geometry";
import type { Look } from "./tone";

/** Pages in one PDF, and photos looked at in one go. */
export const MAX_PAGES = 40;
/** What Mini writes in one go (host.fs), and about what a mail takes. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** A photo over this is not read (host.fs). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export interface Item { path: string; name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", png: "image/png", webp: "image/webp", bmp: "image/bmp", gif: "image/gif", avif: "image/avif", heic: "image/heic", heif: "image/heif" };
const ending = (name: string) => splitEnding(name, "file")[1].slice(1).toLowerCase();
export const photoType = (name: string): string | undefined => TYPES[ending(name)];
export const isPhoto = (item: Pick<Item, "path" | "name" | "kind"> & { blocked?: boolean }): boolean => item.kind === "file" && !!photoType(item.name) && !item.blocked && !pathSafety(item.path).blocked;

const sorter = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** The order pages were photographed in, as their names count it: IMG_9, IMG_10. */
export const inOrder = <T extends { name: string; path: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => sorter.compare(a.name, b.name) || sorter.compare(a.path, b.path));

const PAPERS = /(?<!\p{L})(scans?|scanned|receipts?|invoices?|bills?|contracts?|leases?|letters?|forms?|documents?|papers?|pages?|statements?|agreements?|permits?|certificates?|quittung(?:en)?|rechnung(?:en)?|vertrag|recibos?|facturas?|contratos?|reçus?|factures?|contrats?|ricevut[ae]|fattur[ae])(?!\p{L})/iu;
/** Names cameras, phones and scanners give. */
const CAMERA = /^(img|image|photo|dsc[nf]?|pxl|p\d{7}|mvimg|wp|cimg|sam|scan|doc|cam|\d{8})[-_ ]?\d/i;

/**
 * Photos in a folder that are likely to be of papers, going by their names and kind alone, so that opening a folder reads nothing.
 * Every photo taken with a camera counts only in a folder small enough for that to be a guess worth making; the sheet looks inside them.
 */
export function likelyPapers(items: readonly Item[]): Item[] {
  const photos = items.filter((item) => isPhoto(item) && !item.hidden && !/^(gif|bmp|avif)$/.test(ending(item.name)));
  const named = photos.filter((item) => PAPERS.test(splitEnding(item.name, "file")[0].replaceAll("_", " ")));
  const inPapers = photos.length > 0 && PAPERS.test((parentPath(photos[0]?.path ?? "").split("/").at(-1) ?? "").replaceAll("_", " "));
  const camera = photos.filter((item) => /^(jpe?g|heic|heif)$/.test(ending(item.name)) && CAMERA.test(item.name));
  if (!named.length && !inPapers && (!camera.length || camera.length > MAX_PAGES)) return [];
  const all = new Set([...named, ...(inPapers ? photos : []), ...(camera.length <= MAX_PAGES ? camera : [])]);
  return inOrder([...all]);
}

const NEAR_MS = 15 * 60 * 1000;
/** Photos most likely taken with this one: the next numbers, or the same few minutes. Nearest first in line, at most a dozen. */
export function takenWith(one: Item, items: readonly Item[]): Item[] {
  const count = (name: string) => /^(.*?)(\d+)\D*$/.exec(splitEnding(name, "file")[0]), own = count(one.name);
  const near = items.filter((item) => {
    if (item.path === one.path || !isPhoto(item) || item.hidden) return false;
    const other = count(item.name);
    if (own && other && own[1] === other[1] && Math.abs(Number(own[2]) - Number(other[2])) <= 8) return true;
    return !!one.mtime && !!item.mtime && Math.abs(one.mtime - item.mtime) <= NEAR_MS && ending(one.name) === ending(item.name);
  });
  const all = inOrder([...near, one]), at = all.indexOf(one);
  return all.slice(Math.max(0, at - 6), at + 7).filter((item) => item !== one);
}

/** What a page is made with. The corners are in shares of the photo, as it is seen the right way up. */
export interface Setup { quad: Quad; turn: Turn; look: Look }
export interface Page {
  path: string; name: string; size: number;
  state: "waiting" | "ready" | "failed";
  why?: string;
  /** The corners Mini found, to go back to; left out when no paper was found. */
  found?: Quad;
  setup: Setup;
}
/** `pages` go in, in this order. `out` are other photos close at hand, and pages the person left out. */
export interface Pack { pages: Page[]; out: Page[] }

/** The page at `from` moves to where `to` is. */
export function movePage(pages: readonly Page[], from: number, to: number): Page[] {
  const out = [...pages], [one] = out.splice(from, 1);
  if (!one || to < 0 || to > out.length) return [...pages];
  out.splice(to, 0, one);
  return out;
}
export const leaveOut = (pack: Pack, path: string): Pack => {
  const page = pack.pages.find((p) => p.path === path);
  return page ? { pages: pack.pages.filter((p) => p !== page), out: inOrder([...pack.out, page]) } : pack;
};
/** Back in: after the last page whose name comes before it, so page 2 of 3 goes between the others while they are in order. */
export function putIn(pack: Pack, path: string): Pack {
  const page = pack.out.find((p) => p.path === path);
  if (!page || pack.pages.length >= MAX_PAGES) return pack;
  const ordered = inOrder(pack.pages).every((p, i) => p === pack.pages[i]), after = ordered ? pack.pages.findIndex((p) => sorter.compare(p.name, page.name) > 0) : -1;
  return { pages: after < 0 ? [...pack.pages, page] : [...pack.pages.slice(0, after), page, ...pack.pages.slice(after)], out: pack.out.filter((p) => p !== page) };
}
export const change = (pack: Pack, path: string, next: (page: Page) => Page): Pack => ({ pages: pack.pages.map((p) => (p.path === path ? next(p) : p)), out: pack.out.map((p) => (p.path === path ? next(p) : p)) });
export const turnPage = (page: Page): Page => ({ ...page, setup: { ...page.setup, turn: turned(page.setup.turn, 90) } });
export const LOOKS: { value: Look; label: string }[] = [{ value: "clean", label: "Clean" }, { value: "colour", label: "Colour" }, { value: "photo", label: "Photo" }];
/** The look all pages share, or nothing when they differ. */
export const lookOf = (pages: readonly Page[]): Look | undefined => { const [first] = pages; return first && pages.every((p) => p.setup.look === first.setup.look) ? first.setup.look : undefined; };

// ---- the name ----

const PLACES = /^(downloads?|desktop|photos?|pictures?|images?|camera( roll)?|dcim|\d+[a-z]*|documents?|files?|new folder.*|untitled.*|inbox|uploads?|temp|tmp|misc|workspace)$/i;

/** The folder's own name, when somebody gave it one that says something: "Flat application", not "Downloads". */
export function folderTitle(folder: string): string {
  const last = folder.split("/").at(-1) ?? "";
  return last && !PLACES.test(last) && !weakStem(last) ? last : "";
}

/** The start all names share, when somebody wrote it: "Lease" of "lease page 1" and "lease page 2". */
export function sharedName(names: readonly string[]): string {
  const stems = names.map((name) => splitEnding(name, "file")[0]), [first = ""] = stems;
  if (stems.length === 1) return weakStem(first) ? "" : first;
  let n = 0;
  while (n < first.length && stems.every((s) => s[n]?.toLowerCase() === first[n]?.toLowerCase())) n++;
  let same = first.slice(0, n);
  // Not in the middle of a word or a number.
  if (stems.some((s) => /[\p{L}\p{N}]/u.test(s[n] ?? "") && /[\p{L}\p{N}]/u.test(same.at(-1) ?? "") && /\p{L}/u.test(s[n] ?? "") === /\p{L}/u.test(same.at(-1) ?? ""))) same = same.replace(/(\p{L}+|\p{N}+)$/u, "");
  same = same.replace(/[\s_-]*(?<!\p{L})(page|pages|pg|p|part|scan|seite|página|pagina|no|nr)[\s_.-]*$/iu, "").replace(/[\s_.,(#-]+$/, "").trim();
  return weakStem(same) ? "" : same;
}

/** A name for the PDF, with no ending, that nothing in the folder has. `day` is when the photos were taken. */
export function pdfName(photos: readonly string[], folder: string, inFolder: readonly string[], day?: Day): string {
  const free = (stem: string) => splitEnding(nextFreeName(`${stem}.pdf`, inFolder), "file")[0];
  const shared = sharedName(photos);
  if (shared) return free(shared);
  const good = folderTitle(folder);
  // A folder that says its own day needs no second one.
  const title = good || "Scanned pages", dated = day && !(good && dayInName(good)) ? { day, dayWanted: "must" as const } : {};
  const { all } = suggest([{ path: folder ? `${folder}/scan.pdf` : "scan.pdf", name: "scan.pdf", kind: "file" }], new Map([[folder ? `${folder}/scan.pdf` : "scan.pdf", { title, from: "", ...dated }]]), new Map([[folder, inFolder]]));
  return free(all[0]?.stem ?? title);
}

/** Why the PDF cannot have this name, or nothing. */
export function nameProblem(stem: string): string | undefined {
  const name = stem.trim().replace(/\.pdf$/i, "");
  if (!name) return "Give the PDF a name.";
  if (name.startsWith(".")) return "A name that starts with a dot would be hidden.";
  if (/[<>:"|?*]/.test(name) || [...name].some((c) => c < " ")) return 'A name cannot contain < > : " | ? or *.';
  try { requireLeafName(`${name}.pdf`); return pathSafety(name).blocked ? "This name is blocked. Choose another." : undefined; }
  catch (e) { return e instanceof Error ? e.message : "This name is not allowed."; }
}
export const fileNameOf = (stem: string): string => `${stem.trim().replace(/\.pdf$/i, "")}.pdf`;

// ---- words ----

export const pagesWord = (n: number): string => `${n} ${n === 1 ? "page" : "pages"}`;
export const sizeWords = (pages: number, bytes: number): string => `${pagesWord(pages)}, ${formatBytes(bytes)}`;
/** What was picked and cannot go in. Null when all of it can. */
export function leftWords(items: readonly Pick<Item, "path" | "name" | "kind">[]): string | null {
  const left = items.filter((item) => !isPhoto(item)), pdfs = left.filter((item) => ending(item.name) === "pdf");
  if (!left.length) return null;
  const what = left.length === 1 ? `${left[0]?.name} is` : pdfs.length === left.length ? `${left.length} PDF files are` : `${left.length} other items are`;
  return pdfs.length ? `${what} not in it. Only photos can go in here; pages of a PDF can't be added.` : `${what} not in it. Only photos can go in here.`;
}

/** How many bytes the next page may have, so that the whole PDF stays under what Mini writes in one go. What a light page leaves over goes to the rest. */
export const shareOf = (used: number, pagesLeft: number, most = MAX_PDF_BYTES): number => Math.max(0, Math.floor((most * 0.985 - 2048 - used) / Math.max(1, pagesLeft)));
