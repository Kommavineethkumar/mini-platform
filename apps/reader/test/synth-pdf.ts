export interface SynthLink {
  rect: [number, number, number, number];
  /** An external link target. */
  uri?: string;
  /** A link to the (1-based) page `destPage` of the same document. */
  destPage?: number;
  /** A JavaScript action (what a reader must never run). */
  js?: string;
}
export interface SynthPage {
  /** Text lines, top down; without it the page reads "Page n of N" plus a paragraph. */
  lines?: string[];
  /** MediaBox width and height in points; defaults to 612 x 792. */
  size?: [number, number];
  /** The page's own /Rotate. */
  rotate?: 0 | 90 | 180 | 270;
  links?: SynthLink[];
  /** The page's drawing in place of `lines`, with /F1 for Helvetica. */
  draws?: string;
  /** The part of the paper that shows. */
  crop?: [number, number, number, number];
  /** A page pdf.js cannot open (`getPage` rejects), with a junk content stream; the other pages are unaffected. */
  broken?: true;
}

/**
 * Test helper: a valid, text-only PDF built byte by byte so the xref offsets are right. Given a number it has that many pages
 * ("Page n of N" plus a paragraph); given page specs, each page can carry its own size, /Rotate, text, link annotations and a
 * deliberately broken content stream. ASCII only (offsets are string lengths).
 */
export function synthPdf(pages: number | SynthPage[]): Uint8Array {
  const specs: SynthPage[] = typeof pages === "number" ? Array.from({ length: pages }, () => ({})) : pages;
  const count = specs.length;
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const objs: string[] = [];
  const kids: number[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  let next = 4 + count * 2; // annotation objects follow the page and content objects
  specs.forEach((spec, i) => {
    const page = 4 + i * 2, content = page + 1;
    kids.push(page);
    const [w, h] = spec.size ?? [612, 792];
    const annots = (spec.links ?? []).map((l) => {
      const action = l.uri !== undefined ? `/A << /S /URI /URI (${esc(l.uri)}) >>`
        : l.js !== undefined ? `/A << /S /JavaScript /JS (${esc(l.js)}) >>`
        : `/Dest [${4 + ((l.destPage ?? 1) - 1) * 2} 0 R /Fit]`;
      objs[next] = `<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(" ")}] /Border [0 0 0] ${action} >>`;
      return next++;
    });
    objs[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}]${spec.crop ? ` /CropBox [${spec.crop.join(" ")}]` : ""}${spec.rotate ? ` /Rotate ${spec.rotate}` : ""}`
      + ` /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}]` : ""} >>`;
    if (spec.broken) {
      // pdf.js shrugs off a damaged content stream and draws a blank page, so the page that really fails to open is one
      // whose page-tree node lists itself as its only kid ("Pages tree contains circular reference"); its content stream
      // is junk too. The page count and the other pages are unaffected.
      objs[page] = `<< /Type /Pages /Parent 2 0 R /Kids [${page} 0 R] /Count 1 >>`;
      const junk = "this is not a flate stream";
      objs[content] = `<< /Length ${junk.length} /Filter /FlateDecode >>\nstream\n${junk}\nendstream`;
      return;
    }
    const text = spec.draws ?? (spec.lines
      ? `BT /F1 12 Tf 72 ${h - 92} Td ${spec.lines.map((l, j) => `${j ? "0 -24 Td " : ""}(${esc(l)}) Tj`).join(" ")} ET`
      : `BT /F1 12 Tf 72 700 Td (Page ${i + 1} of ${count}) Tj 0 -24 Td (Synthetic body text for page ${i + 1}. It only exists to be read in slices.) Tj ET`);
    objs[content] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) { offsets[n] = out.length; out += `${n} 0 obj\n${objs[n]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/**
 * Test helper: a PDF whose pages carry exactly the given lines (one array per page). A page given `null` has no text layer at
 * all, only a filled shape, like a scan: the review fixtures use it for "a PDF without a text layer".
 */
export function synthPages(pages: (string[] | null)[]): Uint8Array {
  const objs: string[] = [];
  const kids: number[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  pages.forEach((lines, i) => {
    const page = 4 + i * 2, content = page + 1;
    kids.push(page);
    objs[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`;
    const body = lines === null
      ? "0.2 g 72 300 468 400 re f"
      : `BT /F1 12 Tf 72 700 Td ${lines.map((l, j) => `${j ? "0 -18 Td " : ""}(${esc(l)}) Tj`).join(" ")} ET`;
    objs[content] = `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) { offsets[n] = out.length; out += `${n} 0 obj\n${objs[n]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
