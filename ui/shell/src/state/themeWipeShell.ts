// The theme wipe (state/themeWipe.ts) on the shell's own theme: the store's preference, shown without saving while the
// line sweeps and saved with setTheme when it ends on the new side.
import { recordingChord } from "./shortcuts";
import { resolvedTheme, setTheme, systemTheme, themePref, type ThemePref } from "./store";
import { holdWipe, wipeToTheme, wireWipeKeys, type ThemeHooks } from "./themeWipe";

export const shellThemeHooks: ThemeHooks = {
  resolved: () => resolvedTheme.peek(),
  show: (p) => { themePref.value = p; },
  pref: () => themePref.peek(),
  save: (p) => setTheme(p),
  system: systemTheme,
};

/** Settings › Appearance and the Look panel: setTheme, with the sweep when the lab is on. */
export const switchTheme = (pref: ThemePref): void => wipeToTheme(pref, shellThemeHooks);

/** The palette's "Wipe to … theme": flip light and dark with one sweep. */
export function flipThemeWithWipe(): void {
  const next = resolvedTheme.peek() === "dark" ? "light" : "dark";
  switchTheme(next);
}

/** A held sweep started by hand (tests, or a future press-and-hold button). */
export const holdShellWipe = () => holdWipe(shellThemeHooks);

let wired = false;
/** Watch both Shift keys in this window. Idempotent. */
export function wireThemeWipe(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  wireWipeKeys(window, shellThemeHooks, { paused: () => recordingChord.peek() });
}
