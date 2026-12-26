// Cover details in a PDF: makes the covered copy and then looks for every covered word in it. What draws pages and opens the
// finished file is handed in, so the decisions are tested without a window. A copy that still holds something is never handed out.
import { PdfFile } from "../../../files/src/pdfpages/pdf/open";
import { nameOf, numberOf, Stream, type Dict } from "../../../files/src/pdfpages/pdf/objects";
import { hides, leftOn, onPage, wordsUnder, type Cover } from "./covers";
import type { Rect } from "./glyphs";
import { mentions } from "./finders";
import { folded, has, hits, needle, type Needle } from "./match";
import type { PageWords, Word } from "./page";
import { leaksIn } from "./pdf/check";
import { lettersOf, nothingUsed, pageProgram, programOf, type Uses } from "./pdf/content";
import { NotCopied, resourcesOf, writeCopy, type Chapter, type LayerWord, type Part, type Picture } from "./pdf/copy";
import { tellsNoOrder } from "./pdf/fonts";

export interface Drawn { picture: Picture; w: number; h: number; /** Words that are in the file but cannot be seen on the page. */ unseen: Set<Word> }
export interface Studio {
  /** The page as a sharp picture with these parts covered. */
  picture(p: PageWords, covers: readonly Rect[]): Promise<Drawn>;
  /** Only which of its words cannot be seen. */
  unseen(p: PageWords): Promise<Set<Word>>;
  /** Opens the copy as any reader would: the words of each page, and whether each covered part is one flat colour. */
  reopen(copy: Uint8Array, covers: ReadonlyMap<number, Rect[]>): Promise<{ words(page: number): Promise<PageWords>; flat(page: number): Promise<boolean>; pages: number; close(): void }>;
}
export interface Job {
  pages: readonly PageWords[]; covers: readonly Cover[]; bytes: Uint8Array; chapters: readonly Chapter[]; studio: Studio;
  step(what: "pages" | "check", page: number): void;
  stop(): boolean;
}
export interface Made {
  bytes: Uint8Array;
  /** Pages that are pictures now, and those that became one though nothing on them was covered. */
  pictures: number[]; also: number[];
  /** Pages where words lay hidden under something drawn over them before Mini saw the file. */
  buried: number[];
  /** Covered words that also stand somewhere the person did not cover. */
  still: { text: string; pages: number[] }[];
  chaptersGone: number;
}
export class StillThere extends Error {}
export class Halted extends Error {}

/** Every covered word, to look for: whole phrases, and of a covered part also each longer word that is nowhere else. */
export function looksFor(pages: readonly PageWords[], covers: readonly Cover[]): Needle[] {
  const out = new Map<string, Needle>(), put = (t: string) => { const l = needle(t); if (l && !out.has(l.solid)) out.set(l.solid, l); };
  const kept = new Set<string>();
  for (const p of pages) for (const w of leftOn(p, onPage(covers, p.page))) for (const part of w.text.split(/[^\p{L}\p{N}\p{M}]+/u)) kept.add(folded(part).solid);
  for (const c of covers) {
    if (c.how !== "area") put(c.text);
    const p = pages.find((o) => o.page === c.page);
    if (p) for (const line of wordsUnder(p, c.rects)) { if (c.how === "area") put(line); for (const w of line.split(/[^\p{L}\p{N}\p{M}]+/u)) { const s = folded(w).solid; if (s.length >= 4 && !kept.has(s)) put(w); } }
  }
  return [...out.values()];
}
/** Where covered words also stand uncovered, by the word. */
export function stillShown(pages: readonly PageWords[], covers: readonly Cover[], looks: readonly Needle[]): Map<string, { text: string; pages: number[]; counts: Map<number, number> }> {
  const out = new Map<string, { text: string; pages: number[]; counts: Map<number, number> }>();
  for (const p of pages) { const rects = onPage(covers, p.page); for (const look of looks) { const n = mentions(p, look).filter((m) => m.glyphs.some((g) => !hides(rects, g))).length; if (n) { const had = out.get(look.solid) ?? { text: look.text, pages: [] as number[], counts: new Map<number, number>() }; out.set(look.solid, had); had.pages.push(p.page); had.counts.set(p.page, n); } } }
  return out;
}

const steady = (n: number, by: number) => Math.round(n / by) * by;
/** A word of the unseen text. Placed on a coarse grid, so its place tells no more than the picture does. */
export function layerWord(w: Word): LayerWord {
  const u = Math.min(...w.glyphs.map((g) => g.u)), end = Math.max(...w.glyphs.map((g) => g.u + g.along)), v = w.glyphs[0]?.v ?? 0, a = (w.angle * Math.PI) / 180, from = steady(u, 2);
  return { text: w.text.normalize("NFC"), x: Math.round((from * Math.cos(a) - v * Math.sin(a)) * 10) / 10, y: Math.round((from * Math.sin(a) + v * Math.cos(a)) * 10) / 10, w: Math.max(2, steady(end - from, 2)), size: Math.max(1, Math.round(Math.max(...w.glyphs.map((g) => g.size)))), angle: w.angle };
}
/** What stands for covered words when the copy is searched, copied or read aloud. */
export const BLOCK = "███";
const layerFor = (p: PageWords, rects: readonly Rect[], unseen: ReadonlySet<Word>): LayerWord[] => {
  const lines = leftOn(p, rects).filter((w) => !unseen.has(w)).map((w) => ({ y: w.y, x: w.x, piece: w.piece, word: layerWord(w) })), marks: typeof lines = [];
  for (const r of rects) { if (r.h > 60 || marks.some((m) => Math.abs(m.x - r.x) < 4 && Math.abs(m.y - r.y) < 4)) continue; marks.push({ x: r.x, y: r.y, piece: -1, word: { text: BLOCK, x: steady(r.x, 2), y: steady(r.y + r.h * 0.79, 1), w: Math.min(24, Math.max(4, steady(r.w, 6))), size: Math.max(1, Math.round(r.h * 0.8)), angle: 0 } }); }
  // Each mark goes in among the words of its line.
  for (const m of marks) { const at = lines.findIndex((l) => Math.abs(l.y - m.y) < 4 && l.x > m.x); let end = -1; if (at < 0) lines.forEach((l, i) => { if (l.y < m.y + 4) end = i; }); lines.splice(at < 0 ? end + 1 : at, 0, m); }
  return lines.map((l) => l.word);
};

/** Of a page nobody covered anything on: why it cannot be written out again as it is, or null when it can. */
interface Look { why: string | null; uses: Uses }
function lookAt(file: PdfFile, at: number): Look {
  const page = file.pages[at], uses = nothingUsed();
  if (!page) return { why: "gone", uses };
  const src = pageProgram(file, page.dict.get("Contents"));
  if (!src) return { why: "packed", uses };
  if ((numberOf(file.get(page.dict.get("UserUnit"))) ?? 1) !== 1) return { why: "size", uses };
  for (const one of file.array(page.dict.get("Annots")) ?? []) { const note = file.dict(one), kind = nameOf(file.get(note?.get("Subtype"))); if (note && kind !== "Link" && kind !== "Popup" && !((numberOf(file.get(note.get("F"))) ?? 0) & 2)) return { why: "notes", uses }; }
  programOf(file, src, resourcesOf(file, at), uses, false);
  return { why: uses.why, uses };
}

export async function makeCopy({ pages, covers, bytes, chapters, studio, step, stop }: Job): Promise<Made> {
  const halt = () => { if (stop()) throw new Halted(); }, looks = looksFor(pages, covers), shown = stillShown(pages, covers, looks), strict = looks.filter((l) => !shown.has(l.solid)), rectsOf = (n: number) => onPage(covers, n);
  let file: PdfFile | null = null;
  // One that is locked, or damaged in a way another program mends, is drawn page by page instead.
  try { file = new PdfFile(bytes); if (file.pages.length !== pages.length) file = null; } catch { file = null; }

  const chosen = new Map<number, "picture" | "copy">(), buried = new Set<number>(), looked = new Map<number, Look>(), hidden = new Map<number, Set<Word>>();
  for (const p of pages) { if (rectsOf(p.page).length || p.cut || !file) chosen.set(p.page, "picture"); if (file) looked.set(p.page, lookAt(file, p.page - 1)); }
  for (const p of pages) if (!chosen.has(p.page)) {
    halt(); step("pages", p.page);
    const l = looked.get(p.page), blind = await studio.unseen(p);
    if (blind.size) { hidden.set(p.page, blind); if ([...blind].some((w) => w.text.length > 2)) buried.add(p.page); }
    chosen.set(p.page, !l || l.why || blind.size ? "picture" : "copy");
  }
  if (file) {
    const f = file, coveredFonts = new Set<number>(), coveredParts = new Set<number>(), areas = new Set(covers.filter((c) => c.how === "area").map((c) => c.page));
    for (const [n, l] of looked) if (rectsOf(n).length) { for (const k of l.uses.fonts.keys()) coveredFonts.add(k); if (areas.has(n) || l.why) for (const k of l.uses.parts) coveredParts.add(k); if (l.why) for (const k of fontsNamed(f, n - 1)) coveredFonts.add(k); }
    // Letters that only covered words have: a font that still draws them would say so.
    const kept = new Set(pages.flatMap((p) => leftOn(p, rectsOf(p.page)).flatMap((w) => [...w.text]))), only = new Set(pages.flatMap((p) => p.words.filter((w) => w.glyphs.some((g) => hides(rectsOf(p.page), g))).flatMap((w) => [...w.text])).filter((c) => !kept.has(c)));
    const safe = new Map<number, boolean>(), fontSafe = (num: number): boolean => {
      const had = safe.get(num);
      if (had !== undefined) return had;
      const font = f.dict(f.object(num)), letters = font && lettersOf(f, font), whole = font && !/^[A-Z]{6}\+/.test(nameOf(f.get(font.get("BaseFont"))) ?? "");
      const ok = !!font && !!letters && (whole || (tellsNoOrder(f, font) && ![...letters.map.values()].some((c) => [...c].some((d) => only.has(d)))));
      safe.set(num, ok);
      return ok;
    };
    for (const p of pages) { const l = looked.get(p.page); if (chosen.get(p.page) === "copy" && l && ([...l.uses.parts].some((k) => coveredParts.has(k)) || [...l.uses.fonts.keys()].some((k) => (coveredFonts.has(k) || sharesFile(f, k, coveredFonts)) && !fontSafe(k)) || has(l.uses.text, strict))) chosen.set(p.page, "picture"); }
  }

  const drawn = new Map<number, Part>(), titles = (all: readonly Chapter[]): Chapter[] => all.flatMap((c) => { const kids = titles(c.kids); return has(c.title, looks) ? kids : [{ ...c, kids }]; }), count = (all: readonly Chapter[]): number => all.reduce((n, c) => n + 1 + count(c.kids), 0), list = titles(chapters);
  const partOf = async (p: PageWords): Promise<Part> => {
    if (chosen.get(p.page) === "copy") return { kind: "copy", at: p.page - 1 };
    const had = drawn.get(p.page);
    if (had) return had;
    halt(); step("pages", p.page);
    const rects = rectsOf(p.page), d = await studio.picture(p, rects), left = new Set(leftOn(p, rects)), blind = [...d.unseen].filter((w) => left.has(w) && w.text.length > 2);
    if (blind.length) buried.add(p.page);
    const part: Part = { kind: "picture", w: Math.round(d.w * 100) / 100, h: Math.round(d.h * 100) / 100, picture: d.picture, words: layerFor(p, rects, new Set([...d.unseen, ...(hidden.get(p.page) ?? [])])) };
    drawn.set(p.page, part);
    return part;
  };
  const write = async (): Promise<Uint8Array> => {
    for (;;) {
      const parts: Part[] = [];
      for (const p of pages) parts.push(await partOf(p));
      halt();
      try { return await writeCopy(parts, file, list); }
      catch (e) { if (!(e instanceof NotCopied) || e.at < 0 || chosen.get(e.at + 1) !== "copy") throw e; chosen.set(e.at + 1, "picture"); }
    }
  };
  const still = new Set(shown.keys());
  let copy = await write();
  step("check", 0);
  if (leaksIn(copy, looks, still).length && file) {
    // Something on a page that was only written out again: that page becomes a picture, and all is looked through once more.
    const copies = pages.filter((p) => chosen.get(p.page) === "copy"), guilty: number[] = [];
    for (const p of copies) { halt(); if (leaksIn(await writeCopy([{ kind: "copy", at: p.page - 1 }], file, []), looks, still).length) guilty.push(p.page); }
    for (const n of guilty.length ? guilty : copies.map((p) => p.page)) chosen.set(n, "picture");
    copy = await write();
  }
  if (leaksIn(copy, looks, still).length) throw new StillThere();

  // And as anyone who opens it would see it.
  halt();
  const open = await studio.reopen(copy, new Map(pages.map((p) => [p.page, rectsOf(p.page)])));
  try {
    if (open.pages !== pages.length) throw new StillThere();
    for (const p of pages) {
      halt(); step("check", p.page);
      const now = await open.words(p.page);
      for (const look of looks) { const n = mentions(now, look).length, may = shown.get(look.solid)?.counts.get(p.page) ?? 0; if (n > may) throw new StillThere(); }
      if (rectsOf(p.page).length && !await open.flat(p.page)) throw new StillThere();
    }
  } finally { open.close(); }
  const pictures = pages.filter((p) => chosen.get(p.page) === "picture").map((p) => p.page);
  return { bytes: copy, pictures, also: pictures.filter((n) => !rectsOf(n).length), buried: [...buried].sort((a, b) => a - b), still: [...shown.values()].filter((s) => covers.some((c) => folded(c.text).solid === folded(s.text).solid)).map(({ text, pages: at }) => ({ text, pages: at })), chaptersGone: count(chapters) - count(list) };
}
/** Fonts a page has a name for, whether or not its program could be followed. */
function fontsNamed(file: PdfFile, at: number): number[] {
  const seen = new Set<Dict>(), out: number[] = [], look = (resources: Dict | undefined, depth: number): void => {
    if (!resources || seen.has(resources) || depth > 8) return;
    seen.add(resources);
    for (const v of file.dict(resources.get("Font"))?.values() ?? []) if (v && typeof v === "object" && "num" in v) out.push((v as { num: number }).num);
    for (const v of file.dict(resources.get("XObject"))?.values() ?? []) look(file.dict(file.dict(v)?.get("Resources")), depth + 1);
  };
  look(file.dict(resourcesOf(file, at)), 0);
  for (const one of file.array(file.pages[at]?.dict.get("Annots")) ?? []) look(file.dict(file.dict(file.dict(file.dict(one)?.get("AP"))?.get("N"))?.get("Resources")), 0);
  return out;
}
/** Two fonts of the file that draw from the same letters. */
function sharesFile(file: PdfFile, num: number, others: ReadonlySet<number>): boolean {
  const drawings = (n: number): unknown => { const font = file.dict(file.object(n)), down = file.dict(file.array(font?.get("DescendantFonts"))?.[0]) ?? font, look = file.dict(down?.get("FontDescriptor")); return ["FontFile", "FontFile2", "FontFile3"].map((k) => file.get(look?.get(k))).find((v) => v instanceof Stream); }, own = drawings(num);
  return !!own && [...others].some((n) => n !== num && drawings(n) === own);
}

// ---------------------------------------------------------------- what else a file carries

export interface Extras { details: boolean; attached: number; comments: number; answers: number; links: number; older: number; layers: boolean; tags: boolean; little: boolean; scripts: boolean }
/** What else is in the file that people do not see and that does not come along. Counted, never quoted. */
export function extrasOf(bytes: Uint8Array): Extras | null {
  let file: PdfFile;
  try { file = new PdfFile(bytes); } catch { return null; }
  const out: Extras = { details: false, attached: 0, comments: 0, answers: 0, links: 0, older: 0, layers: false, tags: false, little: false, scripts: false }, { root } = file;
  const info = file.dict(file.trailer.get("Info"));
  out.details = !!info && [...info.keys()].some((k) => /^(Title|Author|Subject|Keywords|Creator|Producer|Company)$/.test(k)) || root.has("Metadata");
  out.tags = !!file.dict(root.get("StructTreeRoot")); out.layers = (file.array(file.dict(root.get("OCProperties"))?.get("OCGs"))?.length ?? 0) > 0;
  const names = file.dict(root.get("Names"));
  out.scripts = !!file.dict(names?.get("JavaScript"));
  const tree = (v: Dict | undefined, depth = 0): number => (!v || depth > 20 ? 0 : (file.array(v.get("Names"))?.length ?? 0) / 2 + (file.array(v.get("Kids")) ?? []).reduce<number>((n, k) => n + tree(file.dict(k), depth + 1), 0));
  out.attached = Math.floor(tree(file.dict(names?.get("EmbeddedFiles"))));
  for (const p of file.pages) {
    if (p.dict.has("Thumb")) out.little = true;
    for (const one of file.array(p.dict.get("Annots")) ?? []) { const kind = nameOf(file.get(file.dict(one)?.get("Subtype"))); if (kind === "Link") out.links++; else if (kind === "Widget") out.answers++; else if (kind === "FileAttachment") out.attached++; else if (kind && kind !== "Popup") out.comments++; }
  }
  const tail = new TextEncoder().encode("startxref");
  let ends = 0;
  for (let i = bytes.indexOf(0x73); i >= 0; i = bytes.indexOf(0x73, i + 1)) { let n = 1; while (n < 9 && bytes[i + n] === tail[n]) n++; if (n === 9) { ends++; i += 8; } }
  // One written for the web has two of its own.
  const web = new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("/Linearized");
  out.older = Math.max(0, ends - (web ? 2 : 1));
  return out;
}
export function extrasWords(x: Extras | null, chaptersGone: number): string[] {
  const n = (k: number, one: string, many: string) => (k ? [k === 1 ? one : `${k} ${many}`] : []);
  return [...(x?.details !== false ? ["the title, author and other file details"] : []), ...n(x?.older ?? 0, "an earlier version kept inside the file", "earlier versions kept inside the file"), ...n(x?.comments ?? 0, "one comment", "comments"), ...n(x?.attached ?? 0, "one attached file", "attached files"), ...n(x?.answers ?? 0, "one form field", "form fields"), ...n(x?.links ?? 0, "one link", "links"), ...n(chaptersGone, "one bookmark", "bookmarks"), ...(x?.layers ? ["hidden layers"] : []), ...(x?.tags ? ["descriptions for screen readers"] : []), ...(x?.little ? ["small page pictures"] : []), ...(x?.scripts ? ["scripts"] : [])];
}
/** The name for the copy: never one that says what was covered. */
export function coveredName(name: string, looks: readonly Needle[]): { name: string; changed: boolean } {
  let base = name.replace(/\.pdf$/i, ""), changed = false;
  for (const l of [...looks].sort((a, b) => b.solid.length - a.solid.length)) for (let h = hits(folded(base), l)[0]; h; h = hits(folded(base), l)[0]) { base = `${base.slice(0, h.from)} ${base.slice(h.to)}`; changed = true; }
  base = (changed ? base.replace(/\s+/g, " ").replace(/\s([,.;])/g, "$1").replace(/^[\s,._–-]+|[\s,._–-]+$/g, "").replace(/\(\s*\)/g, "") : base).trim();
  return { name: `${base || "Document"} (covered).pdf`, changed };
}
