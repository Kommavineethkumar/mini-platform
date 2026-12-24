// Made-up scans and photos, and PDFs built by hand around them (smallpdf.test.ts, smallpdf.ui.test.tsx).
import { deflateSync } from "node:zlib";
import { latin } from "../src/pdfpages/pdf/objects";
import type { Raster } from "../src/smallpdf/pixels/raster";

export const raw = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
export type Objects = Record<number, string>;
export function classic(objects: Objects, trailer = ""): Uint8Array {
  let out = "%PDF-1.4\n";
  const at: Record<number, number> = {}, ids = Object.keys(objects).map(Number), size = Math.max(...ids) + 1;
  for (const id of ids) { at[id] = out.length; out += `${id} 0 obj\n${objects[id]}\nendobj\n`; }
  const table = out.length;
  return raw(`${out}xref\n0 ${size}\n${[...Array(size).keys()].map((id) => (at[id] === undefined ? "0000000000 65535 f \n" : `${String(at[id]).padStart(10, "0")} 00000 n \n`)).join("")}trailer\n<< /Size ${size} /Root 1 0 R ${trailer} >>\nstartxref\n${table}\n%%EOF\n`);
}
export const stream = (data: string | Uint8Array, more = "") => { const text = typeof data === "string" ? data : latin(data); return `<< /Length ${text.length} ${more} >>\nstream\n${text}\nendstream`; };
export const flate = (data: Uint8Array) => new Uint8Array(deflateSync(data));

export const chance = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) / 0x1000000; };
/** Lines of made-up letters on warm, grainy paper; with a blue line and a red block when asked for. */
export function print(w: number, h: number, colour = false, shade = 0): Raster {
  const data = new Uint8Array(w * h * 3), next = chance(7), letters = new Uint8Array(w * h);
  // A letter is a few strokes from one place in its box to another.
  for (let top = Math.floor(h * 0.08); top < h * 0.76; top += 24) for (let left = Math.floor(w * 0.1); left < w * 0.9; left += 11) {
    if (next() < 0.17) continue;
    for (let stroke = 0; stroke < 3; stroke++) {
      const [x0, y0, x1, y1] = [next() * 8, next() * 13, next() * 8, next() * 13];
      for (let k = 0; k <= 16; k++) { const at = (top + Math.round(y0 + ((y1 - y0) * k) / 16)) * w + left + Math.round(x0 + ((x1 - x0) * k) / 16); letters[at] = letters[at + 1] = 1; }
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3, ink = letters[y * w + x];
    const blue = colour && y > h * 0.8 && y < h * 0.8 + 5 && x < w / 2, red = colour && y > h * 0.86 && y < h * 0.9 && x > w * 0.6 && x < w * 0.7, grain = (next() - 0.5) * 8, dim = 1 - (shade * x) / w;
    for (const [c, paper] of [248, 245, 236].entries()) data[i + c] = Math.min(255, Math.max(0, (blue ? [30, 40, 160][c] : red ? [200, 30, 35][c] : ink ? 45 : paper) * dim + grain));
  }
  return { data, w, h, parts: 3 };
}
export function photo(w: number, h: number): Raster {
  const data = new Uint8Array(w * h * 3), next = chance(3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = Math.min(255, Math.max(0, 128 + 70 * Math.sin(x / (30 + c * 9) + y / 50) + 45 * Math.cos(y / (17 + c * 5) - x / 80) + (next() - 0.5) * 14));
  return { data, w, h, parts: 3 };
}
/** `pages` scanned pages, each a little different. */
export const scan = (pages: number): Uint8Array => {
  const objects: Objects = { 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 3} 0 R`).join(" ")}] /MediaBox [0 0 595 842] >>` };
  const { data } = print(620, 877, true);
  for (let i = 0; i < pages; i++) { const own = data.slice(); own.set([i, 9, 9], 30); Object.assign(objects, { [3 + i * 3]: `<< /Type /Page /Parent 2 0 R /Resources << /XObject << /P ${5 + i * 3} 0 R >> >> /Contents ${4 + i * 3} 0 R >>`, [4 + i * 3]: stream("595 0 0 842 0 0 cm /P Do"), [5 + i * 3]: stream(flate(own), "/Type /XObject /Subtype /Image /Width 620 /Height 877 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode") }); }
  return classic(objects);
};
