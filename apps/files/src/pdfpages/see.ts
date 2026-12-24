// Arrange PDF pages (Labs): what a page looks like, told from a small picture of it and from which way its words run.
// Pure. It only ever leads to an offer, and rather says nothing than something wrong.
import type { Turn } from "./pdf/arrange";

export interface Seen { empty: boolean; /** The same for two pages that look and read the same. */ print: string; /** How far its words are turned from upright, clockwise as it is shown, when that is clear. */ side?: Turn }
export interface Raster { rgba: Uint8ClampedArray; w: number; h: number }
export interface Run { str?: string; transform?: number[] }

/** This much darker or lighter than the paper is a mark; less is the grain of a scan. */
const MARK = 28;
/** So many marks close together are something written, not dust. */
const TILE = 12, SPECKS = 7;

/** Nothing on it: light paper, all of one shade but for dust and the dark rim a scanner leaves. */
export function isEmpty({ rgba, w, h }: Raster): boolean {
  if (w < 8 || h < 8) return false;
  const light = (i: number) => (rgba[i] * 77 + rgba[i + 1] * 151 + rgba[i + 2] * 28) >> 8, shades = new Uint32Array(256);
  for (let i = 0; i < rgba.length; i += 4) shades[light(i)]++;
  let paper = 0, sum = 0;
  for (; paper < 256 && sum + shades[paper] < (w * h) / 2; paper++) sum += shades[paper];
  if (paper < 170) return false;
  const rim = Math.round(Math.min(w, h) * 0.02);
  // Half over each other, so nothing is cut in two between them.
  for (let ty = rim; ty < h - rim; ty += TILE / 2) for (let tx = rim; tx < w - rim; tx += TILE / 2) {
    // Paper is not lit the same all over, so each small part is held against itself.
    let most = 0, marks = 0;
    const across = Math.min(TILE, w - rim - tx), down = Math.min(TILE, h - rim - ty);
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) most = Math.max(most, light(((ty + y) * w + tx + x) * 4));
    if (Math.abs(most - paper) > 60) return false;
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) { const i = ((ty + y) * w + tx + x) * 4; if (most - light(i) > MARK || Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 60) marks++; }
    if (marks >= SPECKS) return false;
  }
  return true;
}

/** How far the words are turned. Only with enough of them, and when nearly all agree: a stamp or a margin note says nothing. */
export function sideOf(runs: readonly Run[], turned: number): Turn | undefined {
  const say = [0, 0, 0, 0];
  let all = 0;
  for (const { str, transform } of runs) {
    const n = str?.trim().length ?? 0, [a = 0, b = 0] = transform ?? [];
    if (!n || (!a && !b)) continue;
    all += n;
    // Points up on paper, clockwise on screen.
    const angle = (((-Math.atan2(b, a) * 180) / Math.PI + turned) % 360 + 360) % 360, near = Math.round(angle / 90) % 4;
    if (Math.abs(angle - near * 90) < 8 || Math.abs(angle - 360) < 8) say[near] += n;
  }
  if (all < 40) return undefined;
  const most = say.indexOf(Math.max(...say));
  return say[most] >= all * 0.85 ? ((most * 90) as Turn) : undefined;
}

/** The same number for the same picture and the same words. */
export function printOf({ rgba, w, h }: Raster, runs: readonly Run[]): string {
  let a = 0x811c9dc5, b = 0x01000193;
  const mix = (v: number) => { a = Math.imul(a ^ v, 0x01000193); b = Math.imul(b + v, 0x5bd1e995) ^ (b >>> 13); };
  for (let i = 0; i < rgba.length; i += 4) mix(rgba[i] | (rgba[i + 1] << 8) | (rgba[i + 2] << 16));
  for (const { str = "" } of runs) for (let i = 0; i < str.length; i++) mix(str.charCodeAt(i));
  return `${w}x${h} ${(a >>> 0).toString(36)} ${(b >>> 0).toString(36)}`;
}
