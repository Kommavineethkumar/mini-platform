// A note's diagrams as pictures, for the places that take no drawing: a mail, a document, Word. Drawn at twice their size on
// white, so they are sharp on paper and can be read in a dark mail too. One that can't be made is left out, and is written in words.
import { drawDiagram, isDiagram } from "./diagram";
import { markup } from "./el";

export interface Picture { data: string; w: number; h: number }
export type Pictures = ReadonlyMap<string, Picture>;

/** The text of each diagram in the note, also of those inside a box. */
export function diagramsIn(text: string): string[] {
  const out = new Set<string>();
  let open: { mark: string; quote: number; body: string[] | null } | null = null;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^(?:\s{0,3}>\s?)+/, ""), quote = raw.length - line.length, m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    // A quote that ends closes the block in it.
    if (open?.quote && !quote) open = null;
    if (open) {
      if (m?.[1]?.startsWith(open.mark) && !m[2]?.trim()) { if (open.body) out.add(open.body.join("\n")); open = null; } else open.body?.push(line);
    } else if (m) open = { mark: m[1] ?? "", quote, body: isDiagram(m[2]?.trim().split(/\s+/)[0]) ? [] : null };
  }
  return [...out];
}

const SCALE = 2, MOST = 6000;
async function pictureOf(source: string): Promise<Picture> {
  const { svg, w, h } = drawDiagram(source), pad = 12, W = w + 2 * pad, H = h + 2 * pad, scale = Math.min(SCALE, MOST / W, MOST / H);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup({ ...svg, a: { ...svg.a, style: undefined, color: "#1c1d22" } }))}`; // style-ok: ink on the picture's own white
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
  const on = canvas.getContext("2d");
  if (!on) throw new Error("no canvas");
  on.fillStyle = "#ffffff"; // style-ok: the picture's own white
  on.fillRect(0, 0, canvas.width, canvas.height);
  on.drawImage(img, pad * scale, pad * scale, w * scale, h * scale);
  return { data: canvas.toDataURL("image/png"), w: W, h: H };
}
/** Never fails: a diagram whose picture could not be made is not in the answer. */
export async function diagramPictures(text: string): Promise<Pictures> {
  const got = await Promise.all((text.includes("mermaid") ? diagramsIn(text) : []).map((s) => pictureOf(s).then((p) => [s, p] as const, () => null)));
  return new Map(got.filter((x) => x !== null));
}
