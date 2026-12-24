// Photos of papers to a PDF (Labs): a PDF written by hand. One JPEG on each page, a title, and nothing else: no place, no
// camera, no names of the photos. Pure.

export interface PdfPage { /** A baseline JPEG, put in as it is. */ jpeg: Uint8Array; /** The page in points, 72 to an inch. */ width: number; height: number; /** Where the picture stands on it. Left out: all of it. */ box?: { x: number; y: number; w: number; h: number } }

/** Width, height and colours of a JPEG, read from its own header. Null when it is none. */
export function jpegFacts(bytes: Uint8Array): { w: number; h: number; parts: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const mark = bytes[at + 1] ?? 0;
    if (mark === 0xff) { at++; continue; }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      const n = (i: number) => bytes[at + i] ?? 0;
      return { h: n(5) * 256 + n(6), w: n(7) * 256 + n(8), parts: n(9) };
    }
    if (mark === 0xd9 || mark === 0xda) return null;
    const long = (bytes[at + 2] ?? 0) * 256 + (bytes[at + 3] ?? 0);
    if (long < 2) return null;
    at += 2 + long;
  }
  return null;
}

/** The JPEG with everything but the picture left out: no place, no camera, no small copy, no remarks. */
export function bareJpeg(bytes: Uint8Array): Uint8Array {
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const mark = bytes[at + 1] ?? 0, end = at + 2 + (bytes[at + 2] ?? 0) * 256 + (bytes[at + 3] ?? 0);
    if (mark === 0xda || end > bytes.length || end < at + 4) break;
    // JFIF (e0) and Adobe's note on its colours (ee) say how to read the picture.
    if (!((mark >= 0xe1 && mark <= 0xef && mark !== 0xee) || mark === 0xfe)) keep.push(bytes.subarray(at, end));
    at = end;
  }
  keep.push(bytes.subarray(at));
  return joined(keep);
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);
/** Text as a PDF holds it when it may be in any script: UTF-16, written in hex. */
const pdfText = (text: string) => `<FEFF${[...Array(text.length).keys()].map((i) => text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")).join("")}>`;
const num = (n: number) => String(Math.round(n * 100) / 100);

export function writePdf(pages: readonly PdfPage[], title: string): Uint8Array {
  if (!pages.length) throw new Error("A PDF needs a page.");
  const parts: Uint8Array[] = [], starts: number[] = [];
  let size = 0;
  const put = (...more: (string | Uint8Array)[]) => { for (const one of more) { const bytes = typeof one === "string" ? ascii(one) : one; parts.push(bytes); size += bytes.length; } };
  const object = (id: number, ...body: (string | Uint8Array)[]) => { starts[id] = size; put(`${id} 0 obj\n`, ...body, "\nendobj\n"); };
  // 1 the document, 2 its list of pages, 3 about it; then three for each page: the page, what is drawn, the picture.
  const first = (i: number) => 4 + i * 3;
  put("%PDF-1.4\n%", Uint8Array.of(0xe2, 0xe3, 0xcf, 0xd3), "\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(" ")}] >>`);
  object(3, `<< /Title ${pdfText(title)} /Producer ${pdfText("Mini")} >>`);
  for (const [i, page] of pages.entries()) {
    const facts = jpegFacts(page.jpeg), id = first(i);
    if (!facts || (facts.parts !== 1 && facts.parts !== 3)) throw new Error("A page's picture could not be used.");
    const box = page.box ?? { x: 0, y: 0, w: page.width, h: page.height }, draw = `q ${num(box.w)} 0 0 ${num(box.h)} ${num(box.x)} ${num(box.y)} cm /P Do Q`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${facts.w} /Height ${facts.h} /ColorSpace /Device${facts.parts === 1 ? "Gray" : "RGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`, page.jpeg, "\nendstream");
  }
  const count = 4 + pages.length * 3, table = size;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) put(`${String(starts[id]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return joined(parts);
}

export type Paper = "auto" | "a4" | "letter";
const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;

/** The named paper a page's shape belongs to, when it is within `slack` of it. Works lying down too. */
export function paperOf(ratio: number, slack = 0.012): "a4" | "letter" | undefined {
  const tall = ratio > 1 ? ratio : 1 / ratio, off = (p: "a4" | "letter") => Math.abs(tall / (SIZES[p][1] / SIZES[p][0]) - 1);
  const near = off("a4") <= off("letter") ? "a4" : "letter";
  return off(near) < slack ? near : undefined;
}
/**
 * The shape of a paper found in a photo, made exact when it is nearly one of the named papers. Never for a whole photo: a
 * phone's 4 by 3 is close to Letter, and would be squeezed.
 */
export function snapRatio(ratio: number): number {
  const paper = paperOf(ratio, 0.045);
  if (!paper) return ratio;
  const [w, h] = SIZES[paper];
  return ratio > 1 ? h / w : w / h;
}

/** The page for a picture of `w` by `h` pixels. Automatic: A4 or Letter where the shape says so, else a page of the picture's own shape. */
export function pageFor(w: number, h: number, paper: Paper): Omit<PdfPage, "jpeg"> {
  const wide = w > h, own = paper === "auto" ? paperOf(w / h) : paper;
  if (!own) {
    const most = Math.min(SIZES.a4[1] / Math.max(w, h), SIZES.a4[0] / Math.min(w, h));
    return { width: w * most, height: h * most };
  }
  const [short, long] = SIZES[own], width = wide ? long : short, height = wide ? short : long, k = Math.min(width / w, height / h);
  // A shape that is the paper's own fills it; any other stands in the middle.
  if (paperOf(w / h) === own) return { width, height };
  return { width, height, box: { x: (width - w * k) / 2, y: (height - h * k) / 2, w: w * k, h: h * k } };
}
