// A team's look (`mini.team`) as a deck takes it: its colour, and its logo drawn once as a PNG, because PowerPoint before
// 2016 and Keynote show no SVG. Needs a page (an image and a 2D canvas); the deck itself does not.
import type { Look } from "./index";

/** The logo's longer side in the file: sharp in its corner of a slide on a large screen. */
const LOGO_SIDE = 512;

/** Width by height of an SVG, from its viewBox, else its width and height; square when it names neither. */
export function svgRatio(svg: string): number {
  const open = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "", num = (name: string) => Number.parseFloat(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9.]+)(?![0-9.]*\\s*%)`, "i").exec(open)?.[1] ?? "");
  const box = /\sviewBox\s*=\s*["']([^"']+)["']/i.exec(open)?.[1]?.trim().split(/[\s,]+/).map(Number);
  const w = box?.length === 4 ? (box[2] as number) : num("width"), h = box?.length === 4 ? (box[3] as number) : num("height");
  const r = w / h;
  return Number.isFinite(r) && r > 0 ? Math.min(16, Math.max(1 / 16, r)) : 1;
}

/** The look of a deck made in this team's workspace. A logo that cannot be drawn is left out: the slides matter more. */
export async function lookOfTeam(team: { name: string; color?: string; logoSvg?: string } | null | undefined): Promise<Look | undefined> {
  if (!team) return undefined;
  const logo = team.logoSvg ? await logoPng(team.logoSvg).catch(() => null) : null;
  const look: Look = { ...(team.color ? { accent: team.color } : {}), ...(logo ? { logo: { ...logo, name: team.name } } : {}) };
  return look.accent || look.logo ? look : undefined;
}

async function logoPng(svg: string): Promise<{ png: Uint8Array; w: number; h: number } | null> {
  const r = svgRatio(svg), w = Math.round(r >= 1 ? LOGO_SIDE : LOGO_SIDE * r), h = Math.round(r >= 1 ? LOGO_SIDE / r : LOGO_SIDE);
  // As a picture an SVG runs no script and loads nothing.
  const img = new Image();
  img.src = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  return blob ? { png: new Uint8Array(await blob.arrayBuffer()), w, h } : null;
}
