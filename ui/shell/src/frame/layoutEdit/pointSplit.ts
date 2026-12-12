// "Change it by pointing" (docs/design/mini-vision/settings.html#point): split panes, told apart. The hub's pane panel carries a line
// under its name, "Notes pane · Split: Notes and Agent", and its Open app & split panes note says each split pane has its own header,
// text and composer and the panel names it. Round seventy-one named a shell part by its pane ("Notes pane 2"); two gaps were left: the
// Split line itself, and a part an app names inside its own frame, which read "Notes list · Notes" in either of two Notes panes.
//
// Here: the panes on screen in reading order, what each is called ("Notes pane", "Notes pane 2" when two show Notes), the Split line
// for a part inside one of two or more panes, and the pane word for an app's own part ("Notes list · Notes pane 2"). Only words: the
// panel shows them, nothing is changed or opened. Behind `labs.point` like the rest of pointing.
import { labPoint } from "../../state/labSignals";
import { itemTitle, layout } from "../../state/store";
import { boxOf } from "./shellRegions";
import type { FramePart } from "./pointFrame";

/** A pane on screen and the app (or Mini page) it shows, by name. */
interface ShownPane { pane: HTMLElement; app: string; appId: string }

const visible = (el: HTMLElement): boolean => { const b = boxOf(el); return b.w > 0 && b.h > 0; };

/**
 * The panes on screen, in reading order (top to bottom, then left to right), each with the name of what it shows. The same panes, in
 * the same order, that number a pane's own name (point.ts `partName`), so "Notes pane 2" and the Split line agree.
 */
export function panesOnScreen(root: ParentNode = document): ShownPane[] {
  const items = new Map(layout.value.items.map((i) => [i.id, i]));
  const out: { p: ShownPane; b: { x: number; y: number } }[] = [];
  for (const pane of root.querySelectorAll<HTMLElement>(".pane[data-pane]")) {
    const item = items.get(pane.dataset.pane ?? "");
    if (!item || !pane.isConnected || !visible(pane)) continue;
    out.push({ p: { pane, app: itemTitle(item).app, appId: item.appId }, b: boxOf(pane) });
  }
  out.sort((a, b) => (Math.round(a.b.y) - Math.round(b.b.y)) || (Math.round(a.b.x) - Math.round(b.b.x)));
  return out.map((x) => x.p);
}

/** Each shown pane's short name in a list: its app, with its number among the panes that show that app when there are several. */
function numbered(panes: readonly ShownPane[]): string[] {
  const total = new Map<string, number>();
  for (const p of panes) total.set(p.appId, (total.get(p.appId) ?? 0) + 1);
  const seen = new Map<string, number>();
  return panes.map((p) => {
    const n = (seen.get(p.appId) ?? 0) + 1;
    seen.set(p.appId, n);
    return (total.get(p.appId) ?? 0) > 1 ? `${p.app} ${n}` : p.app;
  });
}

/** "Notes", "Notes and Agent", "Notes 1, Notes 2 and Agent". */
function andWords(xs: readonly string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
}

/** The pane around a shell part, when the part sits in one. */
export const paneAround = (el: Element | null | undefined): HTMLElement | null => el?.closest<HTMLElement>(".pane[data-pane]") ?? null;

/** The pane an app's own part is in: the pane whose layout item the part's frame belongs to. None for a frame outside a pane (the island). */
export function paneOfFramePart(fp: Pick<FramePart, "itemId"> | null | undefined, root: ParentNode = document): HTMLElement | null {
  if (!fp) return null;
  for (const pane of root.querySelectorAll<HTMLElement>(".pane[data-pane]")) if (pane.dataset.pane === fp.itemId) return pane;
  return null;
}

/** What a pane is called, as point.ts names a pane's body: "Notes pane", or "Notes pane 2" when several panes show Notes. */
function paneTitleIn(panes: readonly ShownPane[], pane: HTMLElement): string | undefined {
  const i = panes.findIndex((p) => p.pane === pane);
  const me = panes[i];
  if (!me) return undefined;
  const same = panes.filter((p) => p.appId === me.appId);
  return same.length > 1 ? `${me.app} pane ${same.indexOf(me) + 1}` : `${me.app} pane`;
}

/** Which pane a part is in, and what the split around it holds, in reading order. */
export interface SplitOf {
  /** The pane, as its panel names it: "Notes pane", "Notes pane 2". */
  pane: string;
  /** The split's panes by what they show: "Notes and Agent", "Notes 1, Notes 2 and Agent". */
  panes: string;
}

/** The split a pane is in, when two or more panes are on screen and this is one of them. Null otherwise, or with the lab off. */
export function splitOf(pane: HTMLElement | null | undefined, root: ParentNode = document): SplitOf | null {
  if (!pane || !labPoint.peek()) return null;
  const panes = panesOnScreen(root);
  if (panes.length < 2) return null;
  const name = paneTitleIn(panes, pane);
  return name ? { pane: name, panes: andWords(numbered(panes)) } : null;
}

/** The hub's line under the panel's name: "Notes pane · Split: Notes and Agent". */
export const splitWords = (s: SplitOf): string => `${s.pane} · Split: ${s.panes}`;

/**
 * The word after an app's own part in its tag ("Notes list · Notes"): the app's name, or its pane's name when two or more panes on
 * screen show that app ("Notes list · Notes pane 2"), so the two lists are told apart. A frame outside a pane keeps the app's name.
 */
export function framePaneWord(fp: Pick<FramePart, "itemId" | "appId">, app: string, root: ParentNode = document): string {
  const pane = paneOfFramePart(fp, root);
  if (!pane) return app;
  const panes = panesOnScreen(root);
  if (panes.filter((p) => p.appId === fp.appId).length < 2) return app;
  return paneTitleIn(panes, pane) ?? app;
}
