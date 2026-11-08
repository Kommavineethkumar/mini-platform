// The pure half of state/menus.ts: when menus end because the person went somewhere else, and the hooks the desktop calls.
import { effect } from "@preact/signals";
import type { PopupReason } from "@mini/kit";

export type CloseAll = (reason: PopupReason) => void;

/**
 * Close menus whenever the string `read()` builds from signals *changes*. Not for the first value, and not when a signal was
 * written with a value that leaves the string as it was: the layout is rewritten for a new pane size, a title or a saved
 * position, none of which means the person went somewhere else (a menu opened a moment ago must survive that).
 * Returns the stop function.
 */
export function watchNavigation(read: () => string, close: CloseAll): () => void {
  let last: string | null = null;
  return effect(() => {
    const key = read();
    const prev = last;
    last = key;
    if (prev === null || prev === key) return;
    close("navigation");
  });
}

export interface ShellHooks { nativeClick?: () => void; windowBlur?: () => void }

/**
 * Add the hooks the desktop calls on `window.__MINI_SHELL__`: `nativeClick()` (a native page was clicked: the shell gets no DOM
 * event for that) and `windowBlur()` (the window lost the keyboard to a native view without a `blur` event). Returns the object.
 */
export function bindShellHooks(target: { __MINI_SHELL__?: ShellHooks & Record<string, unknown> }, close: CloseAll): ShellHooks {
  const hooks: ShellHooks = { nativeClick: () => close("native-click"), windowBlur: () => close("blur") };
  target.__MINI_SHELL__ = Object.assign(target.__MINI_SHELL__ ?? {}, hooks);
  return hooks;
}
