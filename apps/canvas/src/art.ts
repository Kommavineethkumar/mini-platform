// Pictures from the library that stand on the board: an icon of Mini's own set, in the colour it is given, or a sticker, in its own
// colours. The shape stores only the name (`art`); a name this build does not have is drawn as an empty place that keeps it.
import { ICONS } from "@mini/kit";
import type { Fill } from "./model";
import { placed, segsOfMarkup, segsText, traceSegs, type Seg } from "./segs";
import { stickerOf, STICKER_EDGE, STICKER_GRID, STICKER_PAPER, type ArtLayer } from "./stickers";

export type ArtKind = "icon" | "sticker";
export const isArtKind = (kind: string): kind is ArtKind => kind === "icon" || kind === "sticker";
/** What an icon on the board is called, by its name in the kit's set: these are the ones the library offers, in order. */
export const ICON_WORDS: Readonly<Record<string, readonly [name: string, find: string]>> = {
  check: ["Tick", "yes done"], x: ["Cross", "no close"], plus: ["Plus", "add"], minus: ["Minus", "remove"], star: ["Star", "favourite"], flag: ["Flag", "goal milestone"], pin: ["Pin", "place"], bookmark: ["Bookmark", "save"], tag: ["Tag", "label price"],
  bell: ["Bell", "notify alarm"], clock: ["Clock", "time"], cal: ["Calendar", "date day"], user: ["Person", "user people"], users: ["People", "team group"], org: ["Company", "building office"], chat: ["Chat", "message talk"], mail: ["Mail", "email letter"], phone: ["Phone", "call"],
  doc: ["Page", "document file"], note: ["Note", "paper"], folder: ["Folder", "files"], book: ["Book", "read guide"], list: ["List", "items"], kanban: ["Board", "columns work"], chart: ["Chart", "graph numbers"], db: ["Database", "data store"], server: ["Server", "machine"], cloud: ["Cloud", "internet"],
  laptop: ["Laptop", "computer"], mobile: ["Mobile", "phone app"], tablet: ["Tablet", "screen"], window: ["Window", "app browser"], globe: ["Globe", "web world"], link: ["Link", "url"], code: ["Code", "developer"], term: ["Terminal", "command"], cpu: ["Chip", "processor"], branch: ["Branch", "git version"],
  gear: ["Gear", "settings"], sliders: ["Sliders", "adjust"], filter: ["Filter", "funnel"], search: ["Search", "find magnifier"], eye: ["Eye", "view see"], lock: ["Lock", "private secure"], key: ["Key", "access"], shield: ["Shield", "safe security"], zap: ["Bolt", "fast energy"], agent: ["Sparkle", "magic agent"],
  wand: ["Wand", "magic"], puzzle: ["Puzzle", "part plugin"], box: ["Box", "package product"], bag: ["Bag", "shop buy"], layers: ["Layers", "stack"], map: ["Map", "travel"], image: ["Picture", "photo"], play: ["Play", "start video"], pause: ["Pause", "wait"], mic: ["Microphone", "record"], speaker: ["Speaker", "sound"],
  send: ["Send", "share"], download: ["Download", "save"], upload: ["Upload", "send"], refresh: ["Refresh", "again"], history: ["History", "past"], edit: ["Pencil", "write"], print: ["Printer", "paper"], trash: ["Bin", "delete"], warn: ["Warning", "risk"], info: ["Information", "help"], sun: ["Sun", "day light"], moon: ["Moon", "night"], hand: ["Hand", "stop wave"], sign: ["Signature", "contract"],
};

const icons = new Map<string, readonly Seg[] | null>();
/** An icon's lines on its grid of 24, or null for a name the set does not have. */
export function iconSegs(name: string): readonly Seg[] | null {
  const had = icons.get(name);
  if (had !== undefined) return had;
  const markup = Object.hasOwn(ICONS, name) ? ICONS[name] : undefined, segs = markup ? segsOfMarkup(markup) : null;
  icons.set(name, segs);
  return segs;
}

export interface ArtShape { kind: string; w: number; h: number; art?: unknown; fill: Fill }
/** What a picture is called; an unknown one is an icon or a sticker. */
export function artName(s: { kind: string; art?: unknown }): string | null {
  if (!isArtKind(s.kind)) return null;
  return (s.kind === "sticker" ? stickerOf(s.art)?.name : typeof s.art === "string" && Object.hasOwn(ICON_WORDS, s.art) ? ICON_WORDS[s.art]?.[0] : null) ?? null;
}

const made = new Map<string, { layers: ArtLayer[]; edge: number } | null>();
/** The picture's layers in its own box, back to front, whole and in the middle of it; null when this build does not have it. `ink`: an icon's colour. */
export function artLayers(s: ArtShape, ink: string): { layers: ArtLayer[]; edge: number } | null {
  const key = `${s.kind}|${String(s.art)}|${s.w}|${s.h}|${ink}`, had = made.get(key);
  if (had !== undefined) return had;
  const now = layersOf(s, ink);
  if (made.size > 400) made.clear();
  made.set(key, now);
  return now;
}
function layersOf(s: ArtShape, ink: string): { layers: ArtLayer[]; edge: number } | null {
  const sticker = s.kind === "sticker" ? stickerOf(s.art) : null, icon = s.kind === "icon" && typeof s.art === "string" ? iconSegs(s.art) : null;
  if (!sticker && !icon) return null;
  const grid = sticker ? STICKER_GRID : 24, k = Math.min(s.w, s.h) / grid, x = (s.w - grid * k) / 2, y = (s.h - grid * k) / 2;
  const put = (segs: readonly Seg[]) => placed(segs, x, y, k);
  if (icon) return { layers: [{ segs: put(icon), line: ink, w: 2 * k }], edge: 0 };
  return { layers: (sticker?.art ?? []).map((l) => ({ ...l, segs: put(l.segs), ...(l.w ? { w: l.w * k } : {}) })), edge: STICKER_EDGE * k };
}

/** Draws the picture with its box's corner at (`x`, `y`). `lift` casts a sticker's own small shadow. False when it is not one this build has. */
export function drawArt(g: CanvasRenderingContext2D, s: ArtShape, x: number, y: number, ink: string, lift?: () => void): boolean {
  const art = artLayers(s, ink);
  if (!art) return false;
  g.save();
  g.lineCap = "round"; g.lineJoin = "round";
  if (art.edge) {
    // The white edge goes round every part, under all of them. Only the first casts the shadow: one shadow for one sticker.
    g.strokeStyle = STICKER_PAPER;
    art.layers.forEach((l, i) => {
      if (!i) { g.save(); lift?.(); }
      g.beginPath(); traceSegs(g, l.segs, x, y); g.lineWidth = art.edge + (l.w ?? 0); g.stroke();
      if (!i) g.restore();
    });
  }
  for (const l of art.layers) {
    g.beginPath(); traceSegs(g, l.segs, x, y);
    if (l.fill) { g.fillStyle = l.fill; g.fill(); }
    if (l.line) { g.strokeStyle = l.line; g.lineWidth = l.w ?? 1; g.stroke(); }
  }
  g.restore();
  return true;
}

/** The same as SVG elements. */
export function artSvg(s: ArtShape, x: number, y: number, ink: string): string[] | null {
  const art = artLayers(s, ink), n = (v: number) => String(Math.round(v * 100) / 100);
  if (!art) return null;
  return [
    '<g stroke-linecap="round" stroke-linejoin="round">',
    ...(art.edge ? art.layers.map((l) => `<path d="${segsText(l.segs, x, y)}" fill="none" stroke="${STICKER_PAPER}" stroke-width="${n(art.edge + (l.w ?? 0))}"/>`) : []),
    ...art.layers.map((l) => `<path d="${segsText(l.segs, x, y)}" fill="${l.fill ?? "none"}"${l.line ? ` stroke="${l.line}" stroke-width="${n(l.w ?? 1)}"` : ""}/>`),
    "</g>",
  ];
}
