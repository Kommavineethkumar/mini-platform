// A PDF destination's page, shared by the outline (`reading/extract.ts`) and link following (`view/follow.ts`). A
// destination comes from the PDF, so it is untrusted: a named one is looked up, an explicit one must start with a 0-based
// page number or a page ref, and the page must be one the document has. Anything else resolves to nothing rather than to
// a guess. Nothing the PDF holds or the engine returns or throws makes these reject.
import type { PdfDocument } from "./pdf";

/** The longest destination name looked up; a longer one is refused without asking the engine. */
export const MAX_DEST_NAME = 2048;

/** An object that is not an array: how pdf.js gives a page ref or a name (`{ name: "XYZ" }`) inside a destination. */
export const isRef = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);

/** The explicit destination array a destination stands for, or null. */
export async function explicitOf(doc: PdfDocument, dest: unknown): Promise<unknown[] | null> {
  if (Array.isArray(dest)) return dest;
  if (typeof dest !== "string" || dest.length > MAX_DEST_NAME) return null;
  try {
    const found: unknown = await doc.getDestination(dest);
    return Array.isArray(found) ? found : null;
  } catch { return null; }
}

/** The 1-based page an explicit destination names, or null when its first entry is neither a page number nor a ref, the
 *  ref lookup fails, or the page is outside the document. */
export async function pageOfExplicit(doc: PdfDocument, explicit: unknown[]): Promise<number | null> {
  let first: unknown;
  try { first = explicit[0]; } catch { return null; } // an entry that throws when read is not a page
  let index: unknown;
  if (typeof first === "number") index = first;
  else if (isRef(first)) {
    try { index = await doc.getPageIndex(first); } catch { return null; }
  } else return null;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= doc.numPages) return null;
  return index + 1;
}

/** The 1-based page a destination (named or explicit) points at, or null when it cannot be resolved. */
export async function pageOfDest(doc: PdfDocument, dest: unknown): Promise<number | null> {
  const explicit = await explicitOf(doc, dest);
  return explicit ? pageOfExplicit(doc, explicit) : null;
}
