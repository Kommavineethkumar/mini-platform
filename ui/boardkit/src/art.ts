// The pieces that the catalog's pictures are made of, as SVG text. Six shapes only (path, rect, circle, ellipse, text, g), because
// Canvas paints them itself (paint.ts) and reads nothing else.
import { C } from "./palette";
import { room } from "./wrap";

/** Text as an SVG file holds it: escaped, and without the control characters that no such file may have. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones to take out
export const esc = (s: unknown): string => String(s ?? "").replace(/\p{Surrogate}/gu, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
export const drum = (x: number, y: number, w: number, h: number, top: string, side: string, dark: string, rings = 2, r = 7): string =>
  `<ellipse cx="${x+w/2+7}" cy="${y+h+3}" rx="${w/2+3}" ry="${r}" fill="${C.black}" opacity=".2"/><path d="M${x} ${y}v${h}a${w/2} ${r} 0 0 0 ${w} 0v${-h}z" fill="${side}"/><path d="M${x+w*.64} ${y+r*.95}v${h}A${w/2} ${r} 0 0 0 ${x+w} ${y+h}V${y}A${w/2} ${r} 0 0 1 ${x+w*.64} ${y+r*.95}z" fill="${dark}"/>${Array.from({length:rings},(_,i)=>{const q=y+h*(i+1)/(rings+1);return`<path d="M${x} ${q}a${w/2} ${r} 0 0 0 ${w} 0" fill="none" stroke="${C.ink}" stroke-opacity=".35" stroke-width="1.6"/><circle cx="${x+w*.2}" cy="${q-2}" r="2.6" fill="${C.lamp}"/>`}).join("")}<ellipse cx="${x+w/2}" cy="${y}" rx="${w/2}" ry="${r}" fill="${top}"/>`;
export const crate = (x: number, y: number, s: number, a: string = C.sun, b: string = C.sunDark): string =>
  `<g><rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="${a}"/><path d="M${x+s*.68} ${y}h${s*.32-3}a3 3 0 0 1 3 3v${s-6}a3 3 0 0 1-3 3h${-(s*.32-3)}z" fill="${b}"/><path d="M${x+s*.4} ${y}h${s*.2}v${s*.42}h${-s*.2}z" fill="${C.white}" opacity=".85"/></g>`;
export const lens = (x: number, y: number, r: number): string =>
  `<path d="M${x+r*.7} ${y+r*.7}l${r} ${r}" stroke="${C.ink}" stroke-width="7" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="${r}" fill="${C.glass}" fill-opacity=".85" stroke="${C.ink}" stroke-width="5"/><path d="M${x-r*.5} ${y-r*.1}a${r*.55} ${r*.55} 0 0 1 ${r*.5}-${r*.45}" fill="none" stroke="${C.white}" stroke-width="3.5" stroke-linecap="round"/>`;
export type Mood = "work" | "ask" | "stop" | "done";
/** The agent's face: working, asking you, stopped, or done. */
export const face = (x: number, y: number, z: number, col: string, mood: Mood): string =>
  `<g transform="translate(${x} ${y}) scale(${z})"><path d="M48 12V3" stroke="${C.silver}" stroke-width="4"/><circle cx="48" cy="4" r="5" fill="${mood==="ask"||mood==="stop"?C.tom:C.sun}"/><rect x="6" y="14" width="84" height="66" rx="20" fill="${col}"/><path d="M70 14a20 20 0 0 1 20 20v26a20 20 0 0 1-20 20h-6c10-16 12-48 0-66z" fill="${C.black}" opacity=".16"/><rect x="0" y="36" width="8" height="22" rx="4" fill="${C.silver}"/><rect x="88" y="36" width="8" height="22" rx="4" fill="${C.silverDark}"/><rect x="17" y="26" width="62" height="40" rx="13" fill="${C.ink}"/>${mood==="done"?`<path d="M29 45q5-8 10 0M57 45q5-8 10 0M38 53q10 8 20 0" fill="none" stroke="${C.lit}" stroke-width="4.5" stroke-linecap="round"/>`:mood==="stop"?`<path d="M28 43h13M55 43h13M41 55h14" stroke="${C.lit}" stroke-width="5" stroke-linecap="round"/>`:`<rect class="eye" x="30" y="${mood==="ask"?35:37}" width="9" height="15" rx="4.5" fill="${C.lit}"/><rect class="eye" x="57" y="${mood==="ask"?32:37}" width="9" height="15" rx="4.5" fill="${C.lit}"/>${mood==="ask"?`<circle cx="48" cy="56" r="3.5" fill="${C.lit}"/>`:`<path d="M42 56h12" stroke="${C.lit}" stroke-width="4" stroke-linecap="round"/>`}`}</g>`;
/** A small barrier for a stop point on a cable: down, down with its lamp lit while it asks, or up once it was passed. */
export const gateSvg = (state: "shut" | "asking" | "open"): string => {
  const up = state === "open", arm = `<g transform="rotate(${up ? -62 : 0} 15 24)"><rect x="9" y="18" width="50" height="12" rx="5" fill="${C.lit}"/><path d="M20 18h9l-5 12h-9zM38 18h9l-5 12h-9z" fill="${C.tom}"/><rect x="9" y="18" width="50" height="12" rx="5" fill="none" stroke="${C.ink}" stroke-width="2.5"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="56" viewBox="0 -8 64 56"><ellipse cx="16" cy="45" rx="13" ry="3" fill="${C.black}" opacity=".2"/><rect x="9" y="12" width="12" height="32" rx="4" fill="${C.sun}" stroke="${C.ink}" stroke-width="2.5"/>${arm}<circle cx="15" cy="10" r="6.500" fill="${state === "asking" ? C.tom : up ? C.lamp : C.sunLight}" stroke="${C.ink}" stroke-width="2.5"/></svg>`;
};
/** A small lit display with a word or a number on it. */
export const led = (x: number, y: number, w: number, h: number, t: string, s = 24): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${C.ink}"/><text x="${x+w/2}" y="${y+h/2+s*.34}" text-anchor="middle" font-family="Doto,ui-monospace,monospace" font-weight="900" font-size="${s}" fill="${C.lit}">${esc(t)}</text>`;
const disc = (x: number, y: number, c: string, d: string): string =>
  `<g transform="translate(${x} ${y})"><circle r="14" fill="${c}" stroke="${C.white}" stroke-width="3"/><path d="${d}" fill="none" stroke="${C.white}" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
export const tick = (x: number, y: number): string => disc(x,y,C.leaf,"M-6 0l4.5 5L7-5");
export const cross = (x: number, y: number): string => disc(x,y,C.tom,"M-5-5L5 5M5-5L-5 5");
/** A round-ended line. */
export const line = (d: string, w = 4, c: string = C.ink): string => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** The largest letters that let `t` fit in `w`. */
export const sizeFor = (t: string, w: number, max: number): number => Math.min(max,Math.floor(w/Math.max(1,room(t))/.62));
// Small pictures that can sit inside a switch, a screen or a box.
const GLYPHS: Record<string, (c: string) => string> = {
  chart: (c) => `<rect x="-13" y="0" width="7" height="12" rx="2" fill="${c}"/><rect x="-3.5" y="-6" width="7" height="18" rx="2" fill="${c}"/><rect x="6" y="-12" width="7" height="24" rx="2" fill="${c}"/>`,
  search: (c) => `${line("M4 4l8 8",5,c)}<circle cx="-2" cy="-2" r="8" fill="none" stroke="${c}" stroke-width="5"/>`,
  clock: (c) => `<circle r="11" fill="none" stroke="${c}" stroke-width="4.5"/>${line("M0-5v5l4 3",4,c)}`,
  lock: (c) => `<rect x="-10" y="-2" width="20" height="14" rx="3" fill="${c}"/>${line("M-6-2v-4a6 6 0 0 1 12 0v4",4,c)}`,
  money: (c) => `<circle r="11" fill="none" stroke="${c}" stroke-width="4.5"/>${line("M4-3.500q-4-3-7-.5t3.500 4 3 4.500-7.500-.5",3,c)}`,
  people: (c) => `<circle cx="-5" cy="-6" r="5" fill="${c}"/><path d="M-14 12a9 9 0 0 1 18 0z" fill="${c}"/><circle cx="8" cy="-4" r="4" fill="${c}"/><path d="M7 12h8a8 8 0 0 0-9-9q3 4 1 9z" fill="${c}"/>`,
  star: (c) => `<path d="M0-13l3.800 8.300 9.200 1-6.900 6.100 2 9L0 7l-8.100 4.400 2-9L-13-3.700l9.200-1z" fill="${c}"/>`,
  bolt: (c) => `<path d="M3-13L-9 3h7l-3 11L9-3H2z" fill="${c}"/>`,
  heart: (c) => `<path d="M0 12C-22-3-8-16 0-6 8-16 22-3 0 12z" fill="${c}"/>`,
  code: (c) => line("M-6-8l-7 8 7 8M6-8l7 8-7 8",4.500,c),
  text: (c) => line("M-11-8h22M-11 0h22M-11 8h13",4.500,c),
  pin: (c) => `<path d="M0 14C-16-4-8-14 0-14S16-4 0 14zM0-8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill="${c}" fill-rule="evenodd"/>`};
export const PICTURES: readonly string[] = Object.keys(GLYPHS);
export const glyph = (name: string, x: number, y: number, c: string, z = 1): string =>
  `<g transform="translate(${x} ${y}) scale(${z})">${(Object.hasOwn(GLYPHS, name) ? GLYPHS[name] : GLYPHS.text)(c)}</g>`;
/** The colours of those who help it. The agent itself is orange. */
export const HELPERS: readonly string[] = ["#c9b5ff", "#a6d5ff", "#7fdcae", "#ffb27a"];
/** The agent's face as a picture of its own, or one of its helpers'. */
export const faceSvg = (mood: Mood, shell: string = C.shell): string => `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="-2 -4 100 100">${face(0, 4, 1, shell, mood)}</svg>`;
