// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"), where a copy comes from. Every SDK frame
// already tells the shell, by itself, when it copies or starts a drag (`seam.lifted`, nothing about what), so a passage
// copied out of a PDF and pasted into Notes beside it is on the seam between the two panes. What the Reader adds here is
// the way back: a copy or drag names the PDF it came from and the page (and, in the reading view, the paragraph), ids and
// numbers only, so the ledger's "Go to where it came from" opens that PDF at that page in this pane. For researchers, the
// hub's first audience, that is the question a pasted quote raises: where in the paper was this?
//
// A seam's place is ids only: no words, address or path (`parseSeamPlace`), and a workspace path has slashes and names
// things. So the PDF is named by a session id made here (`DocRefs`), kept in this frame's memory only, with the workspace
// it was opened in. The shell hands the place back to this pane alone, and only on the person's press; the Reader then
// opens that PDF at that page, as a hand-off with `{ path, page }` would. It never edits anything. An id from before a
// reload, or one made in another workspace, opens nothing and the Reader says so. A PDF picked from the computer or a
// shared review revision has no workspace path, so a copy from it names no place (the press still goes to the pane).
// Pure apart from `mini.seam`, which is optional: an older shell without it changes nothing.
import { mini, type SeamPlace, type SeamUi } from "@mini/sdk";
import type { Context } from "@mini/types";
import { SEAM_QUOTE_TITLE_MAX as CITE_MAX } from "@mini/types/seam";

/** Prefix of every PDF id this frame makes. */
export const DOC_REF_PREFIX = "d-";
/** PDF ids kept at most (the oldest goes first): a seam log holds 200 crossings, each from one PDF at most. */
export const DOC_REFS_MAX = 256;
const REF_RE = /^d-[a-z0-9]{8,32}$/;

function randomToken(): string {
  const a = new Uint8Array(9);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(a);
  else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Whether two workspace readings name the same workspace (and project, account, org); see `sameWorkspace` in api.ts. */
export type SameWorkspace = (a: Context | undefined, b: Context | undefined) => boolean;

interface Kept { path: string; context: Context | undefined }

/** Session ids for workspace PDFs, both ways. Random, so an id from before a reload never names another PDF. */
export class DocRefs {
  private byKey = new Map<string, string>();
  private byRef = new Map<string, Kept>();
  constructor(private random: () => string = randomToken) {}

  private static key(path: string, context: Context | undefined): string {
    return JSON.stringify([context?.org ?? "", context?.account ?? "", context?.workspace ?? "", context?.project ?? "", path]);
  }

  /** The PDF's id in workspace `context`, made the first time it is asked for. */
  refOf(path: string, context: Context | undefined): string {
    const key = DocRefs.key(path, context);
    const had = this.byKey.get(key);
    if (had) return had;
    let ref = `${DOC_REF_PREFIX}${this.random()}`;
    while (!REF_RE.test(ref) || this.byRef.has(ref)) ref = `${DOC_REF_PREFIX}${randomToken()}`;
    this.byKey.set(key, ref);
    this.byRef.set(ref, { path, context: context ? { ...context } : undefined });
    while (this.byKey.size > DOC_REFS_MAX) {
      const [oldKey, oldRef] = this.byKey.entries().next().value as [string, string];
      this.byKey.delete(oldKey); this.byRef.delete(oldRef);
    }
    return ref;
  }

  /** The PDF an id names, with the workspace it was opened in, or null when this frame never made it (or forgot it). */
  keptOf(ref: unknown): Kept | null {
    return typeof ref === "string" ? this.byRef.get(ref) ?? null : null;
  }

  clear(): void { this.byKey.clear(); this.byRef.clear(); }
  get size(): number { return this.byKey.size; }
}

/** Where in the Reader a copy or drag starts: the PDF in front, its page and, in the reading view, the paragraph's ordinal on that page. */
export interface ReaderSpot { path: string; page: number; block?: number }

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
const ordinal = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 100_000;

/** The place for `at`: `{ docRef, page, block? }`, an id and numbers only; null with no workspace PDF in front. */
export function readerPlace(at: ReaderSpot | null | undefined, refs: DocRefs, context: Context | undefined): SeamPlace | null {
  if (!at || typeof at.path !== "string" || !at.path || !whole(at.page)) return null;
  const place: SeamPlace = { docRef: refs.refOf(at.path, context), page: at.page };
  if (ordinal(at.block)) place.block = at.block;
  return place;
}

/** Say where a copy or drag from the Reader comes from (`mini.seam.place`). Returns a function that stops it. */
export function placeSeams(where: () => SeamPlace | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(where) ?? (() => {});
}

/** What "Go to where it came from" asks of the Reader: the PDF and page to open, and the paragraph's ordinal when there is one. */
export interface SeamBack { path: string; page: number; block?: number }

/**
 * View params handed back by "Go to where it came from" (`{ docRef, page, block? }`), read in workspace `context`: what to
 * open, `"gone"` when the id is one this frame no longer knows or was made in another workspace, or null when these params
 * are not a seam's place at all (a hand-off, a review, anything else is left to the Reader as before).
 */
export function seamTarget(params: unknown, refs: DocRefs, context: Context | undefined, same: SameWorkspace): SeamBack | "gone" | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as { docRef?: unknown; page?: unknown; block?: unknown };
  if (p.docRef === undefined) return null;
  const kept = refs.keptOf(p.docRef);
  if (!kept || !same(kept.context, context)) return "gone";
  return { path: kept.path, page: whole(p.page) ? p.page : 1, ...(ordinal(p.block) ? { block: p.block } : {}) };
}

/** What the Reader says when a place it handed out can no longer be opened. */
export const SEAM_GONE = "The Reader no longer knows which PDF that came from. Open it from your files.";

// ---------------------------------------------------------------- the page and paragraph a selection starts on

/** The page views draw each page as `.page[data-page]` and the reading view each page as `.rpage[data-page]`; thumbnails are not text. */
const PAGE_SEL = ".page[data-page], .rpage[data-page]";
const BLOCK_SEL = "[data-block-id]";

const elementOf = (n: Node | null | undefined): Element | null =>
  !n ? null : n.nodeType === 1 ? (n as Element) : n.parentElement;

/**
 * The page and, in the reading view, the paragraph's id where the selected passage starts inside `root`; null when there
 * is no selection there (a drag of something else, or a selection in the find field or a menu).
 */
export function selectionSpot(root: Element | null, selection: Selection | null): { page: number; blockId?: string } | null {
  if (!root || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const at = elementOf(selection.getRangeAt(0).startContainer);
  if (!at || !root.contains(at)) return null;
  const pageEl = at.closest(PAGE_SEL);
  const page = Number(pageEl?.getAttribute("data-page"));
  if (!pageEl || !root.contains(pageEl) || !whole(page)) return null;
  const blockEl = at.closest(BLOCK_SEL);
  const blockId = blockEl && pageEl.contains(blockEl) ? blockEl.getAttribute("data-block-id") ?? undefined : undefined;
  return { page, ...(blockId ? { blockId } : {}) };
}

/** A reading model's paragraphs, as far as this needs them. */
export interface BlocksOf { blocks: readonly { id: string; page: number; ordinal: number }[] }

/** The ordinal on its page of the paragraph with id `blockId`, or undefined when the model does not hold it. */
export function blockOrdinal(model: BlocksOf | null | undefined, blockId: string | undefined, page: number): number | undefined {
  if (!model || !blockId) return undefined;
  const b = model.blocks.find((x) => x.id === blockId);
  return b && b.page === page ? b.ordinal : undefined;
}

/** The id of the paragraph `ordinal` on `page`, or undefined when the model does not hold it (yet). */
export function blockIdAt(model: BlocksOf | null | undefined, page: number, ord: number | undefined): string | undefined {
  if (!model || ord === undefined) return undefined;
  return model.blocks.find((x) => x.page === page && x.ordinal === ord)?.id;
}

// ---------------------------------------------------------------- the paper and page a quote names (round seventy-two)
//
// A quote out of a PDF (the Lasso card's "Quote into Notes on the right") landed as "From Reader", since a selection in the
// Reader's own page carries no title or address. On the person's press of that row, and only with the lab on, the shell
// asks this pane `seam.cite { place }`, the place a selection here gave itself, and the Reader answers one plain line:
// the PDF's title (its file name when it has none) and the page the selection starts on, by the page's own label when the
// PDF gives one ("Deep-sea vents, p. 12", "Deep-sea vents, p. xii"). Only for a PDF this frame named in this workspace
// that is still the one open here, since the title and labels are read from it. The line passes through the shell for
// that press only; it never opens, edits or keeps anything.
export { SEAM_CITE } from "@mini/types/seam";

/** What the cite reads of the PDF open here. */
export interface CiteDoc {
  status: string; path: string; name: string; title: string; pages: number;
  model?: { pages: readonly { pageNumber: number; label?: string }[] } | null;
  preview?: { pages: readonly { pageNumber: number; label?: string }[] } | null;
}

export type ReaderCite = { ok: true; title: string } | { ok: false; reason: string };

/** `name` cut at a word so that it and `tail` fit in `max` characters together. */
function fitName(name: string, tail: string, max: number): string {
  const room = max - tail.length;
  if (name.length <= room) return name;
  const cut = name.slice(0, Math.max(0, room - 3));
  const at = cut.lastIndexOf(" ");
  return `${(at > cut.length / 3 ? cut.slice(0, at) : cut).replace(/[\s.,;:]+$/, "")}...`;
}

const oneLine = (s: string | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * The Reader's answer to `seam.cite { place }`: "Title, p. 12" for a place this frame made in workspace `context`, while
 * that PDF is the one open (`doc`); a reason otherwise.
 */
export function readerCite(input: unknown, refs: DocRefs, context: Context | undefined, same: SameWorkspace, doc: CiteDoc): ReaderCite {
  const place = input && typeof input === "object" && !Array.isArray(input) ? (input as { place?: unknown }).place : undefined;
  const back = seamTarget(place, refs, context, same);
  if (back === "gone") return { ok: false, reason: "The Reader no longer knows which PDF that came from." };
  if (!back) return { ok: false, reason: "That is not a place in the Reader." };
  if (doc.status !== "ready" || doc.path !== back.path) return { ok: false, reason: "That PDF is not open in this pane now." };
  if (back.page > doc.pages) return { ok: false, reason: "That page is not in this PDF now." };
  const pages = (doc.model ?? doc.preview)?.pages;
  const label = oneLine(pages?.find((p) => p.pageNumber === back.page)?.label).slice(0, 16) || String(back.page);
  const tail = `, p. ${label}`;
  const name = oneLine(doc.title) || oneLine(doc.name.replace(/\.pdf$/i, ""));
  if (!name) return { ok: true, title: `Page ${label}` };
  return { ok: true, title: `${fitName(name, tail, CITE_MAX)}${tail}` };
}
