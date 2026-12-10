// Edge reveal (flow TAB-27): the signals around the hover peek of the hidden sidebar (rules in state/sidebarPeekModel.ts, drawn
// by frame/Frame.tsx). Nothing here leaves the device: the one preference is `mini.sidebarHoverReveal` in localStorage.
import { computed, effect, signal } from "@preact/signals";
import { lockedNow, presenting, shieldFromGlance } from "./audience";
import { sidebarHoverReveal, sidebarSheet } from "./store";
import { edgeRevealBlock, peekEdge } from "./sidebarPeekModel";

/** The sidebar sheet on screen was brought by the pointer (the edge or the rail), not by a click or the keyboard. */
export const sidebarPeeking = signal(false);

// However the sheet closes, it is no longer a peek: the next one, by a click or the keyboard, takes focus as a sheet does.
effect(() => { if (!sidebarSheet.value && sidebarPeeking.peek()) sidebarPeeking.value = false; });

/** Why the pointer may not reveal the sidebar now (the setting, a lock, Presenting, Glance-safe), or null. */
export const edgeRevealBlocked = computed(() => edgeRevealBlock({
  setting: sidebarHoverReveal.value, locked: lockedNow.value, presenting: presenting.value, glance: shieldFromGlance.value,
}));

/** The pointer may reveal the hidden sidebar. */
export const edgeRevealOn = computed(() => edgeRevealBlocked.value === null);

/** Put a pointer peek away (a row was picked in it). A sheet opened by a click or the keyboard stays. */
export function putPeekAway(): void {
  if (sidebarPeeking.peek() && sidebarSheet.peek()) sidebarSheet.value = false;
}

/** The edge to reveal from, read from the document's direction. */
export function currentPeekEdge(): "left" | "right" {
  const root = globalThis.document?.documentElement;
  if (!root) return "left";
  const attr = root.getAttribute("dir");
  if (attr) return peekEdge(attr);
  try { return peekEdge(getComputedStyle(root).direction); } catch { return "left"; }
}
