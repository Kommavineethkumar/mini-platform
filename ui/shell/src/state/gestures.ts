// Settings › Shortcuts › Gestures, the live half (the pure half is gesturesModel.ts): the person's gestures (core setting
// `gestures`), and running what one is set to. A gesture runs a command by name, as a key does, under the same rules.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { EMPTY_GESTURES, GESTURES_KEY, parseGestures, pressOf, stepCommand, swipeOf, type GesturePrefs, type PressGesture, type SwipeGesture } from "./gesturesModel";
import { runBinding } from "./shortcuts";
import { eventTaps, failToast, focusView, readSetting } from "./store";

export const gesturePrefs = signal<GesturePrefs>(EMPTY_GESTURES);

export async function loadGestures(): Promise<void> {
  const s = await api.coreSettings().catch(() => null);
  if (!s) return;
  const next = parseGestures(readSetting<unknown>(s as Record<string, unknown>, GESTURES_KEY, null));
  if (JSON.stringify(next) !== JSON.stringify(gesturePrefs.peek())) gesturePrefs.value = next;
}

/** Keep `p` and store it; on failure the earlier gestures come back and a toast says why. */
export async function saveGestures(p: GesturePrefs): Promise<boolean> {
  const before = gesturePrefs.peek();
  gesturePrefs.value = p;
  try { await api.saveCoreSettings({ [GESTURES_KEY]: p }); return true; }
  catch (e) { gesturePrefs.value = before; failToast(e); return false; }
}

/** Until when a finger's path is no swipe: it carried a tile of the sidebar (frame/sidebar/spacesDrag.ts), and lifts a moment after the drop. */
export const swipeHold = { until: 0 };

/** A finished swipe: run its step. False when the gesture does nothing. */
export function runSwipe(id: SwipeGesture, delta: 1 | -1): boolean {
  const to = swipeOf(gesturePrefs.peek(), id);
  if (!to) return false;
  runBinding(stepCommand(to, delta));
  return true;
}

/** A pinch, or a press on the name of pane `itemId`, which takes the focus first so the action works on it. False when it does nothing. */
export function runPress(id: PressGesture, itemId?: string): boolean {
  const cmd = pressOf(gesturePrefs.peek(), id);
  if (!cmd) return false;
  if (itemId) focusView(itemId);
  runBinding(cmd);
  return true;
}

let wired = false;
/** Load the gestures and follow changes from other windows. Idempotent. */
export function wireGestures(): void {
  if (wired) return;
  wired = true;
  void loadGestures();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === GESTURES_KEY || (typeof k === "string" && k.startsWith(`${GESTURES_KEY}.`)))) void loadGestures();
  });
}
