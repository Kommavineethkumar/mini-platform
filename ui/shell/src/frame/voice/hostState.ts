// Shared signals of the island host (kept out of the component so TopBand and the Voice button can read them).
import { effect, signal, untracked } from "@preact/signals";
import type { TakeoverMode } from "../../state/island";
import { DEFAULT_SHORTCUT, nativeAccelerator, type Shortcut } from "./shortcut";

/** The mode the island app has been told it is in (the top band is covered while this is not `rest`). */
export const takeover = signal<TakeoverMode>("rest");
/** The voice shortcut the person chose in Voice's settings. */
export const shortcut = signal<Shortcut>(DEFAULT_SHORTCUT);
/** The size the presenting app wants in the middle of the band while at rest (0×0: nothing to show). */
export const dock = signal<{ w: number; h: number }>({ w: 0, h: 0 });
/** Width of the presenter's pill, so the band keeps its layout while the app's box sits over it. */
export const pillW = signal(0);
/** What the desktop said about system-wide shortcuts: unsupported on a Wayland-only session, where registering succeeds but never fires. */
export const globalShortcut = signal<{ supported: boolean; reason?: string; registered: boolean }>({ supported: true, registered: false });
/** The desktop accepted the registration. A no-op when already known, so the answer to a register never changes the signal a register depends on. */
export function markRegistered() {
  const g = globalShortcut.value;
  if (!g.registered) globalShortcut.value = { ...g, registered: true };
}

/**
 * Register the voice shortcut system-wide whenever the chosen shortcut changes, and run `tell` (Voice learns the shortcut and what the
 * desktop said) when either changes. Registering must depend on the shortcut only: the desktop answers each register with a result and
 * a support note that update `globalShortcut`, and a register that re-ran on those would ask again, forever (it did: 400 000 messages in
 * ten seconds on Linux, which froze the window).
 */
export function watchShortcut(toDesktop: (msg: Record<string, unknown>) => void, tell: () => void): () => void {
  const reg = effect(() => {
    const native = nativeAccelerator(shortcut.value);
    if (native) untracked(() => toDesktop({ type: "shortcut.register", name: "voice", accelerator: native }));
  });
  const say = effect(() => {
    void shortcut.value;
    void globalShortcut.value;
    untracked(tell);
  });
  return () => { reg(); say(); };
}
/** Id of the island app's iframe item (key in the bridge's frame registry). */
export const ISLAND_ITEM_ID = "island-host";
/** Id of Voice's session frame: the one place that holds the microphone and the voice session. */
export const SESSION_ITEM_ID = "voice-session-host";

/** Where this device keeps that it was told once that its desktop has no system-wide shortcuts. */
export const NO_SYSTEM_KEYS_TOLD = "mini.voice.noSystemKeysTold";

/** True the first time on this device for `key`, and never again. Where nothing can be kept, it is always the first time. */
export function firstTimeHere(key: string): boolean {
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
  } catch { /* storage is off: say it */ }
  return true;
}

/**
 * What to say when the system refuses the voice key, or null for nothing. The key in use (`good`) was refused at a start, as when
 * another app holds it: nothing changes hands, and it is said once here for each key. A key somebody just chose gives way to `good`.
 */
export function refusedWords(key: Shortcut, good: Shortcut, reason: string | undefined, label: (s: Shortcut) => string): string | null {
  const why = reason ? ` ${reason.replace(/\.?$/, ".")}` : "";
  if (key !== good) return `${label(key)} could not be used.${why} Keeping ${label(good)}.`;
  return firstTimeHere(`mini.voice.keyTakenTold.${key}`) ? `${label(key)} starts Voice only inside Mini.${why}` : null;
}
