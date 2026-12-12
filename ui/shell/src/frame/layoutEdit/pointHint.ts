// "Change it by pointing" needs a one-time hint (docs/design/mini-vision/settings.html#point, Trade-offs: "Discoverability: needs a
// one-time hint"). The gesture hides behind a shortcut everyone already has: ⌘, (Ctrl+, off a Mac) over a part opens only that part's
// settings. Someone who never points at anything never learns it, so the first time ⌘, opens the whole Settings window while the lab
// could have pointed, a small notice says so, once, on this device. Its one button, Show me, only starts pointing (which itself only
// shows and opens settings); nothing is changed.
//
// It is never shown again once it was shown, or once the person used the gesture (⌘, over a part, or a two-finger long press), since
// they know it then. Behind `labs.point`: pointGesture.ts offers it only where canPoint() holds, so with the lab off, in a runtime
// window or under the layout editor, ⌘, opens Settings with no notice, as before.
import { toast } from "../../state/store";
import { canPoint, startPointing } from "./point";

/** This device's record that the hint was shown or the gesture was used. */
export const POINT_HINT_KEY = "mini.point.hint.v1";
/** How long the notice stays (it carries a button, and is read while Settings opens). */
export const POINT_HINT_TTL = 12000;

const isMac = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

/** The hint's words, with this platform's Settings shortcut. */
export function pointHintText(mac: boolean = isMac()): string {
  const key = mac ? "⌘," : "Ctrl+,";
  return `Next time, point at a part of Mini and press ${key} to open only that part's settings.`;
}

let seenHere: boolean | null = null;

/** Whether the hint was shown, or the gesture used, on this device. Storage that can't be read counts as not seen, kept in memory. */
export function pointHintSeen(): boolean {
  if (seenHere !== null) return seenHere;
  try { seenHere = localStorage.getItem(POINT_HINT_KEY) === "1"; } catch { seenHere = false; }
  return seenHere;
}

/** Remember that the hint is no longer needed (shown once, or the gesture was used). */
export function markPointHintSeen(): void {
  seenHere = true;
  try { localStorage.setItem(POINT_HINT_KEY, "1"); } catch { /* private mode: remembered for this session */ }
}

/**
 * ⌘, just opened the whole Settings window although pointing could have started: say once that it can open one part's settings.
 * True when the notice was raised.
 */
export function offerPointHint(): boolean {
  if (!canPoint() || pointHintSeen()) return false;
  markPointHintSeen();
  toast(pointHintText(), {
    icon: "wand",
    action: "Show me",
    // Only on the person's press, and only if pointing can still start then: it outlines parts and opens nothing by itself.
    onAction: () => { if (canPoint()) startPointing("palette"); },
    ttl: POINT_HINT_TTL,
  });
  return true;
}

/** Test hook: forget the record, here and in storage. */
export function resetPointHintForTests(): void {
  seenHere = null;
  try { localStorage.removeItem(POINT_HINT_KEY); } catch { /* none */ }
}
