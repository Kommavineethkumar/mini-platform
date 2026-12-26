// Settings › Appearance: what the look was when the page was opened, so a choice can be compared with it and put back one row at a time.
// Every row applies at once, so there is nothing to save here: this only remembers.
import { fontOptions, getTextFont, getTextSize, setTextFont, setTextSize, TEXT_SIZES, type TextFont, type TextSize } from "@mini/kit";
import { ACCENTS, DENSITIES, accentPref, densityPref, setAccent, setDensity, setIconPack, type Accent, type Density } from "../../state/appearance";
import { lookPref, setLook, type Look } from "../../state/glass";
import { ICON_PACKS, iconPack, type IconPack } from "../../state/iconPacks";
import { sidebarCollapsed, sidebarHidden, themePref, type ThemePref } from "../../state/store";
import { packById, setThemePack, themePackPref } from "../../state/themePack";
import { switchTheme } from "../../state/themeWipeShell";

export interface LookNow {
  look: Look; theme: ThemePref; pack: string | null; accent: Accent; font: TextFont; density: Density; textSize: TextSize; icons: IconPack;
  /** Choosing a pack also sets the sidebar, once; putting the pack back puts that back too. */
  collapsed: boolean; hidden: boolean;
}

/** The look as it is set now. Read while drawing, it follows every change; the font and size are passed in, as they are no signals. */
export const lookNow = (font: TextFont = getTextFont(), textSize: TextSize = getTextSize()): LookNow => ({
  look: lookPref.value, theme: themePref.value, pack: themePackPref.value, accent: accentPref.value, font, density: densityPref.value, textSize, icons: iconPack.value,
  collapsed: sidebarCollapsed.value, hidden: sidebarHidden.value,
});

export type LookField = "look" | "theme" | "pack" | "accent" | "font" | "density" | "textSize" | "icons";
const of = <T extends { id: string; label: string }>(list: readonly T[], id: string) => list.find((x) => x.id === id)?.label ?? id;

interface Row { field: LookField; /** The row's id on the page. */ id: string; title: string; text: (v: LookNow) => string; put: (v: LookNow) => void }
const ROWS: readonly Row[] = [
  { field: "theme", id: "theme", title: "Theme", text: (v) => ({ light: "Light", dark: "Dark", system: "System" })[v.theme], put: (v) => switchTheme(v.theme) },
  { field: "accent", id: "accent", title: "Accent colour", text: (v) => of(ACCENTS, v.accent), put: (v) => setAccent(v.accent) },
  { field: "look", id: "look", title: "Look", text: (v) => (v.look === "liquid" ? "Liquid Glass" : "Classic"), put: (v) => setLook(v.look) },
  { field: "pack", id: "theme-pack", title: "Theme pack", text: (v) => packById(v.pack)?.name ?? "Mini",
    put: (v) => { setThemePack(packById(v.pack) ? v.pack : null); sidebarHidden.value = v.hidden; sidebarCollapsed.value = v.collapsed; } },
  { field: "textSize", id: "text-size", title: "Text size", text: (v) => of(TEXT_SIZES, v.textSize), put: (v) => setTextSize(v.textSize) },
  { field: "font", id: "font", title: "Font", text: (v) => fontOptions(v.font).find((o) => o.value === v.font)?.label.replace(" (Default)", "") ?? v.font, put: (v) => setTextFont(v.font) },
  { field: "icons", id: "icon-pack", title: "App icons", text: (v) => ICON_PACKS.find((p) => p.id === v.icons)?.name ?? v.icons, put: (v) => setIconPack(v.icons) },
  { field: "density", id: "density", title: "Density", text: (v) => of(DENSITIES, v.density), put: (v) => setDensity(v.density) },
];

export interface LookChange { field: LookField; id: string; title: string; from: string; to: string }

/** The rows that differ between two looks, in the order of the page, each with what it was and what it is. */
export const lookChanges = (from: LookNow, to: LookNow): LookChange[] =>
  ROWS.filter((r) => from[r.field] !== to[r.field]).map((r) => ({ field: r.field, id: r.id, title: r.title, from: r.text(from), to: r.text(to) }));

/** Sets one row as it was in `from`; every other row stays. */
export const putLookBack = (field: LookField, from: LookNow): void => ROWS.find((r) => r.field === field)?.put(from);

/** The tokens the small sample is drawn with, under the names its own style sheet reads (lookBefore.css). */
const SAMPLE: Readonly<Record<string, string>> = {
  "--lb-ground": "--ground-solid", "--lb-card": "--raised", "--lb-ink": "--ink", "--lb-muted": "--muted", "--lb-sel": "--sel", "--lb-line": "--hair2",
  "--lb-fill": "--accent-fill", "--lb-on": "--on-accent", "--lb-r": "--r-lg", "--lb-btn-r": "--r-md", "--lb-fs": "--fs-body", "--lb-fs-sm": "--fs-sm", "--lb-h": "--hit",
};

/** How the sample looks now, as values that stay when the look changes. What the document does not say is left to the live look. */
export function sampleStyle(doc: Document = document): Record<string, string> {
  const out: Record<string, string> = {};
  const root = getComputedStyle(doc.documentElement);
  for (const [own, token] of Object.entries(SAMPLE)) { const v = root.getPropertyValue(token).trim(); if (v) out[own] = v; }
  const font = getComputedStyle(doc.body).fontFamily;
  if (font) out["--lb-font"] = font;
  return out;
}
