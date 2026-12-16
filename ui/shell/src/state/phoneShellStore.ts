// The shell at phone widths (Labs, `labs.phoneshell`), the live part: the home screen (the Rooms miniature the mode opens
// on), stepping through the room's panes, the thumb's side, whether the commands fan is open, the swipes, and where the
// focus goes back to when the approval card's sheet goes. The pure part is state/phoneShell.ts; the views are
// frame/PhoneShell.tsx and the one-pane layout in frame/Panes.tsx. `phoneMode` (store.ts) is false with the lab off, so
// none of this does anything then, at any width.
import { effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { CORE, columnSlots, dockOf } from "./layout";
import { enterRoom } from "./roomsStore";
import { closeRoomsSheet, installSwipes } from "./tabletRoomsStore";
import { clearStep, noteStep } from "./stepMotion";
import type { SwipeDir } from "./tabletRooms";
import { apps, focusView, focusedId, itemTitle, layout, phoneMode, tabletMode } from "./store";
import { needsComputer } from "@mini/types/needsComputer";
import { PHONE_HAND_KEY, edgeWords, normalizeHand, phoneStepsFor, positionWords, shownStep, stepFrom, type Hand } from "./phoneShell";

const readHand = (): Hand => {
  try { return normalizeHand(typeof localStorage === "undefined" ? null : localStorage.getItem(PHONE_HAND_KEY)); } catch { return "right"; }
};

/** Which thumb the commands button sits under. Kept on this device only. */
export const phoneHand = signal<Hand>(readHand());
/** The commands fan is open. */
export const fanOpen = signal(false);
/**
 * The home screen is up: the Rooms miniature, a card for each room (frame/PhoneHome.tsx). The mode opens on it (the mock's
 * "On a phone Mini opens to the Rooms miniature"); the strip's Rooms button and Escape on a pane's name come back to it.
 */
export const phoneHome = signal(false);

export function setPhoneHand(h: Hand): void {
  phoneHand.value = h;
  try { localStorage.setItem(PHONE_HAND_KEY, h); } catch { /* storage full or off: the choice lasts this session */ }
  announce(h === "left" ? "The commands button is on the left." : "The commands button is on the right.");
}

/**
 * Does this pane's app need a computer (its manifest's `needsComputer`, CONTRACT § 2)? Mini's own pages never do, and an app the
 * shell does not know (not in its list yet) does not either, so nothing is left out on a guess.
 */
export function needsComputerItem(item: { appId: string }): boolean {
  if (item.appId === CORE) return false;
  return needsComputer(apps.value.find((a) => a.id === item.appId)?.manifest);
}

/**
 * The room's panes in the order the strip shows them (columns, then the dock), the one on screen, and those left out because
 * their app needs a computer (`away`; the strip says so).
 */
export function phonePanes() {
  const l = layout.value;
  const { steps, away } = phoneStepsFor(columnSlots(l, l.mode), dockOf(l), needsComputerItem);
  return { steps, away, shown: shownStep(steps, focusedId.value) };
}

/**
 * Step to the next (1) or previous (-1) pane of the room, as the arrows and a swipe do: that pane takes the focus, so it
 * is the one on screen and the one the fan and the bar act on. At an end nothing moves and a line says so. False when
 * nothing moved (or the mode is off).
 */
export function stepPane(dir: 1 | -1): boolean {
  if (!phoneMode.peek()) return false;
  const { steps, shown } = phonePanes();
  const r = stepFrom(steps, shown?.id, dir);
  if (r.kind === "none") { announce("No panes open in this room."); return false; }
  if (r.kind === "edge") { announce(edgeWords(r.edge)); return false; }
  focusView(r.item.id);
  announce(positionWords(itemTitle(r.item).app, r.index, steps.length), { key: "phone-step", coalesceMs: 200 });
  return true;
}

/**
 * A pane swipe, from a touch on the shell's own surfaces (`installSwipes`) or over the pane's app frame (frame/frameSwipes.ts):
 * the next pane for "next", the previous for "prev". Nothing while the fan or the home screen is up. False when nothing moved.
 */
export function phoneSwipe(dir: SwipeDir): boolean {
  if (fanOpen.peek() || phoneHome.peek()) return false;
  return stepPaneTo(dir);
}

/** Step as `stepPane` does, and let the pane that comes on screen ease in from the side it was swiped from (state/stepMotion.ts). */
export function stepPaneTo(dir: SwipeDir): boolean {
  noteStep(dir);
  const moved = stepPane(dir === "next" ? 1 : -1);
  if (!moved) clearStep();
  return moved;
}

// ---------------------------------------------------------------- the home screen

/** Go to the home screen (the strip's Rooms button, Escape on a pane's name). The fan closes. False off the mode. */
export function goPhoneHome(): boolean {
  if (!phoneMode.peek()) return false;
  fanOpen.value = false;
  phoneHome.value = true;
  return true;
}

/** Leave the home screen for the pane on screen ("Back to …"); with `refocus` the strip's pane takes the focus. */
export function leavePhoneHome(refocus = true): void {
  phoneHome.value = false;
  if (refocus) focusPhoneShown();
}

/**
 * A card was pressed: enter that room (Rooms' own `enterRoom`, one undo step, nothing closed) and show its first pane, in
 * the strip's order, with the focus on it. False, and the home screen stays, when the room could not be opened here.
 */
export function enterFromHome(id: string): boolean {
  if (!phoneMode.peek() || !enterRoom(id)) return false;
  const first = phonePanes().steps[0];
  if (first) focusView(first.id);
  leavePhoneHome();
  return true;
}

/**
 * Put the focus on what the mode shows: the home screen's card for the room you are in (else its first card), or the pane
 * on screen's name in the strip. After a frame, so the view has drawn.
 */
export function focusPhoneShown(doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  if (!doc) return;
  const raf = doc.defaultView?.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(() => f(0), 0));
  raf(() => {
    const el = phoneHome.peek()
      ? doc.querySelector<HTMLElement>('.ph-home .ph-card[aria-current="true"]') ?? doc.querySelector<HTMLElement>(".ph-home .ph-card, .ph-home button")
      : doc.querySelector<HTMLElement>('.phone-strip [role="tab"][aria-selected="true"]');
    el?.focus();
  });
}

/**
 * The approval card's sheet went away (Overlays.tsx): the dialog gives the focus back to what had it when it came up. When
 * that is gone too (a toast's Review button that left with its toast), the focus would be lost, so it goes to what the
 * mode shows instead (`focusPhoneShown`). Only in the mode.
 */
export function phoneFocusBack(prev: Element | null, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  if (!doc || !phoneMode.peek()) return;
  const raf = doc.defaultView?.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(() => f(0), 0));
  raf(() => {
    const now = doc.activeElement;
    if (now && now !== doc.body && now.isConnected) return;
    if (prev instanceof HTMLElement && prev.isConnected && prev !== doc.body) { prev.focus(); return; }
    focusPhoneShown(doc);
  });
}

let wired: (() => void) | null = null;
/**
 * Follow the mode (Frame.tsx calls this once): while it is on, `html[data-phone-shell]` raises the hit targets to 44 px
 * (frame/phoneShell.css) and touches on the shell's own surfaces are followed for pane swipes (Rooms on a tablet's
 * `installSwipes`: two fingers level, or one along the bottom edge). Coming into the mode opens on the home screen. When
 * it goes off the fan, the home screen and the Rooms sheet close and everything is taken away again. Returns the function that stops it.
 */
export function wirePhoneShell(win: Window | undefined = typeof window === "undefined" ? undefined : window): () => void {
  if (wired) return wired;
  let was = false;
  const stop = effect(() => {
    const on = phoneMode.value;
    const root = typeof document !== "undefined" ? document.documentElement : null;
    // Coming into the mode opens on the home screen; leaving it puts the home screen away.
    if (on !== was) phoneHome.value = on;
    was = on;
    if (!on) {
      root?.removeAttribute("data-phone-shell");
      fanOpen.value = false;
      // The tablet mode keeps its own sheet; the two modes never meet (640 and 520 px), but a jump between them may.
      if (!tabletMode.peek()) closeRoomsSheet();
      return;
    }
    root?.setAttribute("data-phone-shell", "");
    return win ? installSwipes(win, (d) => { phoneSwipe(d); }) : undefined;
  });
  // A pane left out here (its app needs a computer) never keeps the focus: the fan and the bar act on the focused pane, so the
  // focus moves to the pane on screen. Nothing is closed, and a wider window shows the pane again where it was.
  const away = effect(() => {
    if (!phoneMode.value) return;
    const { steps, away: out, shown } = phonePanes();
    const f = focusedId.value;
    if (shown && f && out.some((a) => a.id === f) && steps.length) focusView(shown.id);
  });
  wired = () => { stop(); away(); wired = null; };
  return wired;
}
