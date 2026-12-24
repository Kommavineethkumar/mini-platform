// Cover details in a PDF: whether a font that a copied page needs could give away what a covered page said. Many programs number
// the letters of a font in the order a document first uses them, so the numbers alone spell its first words. No DOM.
import { nameOf, Stream, type Dict } from "../../../../files/src/pdfpages/pdf/objects";
import { lettersOf, unpacked, type Get, type Letters } from "./content";

/** Letters and digits in the order of their numbers go up, as they do in a font as it was made. */
const goesUp = (order: readonly string[]): boolean => { const plain = order.filter((c) => /^[A-Za-z0-9]$/.test(c)); return plain.length >= 6 && plain.every((c, i) => i === 0 || c > (plain[i - 1] as string)); };

/** Which drawing each code has in a TrueType font, from its own table. */
export function drawingsOf(b: Uint8Array): Map<number, number> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = new Map<number, number>();
  try {
    for (let i = 0; i < v.getUint16(4); i++) {
      const at = 12 + i * 16;
      if (v.getUint32(at) !== 0x636d6170) continue;
      const cmap = v.getUint32(at + 8);
      for (let t = 0; t < v.getUint16(cmap + 2); t++) {
        const sub = cmap + v.getUint32(cmap + 4 + t * 8 + 4), format = v.getUint16(sub);
        const put = (code: number, gid: number) => { if (gid && !out.has(code)) out.set(code, gid); };
        if (format === 0) for (let c = 0; c < 256; c++) put(c, v.getUint8(sub + 6 + c));
        else if (format === 6) { const first = v.getUint16(sub + 6); for (let c = 0; c < v.getUint16(sub + 8); c++) put(first + c, v.getUint16(sub + 10 + c * 2)); }
        else if (format === 4) {
          const n = v.getUint16(sub + 6) / 2;
          for (let s = 0; s < n; s++) {
            const end = v.getUint16(sub + 14 + s * 2), start = v.getUint16(sub + 16 + n * 2 + s * 2), delta = v.getUint16(sub + 16 + n * 4 + s * 2), at2 = sub + 16 + n * 6 + s * 2, range = v.getUint16(at2);
            for (let c = start; c <= end && c < 0xffff; c++) { const g = range ? v.getUint16(at2 + range + (c - start) * 2) : c; put(c >= 0xf000 && c <= 0xf0ff ? c - 0xf000 : c, g ? (g + delta) & 0xffff : 0); }
          }
        } else return new Map();
      }
    }
  } catch { return new Map(); }
  return out;
}

/** True when nothing about how this font is put together follows the words of the document it came from. */
export function tellsNoOrder(get: Get, font: Dict): boolean {
  const kind = nameOf(get.get(font.get("Subtype"))), down = kind === "Type0" ? get.dict(get.array(font.get("DescendantFonts"))?.[0]) : font, look = get.dict(down?.get("FontDescriptor"));
  const file = ["FontFile", "FontFile2", "FontFile3"].map((k) => get.get(look?.get(k))).find((v) => v instanceof Stream);
  // Not in the file at all, or in it whole: the same for every document.
  if (!(file instanceof Stream) || !/^[A-Z]{6}\+/.test(nameOf(get.get(font.get("BaseFont"))) ?? "")) return true;
  const letters = lettersOf(get, font), codes = (l: Letters) => [...l.map].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  if (!letters || !look?.has("FontFile2")) return false;
  if (kind === "Type0") return !(get.get(down?.get("CIDToGIDMap")) instanceof Stream) && goesUp(codes(letters));
  const body = unpacked(get, file);
  if (!body || body.picture) return false;
  const gids = drawingsOf(body.bytes);
  // By drawing number, what each stands for: through the font's own table, by code or by letter.
  const byDrawing = [...letters.map].flatMap(([code, c]): [number, string][] => { const g = gids.get(code) ?? gids.get(c.codePointAt(0) ?? 0); return g ? [[g, c]] : []; }).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  return goesUp(byDrawing) && (kind !== "TrueType" || !lettersNumbered(letters));
}
/** Codes handed out from 1 on, whatever the letter. */
const lettersNumbered = ({ map }: Letters): boolean => [...map].some(([code, c]) => code < 32 && /[A-Za-z0-9]/.test(c));
