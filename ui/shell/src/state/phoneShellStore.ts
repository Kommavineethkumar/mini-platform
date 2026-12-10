// The shell at phone widths (Labs, `labs.phoneshell`), the live part: stepping through the room's panes, the thumb's
// side, whether the commands fan is open, and the swipes. The pure part is state/phoneShell.ts; the views are
// frame/PhoneShell.tsx and the one-pane layout in frame/Panes.tsx. `phoneMode` (store.ts) is false with the lab off, so
// none of this does anything then, at any width.
import { effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { columnSlots, dockOf } from "./layout";
import { closeRoomsSheet, installSwipes } from "./tabletRoomsStore";
import { focusView, focusedId, itemTitle, layout, phoneMode, tabletMode } from "./store";
import { PHONE_HAND_KEY, edgeWords, normalizeHand, phoneSteps, positionWords, shownStep, stepFrom, type Hand } from "./phoneShell";

const readHand = (): Hand => {
  try { return normalizeHand(typeof localStorage === "undefined" ? null : localStorage.getItem(PHONE_HAND_KEY)); } catch { return "right"; }
};

/** Which thumb the commands button sits under. Kept on this device only. */
export const phoneHand = signal<Hand>(readHand());
/** The commands fan is open. */
export const fanOpen = signal(false);

export function setPhoneHand(h: Hand): void {
  phoneHand.value = h;
  try { localStorage.setItem(PHONE_HAND_KEY, h); } catch { /* storage full or off: the choice lasts this session */ }
  announce(h === "left" ? "The commands button is on the left." : "The commands button is on the right.");
}

/** The room's panes in the order the strip shows them (columns, then the dock), and the one on screen. */
export function phonePanes() {
  const l = layout.value;
  const steps = phoneSteps(columnSlots(l, l.mode), dockOf(l));
  return { steps, shown: shownStep(steps, focusedId.value) };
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

let wired: (() => void) | null = null;
/**
 * Follow the mode (Frame.tsx calls this once): while it is on, `html[data-phone-shell]` raises the hit targets to 44 px
 * (frame/phoneShell.css) and touches on the shell's own surfaces are followed for pane swipes (Rooms on a tablet's
 * `installSwipes`: two fingers level, or one along the bottom edge). When it goes off the fan and the Rooms sheet close
 * and everything is taken away again. Returns the function that stops it.
 */
export function wirePhoneShell(win: Window | undefined = typeof window === "undefined" ? undefined : window): () => void {
  if (wired) return wired;
  const stop = effect(() => {
    const on = phoneMode.value;
    const root = typeof document !== "undefined" ? document.documentElement : null;
    if (!on) {
      root?.removeAttribute("data-phone-shell");
      fanOpen.value = false;
      // The tablet mode keeps its own sheet; the two modes never meet (640 and 520 px), but a jump between them may.
      if (!tabletMode.peek()) closeRoomsSheet();
      return;
    }
    root?.setAttribute("data-phone-shell", "");
    return win ? installSwipes(win, (d) => { if (!fanOpen.peek()) stepPane(d === "next" ? 1 : -1); }) : undefined;
  });
  wired = () => { stop(); wired = null; };
  return wired;
}
