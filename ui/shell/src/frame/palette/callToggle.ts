// "Copy as call" (labs.copycall), the way to show calls that never needs a held Alt. Holding ⌥ alone shows the calls on
// a Mac; on Windows and Linux a lone Alt can open the native menu bar, so there the palette does not listen for it.
// Instead, everywhere, "Show calls" in the palette's footer or the chord below turns the calls on until the palette
// closes (one palette session). The chord is the palette's own, like ⌘↵: it is read only while the palette has focus.
import type { PlatformKind } from "@mini/kit";
import { chordFromEvent, osOf } from "../../state/shortcutsModel";

/** The palette's own chord that shows or hides the call lines: ⇧⌘. on a Mac, Ctrl+Shift+. elsewhere. */
export const SHOW_CALLS_KEY = "Mod+Shift+.";

/** Does holding ⌥ alone show the calls here? Only on Apple keyboards, where Option never opens a menu bar. */
export const holdShowsCalls = (p: PlatformKind): boolean => osOf(p) === "mac";

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"> & { repeat?: boolean };

/** Is this press the show-calls chord? Read from the physical key, so Shift turning "." into ">" does not matter. */
export const isShowCallsKey = (e: KeyLike, p: PlatformKind): boolean => !e.repeat && chordFromEvent(e, osOf(p)) === SHOW_CALLS_KEY;

/**
 * Is this press "copy the selected row's call"? ⌥C on a Mac (read from the key's code, since ⌥C types "ç"), and the
 * platform's copy key while the calls are shown and nothing is selected in the field (so copying typed text still works).
 */
export function isCopyCallKey(e: KeyLike, p: PlatformKind, shown: boolean, fieldHasSelection: boolean): boolean {
  const os = osOf(p);
  const chord = chordFromEvent(e, os);
  if (chord === "Alt+C") return true;
  return shown && !fieldHasSelection && chord === "Mod+C";
}

/** The key the footer names for copying: ⌥C on a Mac, Ctrl+C elsewhere (Alt stays out of the hints there). */
export const copyCallKey = (p: PlatformKind): string => (holdShowsCalls(p) ? "Alt+C" : "Mod+C");

/** The chord for `aria-keyshortcuts`: "Meta+Shift+." on a Mac, "Control+Shift+." elsewhere. */
export const ariaShowCalls = (p: PlatformKind): string => `${holdShowsCalls(p) ? "Meta" : "Control"}+Shift+.`;
