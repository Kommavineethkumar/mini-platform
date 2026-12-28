// The picture a ready-made app shows while it has nothing in it (`art-empty`, core/draw/pictureArt.ts): its own symbol on the kind of
// screen it opens on, so the twenty-four of them are not one picture. Plain shapes in the app's own tones, so it follows its colour,
// light and dark. Pure: no DOM.
import { glyphBody } from "../appIcon";
import { FALLBACK_ART, readArt } from "../draw/pictureArt";
import type { ReadyView } from "./spec";

/** Everyday things that the app icons have no symbol for, in the same hand: 24 units, one line, round ends. */
export const THINGS: Readonly<Record<string, string>> = {
  apple: '<path d="M12 8C10 6 5 6.500 5 12.500c0 4 2.500 7.500 4.800 7.500 1 0 1.300-.5 2.200-.5s1.200.5 2.200.5c2.300 0 4.800-3.500 4.800-7.500C19 6.500 14 6 12 8Z"/><path d="M12 8c0-2 .8-3.700 2.800-4.500"/>',
  bread: '<path d="M6 11a3.500 3.500 0 0 1 0-7h12a3.500 3.500 0 0 1 0 7v8a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1Z"/><path d="M10 8v3M14 8v3"/>',
  bottle: '<path d="M10 3h4v3l2 4v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10l2-4Z"/><path d="M8 13h8"/>',
  fish: '<path d="M3 12c3.500-5.500 9.500-6 13-1.500L20.500 7v10L16 13.500C12.500 18 6.500 17.500 3 12Z"/><path d="M8 11.500v.01"/>',
  jar: '<path d="M8 4h8v4H8Z"/><path d="M7.500 8h9A1.500 1.500 0 0 1 18 9.500v9a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 6 18.500v-9A1.500 1.500 0 0 1 7.500 8ZM6 12h12M6 16h12"/>',
  snow: '<path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500 12 7l2.500-2.500M9.500 19.500 12 17l2.500 2.500"/>',
  glass: '<path d="M6 7h11l-1.200 12.600a1.500 1.500 0 0 1-1.500 1.400H8.700a1.500 1.500 0 0 1-1.500-1.400ZM6.500 12h10M13 7l1.500-4H18"/>',
  soap: '<path d="M9 10h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 10V4M9 4h5.500A2.500 2.500 0 0 1 17 6.500M7 15h10"/>',
  basket: '<path d="M3.500 10h17l-1.700 9.200a1 1 0 0 1-1 .8H6.200a1 1 0 0 1-1-.8ZM8 10l3-6M16 10l-3-6M9.500 14v2.500M14.500 14v2.500"/>',
};

const card = (x: number, y: number, w: number, h: number, fill: string, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}"${more}/>`;
const words = (x: number, y: number, w: number) => `<rect x="${x}" y="${y}" width="${w}" height="6" rx="3" fill="line"/>`;
const EDGE = ' stroke="line" stroke-width="2"';
const GROUND = '<ellipse cx="120" cy="82" rx="96" ry="62" fill="soft"/>';

/** What stands around the symbol, and where the symbol goes: its middle and how large it is. */
const SCENES: Readonly<Record<ReadyView["kind"], { back: string; at: readonly [x: number, y: number, size: number] }>> = {
  // Three rows, the one in front with the symbol.
  list: {
    back: `${GROUND}${card(66, 28, 108, 34, "light")}${card(66, 104, 108, 34, "light")}${card(44, 52, 152, 60, "paper", EDGE)}<circle cx="78" cy="82" r="20" fill="soft"/>${words(110, 71, 64)}${words(110, 86, 42)}`,
    at: [78, 82, 26],
  },
  // Three lanes, and a card on its way from one to the next.
  board: {
    back: `${GROUND}${card(36, 34, 50, 96, "paper", EDGE)}${card(95, 34, 50, 96, "paper", EDGE)}${card(154, 34, 50, 96, "paper", EDGE)}${words(46, 44, 22)}${words(105, 44, 22)}${words(164, 44, 22)}<rect x="44" y="58" width="34" height="22" rx="6" fill="light"/><rect x="44" y="86" width="34" height="22" rx="6" fill="light"/><rect x="162" y="58" width="34" height="22" rx="6" fill="mid"/><g transform="rotate(5 122 90)">${card(92, 64, 60, 52, "accent")}</g>`,
    at: [122, 90, 28],
  },
  month: {
    back: `${GROUND}${card(56, 28, 128, 108, "paper", EDGE)}<rect x="56" y="28" width="128" height="26" rx="10" fill="mid"/><rect x="70" y="66" width="18" height="16" rx="5" fill="soft"/><rect x="152" y="66" width="18" height="16" rx="5" fill="light"/><rect x="70" y="92" width="18" height="16" rx="5" fill="light"/><rect x="152" y="92" width="18" height="16" rx="5" fill="soft"/><circle cx="120" cy="92" r="24" fill="soft"/>`,
    at: [120, 92, 30],
  },
  // Bars that grow, with the symbol in front.
  summary: {
    back: `${GROUND}${card(48, 28, 144, 108, "paper", EDGE)}<rect x="108" y="84" width="16" height="38" rx="5" fill="light"/><rect x="132" y="66" width="16" height="56" rx="5" fill="mid"/><rect x="156" y="48" width="16" height="74" rx="5" fill="accent"/><circle cx="80" cy="64" r="20" fill="soft"/>${words(64, 98, 32)}${words(64, 112, 22)}`,
    at: [80, 64, 26],
  },
};

/** The picture for an app with this symbol that opens on this kind of screen. */
export function emptyPicture(icon: string, kind: ReadyView["kind"]): string {
  const { back, at: [x, y, size] } = SCENES[kind], glyph = glyphBody(icon), k = size / 24;
  // The symbol's own paths have no colour: they take the group's.
  const front = glyph && `<g transform="translate(${x - size / 2} ${y - size / 2}) scale(${+k.toFixed(3)})" fill="none" stroke="${kind === "board" ? "paper" : "accent"}" stroke-width="2">${glyph}</g>`;
  const shapes = `${back}${front ?? ""}`;
  return readArt(shapes).ok ? shapes : FALLBACK_ART;
}
