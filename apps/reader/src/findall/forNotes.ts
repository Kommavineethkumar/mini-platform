// "Find support for this" in Notes: the passages of the person's PDFs that share words with a sentence they wrote, from the text the
// Reader kept when it looked in them (saved.ts). No PDF is read here (the worker has no PDF engine), so it is quick, and the answer
// says how many PDFs that was. A question is answered in parts: what was found in about half a second, and where to go on. The words
// are matched and ranked by the rules Notes itself uses (@mini/sdk/passages). As in the launcher (launcherFind.ts), a file that was
// changed, moved or taken back since is left out: each one is asked for before a word of it is given.
// Data only; pure but for what is passed in. Who may ask is the worker's business (kept.ts `readsLibrary`).
import { passagesIn, termsOf, WORDS_MAX } from "@mini/sdk/passages";
import type { FindDeps } from "./launcherFind";
import { basename } from "../policy";
import { loadHeads, loadPages, sameFileAs, type Head } from "./saved";

export interface PdfPassage { path: string; title: string; page: number; text: string; /** The sentence goes on before or after it. */ before?: true; after?: true; /** When the file was last changed. */ at: number }
export interface PdfPassages {
  passages: PdfPassage[];
  /** PDFs with kept text, all in all: the ones that are looked in. */
  pdfs: number;
  /** Where to go on; absent once every one was looked in. */
  next?: string;
}
export interface PassagesInput { words?: unknown; cursor?: unknown }

/** One part of an answer: how long it looks, the passages it gives, and how many of one PDF. */
const LOOK_MS = 500, MOST = 40, PER_PDF = 4;
/** A PDF of thousands of pages is left half way and gone on with in the next part. */
const CURSOR = /^(\d{1,5})(?:\.(\d{1,6}))?$/;

export async function passagesForNotes(input: PassagesInput | undefined, d: FindDeps): Promise<PdfPassages> {
  const now = d.now ?? Date.now, began = now(), terms = termsOf(typeof input?.words === "string" ? input.words.slice(0, WORDS_MAX) : "");
  const heads = [...(await loadHeads(d.kv, d.workspace)).values()].filter((h) => h.outcome === "text").sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
  const out: PdfPassages = { passages: [], pdfs: heads.length }, from = CURSOR.exec(typeof input?.cursor === "string" ? input.cursor : "");
  if (!terms.length) return out;
  let page = Number(from?.[2] ?? 0);
  for (let i = Number(from?.[1] ?? 0); i < heads.length; i++, page = 0) {
    if (out.passages.length >= MOST || (i > Number(from?.[1] ?? 0) && now() - began > LOOK_MS)) return { ...out, next: `${i}` };
    const h = heads[i] as Head, pages = (await loadPages(d.kv, d.workspace, h)) ?? [], found: { score: number; row: PdfPassage }[] = [], first = page, opened = now();
    for (; page < pages.length && (page === first || now() - opened <= LOOK_MS); page++) {
      const p = passagesIn(pages[page] ?? "", terms)[0];
      if (!p) continue;
      found.push({ score: p.score, row: { path: h.path, title: h.title || basename(h.path).replace(/\.pdf$/i, ""), page: page + 1, text: p.text, ...(p.before ? { before: true as const } : {}), ...(p.after ? { after: true as const } : {}), at: h.mtime } });
    }
    if (found.length) {
      const is = await d.stat(h.path);
      if (is && sameFileAs(h, is)) out.passages.push(...found.sort((a, b) => b.score - a.score || a.row.page - b.row.page).slice(0, PER_PDF).map((f) => f.row));
    }
    if (page < pages.length) return { ...out, next: `${i}.${page}` };
  }
  return out;
}
