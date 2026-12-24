// Make a PDF smaller (Labs): pages of a PDF and of its copy, drawn to be compared. Each file is opened once and closed with the sheet.
import { Pieces } from "../pdfpages/pdf/objects";
import { draw, putAway, show } from "../pdfpages/read";
import type { Both } from "../sendready/CompareStage";
import type { Book } from "./book";
import type { Want } from "./plan";
import { busiest } from "./spot";

type Shown = Awaited<ReturnType<typeof show>>;
/** Half as large again as on paper: large enough to judge small print by. */
const DOTS = 144, LONGEST = 3400;

export class Looker {
  private was?: { book: Book; doc: Promise<Shown> };
  private now?: { book: Book; key: string; doc: Promise<Shown> };
  private closed = false;

  private original(book: Book): Promise<Shown> {
    if (this.was?.book !== book) { this.drop(this.was?.doc); const pieces = new Pieces(); pieces.add(book.source); this.was = { book, doc: show(pieces) }; }
    return this.was.doc;
  }
  private copy(book: Book, want: Want, key: string): Promise<Shown> {
    if (this.now?.book !== book || this.now.key !== key) { this.drop(this.now?.doc); this.now = { book, key, doc: book.look(want, () => !this.closed).then(show) }; }
    return this.now.doc;
  }
  private drop(doc: Promise<Shown> | undefined) { void doc?.then(putAway, () => {}); }

  async little(book: Book, page: number): Promise<string> {
    const { canvas, page: shown } = await draw(await this.original(book), page, 200), url = canvas.toDataURL("image/jpeg", 0.85);
    shown.cleanup();
    canvas.width = canvas.height = 0;
    return url;
  }
  async both(book: Book, want: Want, key: string, page: number): Promise<Both> {
    const picture = async (doc: Shown) => {
      const own = (await doc.getPage(page + 1)).getViewport({ scale: 1 }), { canvas, ctx, page: shown } = await draw(doc, page, Math.min(LONGEST, (Math.max(own.width, own.height) / 72) * DOTS * (globalThis.devicePixelRatio || 1)));
      const { width: w, height: h } = canvas, { data } = ctx.getImageData(0, 0, w, h), blob = await new Promise<Blob | null>((ok) => { canvas.toBlob(ok, "image/png"); });
      shown.cleanup();
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error("It could not be drawn.");
      return { blob, data, w, h };
    };
    const was = await picture(await this.original(book)), now = await picture(await this.copy(book, want, key));
    return { was: was.blob, now: now.blob, ...(was.w === now.w && was.h === now.h ? { near: busiest(was.data, now.data, was.w, was.h) } : {}) };
  }
  close() { this.closed = true; this.drop(this.was?.doc); this.drop(this.now?.doc); this.was = this.now = undefined; }
}
