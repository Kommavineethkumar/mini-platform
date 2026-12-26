// What the library offers (LibraryPanel.tsx): the shapes, the stickers and the icons, in groups, found by name or by what they are for,
// and the ones used last on this device. Pure but for that memory.
import { ICON_WORDS } from "./art";
import { keepChoice, readChoice } from "./deviceChoices";
import { KINDS, type PlacedKind } from "./kinds";
import type { DocOp, BoxShape, Shape, Doc, ShapeId } from "./model";
import { isBox } from "./model";
import { MORE_KINDS, MORE_SHAPES } from "./moreShapes";
import { STICKER_NAMES, STICKERS } from "./stickers";

export type LibraryTab = "shapes" | "stickers" | "icons";
export const LIBRARY_TABS: readonly { value: LibraryTab; label: string }[] = [{ value: "shapes", label: "Shapes" }, { value: "stickers", label: "Stickers" }, { value: "icons", label: "Icons" }];
export interface LibraryItem { key: string; tab: LibraryTab; kind: PlacedKind; art?: string; name: string; group: string; find: string }

/** The toolbar's own shapes that belong beside the others, with other words for them. */
const USUAL: readonly (readonly [PlacedKind, string])[] = [["rect", "box square process"], ["ellipse", "circle round oval"], ["diamond", "decision rhombus"], ["pill", "start end stadium"], ["hexagon", "six prepare"], ["cylinder", "database storage"]];
export const LIBRARY: readonly LibraryItem[] = [
  ...USUAL.map(([kind, find]): LibraryItem => ({ key: `shape:${kind}`, tab: "shapes", kind, name: KINDS[kind].name, group: "Basic", find })),
  ...MORE_KINDS.map((kind): LibraryItem => ({ key: `shape:${kind}`, tab: "shapes", kind, name: MORE_SHAPES[kind].name, group: MORE_SHAPES[kind].group, find: MORE_SHAPES[kind].find })),
  ...STICKER_NAMES.map((art): LibraryItem => ({ key: `sticker:${art}`, tab: "stickers", kind: "sticker", art, name: STICKERS[art].name, group: STICKERS[art].group, find: STICKERS[art].find })),
  ...Object.entries(ICON_WORDS).map(([art, [name, find]]): LibraryItem => ({ key: `icon:${art}`, tab: "icons", kind: "icon", art, name, group: "Icons", find })),
];
const BY_KEY = new Map(LIBRARY.map((i) => [i.key, i]));
/** Every other word for a shape, for the command menu's own search. */
export const LIBRARY_WORDS: readonly string[] = [...new Set(["library", "sticker", "emoji", "icon", "shapes", "symbol", ...LIBRARY.filter((i) => i.tab !== "icons").flatMap((i) => [i.name.toLowerCase(), ...i.find.split(" ")])])];

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** What `query` finds, the names that begin with it first; every word typed has to begin a word of the thing's name, its group or what it is for. */
export function findItems(query: string, items: readonly LibraryItem[] = LIBRARY): LibraryItem[] {
  const typed = fold(query).split(/\s+/).filter(Boolean);
  if (!typed.length) return [...items];
  const score = (i: LibraryItem): number => {
    const name = fold(i.name).split(/[\s-]+/), rest = [...fold(i.find).split(" "), ...fold(i.group).split(" "), ...(i.tab === "stickers" ? ["sticker", "stickers"] : i.tab === "icons" ? ["icon", "icons"] : ["shape", "shapes"])];
    let sum = 0;
    for (const t of typed) { const at = name[0]?.startsWith(t) ? 0 : name.some((w) => w.startsWith(t)) ? 1 : rest.some((w) => w.startsWith(t)) ? 2 : -1; if (at < 0) return -1; sum += at; }
    return sum;
  };
  return items.map((i, n) => ({ i, n, s: score(i) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || a.n - b.n).map((x) => x.i);
}

/** The items in their groups, each once, in the order they come. */
export function grouped(items: readonly LibraryItem[]): { name: string; items: LibraryItem[] }[] {
  const out = new Map<string, LibraryItem[]>();
  for (const i of items) { const g = out.get(i.group); if (g) g.push(i); else out.set(i.group, [i]); }
  return [...out].map(([name, items]) => ({ name, items }));
}

export const LIBRARY_RECENT_KEY = "canvas.libraryRecent", RECENT_MAX = 5;
/** The ones used last on this device, the newest first. */
export const recentItems = (): LibraryItem[] => (readChoice(LIBRARY_RECENT_KEY) ?? "").split(" ").flatMap((k) => { const i = BY_KEY.get(k); return i ? [i] : []; }).slice(0, RECENT_MAX);
export function usedItem(key: string): void { keepChoice(LIBRARY_RECENT_KEY, [key, ...recentItems().map((i) => i.key).filter((k) => k !== key)].slice(0, RECENT_MAX).join(" ")); }

/** The one edit that makes each selected icon or sticker this picture. An icon takes a colour it can be seen in; a sticker has its own. */
export function pictureOps(doc: Doc, ids: readonly ShapeId[], item: LibraryItem): DocOp[] {
  if (!item.art) return [];
  return ids.flatMap((id): DocOp[] => {
    const s = doc.get(id);
    if (!isBox(s) || (s.kind !== "icon" && s.kind !== "sticker") || (s.kind === item.kind && s.art === item.art)) return [];
    const patch: Partial<BoxShape> = { kind: item.kind, art: item.art as string, ...(s.kind === item.kind ? {} : { fill: item.kind === "icon" ? "neutral" as const : "none" as const }) };
    return [{ op: "update", id, patch: patch as Partial<Shape> }];
  });
}
