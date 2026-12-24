// Small PDFs made by hand for the tests: pages whose words are drawn, or a picture of a page.
import { deflateSync } from "node:zlib";

const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
/** One line of words: where it starts, and its size. */
export interface Drawn { x: number; y: number; text: string; size?: number }
export const line = (y: number, text: string, x = 40, size = 11): Drawn => ({ x, y, text, size });

/** A PDF of these pages. A page with no words is a picture of one, as a scanner makes it. `raw`: drawing orders as they are. */
export function pdfOf(pages: (readonly Drawn[] | { raw: string })[], { packed = true } = {}): Uint8Array {
  const objs: string[] = [], add = (s: string) => objs.push(s);
  const stream = (text: string, more = "", squeeze = packed) => {
    const data = squeeze ? deflateSync(Buffer.from(text, "latin1")).toString("latin1") : text;
    return `<< /Length ${data.length} ${squeeze ? "/Filter /FlateDecode " : ""}${more}>>\nstream\n${data}\nendstream`;
  };
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R >> >> >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add(stream("\x80".repeat(64), "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 "));
  pages.forEach((p, i) => {
    add(`<< /Type /Page /Parent 2 0 R /Contents ${6 + i * 2} 0 R >>`);
    add(stream("raw" in p ? p.raw : p.length ? p.map((d) => `BT /F1 ${d.size ?? 11} Tf ${d.x} ${d.y} Td (${esc(d.text)}) Tj ET`).join("\n") : "q 595 0 0 842 0 0 cm /Im1 Do Q"));
  });
  let out = "%PDF-1.5\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const table = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, "latin1"));
}

/** An invoice as a program draws one: its two columns apart, and the lines in no order. */
export const INVOICE = (o: { from?: string; day?: string; total?: string; to?: string } = {}): Uint8Array => pdfOf([[
  line(700, o.total ?? "\xa3120.00", 480), line(700, "Total due"), line(790, o.from ?? "Acme Supplies Ltd", 40, 16), line(790, "INVOICE", 430, 20), line(772, o.day ?? "Invoice date: 24 December 2026", 400),
  line(772, "4 Quay Street, Leeds"), line(745, o.to ?? "Bill to"), line(732, "Vinny Example Ltd"), line(715, "Paper"), line(715, "\xa3100.00", 480),
]]);
