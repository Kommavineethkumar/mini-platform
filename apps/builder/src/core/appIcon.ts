// An app's own icon: the one Mini drew for it, else a coloured tile with one symbol, or its initials (docs/design/builder-app-icons.md). The same drawing is the
// package's icon.svg, so Mini shows it wherever it shows the app, and what Builder shows for the app (Start, Publish, its details).
//
// The tile is there because an icon is drawn as an image: a bare outline in `currentColor` is always black there, looks like one of
// Mini's own buttons, and cannot be seen on a dark ground. The host puts older icons of that kind on the same tile
// (crates/mini-host/src/icon_tile.rs), so apps made before this one look right without being added again.
// Pure: no DOM, no Preact.
import { ICONS } from "@mini/kit/src/icons";
import { APP_GLYPHS } from "./app/appGlyphs";
import { ACCENT_COLOURS, isHex, onAccent, readStyle } from "./app/look";
import { type IconArt, iconFiles, readIcon } from "@mini/draw";
import { ACCENTS } from "./look";
import { accentOf } from "./pictures";

/** What the person chose for the app's icon. Whatever is left out follows the app. */
export interface IconChoice {
  /** A symbol's name (`glyphBody`), or "" for the app's initials. */
  glyph?: string;
  /** `#rrggbb`. */
  colour?: string;
}

/** An icon, worked out: the one Mini drew for the app, else a symbol or letters on a colour. */
export interface AppFace { glyph: string; letters: string; colour: string; drawn?: IconArt }

/** The parts of a draft its icon comes from. */
export interface FaceSource {
  name: string;
  id?: string;
  projectId?: string;
  icon?: IconChoice;
  /** An icon that came with a draft not built yet. */
  drawn?: IconArt;
  app?: { html: string; header: { icon: string; name?: string; drawn?: IconArt } };
}

/** Symbol bodies are plain shapes. Anything else (a script, a handler, a link) is refused, whatever the tables hold. */
const SAFE_BODY = /^(?:<\/?(?:path|circle|rect|line|polyline|polygon|ellipse|g)\b[^<>]*>)+$/;

/** A symbol's shapes on the kit's 24px grid, or undefined for a name nobody draws. */
export function glyphBody(name: string): string | undefined {
  const body = Object.hasOwn(APP_GLYPHS, name) ? APP_GLYPHS[name] : Object.hasOwn(ICONS, name) ? ICONS[name] : undefined;
  return body && SAFE_BODY.test(body) && !/\bon[a-z]+\s*=|href\s*=/i.test(body) ? body : undefined;
}
export const isGlyph = (name: unknown): name is string => typeof name === "string" && glyphBody(name) !== undefined;

/** The symbols offered when a person picks one: what a tool can be about, never Mini's own controls (arrows, layouts, a gear). */
export const ICON_CHOICES: readonly string[] = [
  "check", "tasks", "clipboard", "list", "kanban", "cal", "clock", "alarm", "timer", "note", "book", "folder",
  "users", "user", "hire", "badge", "deal", "support", "chat", "mail", "phone", "announce", "bell", "flag",
  "chart", "pie", "growth", "target", "money", "wallet", "card", "receipt", "calculator", "bank", "scales", "tag",
  "cart", "shop", "box", "warehouse", "truck", "car", "plane", "place", "globe", "map", "home",
  "office", "factory", "tools", "key", "lock", "shield", "laptop", "server", "db", "code", "cloud", "zap",
  "idea", "rocket", "star", "trophy", "gift", "ticket", "heart", "health", "pill", "fitness", "pet", "plant",
  "food", "coffee", "cake", "bed", "school", "language", "science", "puzzle", "palette", "image", "camera", "music",
  "film", "game", "mic", "news",
];

/** Kit names that say little by themselves, in words a person would use. The rest are their own word. */
const GLYPH_WORDS: Readonly<Record<string, string>> = {
  cal: "calendar", kanban: "board", db: "database", zap: "lightning", mic: "microphone", users: "people", user: "person",
  hire: "add a person", badge: "ID card", announce: "megaphone", pie: "pie chart", growth: "rising line", card: "bank card",
  tools: "wrench", health: "heartbeat", fitness: "dumbbell", pet: "paw", food: "fork and knife", school: "graduation cap",
  science: "microscope", deal: "handshake", support: "headset", place: "map pin", idea: "light bulb", tasks: "checklist",
};
/** What a symbol is called: "Calendar", "Pie chart". */
export function glyphName(name: string): string {
  const word = Object.hasOwn(GLYPH_WORDS, name) ? GLYPH_WORDS[name] : name;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The first character of a word as a person sees it: a letter with its marks stays whole. */
function firstOf(word: string): string {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) for (const s of new Segmenter(undefined, { granularity: "grapheme" }).segment(word)) return s.segment;
  return Array.from(word)[0] ?? "";
}
/** An app's initials: one for a single word, two for more ("Studio Invoices" is SI). "A" when the name has no letter or digit. */
export function initialsOf(name: string): string {
  const words = name.split(/[\s\-_/·:.,&()]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const first = words.slice(0, 2).map((w) => firstOf(w.replace(/^[^\p{L}\p{N}]+/u, "")));
  return first.join("").toLocaleUpperCase() || "A";
}

/** FNV-1a, 32 bits, stirred so that every bit counts: the same colour for the same app each time, here and in the host. */
export function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
/** The colour of an app that has none of its own. */
export const colourFor = (key: string): string => ACCENTS[hashOf(key) % ACCENTS.length].value;

/** The app's own colour, as its page sets it: `#rrggbb`. */
export function appColour(html: string): string | undefined {
  const style = readStyle(html);
  const accent = !style ? accentOf(html) : isHex(style.accent) ? style.accent : ACCENT_COLOURS[style.accent].light[0];
  if (!accent) return undefined;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(accent);
  return (short ? `#${short.slice(1).map((c) => c + c).join("")}` : accent.slice(0, 7)).toLowerCase();
}

/** The icon an app has: what the person chose, else the one Mini drew for it, else the symbol the app was made with in the app's colour, else its initials. */
export function faceOf(d: FaceSource): AppFace {
  const name = d.name.trim() || d.app?.header.name?.trim() || "";
  const glyph = d.icon?.glyph !== undefined ? d.icon.glyph : (d.app?.header.icon ?? "");
  const colour = isHex(d.icon?.colour) ? d.icon.colour.toLowerCase() : (d.app && appColour(d.app.html)) || colourFor(d.projectId ?? d.id ?? name);
  const drawn = d.icon?.glyph === undefined && d.icon?.colour === undefined ? (d.app ? d.app.header.drawn : d.drawn) : undefined;
  return { glyph: isGlyph(glyph) ? glyph : "", letters: initialsOf(name), colour, ...(drawn ? { drawn } : {}) };
}

/** The part of an icon kept beside an app's name in the list of apps, so a list draws each icon without reading every app. The letters come from the name. */
export type AppMark = Pick<AppFace, "glyph" | "colour" | "drawn">;
export const markOf = (d: FaceSource): AppMark => { const { letters: _, ...mark } = faceOf(d); return mark; };
export const sameMark = (a: AppMark | undefined, b: AppMark | undefined): boolean =>
  a?.glyph === b?.glyph && a?.colour === b?.colour && JSON.stringify(a?.drawn) === JSON.stringify(b?.drawn);
/** An app's icon from its name and mark; one with no mark yet has its initials on a colour of its own. */
export const faceFrom = (a: { id: string; name: string; mark?: AppMark }): AppFace => ({ ...(a.mark ?? { glyph: "", colour: colourFor(a.id) }), letters: initialsOf(a.name) });

/** `hex` mixed with white (`by` over 0) or black (under 0). */
function shade(hex: string, by: number): string {
  const to = by > 0 ? 255 : 0;
  return `#${[1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (to - c) * Math.abs(by)).toString(16).padStart(2, "0");
  }).join("")}`;
}
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A drawn icon's files, read again from what is kept: storage may be old or damaged, and only shapes Mini knows are ever written out. */
const files = new WeakMap<object, ReturnType<typeof iconFiles> | null>();
function drawnFiles(art: IconArt | undefined): ReturnType<typeof iconFiles> | null {
  if (!art || typeof art !== "object") return null;
  let made = files.get(art);
  if (made === undefined) { const read = readIcon(art); made = read.ok ? iconFiles(read.art) : null; files.set(art, made); }
  return made;
}
/** The layers of a drawn icon as package files, back to front, which is what lets Mini move them apart. None for a tile. */
export const iconLayerFiles = (d: FaceSource): Record<string, string> => Object.fromEntries((drawnFiles(faceOf(d).drawn)?.layers ?? []).map((l) => [l.path, l.svg]));

/** The icon as an SVG file. Drawn on 64 units, the size of Mini's own app icons, with every colour written out. */
export function faceSvg(face: AppFace): string {
  const own = drawnFiles(face.drawn);
  if (own) return own.flat;
  const { colour } = face;
  const ink = onAccent(colour);
  const body = glyphBody(face.glyph);
  const letters = Array.from(face.letters).length;
  const size = letters > 1 ? 26 : 34;
  const mark = body
    ? `<g transform="translate(14 14) scale(1.5)" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`
    : `<text x="32" y="${32 + Math.round(size * 0.355)}" text-anchor="middle" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" font-weight="700" font-size="${size}" fill="${ink}">${xml(face.letters)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(colour, 0.16)}"/><stop offset="1" stop-color="${shade(colour, -0.08)}"/></linearGradient></defs><rect x="5" y="5" width="54" height="54" rx="15" fill="url(#t)"/>${mark}</svg>\n`;
}

/** The icon as an image address. */
export const faceUrl = (face: AppFace): string => `data:image/svg+xml,${encodeURIComponent(faceSvg(face).trim())}`;

/** The icon Mini drew for the app, for the tile beside its name in the page (app/kitFrame.ts). None: the tile keeps the symbol the page gave it. */
export const drawnUrl = (d: FaceSource): string | undefined => { const face = faceOf(d); return drawnFiles(face.drawn) ? faceUrl(face) : undefined; };

/** A mark from storage, or undefined when it cannot be drawn. */
export function reviveMark(raw: unknown): AppMark | undefined {
  const { glyph, colour } = (raw && typeof raw === "object" ? raw : {}) as { glyph?: unknown; colour?: unknown };
  return (glyph === "" || isGlyph(glyph)) && isHex(colour) ? { glyph: glyph as string, colour } : undefined;
}

/** A choice from storage that may be old or damaged. Undefined when nothing in it can be used. */
export function reviveIcon(raw: unknown): IconChoice | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { glyph, colour } = raw as { glyph?: unknown; colour?: unknown };
  const choice: IconChoice = {
    ...(glyph === "" || isGlyph(glyph) ? { glyph } : {}),
    ...(typeof colour === "string" && isHex(colour) ? { colour: colour.toLowerCase() } : {}),
  };
  return Object.keys(choice).length ? choice : undefined;
}
