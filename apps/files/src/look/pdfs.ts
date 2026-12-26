// Quick look and details (Labs): a PDF, opened once for the pages in the large view and the facts beside them. Only the parts that are
// asked for are read, so a long one opens as fast as a short one. pdf.js is started where "Arrange PDF pages" starts it.
import { PdfPasswordError, type PdfDocument } from "../../../reader/src/pdf";
import { openBytes } from "../kinds/read";
import { putAway, showPdf } from "../pdfpages/shown";

interface Kept { doc: Promise<PdfDocument>; users: number; timer?: ReturnType<typeof setTimeout> }
const open = new Map<string, Kept>();
/** A closed one stays this long, for going back to it with one key. */
const LINGER_MS = 4000;

async function start(path: string, size: number, workspace: string | undefined): Promise<PdfDocument> {
  const { range } = openBytes(path, workspace), initial = await range(0, Math.min(size, 65_536));
  let reads = 1;
  return showPdf({ length: size, initial, get reads() { return reads; }, read: (from, to) => { reads++; return range(from, Math.min(to, size) - from); } });
}

export function holdPdf(path: string, size: number, mtime: number | null | undefined, workspace: string | undefined): { doc: Promise<PdfDocument>; free: () => void } {
  const key = `${workspace ?? ""}\n${size}\n${mtime ?? 0}\n${path}`;
  let kept = open.get(key);
  if (!kept) {
    kept = { doc: start(path, size, workspace), users: 0 };
    kept.doc.catch(() => { open.delete(key); });
    open.set(key, kept);
  }
  const mine = kept;
  clearTimeout(mine.timer);
  mine.users++;
  let freed = false;
  return {
    doc: mine.doc,
    free() {
      if (freed) return;
      freed = true;
      if (--mine.users) return;
      mine.timer = setTimeout(() => { if (mine.users || open.get(key) !== mine) return; open.delete(key); void mine.doc.then(putAway, () => {}); }, LINGER_MS);
    },
  };
}

export const pdfWhy = (e: unknown): string => e instanceof PdfPasswordError ? "This PDF is protected with a password. Open it in Reader and type the password there."
  : (e as { name?: string } | null)?.name === "Problem" || /Mini could not read|no longer in/.test((e as Error | null)?.message ?? "") ? (e as Error).message : "Its pages could not be read. The file may be damaged.";
