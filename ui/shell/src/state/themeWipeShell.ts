// The theme wipe (state/themeWipe.ts) on the shell: the store's light/dark preference and the theme pack in use, each shown
// without saving while the line sweeps and saved (setTheme, or choosePack with its layout) when it ends on the new side.
// It also keeps the short list of themes used most recently, which is where holding both Shift keys goes.
import { effect, untracked } from "@preact/signals";
import { liveLayout } from "../pages/settings/packSetters";
import { choosePack } from "./packLayout";
import { notePackSidebar, type SidebarHooks } from "./packSidebar";
import { recordingChord } from "./shortcuts";
import { resolvedTheme, setTheme, sidebarCollapsed, sidebarHidden, systemTheme, themePref, toast, type ThemePref } from "./store";
import { packById, themePackPref } from "./themePack";
import { holdWipe, notePoint, wipeRunning, wipeToPack, wipeToTheme, wireWipeKeys, type ThemeHooks } from "./themeWipe";

/** The themes used most recently, most recent first; "" stands for Mini's own. Kept on this device. */
export const RECENT_THEMES_LS = "mini.themeWipe.recent";
export const RECENT_THEMES_MAX = 6;

export function readRecentThemes(): (string | null)[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_THEMES_LS) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, RECENT_THEMES_MAX).map((x) => x || null) : [];
  } catch { return []; }
}
/** Put `id` first in the recent list. */
export function noteRecentTheme(id: string | null): void {
  const next = [id, ...readRecentThemes().filter((x) => x !== id)].slice(0, RECENT_THEMES_MAX);
  try { localStorage.setItem(RECENT_THEMES_LS, JSON.stringify(next.map((x) => x ?? ""))); } catch { /* private mode */ }
}

const sidebar: SidebarHooks = {
  now: () => (sidebarHidden.peek() ? "hidden" : sidebarCollapsed.peek() ? "rail" : "full"),
  put: liveLayout.sidebar,
  tell: (text, putBack) => { toast(text, { icon: "sidebar", ttl: 10_000, action: "Put it back", onAction: putBack }); },
};

/** Mini's own look, when no pack is chosen. */
const MINI = { name: "Mini" };

export const shellThemeHooks: ThemeHooks = {
  resolved: () => resolvedTheme.peek(),
  show: (p) => { themePref.value = p; },
  pref: () => themePref.peek(),
  save: (p) => setTheme(p),
  system: systemTheme,
  pack: () => themePackPref.peek(),
  showPack: (id) => {
    themePackPref.value = id; // the store's effect paints the pack at once
    // A pack can bring its own frame, which Preact draws on its next turn: hold the picture until then.
    return new Promise<void>((r) => setTimeout(r, 0));
  },
  savePack: (id) => {
    if (id === null || packById(id)) notePackSidebar(id, sidebar);
    if (choosePack(id, liveLayout)) noteRecentTheme(id);
  },
  packInfo: (id) => {
    if (id === null) return MINI;
    const p = packById(id);
    return p ? { name: p.name, wipe: p.wipe } : null;
  },
  recent: readRecentThemes,
};

/** Settings › Appearance and the Look panel: setTheme, with the sweep when the lab is on. */
export const switchTheme = (pref: ThemePref): void => wipeToTheme(pref, shellThemeHooks);

/** The Theme pack row and the Themes gallery: choosePack, swept in the pack's own way when the lab is on. */
export function switchPack(id: string | null): boolean {
  if (id !== null && !packById(id)) return false;
  wipeToPack(id, shellThemeHooks);
  return true;
}

/** The palette's "Wipe to … theme": flip light and dark with one sweep. */
export function flipThemeWithWipe(): void {
  const next = resolvedTheme.peek() === "dark" ? "light" : "dark";
  switchTheme(next);
}

/** A held sweep started by hand (tests, or a future press-and-hold button). */
export const holdShellWipe = () => holdWipe(shellThemeHooks);

let wired = false;
/** Watch both Shift keys in this window, where clicks land (a `point` sweep opens there), and which themes get used. Idempotent. */
export function wireThemeWipe(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  wireWipeKeys(window, shellThemeHooks, { paused: () => recordingChord.peek() });
  window.addEventListener("pointerdown", (e) => notePoint(e.clientX, e.clientY), true);
  // A pack chosen any other way (the lab off, a Look, a mod) still counts as used. While a sweep runs the pack shown is
  // not chosen yet; its save notes it.
  effect(() => {
    const id = themePackPref.value;
    if (!wipeRunning() && readRecentThemes()[0] !== id) noteRecentTheme(id);
  });
  // The pack in use went with its app: Mini is in its own look again, and the sidebar has the same way back.
  let worn: string | null = null;
  effect(() => {
    const id = themePackPref.value, here = !!packById(id);
    if (id && id === worn && !here) untracked(() => notePackSidebar(null, sidebar));
    worn = here ? id : null;
  });
}
