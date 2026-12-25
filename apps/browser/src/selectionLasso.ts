// Flow BRW-21, "Ask about a selection": the right-click menu on selected text offers the Lasso card's Summarize, Translate and
// Explain next to Ask. The Browser does not run them itself: it hands the text to the shell (`lasso.run`), which opens the Lasso card
// on it and runs the card's own shortcut (ui/shell/src/state/lasso.ts `runLassoOn`), so each does exactly what the card's row does.
// No new agent capability: the same prompts, the same answer place, the same Agent hand-off. A private or agent tab offers none
// (the Lasso never reads those either).
import type { LassoRunAction } from "@mini/types";
import { postShell } from "./shell";

export interface SelectionShortcut { action: LassoRunAction; label: string; icon: string }
/** In the card's order (ui/shell/src/state/lassoActions.ts BUILTIN_ACTIONS). */
export const SELECTION_SHORTCUTS: readonly SelectionShortcut[] = [
  { action: "summarize", label: "Summarise selection", icon: "list" },
  { action: "translate", label: "Translate selection", icon: "globe" },
  { action: "explain", label: "Explain selection", icon: "info" },
];

/** The Lasso's own cap on selected text (apps/browser/src/lasso.ts LASSO_MAX). */
const MAX = 4000;

export interface ShortcutTab { url: string; title?: string; private?: boolean; agent?: boolean }

/** Whether a tab's selection may go to the Lasso: an ordinary (not private, not agent) web page, as for the card itself. */
export const offersShortcuts = (tab: ShortcutTab | undefined | null): boolean => !!tab && !tab.private && !tab.agent && /^https?:\/\//i.test(tab.url);

/** The `lasso.run` message for the shell, or null when the tab or the text does not qualify. `at` is where the menu was (frame pixels). */
export function lassoRunMessage(action: LassoRunAction, text: string, tab: ShortcutTab | undefined | null, at?: { x: number; y: number }) {
  const t = text.trim().slice(0, MAX);
  if (!t || !tab || !offersShortcuts(tab)) return null;
  return {
    type: "lasso.run" as const, action, text: t, url: tab.url,
    ...(tab.title ? { title: tab.title } : {}),
    ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { rect: { x: at.x, y: at.y, w: 0, h: 0 } } : {}),
  };
}

/** Send it; false when nothing qualified. */
export function runSelectionShortcut(action: LassoRunAction, text: string, tab: ShortcutTab | undefined | null, at?: { x: number; y: number }): boolean {
  const m = lassoRunMessage(action, text, tab, at);
  if (!m) return false;
  postShell(m);
  return true;
}
