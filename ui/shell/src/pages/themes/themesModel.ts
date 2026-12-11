// What the Themes gallery decides without touching the page: the list in the order a person sees it, the scale of the windows, and
// where a key moves the selection. Pure, so the page's unit test and the browser check read the same numbers.
import type { ThemePack } from "../../state/themePack";

export interface GalleryEntry {
  /** The pack's id; null is Mini's own drawing (no pack). */
  id: string | null;
  /** The DOM id of this entry's tab. */
  tabId: string;
  name: string;
  frame: string;
  idea: string;
}

export const MINI_IDEA = "Mini's own look: a sidebar beside the page, tabs and chats as rows in it.";
export const OWN_IDEA = "A theme added to this Mini. It is drawn from the file it came in.";

/** What each pack that ships with Mini is about, in a sentence. A pack from a file has no description of its own. */
export const PACK_IDEAS: Readonly<Record<string, string>> = {
  tint: "A softly tinted window with white cards on it. Tabs and chats are plain rows on the tint.",
  shapes: "Every kind of thing has its own shape. Outline is resting, filled is where you are, moving is working.",
  spine: "No sidebar and no boxes. Tabs and chats are marks on a ruler that grow under the pointer.",
  pearl: "One glass island holds everything you press or type. Colour appears only where something is alive.",
  dial: "One round control in the corner leads to everything. Its ring has a tick for each open tab or chat.",
  pencil: "A notebook page with a red margin line. Pencil is the only colour and it marks where you are.",
  night: "Designed dark first. The chrome stays dim, and one thin line of light says where you are.",
  poster: "Large flat colour fields and Swiss type. Each app owns a colour, and its name is set very large.",
  matte: "The page is one raised sheet. One floating bar holds every control and the field you type in.",
  mist: "A pale page where grey is the only grouping. Colour is kept for tiny marks and one gentle blue.",
};

/** Mini first, then the packs that ship with it, then installed ones, then the person's own. A pack id shows once. */
export function galleryList(builtin: readonly ThemePack[], installed: readonly ThemePack[], own: readonly ThemePack[]): GalleryEntry[] {
  const seen = new Set<string>();
  const out: GalleryEntry[] = [{ id: null, tabId: "themes-tab-mini", name: "Mini", frame: "classic", idea: MINI_IDEA }];
  for (const p of [...builtin, ...installed, ...own]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, tabId: `themes-tab-pack-${p.id}`, name: p.name, frame: p.frame, idea: PACK_IDEAS[p.id] ?? OWN_IDEA });
  }
  return out;
}

/** The scale of a window: it leaves 318px for the header and the info block, and 200px beside for a peek of its neighbours. */
export function scaleFor(width: number, height: number): number {
  return Math.max(0.3, Math.min(0.64, (height - 318) / height, (width - 200) / width));
}

/** Where the info block starts: under the header (72px), the scaled window and a 20px gap. */
export function belowFor(height: number, scale: number): number {
  return 72 + height * scale + 20;
}

/** The tab a key moves to from `at` among `count`, or null when the key is not one of the four. Left and Right wrap. */
export function stepIndex(key: string, at: number, count: number): number | null {
  if (count < 1) return null;
  switch (key) {
    case "ArrowRight": return (at + 1) % count;
    case "ArrowLeft": return (at - 1 + count) % count;
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}

/** The entry whose pack is in use: Mini when no pack is chosen, and Mini again when the chosen id is no longer in the list. */
export function usedIndex(list: readonly GalleryEntry[], chosen: string | null): number {
  const i = chosen === null ? 0 : list.findIndex((e) => e.id === chosen);
  return Math.max(0, i);
}
