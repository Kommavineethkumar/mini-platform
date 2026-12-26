// Two apps side by side, and the pairs a person keeps (docs/design/app-switcher.md). A kept pair is a saved layout like any other
// (state/savedLayouts.ts): two panes, their apps and the widths. So it is in the layout menu, the command bar and a backup already, it
// can be kept in the sidebar, and opening it has the same Undo.
import { computed } from "@preact/signals";
import { restingParams } from "./agentHandoff";
import { CORE, columnSlots, dockOf, type ShellLayout, type ViewItem } from "./layout";
import { addSavedLayout, bundleEnv, bundleLayout, savedLayouts, showApplied, slotWeights, turnSavedLayout, type SavedLayout, type SavedPane } from "./savedLayouts";
import { appById, layout, maxPanes, swapItems } from "./store";

/** One side of a pair: an app, and which view of it. */
export interface Side { appId: string; viewId: string; params?: unknown }
/** The smallest part of the width a side may have. */
export const SHARE_MIN = 0.2;
export const clampShare = (n: number): number => Math.round(Math.min(1 - SHARE_MIN, Math.max(SHARE_MIN, n)) * 100) / 100;
/** The left side's part, in words and as numbers: "60 / 40". */
export const shareText = (share: number): string => { const a = Math.round(share * 100); return `${a} / ${100 - a}`; };

const real = (s: Pick<SavedPane, "appId"> | undefined): boolean => !!s && s.appId !== CORE;
/** A saved layout that is two apps side by side and nothing more. */
export function isPair(s: SavedLayout): boolean {
  return s.kind === "bundle" && s.mode === 2 && s.panes?.length === 2 && s.panes.every(real) && !s.dock && !s.look && !s.dashboard && s.panes[0]?.appId !== s.panes[1]?.appId;
}
export const pairs = computed(() => savedLayouts.value.filter(isPair));
export const pairShare = (s: SavedLayout): number => { const [a = 1, b = 1] = s.weights; return clampShare(a / (a + b || 1)); };
/** The two sides, left first. */
export const pairSides = (s: SavedLayout): [SavedPane, SavedPane] => {
  const [a, b] = [...(s.panes ?? [])].sort((x, y) => x.col - y.col);
  return [a as SavedPane, b as SavedPane];
};

/** The two apps on screen side by side now, with the left one's part of the width; null when it is anything else. */
export interface PairOnScreen { left: ViewItem; right: ViewItem; share: number }
export function pairOf(l: ShellLayout, max: number): PairOnScreen | null {
  if (l.mode !== 2 || max < 2 || dockOf(l)) return null;
  const [left, right] = columnSlots(l, 2);
  if (!left || !right || left.appId === CORE || right.appId === CORE || left.appId === right.appId) return null;
  const [a = 1, b = 1] = slotWeights(l, 2);
  return { left, right, share: clampShare(a / (a + b || 1)) };
}
export const pairOnScreen = computed(() => pairOf(layout.value, maxPanes.value));

/** The kept pair of these two apps, whichever side each is on. */
export const pairWith = (a: string, b: string): SavedLayout | undefined => pairs.value.find((s) => { const [l, r] = pairSides(s); return (l.appId === a && r.appId === b) || (l.appId === b && r.appId === a); });

export const canPair = computed(() => maxPanes.value >= 2);
export const TOO_NARROW = "This window is too narrow for two apps side by side.";

/** What opens for an app: the view that is on screen, else its first one that may stand in a pane. */
export function sideOf(appId: string): Side | null {
  const on = layout.peek().items.find((i) => i.appId === appId && i.slot === "pane");
  if (on) return { appId, viewId: on.viewId };
  const v = appById.peek().get(appId)?.manifest.views.find((x) => x.unlisted !== true);
  return v ? { appId, viewId: v.id } : null;
}

const nameOf = (id: string): string => appById.peek().get(id)?.manifest.name ?? id;
export const pairName = (left: string, right: string): string => `${nameOf(left)} + ${nameOf(right)}`;
const shape = (left: Side, right: Side, share: number): Omit<SavedLayout, "id" | "createdAt" | "updatedAt" | "pinned"> => {
  const s = clampShare(share), weights = [Math.round(s * 200) / 100, Math.round((1 - s) * 200) / 100];
  const pane = (x: Side, col: number): SavedPane => { const p = x.params === undefined ? undefined : restingParams(x.appId, x.params); return { col, appId: x.appId, viewId: x.viewId, size: weights[col], ...(p === undefined ? {} : { params: p }) }; };
  return { name: pairName(left.appId, right.appId), kind: "bundle", mode: 2, weights, panes: [pane(left, 0), pane(right, 1)] };
};

/** Two apps side by side, as they were left. False when the window has no room or one of them is gone. Undo is in the notice. */
export function openPair(left: Side, right: Side, share = 0.5): boolean {
  if (!canPair.peek() || left.appId === right.appId) return false;
  const now = Date.now();
  const r = bundleLayout(layout.peek(), { ...shape(left, right, share), id: "pair", pinned: false, createdAt: now, updatedAt: now }, bundleEnv());
  if (r.skipped.length) return false;
  showApplied(r, `${nameOf(left.appId)} and ${nameOf(right.appId)} are side by side.`);
  return true;
}

/** Keep two apps as a pair. The one there is when they are kept already. */
export function keepPair(left: Side, right: Side, share = 0.5): SavedLayout | null {
  return pairWith(left.appId, right.appId) ?? addSavedLayout(shape(left, right, share));
}

/** The left app goes to the right and the right one to the left, also on screen when that is what the screen shows. */
export function swapPair(id: string): void {
  const s = pairs.peek().find((x) => x.id === id), here = pairOnScreen.peek();
  if (!s || !turnSavedLayout(id)) return;
  const [l, r] = pairSides(s);
  if (here?.left.appId === l.appId && here.right.appId === r.appId) swapItems(0, 1);
}
