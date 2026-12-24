// A picture for the agent, from a file, a drop or the clipboard (useRun.tsx): scaled to what a model looks at and light enough to be kept,
// so that a photo or a screenshot of any size can be given to a card. The Agent does the same for one put in its chat (its ui/imageCodec.ts).
export interface Picture { name: string; type: string; data: string }

const KINDS = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** Models scale a longer side down to this themselves. */
const SIDE = 1568;
/** Bytes that are light enough, and base64 characters that the Agent takes at most (its core/liveboard/pictures.ts). */
const LIGHT = 300 * 1024, MOST = 900_000;
const TRIES = [{ side: SIDE, quality: 0.85 }, { side: 1280, quality: 0.78 }, { side: 1024, quality: 0.7 }];

const kindOf = (f: { type?: string; name?: string }): string => {
  const t = (f.type ?? "").toLowerCase(), end = /\.(\w+)$/.exec(f.name ?? "")?.[1]?.toLowerCase() ?? "";
  if (t === "image/jpg") return "image/jpeg";
  return t || ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif" }[end] ?? "");
};
/** A picture a camera or a screen made. A drawing in SVG is text, and goes as a file. */
export const isPicture = (f: { type?: string; name?: string }): boolean => { const k = kindOf(f); return KINDS.includes(k) || k === "image/heic" || k === "image/heif"; };

async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function smaller(bmp: ImageBitmap, side: number, quality: number): Promise<Blob | null> {
  const k = Math.min(1, side / Math.max(bmp.width, bmp.height, 1)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d");
  if (!g) return null;
  // A JPEG has no transparency: what was see-through is white, as on paper.
  g.fillStyle = "#fff"; // style-ok: inside the picture
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise((done) => c.toBlob(done, "image/jpeg", quality));
}

/** The picture as it goes to the agent, or why it cannot, in words for the person. */
export async function readPicture(f: File, called: string): Promise<Picture | { problem: string }> {
  const kind = kindOf(f), name = f.name.replace(/\s+/g, " ").trim().slice(0, 200) || "Picture", heavy = { problem: `${called} is too big for a card. Give it to me in the chat, or make it smaller.` };
  const asItIs = async (): Promise<Picture | { problem: string }> => {
    if (f.size > MOST) return heavy;
    const data = await base64(f);
    return !data ? { problem: `${called} is empty.` } : data.length > MOST ? heavy : { name, type: kind, data };
  };
  // Drawn again, a moving picture would stand still.
  if (kind === "image/gif") return asItIs();
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(f); } catch {
    if (!KINDS.includes(kind)) return { problem: `I can't open ${called} here. Save it as a JPEG and give me that.` };
    return typeof createImageBitmap === "function" ? { problem: `I couldn't open ${called}.` } : asItIs();
  }
  try {
    if (KINDS.includes(kind) && f.size <= LIGHT && Math.max(bmp.width, bmp.height) <= SIDE) return await asItIs();
    let best: Blob | null = null;
    for (const { side, quality } of TRIES) {
      const b = await smaller(bmp, side, quality);
      if (b && (!best || b.size < best.size)) best = b;
      if (best && best.size <= LIGHT) break;
    }
    if (!best) return KINDS.includes(kind) ? await asItIs() : heavy;
    const data = await base64(best);
    return data.length > MOST ? heavy : { name, type: "image/jpeg", data };
  } finally { bmp.close(); }
}
