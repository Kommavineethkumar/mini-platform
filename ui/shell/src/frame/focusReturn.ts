// Where keyboard focus goes when an overlay closes or a command lands somewhere: back to what had it when the overlay
// was cancelled, or into the view in front when a command opened or switched to something.
import { useEffect } from "preact/hooks";
import { focused } from "../state/store";

/** What has focus now, if it is somewhere worth coming back to (not the page itself). Read it before taking focus. */
export function focusOrigin(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body && a.isConnected ? a : null;
}

/** Put focus back on `el` if it is still on screen. False when it is gone or hidden. */
export function returnFocus(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected || el.closest("[hidden],[inert],[aria-hidden='true']")) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/** A layer that takes focus for a while and hands it back: what has focus inside one is not where the person was working. */
const PASSING = '[aria-modal="true"], .mini-menu, .palette, .toasts';
let ground: HTMLElement | null = null;
let held: HTMLElement | null = null;

/** Note where focus went (the focus keeper reports every move), so the place the person was working is known later. */
export function noteFocus(el: HTMLElement): void {
  if (!el.closest(PASSING)) ground = el;
}

/** The connected control that had focus before a transient overlay took it. */
export const focusBeforeOverlay = (): HTMLElement | null => ground?.isConnected ? ground : null;

/**
 * Remember where the person was working, before the shell is covered and made inert (which takes focus off it). By then
 * focus may already be in the menu or palette that asked for the cover, so this is the last place outside such a layer.
 */
export function holdFocus(): void {
  held = ground?.isConnected ? ground : null;
}

/** Put focus back where `holdFocus` found it. False when nothing was held or it is gone. */
export function releaseFocus(): boolean {
  const el = held;
  held = null;
  return returnFocus(el);
}

/**
 * Move focus into the view in front (its frame) once it is drawn, after a palette result opened it or a workspace
 * switch or recipe launch brought a new layout. Waits while a modal overlay is still on screen (the palette or dialog
 * that ran the command is closing, and puts focus back as it goes; any other modal keeps it). Tries each frame for up
 * to `ms`, then leaves focus alone. A caller can stop waiting by revoking `mayFocus`.
 */
export function focusFrontView(ms = 1000, mayFocus = () => true): void {
  focusOnceDrawn(() => {
    const id = focused.peek()?.id;
    return id ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(id)}"]`) : null;
  }, ms, mayFocus);
}

/**
 * The same for the view of `appId` that a hand-off just opened for the person: the host opens it a moment after it answers, so
 * this waits until that app is the one in front. An app may take the keyboard to its own place (a line, a prompt, the message
 * box) only once its frame has it, so the frame gets it as soon as there is one. Left alone when the person has gone to
 * another control of the shell meanwhile, or when the frame has the keyboard already. `from`: the control the hand-off was started
 * with (the launcher's button), which has the keyboard again once the chooser closed: that is not somewhere they went since.
 */
export function focusAppView(appId: string, ms = 2000, from: Element | null = null): void {
  const left = () => { const a = document.activeElement; return !a || a === document.body || a === from || a.tagName === "IFRAME" || !!a.closest('[aria-modal="true"]'); };
  focusOnceDrawn(() => {
    const it = focused.peek();
    // A web page drawn by the system keeps the keyboard itself.
    return it?.appId === appId ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(it.id)}"]:not([data-native])`) : null;
  }, ms, left);
}

/**
 * Move focus into a view's frame after a menu row of the shell that has the app ask something next ("Add to collection…"). An app's
 * frame may not take the keyboard while the shell has it, so its sheet would open with the keys still on the menu's button (`from`),
 * where the closing menu put them. Left alone when the person has gone to another control meanwhile.
 */
export function focusItsFrame(itemId: string, from: Element | null): void {
  const a = () => document.activeElement;
  const inMenu = () => !!a()?.closest(".mini-menu");
  focusOnceDrawn(() => (inMenu() ? null : document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(itemId)}"]`)), 1000,
    () => inMenu() || !a() || a() === document.body || a() === from || a()?.tagName === "IFRAME");
}

/** Move focus to the home page's question (its first tile when there is no Agent), the same way. */
export function focusHome(): void {
  focusOnceDrawn(() => document.querySelector<HTMLElement>(".home-ask-input") ?? document.querySelector<HTMLElement>(".home-app"));
}

function focusOnceDrawn(find: () => HTMLElement | null, ms = 1000, mayFocus = () => true): void {
  const until = Date.now() + ms;
  const step = () => {
    if (!mayFocus()) return;
    const el = document.querySelector('[aria-modal="true"]') ? null : find();
    if (el) { if (document.activeElement !== el) el.focus({ preventScroll: true }); }
    else if (Date.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * For a dialog whose buttons change while it is open (it was reading, now it asks something). The button that had the keyboard is
 * gone then, and the keyboard with it: the dialog itself takes it, so Tab goes on from its first control and no answer is chosen for
 * the person. `selector`: the dialog. `when`: what its buttons depend on.
 */
export function useDialogKeepsFocus(selector: string, when: readonly unknown[]): void {
  useEffect(() => {
    if ((document.activeElement ?? document.body) === document.body) document.querySelector<HTMLElement>(selector)?.focus();
  }, when);
}
