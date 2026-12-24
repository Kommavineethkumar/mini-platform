// The tidy tools' words: the align and distribute rows of the Arrange menu (boardMenus.tsx), and which key press asks
// for which of them. The key listeners themselves are in keymap.ts.

import { ALIGN_MIN, DISTRIBUTE_MIN, type AlignEdge, type DistributeAxis } from "./align";

export type TidyAction = { align: AlignEdge } | { distribute: DistributeAxis };

interface Item { action: TidyAction; label: string; keys: string; code: string; shift: boolean }

/** Align, then distribute, in the order the Arrange menu lists them. */
export const TIDY_ITEMS: readonly Item[] = [
  { action: { align: "left" }, label: "Align left", keys: "Alt+A", code: "KeyA", shift: false },
  { action: { align: "hcenter" }, label: "Align horizontal centres", keys: "Alt+H", code: "KeyH", shift: false },
  { action: { align: "right" }, label: "Align right", keys: "Alt+D", code: "KeyD", shift: false },
  { action: { align: "top" }, label: "Align top", keys: "Alt+W", code: "KeyW", shift: false },
  { action: { align: "vcenter" }, label: "Align vertical centres", keys: "Alt+V", code: "KeyV", shift: false },
  { action: { align: "bottom" }, label: "Align bottom", keys: "Alt+S", code: "KeyS", shift: false },
  { action: { distribute: "horizontal" }, label: "Distribute horizontally", keys: "Alt+Shift+H", code: "KeyH", shift: true },
  { action: { distribute: "vertical" }, label: "Distribute vertically", keys: "Alt+Shift+V", code: "KeyV", shift: true },
];

/** The key that puts the selection in even rows (lineup.ts). */
export const TIDY_UP_KEY = "Alt+G";

/** How many top-level shapes the action needs. */
export const needsFor = (a: TidyAction): number => ("align" in a ? ALIGN_MIN : DISTRIBUTE_MIN);

/** The tidy action a key press asks for: Alt with a letter, by physical key so macOS's Option glyphs do not matter. */
export function tidyActionFor(e: { altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; code: string }): TidyAction | null {
  if (!e.altKey || e.metaKey || e.ctrlKey) return null;
  return TIDY_ITEMS.find((it) => it.code === e.code && it.shift === e.shiftKey)?.action ?? null;
}

export interface SnapKeys { mod: boolean; off: boolean }
