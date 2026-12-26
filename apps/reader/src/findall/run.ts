// One search through every PDF of the folder: the PDFs whose text is kept already first, then the others, read a few at a time, with
// what is found said as it comes. A new question ends the one before; a PDF being read then is finished and serves the new one.
// Pure but for what is passed in: the listing, the storage and the reading of one PDF.
import type { FoundPdf } from "../home/folderPdfs";
import { foldText, inside, saysAll, termsOf, type Passage, type Term } from "./match";
import { ALL_CHARS, dropPages, loadHeads, loadPages, sameFileAs, savePages, type Head, type Words, type WordsKv } from "./saved";
import { byPath, newestFirst } from "../policy";

export interface FoundDoc {
  path: string;
  /** The PDF's own title, or "". */
  title: string;
  /** Its name, folder or title has the words. */
  named: boolean;
  passages: Passage[];
  /** On how many of its pages the words stand. */
  pages: number;
}
export type Unread = "none" | "locked" | "bad";
export interface Progress {
  /** PDFs in the folder, and how many of them were looked in or could not be. */
  total: number; looked: number;
  found: FoundDoc[];
  unread: { path: string; why: Unread }[];
  /** PDFs of which only the first pages were read. */
  part: number;
  /** The folder is so large that not every PDF is listed. */
  cut: boolean;
  done: boolean;
}

export interface SearchDeps {
  list(live: () => boolean): Promise<{ pdfs: FoundPdf[]; cut: boolean }>;
  /** Read one PDF's text. Throws `gone` (a code of not_found), an AbortError when the Reader needs its place, or why it can't be read. */
  read(path: string): Promise<Words>;
  kv: WordsKv;
  workspace: string;
  now?: () => number;
}

/** PDFs read at a time, kept texts fetched at a time, and how long before the page gets its turn. */
const READ_AT_ONCE = 3, KEPT_AT_ONCE = 4, TURN_MS = 12;
/** A listing is used again for this long: a person types a word in less. */
const LIST_MS = 15_000;
/** Kept texts have this long to answer before what is found so far is shown: a list that is whole at once does not flicker. */
const WHOLE_MS = 300;
/** Letters of text held in memory between questions. */
const HELD_CHARS = 24_000_000;

interface Held { size: number; mtime: number; pages: string[]; folded: string[]; title: string; chars: number; cut?: true }
const isAbort = (e: unknown) => (e as { name?: unknown } | null)?.name === "AbortError";
const isGone = (e: unknown) => (e as { code?: unknown } | null)?.code === "not_found";
const rest = () => new Promise<void>((r) => { setTimeout(r, 0); });

export class AllPdfs {
  private run = 0;
  private listing: { at: number; pdfs: FoundPdf[]; cut: boolean } | null = null;
  private heads: Promise<Map<string, Head>> | null = null;
  private held = new Map<string, Held>();
  private heldChars = 0;
  private reading = new Map<string, Promise<Held | Unread | null>>();
  /** Files that could not be read this time: not kept, and not tried again until the file changes or the Reader is opened anew. */
  private bad = new Map<string, FoundPdf>();
  constructor(private d: SearchDeps) {}

  /** End the question being looked for. */
  stop(): void { this.run++; }
  /** List the folder again at the next question. */
  refresh(): void { this.listing = null; }

  /** Look for `typed`. `tell` hears how it goes, at most once a turn; `first` are paths looked in before others. Resolves false when it was ended. */
  async search(typed: string, first: readonly string[], tell: (p: Progress) => void): Promise<boolean> {
    const mine = ++this.run, live = () => this.run === mine, terms = termsOf(typed), now = this.d.now ?? (() => performance.now());
    if (!terms.length) return false;
    if (!this.listing || now() - this.listing.at > LIST_MS) {
      const got = await this.d.list(live);
      if (!live()) return false;
      this.listing = { at: now(), ...got };
    }
    const { pdfs, cut } = this.listing;
    this.heads ??= loadHeads(this.d.kv, this.d.workspace).catch(() => new Map<string, Head>());
    const heads = await this.heads;
    if (!live()) return false;
    const early = new Map(first.map((p, i) => [p, i]));
    const order = [...pdfs].sort((a, b) => (early.get(a.path) ?? first.length) - (early.get(b.path) ?? first.length) || newestFirst(a, b) || byPath(a.path, b.path));
    const p: Progress = { total: pdfs.length, looked: 0, found: [], unread: [], part: 0, cut, done: false };
    for (const f of order) {
      const title = heads.get(f.path)?.title ?? "";
      if (saysAll(`${f.path.replace(/\.pdf$/i, "")} ${title}`, terms)) p.found.push({ path: f.path, title, named: true, passages: [], pages: 0 });
    }
    let said = 0, quick = heads.size > 0 || this.held.size > 0;
    const began = now();
    const say = (done = false) => { if (live() && (done || (now() - said > 80 && !(quick && now() - began < WHOLE_MS)))) { said = now(); tell({ ...p, found: [...p.found], unread: [...p.unread], done }); } };
    say();
    let turn = now();
    const take = async (f: FoundPdf, got: Held | Unread | null) => {
      if (!live()) return;
      p.looked++;
      if (typeof got === "string") p.unread.push({ path: f.path, why: got });
      else if (got) { if (got.cut) p.part++; this.match(p, f, got, terms); }
      say();
      if (now() - turn > TURN_MS) { await rest(); turn = now(); }
    };
    const through = (list: FoundPdf[], atOnce: number, get: (f: FoundPdf) => Promise<Held | Unread | null>) => {
      const waiting = [...list];
      return Promise.all(Array.from({ length: atOnce }, async () => { for (let f = waiting.shift(); f && live(); f = waiting.shift()) await take(f, await get(f)); }));
    };
    const known = (f: FoundPdf) => { const h = heads.get(f.path), m = this.held.get(f.path), b = this.bad.get(f.path); return !!((h && sameFileAs(h, f)) || (m && sameFileAs(m, f)) || (b && sameFileAs(b, f))); };
    const fresh = order.filter((f) => !known(f));
    await through(order.filter(known), KEPT_AT_ONCE, async (f) => {
      const got = await this.kept(f, heads);
      if (got === null) { fresh.push(f); p.looked--; } // a part of it is missing: read again, and counted then
      return got;
    });
    quick = false;
    if (fresh.length) say();
    await through(fresh, READ_AT_ONCE, (f) => this.fetch(f, heads));
    if (!live()) return false;
    say(true);
    // What is kept of a PDF that is gone goes too. Only with the whole folder listed: one left out of a long list is still there.
    if (!cut) { const here = new Set(pdfs.map((f) => f.path)); for (const h of [...heads.values()]) if (!here.has(h.path)) { heads.delete(h.path); await dropPages(this.d.kv, this.d.workspace, h).catch(() => { /* the next search tries again */ }); } }
    return true;
  }

  private match(p: Progress, f: FoundPdf, got: Held, terms: readonly Term[]) {
    const is = inside(got.pages, got.folded, terms), at = p.found.findIndex((d) => d.path === f.path), was = p.found[at];
    if (was) p.found[at] = { ...was, title: got.title, ...is };
    else if (is.pages) p.found.push({ path: f.path, title: got.title, named: false, ...is });
  }

  /** What is known of the file without opening it; null when its text has to be read. */
  private async kept(f: FoundPdf, heads: Map<string, Head>): Promise<Held | Unread | null> {
    const m = this.held.get(f.path);
    if (m && sameFileAs(m, f)) { this.held.delete(f.path); this.held.set(f.path, m); return m; }
    const b = this.bad.get(f.path);
    if (b && sameFileAs(b, f)) return "bad";
    const h = heads.get(f.path);
    if (!h || !sameFileAs(h, f)) return null;
    if (h.outcome !== "text") return h.outcome;
    const pages = await loadPages(this.d.kv, this.d.workspace, h).catch(() => null);
    return pages && this.hold(f, { outcome: "text", title: h.title, pages, ...(h.cut ? { cut: true } : {}) });
  }

  private hold(f: FoundPdf, w: Words): Held {
    const old = this.held.get(f.path);
    if (old) { this.held.delete(f.path); this.heldChars -= old.chars; }
    const held: Held = { size: f.size, mtime: f.mtime, pages: w.pages, folded: w.pages.map(foldText), title: w.title, chars: w.pages.reduce((n, t) => n + t.length, 0), ...(w.cut ? { cut: true } : {}) };
    this.held.set(f.path, held);
    this.heldChars += held.chars;
    for (const [path, x] of this.held) { if (this.heldChars <= HELD_CHARS || path === f.path) break; this.held.delete(path); this.heldChars -= x.chars; }
    return held;
  }

  /** Read the PDF, once however many questions wait for it. Null when it is gone. */
  private fetch(f: FoundPdf, heads: Map<string, Head>): Promise<Held | Unread | null> {
    const on = this.reading.get(f.path);
    if (on) return on;
    const p = (async (): Promise<Held | Unread | null> => {
      let w: Words;
      try { w = await this.d.read(f.path); }
      catch (e) {
        // The Reader is opening a PDF: this search is over, and starts again when the person is back here.
        if (isAbort(e)) { this.stop(); return null; }
        if (isGone(e)) { this.listing = null; return null; }
        this.bad.set(f.path, f);
        return "bad";
      }
      const was = heads.get(f.path), room = ALL_CHARS - [...heads.values()].reduce((n, h) => n + (h.path === f.path ? 0 : h.chars), 0);
      if (w.pages.reduce((n, t) => n + t.length, 0) <= room) {
        await savePages(this.d.kv, this.d.workspace, f, w, was).then((h) => { heads.set(f.path, h); }, () => { /* it is read again another time */ });
      }
      return w.outcome === "text" ? this.hold(f, w) : w.outcome;
    })().finally(() => { this.reading.delete(f.path); });
    this.reading.set(f.path, p);
    return p;
  }
}
