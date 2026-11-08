// The context menu an app asked the shell to draw (bridge message `contextMenu`, CONTRACT § 5). One at a time: a second
// request answers the first as dismissed, so an app that is waiting for `commandResult` is never left waiting.
import { signal } from "@preact/signals";

export interface AppMenuItem { id: string; label?: string; icon?: string; danger?: boolean; disabled?: boolean; separator?: boolean }
export interface AppMenu {
  items: AppMenuItem[];
  /** Window coordinates. */
  x: number;
  y: number;
  /** Tell the app which item was picked (`null`: dismissed). Called exactly once. */
  answer(selected: string | null): void;
}

/** The menu on screen (rendered by <AppContextMenu/>). */
export const appMenu = signal<AppMenu | null>(null);

/** Show a menu; any menu already shown is answered as dismissed. */
export function showAppMenu(m: AppMenu): void {
  appMenu.peek()?.answer(null);
  appMenu.value = m;
}

/** The person picked an item or dismissed the menu. Safe to call twice. */
export function finishAppMenu(selected: string | null): void {
  const m = appMenu.peek();
  if (!m) return;
  appMenu.value = null;
  m.answer(selected);
}
