// The organisation's logo from a picture file. The portal keeps a logo as SVG text (docs/PORTAL_API.md), so an SVG file is
// used as it is, and any other picture is made small and put inside an SVG. Pure except `readLogo`, which reads the file.
import { logoProblem, MAX_LOGO } from "./util";

/** What the file picker offers. */
export const LOGO_TYPES = "image/svg+xml,image/png,image/jpeg,image/webp";
/** The sides tried for a picture, largest first: the first that fits the size limit is used. */
export const LOGO_SIDES = [160, 128, 96, 64, 48] as const;
/** A file larger than this is not read. */
const MAX_FILE = 10 * 1024 * 1024;

const NS = "http://www.w3.org/2000/svg";

/** SVG text as design tools save it, reduced to the `<svg>` element: no XML header, doctype or comment before it. */
export function cleanSvg(text: string): string {
  const at = text.search(/<svg[\s>]/i);
  const svg = (at < 0 ? text : text.slice(at)).trim();
  // Shown through `<img>`, an SVG needs its namespace; one copied out of a page often lacks it.
  return /^<svg[\s>]/i.test(svg) && !/^<svg[^>]*\sxmlns\s*=/i.test(svg) ? svg.replace(/^<svg/i, `<svg xmlns="${NS}"`) : svg;
}

/** A small PNG (as a data URL) inside an SVG of the same size. */
export const wrapPicture = (png: string, side: number): string =>
  `<svg xmlns="${NS}" viewBox="0 0 ${side} ${side}"><image width="${side}" height="${side}" href="${png}"/></svg>`;

/** Where a picture of `w` by `h` goes in a square of `side`: whole, centred, never made larger than it is. */
export function fitIn(w: number, h: number, side: number): { x: number; y: number; w: number; h: number } {
  const k = Math.min(1, side / Math.max(w, h));
  const fw = Math.max(1, Math.round(w * k)), fh = Math.max(1, Math.round(h * k));
  return { x: Math.round((side - fw) / 2), y: Math.round((side - fh) / 2), w: fw, h: fh };
}

const asDataUrl = (file: Blob): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/** The largest square PNG of the picture that the portal accepts, as SVG text; "" when even the smallest is too large. */
async function shrink(file: Blob): Promise<string> {
  const img = new Image();
  img.src = await asDataUrl(file);
  await img.decode();
  // A small picture is kept at its own size: enlarging it here would only blur it.
  const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
  for (const side of LOGO_SIDES) {
    if (side > longest && side !== LOGO_SIDES[LOGO_SIDES.length - 1]) continue;
    const c = document.createElement("canvas");
    c.width = c.height = side;
    const at = fitIn(img.naturalWidth, img.naturalHeight, side);
    c.getContext("2d")?.drawImage(img, at.x, at.y, at.w, at.h);
    const svg = wrapPicture(c.toDataURL("image/png"), side);
    if (svg.length <= MAX_LOGO) return svg;
  }
  return "";
}

const UNREADABLE = { problem: "Mini could not read that picture. Choose an SVG, PNG, JPEG or WebP file." };

/** The logo a chosen file gives, or what is wrong with the file in words for the person. */
export async function readLogo(file: File): Promise<{ logo: string } | { problem: string }> {
  if (file.size > MAX_FILE) return { problem: "That picture is over 10 MB. Choose a smaller one." };
  try {
    if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) {
      const logo = cleanSvg(await file.text());
      const problem = logoProblem(logo);
      if (!problem) return { logo };
      if (!/^<svg[\s>]/i.test(logo)) return UNREADABLE;
      // A drawing with too much detail, or with scripts in it, still works as a picture of itself.
      const flat = await shrink(new Blob([logo], { type: "image/svg+xml" }));
      return flat ? { logo: flat } : { problem };
    }
    const logo = await shrink(file);
    return logo ? { logo } : { problem: "That picture has too much detail for a logo. Try a simpler one." };
  } catch {
    return UNREADABLE;
  }
}
