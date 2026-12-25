// "The bar knows the pane" (Labs: `labs.bar`, design hub command.html#bar, screen 07). Pure helpers for the palette:
// where it opens over the focused pane, and how that pane's app's own commands lead the list. The palette only uses
// these while the lab is on; with it off the palette is exactly as before.
import type { ActionInfo } from "@mini/types";
import type { PaletteItem, PaletteKind } from "../../state/rank";

/** A pane narrower than this keeps today's window-centred palette: an anchored bar would be too cramped to read. */
export const BAR_MIN_PANE = 420;
/** An anchored bar's usual width (screen 07), and the widest it gets: over a wide pane it takes `BAR_SHARE` of the pane, so
 *  it keeps its proportion there and still leaves the pane it acts on in view. */
export const BAR_WIDTH = 640;
export const BAR_MAX_WIDTH = 860;
export const BAR_SHARE = 0.62;
/** Space kept between the bar and the pane's sides, and between the bar and the window's edges. */
export const BAR_PANE_INSET = 12;
export const BAR_EDGE = 8;
/** Gap between the pane's header and the bar's top edge. */
export const BAR_GAP = 6;
/** The bar's top never sits lower than this far above the window's bottom, so its results keep some room. */
export const BAR_MIN_ROOM = 260;
/** How far the app's own commands are lifted when typing: about half the gap between two match tiers, so a clearly
 *  better match elsewhere still wins (a modest boost, not a pin). */
export const BAR_BOOST = 10;
/** With nothing typed, at most this many of the app's own commands lead the list. */
export const BAR_OWN_CAP = 8;

export interface BarPaneRect { left: number; top: number; width: number; height: number; bodyTop?: number }
export interface BarPlacement {
  /** The bar's horizontal centre, in window px (the palette is drawn with translateX(-50%)). */
  centre: number;
  /** Its top edge, in window px. */
  top: number;
  width: number;
  /** Where the pointer to the pane sits, in px from the bar's left edge (the pane's centre, kept inside the bar). */
  tail: number;
}

/**
 * Where the bar opens over a pane: centred on it, just under its header, clamped to the window. Null (today's centred
 * palette) when there is no pane box or the pane is narrower than `BAR_MIN_PANE`. `scale` is the person's text size: larger
 * words get a wider bar, as far as the pane goes.
 */
export function barPlacement(pane: BarPaneRect | null | undefined, win: { w: number; h: number }, scale = 1): BarPlacement | null {
  if (!pane || !(pane.width >= BAR_MIN_PANE) || !(pane.height > 0)) return null;
  const width = Math.max(0, Math.min(Math.min(Math.max(BAR_WIDTH, pane.width * BAR_SHARE), BAR_MAX_WIDTH) * scale, pane.width - 2 * BAR_PANE_INSET, win.w - 2 * BAR_EDGE));
  if (width <= 0) return null;
  const paneCentre = pane.left + pane.width / 2;
  const half = width / 2;
  const centre = Math.min(Math.max(paneCentre, BAR_EDGE + half), Math.max(BAR_EDGE + half, win.w - BAR_EDGE - half));
  const top = Math.max(BAR_EDGE, Math.min((pane.bodyTop ?? pane.top) + BAR_GAP, win.h - BAR_MIN_ROOM));
  const tail = Math.min(Math.max(paneCentre - (centre - half), 28), Math.max(28, width - 28));
  return { centre: Math.round(centre), top: Math.round(top), width: Math.round(width), tail: Math.round(tail) };
}

/** Is this palette row one of `appId`'s own commands: one of its launcher commands, a manifest action, or a quick action run by that app. */
export function isOwnItem(item: PaletteItem, appId: string): boolean {
  if (item.kind === "launch") { const data = item.data as { from?: string; appId?: string } | undefined; return data?.from === "app" && data.appId === appId; }
  if (item.kind === "action") return (item.data as ActionInfo | undefined)?.appId === appId;
  if (item.kind === "verb" || item.kind === "typed") return (item.data as { action?: ActionInfo } | undefined)?.action?.appId === appId;
  return false;
}

/** Kinds scored on the palette's one scale (`scoreItem`), so their scores can be compared with the app's own. */
const SCORED: ReadonlySet<PaletteKind> = new Set<PaletteKind>(["launch", "action", "app", "view", "setting", "clipboard", "tiling", "sysapp", "system"]);
/** Kinds that always lead the list (the calculation, quicklinks): the app's section goes after them. */
const LEADING: ReadonlySet<PaletteKind> = new Set<PaletteKind>(["calc", "quicklink"]);

export interface PaletteGroup { kind: PaletteKind; title: string; items: PaletteItem[]; key?: string }

/** The section's key, so the list can tell it from the kind groups. */
export const OWN_GROUP_KEY = "bar:own";

/**
 * Put the focused app's own commands first, under `title` ("In Notes").
 * - `own` given (nothing typed): those rows lead, in the order given; they were left out of `groups` by the caller.
 * - Otherwise (typing): the app's rows found in `groups` lead only when the best of them, lifted by `BAR_BOOST`, scores at
 *   least as well as the best other scored row; they are then taken out of their kind groups. When something else matches
 *   clearly better, or the app has only rows that take any words, the groups are returned unchanged.
 * Either way the calculation and quicklinks stay on top.
 */
export function leadWithApp(groups: PaletteGroup[], opts: { appId: string; title: string; own?: PaletteItem[]; score: (item: PaletteItem) => number }): PaletteGroup[] {
  let lead: PaletteItem[];
  let rest = groups;
  if (opts.own) {
    lead = opts.own;
  } else {
    const mine: { item: PaletteItem; s: number; idx: number }[] = [];
    let bestOther = 0;
    let idx = 0;
    for (const g of groups) for (const it of g.items) {
      if (isOwnItem(it, opts.appId)) mine.push({ item: it, s: (SCORED.has(it.kind) ? opts.score(it) : 0) + BAR_BOOST, idx: idx++ });
      else if (SCORED.has(it.kind)) bestOther = Math.max(bestOther, opts.score(it));
    }
    // A row that takes any words ("Save a quick note: …") was not found by them: alone it never goes above what was.
    if (!mine.some((m) => SCORED.has(m.item.kind))) return groups;
    const best = Math.max(...mine.map((m) => m.s));
    if (best < bestOther) return groups;
    // A command the app wrote for the launcher goes before its bare action of the same score: it asks for what it needs.
    const later = (it: PaletteItem) => (it.kind === "launch" ? 0 : 1);
    lead = mine.sort((a, b) => b.s - a.s || later(a.item) - later(b.item) || a.idx - b.idx).map((m) => m.item);
    const ids = new Set(lead.map((i) => i.id));
    rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length > 0);
  }
  if (!lead.length) return groups;
  const section: PaletteGroup = { kind: "action", key: OWN_GROUP_KEY, title: opts.title, items: lead };
  const at = rest.findIndex((g) => !LEADING.has(g.kind));
  return at < 0 ? [...rest, section] : [...rest.slice(0, at), section, ...rest.slice(at)];
}
