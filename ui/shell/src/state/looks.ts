// Looks (docs/design/quick-style/DESIGN.md): one click puts theme, accent, density, text size, motion and the sidebar's tint
// together, without touching the layout. The built-ins and the person's own (`appearance.looks`) live in state/appearance.ts;
// this module reads the live choice and applies a Look through the same setters Settings › Appearance uses, so every window
// and device follows as it does for each setting on its own. Also the panel's "Reset appearance" (the Default Look).
// A Look never carries Increase contrast or Reduce transparency: those are access needs, not a style, so applying any Look
// (Presentation included) leaves them as they are. Only "Reset appearance" puts them back to System.
import { computed, signal } from "@preact/signals";
import { getTextSize, onTextSize, setMotion, setTextSize, type MotionPref, type TextSize } from "@mini/kit";
import { BUILTIN_LOOKS, accentPref, contrastPref, densityPref, saveLook, setAccent, setContrast, setDensity, setTransparency, transparencyPref, userLooks, type Look } from "./appearance";
import { motionPref, setSidebarTint, sidebarTint, themePref } from "./store";
import { switchTheme } from "./themeWipeShell";
import { crossfade } from "./crossfade";
import { saveSetting } from "../pages/settings/core";

/** The text size in this window, live (the kit keeps it per device and tells us when it changes). */
export const textSizePref = signal<TextSize>(getTextSize());
onTextSize((s) => { textSizePref.value = s; });

/** Motion, as Settings › Appearance saves it: the kit's copy and the core setting `general.motion`. */
export function chooseMotion(p: MotionPref): void {
  setMotion(p);
  void saveSetting("general.motion", p).catch(() => {});
}

type Fields = Omit<Look, "id" | "name">;
/** What is on screen now, as a Look's fields. */
export const currentLook = computed<Fields>(() => ({
  theme: themePref.value, accent: accentPref.value, density: densityPref.value, textSize: textSizePref.value, motion: motionPref.value, tint: sidebarTint.value,
}));
const same = (a: Fields, b: Fields) => a.theme === b.theme && a.accent === b.accent && a.density === b.density && a.textSize === b.textSize && a.motion === b.motion && a.tint === b.tint;
/** Every Look the panel offers: the built-ins, then the person's own. */
export const allLooks = computed<Look[]>(() => [...BUILTIN_LOOKS, ...userLooks.value]);
/** The Look that matches the screen, if one does (the person's own win over a built-in with the same fields). */
export const activeLook = computed<string | null>(() => {
  const c = currentLook.value;
  const all = allLooks.value;
  for (let i = all.length - 1; i >= 0; i--) if (same(all[i]!, c)) return all[i]!.id;
  return null;
});

/** Apply a Look: only what differs is set (and saved), so applying the one on screen writes nothing. */
export function applyLook(look: Fields): void {
  const c = currentLook.peek();
  if (same(look, c)) return;
  // One fade for the whole Look (state/crossfade.ts), not one per setting.
  crossfade(() => {
    // With the wipe lab on, a Look that changes the theme sweeps it in (a plain setTheme when the lab is off).
    if (look.theme !== c.theme) switchTheme(look.theme);
    if (look.accent !== c.accent) setAccent(look.accent);
    if (look.density !== c.density) setDensity(look.density);
    if (look.textSize !== c.textSize) setTextSize(look.textSize);
    if (look.motion !== c.motion) chooseMotion(look.motion);
    if (look.tint !== c.tint) setSidebarTint(look.tint);
  });
}
export function applyLookById(id: string): boolean {
  const l = allLooks.peek().find((x) => x.id === id);
  if (!l) return false;
  applyLook(l);
  return true;
}
/** "Reset appearance": the Default Look (system theme and accent, comfortable, default text, system motion, clear tint), and contrast and transparency back to System. */
export function resetAppearance(): void {
  applyLook(BUILTIN_LOOKS[0]!);
  if (contrastPref.peek() !== "system") setContrast("system");
  if (transparencyPref.peek() !== "system") setTransparency("system");
}
/** "Save current as Look…". */
export const saveCurrentLook = (name: string) => saveLook(name, currentLook.peek());
