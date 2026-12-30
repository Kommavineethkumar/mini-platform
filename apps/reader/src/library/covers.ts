// The covers of the library: a small picture of each PDF's first page, drawn on this device and kept, so a shelf of a hundred shows at
// once. One is made while its PDF is open, or for a PDF whose card has come into sight, one after another and only while the start
// screen is showing. A PDF that cannot be drawn (a password, a file that is gone) has a cover of paper with its title (Cover.tsx).
import { docKey } from "../core";
import type { PdfDocument } from "../pdf";
import type { ReaderSession } from "../session";
import { getAll, type Kv } from "./store";

/** Twice the width of a card on an ordinary screen. */
const WIDTH = 300, TALLEST = 1.6;
const AGAIN_MS = 86_400_000;
export interface Picture { src: string; /** Height over width. */ tall: number }
interface Stored { v: 1; src: string; tall: number; at: number }

export const COVER_PREFIX = "mini.reader.cover.v1:";
export const coverKey = (workspace: string, path: string): string => `${COVER_PREFIX}${encodeURIComponent(workspace)}:${docKey(path).slice(-16)}`;
export function readCover(raw: unknown): (Picture & { at: number }) | null {
  const r = raw as Partial<Stored> | null | undefined;
  return r?.v === 1 && typeof r.src === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(r.src) && typeof r.tall === "number" && r.tall > 0.1 && r.tall < 10
    ? { src: r.src, tall: r.tall, at: typeof r.at === "number" ? r.at : 0 } : null;
}

/** The first page as a picture, on white paper whatever the reading mode. A page taller than a book is cut at its foot. */
export async function drawCover(doc: Pick<PdfDocument, "getPage">): Promise<Picture | null> {
  const page = await doc.getPage(1), plain = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: WIDTH / Math.max(1, plain.width) });
  const tall = Math.min(TALLEST, viewport.height / viewport.width), canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = Math.max(1, Math.round(WIDTH * tall));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  try {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const src = canvas.toDataURL("image/jpeg", 0.8);
    return src.startsWith("data:image/") ? { src, tall } : null;
  } finally { canvas.width = 0; canvas.height = 0; }
}

/** The covers of one workspace. A card asks for its own; it is told when there is one. */
export class Covers {
  private got = new Map<string, Picture | null>();
  private wanted = new Set<string>();
  private toMake: string[] = [];
  private heard = new Map<string, Set<() => void>>();
  private asking = false;
  private making = false;
  private gone = false;
  private on = false;
  constructor(private kv: Kv, private workspace: string, private session: ReaderSession) {}

  /** The cover, null when it has none, undefined while that is not known. */
  at(path: string): Picture | null | undefined { return this.got.get(path); }
  listen(path: string, f: () => void): () => void {
    const all = this.heard.get(path) ?? new Set();
    all.add(f);
    this.heard.set(path, all);
    return () => { all.delete(f); };
  }
  private set(path: string, p: Picture | null): void { this.got.set(path, p); for (const f of this.heard.get(path) ?? []) f(); }

  /** A card is in sight. Cards that come into sight together are read together. */
  want(path: string): void {
    if (this.got.has(path) || this.wanted.has(path) || this.gone) return;
    this.wanted.add(path);
    if (this.asking) return;
    this.asking = true;
    setTimeout(() => void this.ask(), 0);
  }
  private async ask(): Promise<void> {
    const list = [...this.wanted];
    this.wanted.clear();
    this.asking = false;
    const kept = await getAll(this.kv, list.map((p) => coverKey(this.workspace, p)), this.workspace).catch(() => new Map<string, unknown>());
    if (this.gone) return;
    for (const p of list) {
      const c = readCover(kept.get(coverKey(this.workspace, p)));
      if (c) this.set(p, c); else this.toMake.push(p);
    }
    void this.make();
  }
  /** The start screen is showing: covers that are missing are drawn. Opening a PDF ends that at once (session.ts `aside`). */
  work(on: boolean): void { this.on = on; if (on) void this.make(); }
  private async make(): Promise<void> {
    if (this.making) return;
    this.making = true;
    try {
      while (this.on && !this.gone) {
        const path = this.toMake.shift();
        if (path === undefined) return;
        if (this.got.get(path)) continue;
        try {
          const made = await this.session.aside({ path }, (doc) => drawCover(doc), () => !this.on || this.gone);
          this.keep(path, made);
        } catch (e) {
          // Put away because a PDF was opened: its turn comes again. Anything else is this PDF's own trouble.
          if ((e as Error | null)?.name === "AbortError") { if (!this.gone) this.toMake.push(path); if (this.on) await new Promise((r) => setTimeout(r, 400)); }
          else this.set(path, null);
        }
      }
    } finally { this.making = false; }
  }
  private keep(path: string, p: Picture | null): void {
    this.set(path, p);
    if (p) void this.kv.set(coverKey(this.workspace, path), { v: 1, ...p, at: Date.now() } satisfies Stored, this.workspace).catch(() => { /* drawn again next time */ });
  }
  /** The PDF at `path` is open: its cover is drawn from it, once a day, as the file may have changed. One with a password has none: its
   *  first page would be in sight, and in storage, for anyone. */
  async fromOpen(path: string, doc: Pick<PdfDocument, "getPage">, locked = false): Promise<void> {
    if (locked) { this.set(path, null); this.forget([path]); return; }
    const kept = readCover(await this.kv.get(coverKey(this.workspace, path), this.workspace).catch(() => null));
    if (this.gone || (kept && Date.now() - kept.at < AGAIN_MS)) return;
    const made = await drawCover(doc).catch(() => null);
    if (made && !this.gone) this.keep(path, made);
  }
  /** Taken out of the library: its picture goes too. */
  forget(paths: readonly string[]): void { for (const p of paths) void this.kv.delete(coverKey(this.workspace, p), this.workspace).catch(() => {}); }
  close(): void { this.gone = true; this.heard.clear(); }
}
