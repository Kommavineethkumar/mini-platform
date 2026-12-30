// Cover details in a PDF: what connects a PDF open in the Reader to a desk to cover it on, and the covered copy to the disk.
import { permitsOf } from "../fill/save";
import { base64, keepBeside, keepProblem, MOST } from "../keepBeside";
import { loadOutline } from "../reading/extract";
import type { PdfOutlineNode } from "../reading/queries";
import { CopySourceError } from "../accessTaken";
import type { ReaderSession } from "../session";
import { copyName, saveCopy } from "../view/save";
import { CoverDesk } from "./desk";
import { coveredName, extrasOf, extrasWords, Halted, looksFor, makeCopy, StillThere, type Made } from "./make";
import { has, type Needle } from "./match";
import type { Chapter } from "./pdf/copy";
import { readWords } from "./read";
import { studioFor } from "./studio";

/** A desk to cover this PDF on; or, in words, why it cannot be covered. */
export async function openDesk(session: ReaderSession, to: { say(t: string): void; show(page: number, y: number, x: number): void }): Promise<CoverDesk | string> {
  const { doc } = session;
  if (!doc) return "Open a PDF first.";
  if (!(await permitsOf(doc)).place) return "Whoever made this PDF does not allow changes to it, so details in it cannot be covered here.";
  const desk: CoverDesk = new CoverDesk({ pages: doc.numPages, read: (n) => readWords(doc, n), say: to.say, show: (page, y, x) => { const p = desk.pages.get(page); to.show(page, Math.max(0, (y - 120) / (p?.height ?? 842)), Math.max(0, (x - 70) / (p?.width ?? 595))); } });
  return desk;
}

export interface Ready extends Made { looks: Needle[]; name: string; renamed: boolean; left: string[]; large: boolean }
export interface CoverSave {
  /** The folder in words, or null for a PDF from the computer, whose copy is downloaded. */
  folder: string | null;
  /** The original asks for a password; the copy does not. */
  locked: boolean;
  make(step: (what: "pages" | "check", page: number) => void, stop: () => boolean): Promise<Ready>;
  /** The covered word a name for the copy still holds, if any. */
  tells(name: string, looks: readonly Needle[]): string | undefined;
  save(copy: Ready, name: string, download: boolean): Promise<{ name: string; path: string | null }>;
  open(path: string): void;
}
const chaptersOf = (all: readonly PdfOutlineNode[]): Chapter[] => all.flatMap((n) => { const kids = chaptersOf(n.items ?? []); return n.page ? [{ title: n.title, page: n.page, kids }] : kids; });

export function saverFor(session: ReaderSession, desk: CoverDesk): CoverSave {
  const { path, name } = session.state, inFolder = !!path && session.inThisWorkspace();
  return {
    folder: inFolder ? (path.includes("/") ? path.slice(0, path.lastIndexOf("/")).split("/").at(-1) ?? "" : "") : null,
    locked: !!session.password,
    tells: (as, looks) => has(as.replace(/\.pdf$/i, ""), looks)?.text,
    async make(step, stop) {
      const { doc } = session;
      if (!doc) throw new Error("This PDF is not open any more.");
      const pages = desk.all(), covers = desk.covers;
      if (pages.length !== doc.numPages) throw new Error("Some pages could not be read, so a covered copy could not be made.");
      let made: Made, bytes: Uint8Array;
      try {
        bytes = await session.bytes();
        const chapters = chaptersOf(await loadOutline(doc).catch(() => []));
        made = await makeCopy({ pages, covers, bytes, chapters, studio: studioFor(doc), step, stop });
      } catch (e) {
        if (e instanceof Halted) throw e;
        if (e instanceof StillThere) throw new Error("Mini looked through the copy and could still find something you covered, so nothing was saved. Your PDF is as it was.");
        if (e instanceof CopySourceError) throw new Error(`${e.message} Nothing was saved.`);
        // Never what was being covered: only that it failed.
        console.warn("reader: a covered copy could not be made");
        throw new Error("A covered copy could not be made from this PDF. Nothing was saved.");
      }
      const looks = looksFor(pages, covers), as = coveredName(name, looks);
      return { ...made, looks, name: as.name, renamed: as.changed, left: extrasWords(extrasOf(bytes), made.chaptersGone), large: made.bytes.length > MOST };
    },
    async save(copy, as, download) {
      if (inFolder && !download) { try { return await keepBeside({ beside: path, name: as, data: base64(copy.bytes) }); } catch (e) { throw new Error(keepProblem(e)); } }
      const file = copyName(as);
      if (!saveCopy(copy.bytes, file)) throw new Error("The copy could not be downloaded. What you covered is still here.");
      return { name: file, path: null };
    },
    open: (p) => { void session.openPath(p).catch(() => {}); },
  };
}
