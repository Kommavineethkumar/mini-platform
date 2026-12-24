// Save what's on this page (Labs, `labsCollect`): from the raw list to what a person picks from. Two links to one file are one row, a
// picture is offered at its largest, and each has a name a person would give it. Pure.
import { sourceUrl } from "@mini/sdk";
import { extOfType, fileNameOf, fromAddress, isFile, isPicture, isProgram, isSound, isVideo, linkWords, saysNothing, sizeIn, wordsOfLeaf } from "./names";
import type { RawFile, RawMedia, RawPicture, Scan } from "./scan";

export type Kind = "documents" | "pictures" | "media";
export interface Item {
  /** Stays the same for the same file, on another visit too. */
  key: string;
  kind: Kind;
  /** The addresses to try, the best first. */
  urls: string[];
  /** What it is called, without an ending, and the ending. */
  words: string; ext: string;
  /** What the page called it, for the note. */
  said: string;
  program: boolean;
  /** Bytes, where the page says so. */
  size?: number;
  /** A picture's sides. With `larger` they are those of the one the page shows, and it leads to a larger one. */
  w?: number; h?: number; larger?: true;
  /** The picture to show in the grid: the one the page shows. */
  thumb?: string;
  /** Its host when it is not the page's. */
  host?: string;
  /** It stands in a numbered list, so its place means something. */
  ordered?: boolean;
}
export interface Found { documents: Item[]; pictures: Item[]; media: Item[] }

/** The same file however the link was made: no part after "#", and no session, signature or advert in the address. */
export const keyOf = (url: string): string => (sourceUrl(url) ?? url).split("#")[0] ?? url;
const bare = (url: string) => url.split("#")[0] ?? url;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ""; } };
const originOf = (url: string) => { try { return new URL(url).origin; } catch { return ""; } };

function fileItem(x: RawFile, common: ReadonlySet<string>): Item {
  const { leaf, ext: said } = fromAddress(x.u), given = fromAddress(`https://x.example/${encodeURIComponent(x.d)}`), ext = said || given.ext || extOfType(x.type);
  const own = common.has(x.t.trim().toLowerCase()) ? "" : linkWords(x.t), leafWords = wordsOfLeaf(leaf);
  const words = own || linkWords(x.row) || linkWords(x.more) || (x.d ? wordsOfLeaf(x.d) : "") || (saysNothing(leafWords) ? "" : leafWords) || leafWords || "File";
  const size = sizeIn(x.t) ?? sizeIn(x.row);
  return { key: keyOf(x.u), kind: "documents", urls: [bare(x.u)], words, ext, said: [own ? "" : x.row, x.t].map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean).join(": "), program: isProgram(ext), ...(size ? { size } : {}), ...(x.list ? { ordered: true } : {}) };
}
/** The picture's addresses, the largest first: where it leads to, then its sizes, then the one that shows. */
export function largestFirst(x: Pick<RawPicture, "u" | "from" | "link" | "w">): { u: string; w: number }[] {
  const all = [...(x.link ? [{ u: x.link, w: Number.POSITIVE_INFINITY }] : []), ...[...x.from, { u: x.u, w: x.w }].sort((a, b) => b.w - a.w)], seen = new Set<string>();
  return all.filter(({ u }) => { const k = bare(u); if (seen.has(k)) return false; seen.add(k); return true; });
}
function pictureItem(x: RawPicture): Item {
  const all = largestFirst(x), best = all[0] as { u: string; w: number }, { leaf, ext: said } = fromAddress(best.u), ext = isPicture(said) ? said : "";
  const own = [x.t, x.row].map(linkWords).find(Boolean), leafWords = wordsOfLeaf(leaf);
  // How large the best one is: known for a size the page names, not for one it only leads to.
  const scale = Number.isFinite(best.w) && x.w ? Math.max(1, best.w / x.w) : 0;
  return {
    key: keyOf(best.u), kind: "pictures", urls: all.slice(0, 4).map((s) => bare(s.u)), words: own || leafWords || "Picture", ext, said: (x.t || x.row).replace(/\s+/g, " ").trim(), program: false, thumb: bare(x.u),
    ...(x.w && x.h ? (scale ? { w: Math.round(x.w * scale), h: Math.round(x.h * scale) } : { w: x.w, h: x.h }) : {}), ...(best.w === Number.POSITIVE_INFINITY ? { larger: true as const } : {}),
  };
}
function mediaItem(x: RawMedia): Item {
  const { leaf, ext: said } = fromAddress(x.u), ext = isSound(said) || isVideo(said) ? said : extOfType(x.type);
  return { key: keyOf(x.u), kind: "media", urls: [bare(x.u)], words: linkWords(x.t) || wordsOfLeaf(leaf) || "Recording", ext, said: x.t.replace(/\s+/g, " ").trim(), program: false };
}

/** What the page holds, in its own order, each file once. */
export function findAll(scan: Scan): Found {
  const said = new Map<string, number>();
  for (const x of scan.items) if (x.k === "f") { const t = x.t.trim().toLowerCase(); said.set(t, (said.get(t) ?? 0) + 1); }
  // The same words on many links ("Handout") say what to press, whatever the language.
  const files = scan.items.filter((x) => x.k === "f").length, common = new Set([...said].filter(([, n]) => n >= 3 && n >= files / 4).map(([t]) => t));
  const by = new Map<string, Item>(), keys = new Set<string>(), home = originOf(scan.url), out: Found = { documents: [], pictures: [], media: [] };
  for (const x of scan.items) {
    const item = x.k === "f" ? fileItem(x, common) : x.k === "i" ? pictureItem(x) : mediaItem(x);
    // The same file under two names keeps the one that says more.
    const at = item.urls[0] ?? "", had = by.get(at);
    if (had) {
      const better = saysNothing(had.words) || had.words === wordsOfLeaf(fromAddress(had.urls[0] ?? "").leaf);
      if (better && !saysNothing(item.words)) { had.words = item.words; had.said = item.said; }
      had.size ??= item.size;
      if (item.kind === "pictures" && had.kind === "pictures" && !had.thumb && item.thumb) had.thumb = item.thumb;
      continue;
    }
    if (originOf(at) !== home) item.host = hostOf(at);
    // Two files whose addresses differ only in a part that is not kept ("?key=1", "?key=2") are told apart by name.
    if (keys.has(item.key)) item.key += ` ${item.words}`;
    while (keys.has(item.key)) item.key += "+";
    keys.add(item.key);
    by.set(at, item);
    out[item.kind].push(item);
  }
  return out;
}

/** What is ticked when the list opens for the first time: the files the page is for. Never something that runs. */
export function firstTicks(f: Found): Set<string> {
  const docs = f.documents.filter((x) => !x.program), pictures = f.pictures.length >= 3 && f.pictures.length >= docs.length ? f.pictures : [];
  const on = [...docs, ...pictures];
  return new Set((on.length ? on : f.pictures.length ? f.pictures : f.media).map((x) => x.key));
}
export const everything = (f: Found): Item[] => [...f.documents, ...f.pictures, ...f.media];
/** Rows that hold these words. */
export function matching(items: readonly Item[], query: string): Item[] {
  const q = query.trim().toLowerCase();
  return q ? items.filter((x) => `${x.words}.${x.ext} ${x.said} ${x.host ?? ""}`.toLowerCase().includes(q)) : [...items];
}
/** A document of this kind can be trusted to be one by its ending alone; anything else waits for the site's word on what it is. */
export const isKnownKind = (ext: string): boolean => isFile(ext) || isPicture(ext) || isSound(ext) || isVideo(ext);
export const shownName = (x: Pick<Item, "words" | "ext">): string => fileNameOf(x.words, x.ext);
