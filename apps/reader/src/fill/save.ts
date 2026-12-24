// Fill in and sign: the filled copy. pdf.js writes the form's own answers (it knows the form's fonts, groups and little boxes), and
// pdf/write.ts everything it cannot: words and signatures on the page, letters the form's font lacks, answers fixed in place.
import type { PdfDocument } from "../pdf";
import { fieldsFrom, forFile, MAX_FIELDS, type Field } from "./fields";
import { isPlain } from "./helvetica";
import type { Filled } from "./items";
import { PdfFile, PdfProblem, standingOf, type Standing } from "./pdf/file";
import { asksPlainFont, dressField, flatten, fontsFor, placeItems, settleLooks, type Drawing } from "./pdf/write";
import type { PageRead } from "./read";

/** What of pdf.js this needs beyond reading (pdf.ts keeps to reading). */
type FormDocument = PdfDocument & {
  annotationStorage?: { setValue(id: string, v: Record<string, unknown>): void; remove(id: string): void };
  saveDocument?(): Promise<Uint8Array>;
  getFieldObjects?(): Promise<Record<string, unknown> | null>;
  getPermissions?(): Promise<number[] | null>;
};

/** Every form field of the document, page by page. A file with none answers at once. */
export async function allFields(doc: PdfDocument, stop: () => boolean = () => false): Promise<Field[]> {
  const objects = await (doc as FormDocument).getFieldObjects?.().catch(() => null), pages = new Set<number>();
  if (!objects) return [];
  for (const list of Object.values(objects)) if (Array.isArray(list)) for (const o of list.slice(0, 500)) { const p = (o as { page?: unknown } | null)?.page; if (typeof p === "number" && p >= 0 && p < doc.numPages) pages.add(p + 1); }
  const out: Field[] = [];
  for (const n of [...pages].sort((a, b) => a - b)) {
    if (stop() || out.length >= MAX_FIELDS) break;
    const page = await doc.getPage(n), vp = page.getViewport({ scale: 1 });
    out.push(...fieldsFrom(await page.getAnnotations().catch(() => []), n, vp, (r) => vp.convertToViewportRectangle(r)));
  }
  return out.slice(0, MAX_FIELDS);
}

/** What the file lets anyone do with it. pdf.js answers null when it says nothing. The numbers are the format's own (table 22). */
export interface Permits { fields: boolean; place: boolean }
export const permitsFrom = (flags: readonly number[] | null): Permits => {
  if (!flags) return { fields: true, place: true };
  const change = flags.includes(0x08), annotate = flags.includes(0x20);
  return { fields: change || annotate || flags.includes(0x100), place: change || annotate };
};
export const permitsOf = async (doc: PdfDocument): Promise<Permits> => permitsFrom((await (doc as FormDocument).getPermissions?.().catch(() => null)) ?? null);

/** How the file stands before anything is added: signed, or not to be read here at all. */
export async function lookOver(bytes: Uint8Array, password = ""): Promise<Standing & { problem: "damaged" | "locked" | null; encrypted: boolean }> {
  try { const f = await PdfFile.open(bytes, password); return { ...await standingOf(f), problem: null, encrypted: f.encrypted }; }
  catch (e) { return { signed: false, sealed: false, encrypted: false, problem: e instanceof PdfProblem && e.why === "locked" ? "locked" : "damaged" }; }
}

export interface SaveInput {
  doc: PdfDocument; bytes: Uint8Array; password?: string;
  filled: Filled; fields: readonly Field[];
  /** The pages that hold something placed, as they were read. */
  page(n: number): Promise<PageRead>;
  draw: Drawing;
  /** Make the answers part of the page. */
  fixed?: boolean;
}
export async function filledCopy({ doc, bytes, password = "", filled, fields, page, draw, fixed }: SaveInput): Promise<Uint8Array> {
  const values = forFile(fields, filled), form = doc as FormDocument, storage = form.annotationStorage;
  let base = bytes;
  if (values.size) {
    if (!storage || !form.saveDocument) throw new PdfProblem("damaged");
    try {
      for (const [id, value] of values) storage.setValue(id, { value });
      base = await form.saveDocument();
    } finally { for (const id of values.keys()) storage.remove(id); } // printing and the pages on screen go on showing the file itself
  }
  const file = await PdfFile.open(base, password), fonts = fontsFor(file, draw);
  for (const f of fields) {
    const v = values.get(f.id);
    if (typeof v === "string" && (f.kind === "text" || f.kind === "choice") && (!isPlain(v) || await asksPlainFont(file, f.id))) await dressField(file, f.id, f.options?.find((o) => o.value === v)?.label ?? v, fonts, draw);
  }
  const answered = fields.filter((f) => (f.kind === "text" || f.kind === "choice") && (values.get(f.id) ?? f.had).toString() !== "");
  if (values.size) await settleLooks(file, answered.map((f) => f.id));
  const pages = [...new Set(filled.items.map((i) => i.page))].filter((n) => n >= 1 && n <= doc.numPages).sort((a, b) => a - b);
  const plans = await Promise.all(pages.map(async (n) => { const { ref, view } = await page(n); return { ref, view, page: n, items: filled.items.filter((i) => i.page === n) }; }));
  await placeItems(file, plans, fonts, draw);
  if (fixed) await flatten(file, fonts, draw);
  await fonts.finish();
  const out = await file.save();
  // Read back before anyone gets it: a copy that does not open is worse than none.
  const again = await PdfFile.open(out, password);
  if ((await again.pages()).length < Math.min(doc.numPages, 1)) throw new PdfProblem("damaged");
  return out;
}

/** "Lease.pdf" as "Lease (filled in).pdf"; a copy of a copy is not "(filled in) (filled in)". */
export function filledName(name: string): string {
  const base = name.replace(/\.pdf$/i, "").replace(/ \(filled in\)( \d+)?$/i, "").trim() || "Form";
  return `${base} (filled in).pdf`;
}
