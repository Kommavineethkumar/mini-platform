// The pure half of state/menus.ts: when menus end because the person went somewhere else, and the hooks the desktop calls.
import { effect } from "@preact/signals";
import type { PopupReason } from "@mini/kit";

export type CloseAll = (reason: PopupReason) => void;

/**
 * Close menus whenever the string `read()` builds from signals *changes*. Not for the first value, and not when a signal was
 * written with a value that leaves the string as it was: the layout is rewritten for a new pane size, a title or a saved
 * position, none of which means the person went somewhere else (a menu opened a moment ago must survive that).
 * `ignore(prev, next)` names a change that is not the person going anywhere (an app starting and taking its place): the menu stays.
 * Returns the stop function.
 */
export function watchNavigation(read: () => string, close: CloseAll, ignore?: (prev: string, next: string) => boolean): () => void {
  let last: string | null = null;
  return effect(() => {
    const key = read();
    const prev = last;
    last = key;
    if (prev === null || prev === key || ignore?.(prev, key)) return;
    close("navigation");
  });
}

/**
 * Views opening and focus moving between open views while nothing else changed: the workspace's apps starting and each
 * taking the keyboard, which can happen just after the person opened a menu. Not a reason to end it under their cursor.
 * A view closing, or any other part of the key changing (workspace, palette, launcher, sheet, lock), still is.
 * (`navigationKey` is `focused|ids|palette|launcher|workspace|sheet|locked`.)
 */
export function appsStarting(prev: string, next: string): boolean {
  const [, pids, ...prest] = prev.split("|");
  const [, nids, ...nrest] = next.split("|");
  if (prest.join("|") !== nrest.join("|")) return false;
  const after = nids ? nids.split(",") : [];
  return (pids ? pids.split(",") : []).every((id) => after.includes(id));
}

/**
 * The palette closing and nothing else: not a reason to end a menu. The only pop-up open then is the one that replaced the
 * palette (D-30: a pop-up opening closes the palette), and ending it would leave neither on screen.
 */
export function paletteClosedOnly(prev: string, next: string): boolean {
  const p = prev.split("|"), n = next.split("|");
  return p[2] === "palette" && n[2] === "" && p.every((v, i) => i === 2 || v === n[i]);
}

export interface ShellHooks { nativeClick?: () => void; windowBlur?: () => void; windowFocus?: () => void }

// A page press always reaches the shell. The separate menu/blur hook is rate-limited.
const nativePagePressListeners = new Set<() => void>();
export function onNativePagePress(fn: () => void): () => void {
  nativePagePressListeners.add(fn);
  return () => nativePagePressListeners.delete(fn);
}

export function handleNativePageFocus(focus: (instance: string) => void, instance: string): void {
  focus(instance);
  for (const fn of [...nativePagePressListeners]) fn();
}

const nativeFocusListeners = new Set<(why: "native-click" | "blur") => void>();
/**
 * Hear the desktop's `nativeClick()` and `windowBlur()` too (the person went into a native page, or the window lost the
 * keyboard to one), for state other than menus: Living seams forgets an app's copy then. Returns the stop function.
 */
export function onNativeFocus(fn: (why: "native-click" | "blur") => void): () => void {
  nativeFocusListeners.add(fn);
  return () => { nativeFocusListeners.delete(fn); };
}

const windowFrontListeners = new Set<() => void>();
/**
 * Hear the desktop's `windowFocus()`: this window came to the front. When the keyboard was inside an app, the browser tells
 * only that app's frame, so the shell's own `focus` and `blur` say nothing about leaving Mini and coming back.
 */
export function onWindowFront(fn: () => void): () => void {
  windowFrontListeners.add(fn);
  return () => { windowFrontListeners.delete(fn); };
}

/**
 * Add the hooks the desktop calls on `window.__MINI_SHELL__`: `nativeClick()` (a native page was clicked: the shell gets no DOM
 * event for that), `windowBlur()` (the window lost the keyboard, with or without a `blur` event here) and `windowFocus()` (the
 * window came to the front; menus stay as they are). Returns the object.
 */
export function bindShellHooks(target: { __MINI_SHELL__?: ShellHooks & Record<string, unknown> }, close: CloseAll): ShellHooks {
  const tell = (why: "native-click" | "blur") => { for (const fn of [...nativeFocusListeners]) { try { fn(why); } catch { /* one listener must not stop the others */ } } };
  const hooks: ShellHooks = { nativeClick: () => { close("native-click"); tell("native-click"); }, windowBlur: () => { close("blur"); tell("blur"); },
    windowFocus: () => { for (const fn of [...windowFrontListeners]) { try { fn(); } catch { /* one listener must not stop the others */ } } } };
  target.__MINI_SHELL__ = Object.assign(target.__MINI_SHELL__ ?? {}, hooks);
  return hooks;
}
