// Draw on the pages: what connects a PDF open in the Reader to what is drawn on it, and the saved copy to the disk. Fetched when the PDF
// has marks, or when a person starts to draw.
import { mini } from "@mini/sdk";
import { drawing, measure } from "../fill/canvas";
import { pageRead } from "../fill/read";
import { lookOver, permitsOf } from "../fill/save";
import { base64, keepBeside, keepProblem, MOST } from "../keepBeside";
import { CopySourceError } from "../accessTaken";
import type { ReaderSession } from "../session";
import { copyName, saveCopy } from "../view/save";
import { markedCopy, markedName } from "./copy";
import { DrawDesk, type DeskDeps, type Keeping } from "./desk";
import { keptBy } from "./key";
import type { Mark } from "./marks";
import { DrawStore, type DrawKv } from "./store";

function storeHere(): DrawStore | null {
  try { const kv = mini.kv as unknown as DrawKv | undefined; return kv ? new DrawStore(kv, mini.context?.workspace ?? "") : null; } catch { return null; }
}
export async function openDesk(session: ReaderSession, to: Pick<DeskDeps, "say" | "problem" | "show">): Promise<DrawDesk> {
  const path = await keptBy(session), store = storeHere();
  let marks: Mark[] = [], keeping: Keeping | undefined;
  if (path && store) try { const got = await store.load(path); ({ marks } = got); if (got.unread) keeping = "unread"; } catch { keeping = "no"; }
  return new DrawDesk({ store, path, measure, ...to }, { marks, keeping, pens: await store?.pens() });
}

export interface CopyTo {
  /** The folder in words, or null for a PDF that is not in the workspace, whose copy is downloaded. */
  folder: string | null;
  name: string;
  /** How many pages the PDF has now: a mark past them was made before another program took pages out. */
  pages: number;
  /** What stands in the way, or is good to know first. */
  check(): Promise<{ stop?: string; signed?: boolean }>;
  save(name: string, download?: boolean): Promise<{ name: string; path: string | null }>;
  open(path: string): void;
}
const HERE = "Your marks are still here.";
export function copyTo(session: ReaderSession, desk: DrawDesk): CopyTo {
  const { path, name } = session.state, inFolder = !!path && session.inThisWorkspace();
  return {
    folder: inFolder ? (path.includes("/") ? path.slice(0, path.lastIndexOf("/")).split("/").at(-1) ?? "" : "") : null,
    name: markedName(name),
    pages: session.state.pages,
    async check() {
      const { doc } = session, whole = session.wholeBytes();
      if (!doc) return {};
      const [permits, standing] = await Promise.all([permitsOf(doc), whole ? lookOver(whole, session.password) : null]);
      if (!permits.place) return { stop: `Whoever made this PDF does not allow anything to be added to it, so a copy with your marks cannot be saved. ${HERE}` };
      if (standing?.sealed) return { stop: `This PDF is certified and allows no changes, so a copy with your marks cannot be saved. ${HERE}` };
      if (standing?.problem) return { stop: `${standing.problem === "locked" ? "This PDF is locked in a way Mini cannot add to" : "This PDF is damaged"}, so a copy with your marks cannot be saved. ${HERE}` };
      return { signed: !!standing?.signed };
    },
    open: (p) => { void session.openPath(p).catch(() => {}); },
    async save(as, download) {
      const { doc } = session;
      if (!doc) throw new Error("This PDF is not open any more.");
      let out: Uint8Array;
      try { out = await markedCopy({ bytes: await session.bytes(), password: session.password, marks: desk.marks, pages: doc.numPages, page: (n) => pageRead(doc, n), draw: drawing }); }
      catch (e) { console.warn("reader: a copy with marks could not be made", e); throw new Error(`${e instanceof CopySourceError ? e.message : "The copy could not be made from this PDF."} ${HERE}`); }
      if (inFolder && !download) {
        if (out.length > MOST) throw new Error("This PDF is too large to be saved beside the original. You can download the copy instead.");
        try { return await keepBeside({ beside: path, name: as, data: base64(out) }); } catch (e) { throw new Error(keepProblem(e)); }
      }
      const file = copyName(as);
      if (!saveCopy(out, file)) throw new Error(`The copy could not be downloaded. ${HERE}`);
      return { name: file, path: null };
    },
  };
}
