// "Change it by pointing" (docs/design/mini-vision/settings.html#point: "only that part's settings open, in place"): the live controls the
// part's panel draws for the rows that are a plain choice. Each reads and writes the same signal and setter its Settings row does
// (pages/settings/Appearance.tsx), so a change here is saved, synced and shown everywhere exactly as one made in Settings. A row with no
// entry here (Look, the island, My layout, alerts...) stays a link that opens Settings on it. Pure apart from those setters.
import { TEXT_SIZES, setTextSize, type TextSize } from "@mini/kit";
import { ACCENTS, DENSITIES, accentPref, contrastPref, densityPref, setAccent, setContrast, setDensity, setTransparency, transparencyPref, type Accent, type Contrast, type Density, type Transparency } from "../../state/appearance";
import { textSizePref } from "../../state/looks";
import { setSidebarTint, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarTint, themePref, topbarRelayChip, topbarSearchEntry, topbarVoiceButton, type ThemePref } from "../../state/store";
import { labPointLive } from "../../state/labSignals";
import { setSidebarLayout, sidebarLayout } from "../../state/sidebar";
import { LAB_LAYOUTS, LAYOUTS, type SidebarLayout } from "../../state/sidebarModel";
import type { SidebarTint } from "../../state/sidebarTint";
import { switchTheme } from "../../state/themeWipeShell";
import type { PartSetting } from "./partRegistry";

export interface ControlOption { value: string; label: string }

/** A choice the panel can change in place. */
export interface PartControl {
  /** "segmented" for two or three short choices, "select" for longer lists. */
  kind: "segmented" | "select";
  /** The choices, in Settings' words. */
  options: () => readonly ControlOption[];
  /** The value now. */
  get: () => string;
  /** Choose a value, through the row's own setter. */
  set: (v: string) => void;
  /** Remember what is set now and return what puts it back (for Undo). Defaults to setting the current value again. */
  capture?: () => () => void;
  /**
   * Live only with Change it in place (`labs.pointlive`, off): a row that changes what the top bar shows. Without that switch it stays
   * a link that opens Settings on its row, as pointing only shows and opens.
   */
  needsPointLive?: true;
}

const THEMES: ControlOption[] = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }];
const TINTS: ControlOption[] = [{ value: "clear", label: "Clear" }, { value: "orange", label: "Orange" }, { value: "green", label: "Green" }, { value: "blue", label: "Blue" }];
const ON_OFF: ControlOption[] = [{ value: "on", label: "On" }, { value: "off", label: "Off" }];

/** The controls, by `section/row`. */
export const PART_CONTROLS: Readonly<Record<string, PartControl>> = {
  "appearance/theme": { kind: "segmented", options: () => THEMES, get: () => themePref.value, set: (v) => switchTheme(v as ThemePref) },
  "appearance/text-size": { kind: "select", options: () => TEXT_SIZES.map((s) => ({ value: s.id, label: s.label })), get: () => textSizePref.value, set: (v) => setTextSize(v as TextSize) },
  "appearance/accent": { kind: "select", options: () => ACCENTS.map((a) => ({ value: a.id, label: a.label })), get: () => accentPref.value, set: (v) => setAccent(v as Accent) },
  "appearance/density": { kind: "segmented", options: () => DENSITIES.map((d) => ({ value: d.id, label: d.label })), get: () => densityPref.value, set: (v) => setDensity(v as Density) },
  "appearance/transparency": { kind: "segmented", options: () => [{ value: "system", label: "System" }, { value: "reduced", label: "On" }, { value: "full", label: "Off" }], get: () => transparencyPref.value, set: (v) => setTransparency(v as Transparency) },
  "appearance/contrast": { kind: "segmented", options: () => [{ value: "system", label: "System" }, { value: "more", label: "On" }], get: () => contrastPref.value, set: (v) => setContrast(v as Contrast) },
  "appearance/sidebar-layout": {
    kind: "select",
    // Settings' list, plus the layout in use when it is a lab's own (so the control never shows a value it cannot name).
    options: () => {
      const base = LAYOUTS.map((l) => ({ value: l.id as string, label: l.label }));
      const cur = sidebarLayout.value;
      const extra = base.some((o) => o.value === cur) ? [] : LAB_LAYOUTS.filter((l) => l.id === cur).map((l) => ({ value: l.id as string, label: l.label }));
      return [...base, ...extra];
    },
    get: () => sidebarLayout.value,
    set: (v) => setSidebarLayout(v as SidebarLayout, "default"),
  },
  "appearance/sidebar": {
    kind: "segmented",
    options: () => [{ value: "full", label: "Expanded" }, { value: "rail", label: "Collapsed" }],
    get: () => (sidebarCollapsed.value || sidebarHidden.value ? "rail" : "full"),
    set: (v) => { sidebarHidden.value = false; sidebarCollapsed.value = v === "rail"; },
    // A hidden sidebar reads as Collapsed; Undo puts back exactly what was there.
    capture: () => { const c = sidebarCollapsed.peek(), h = sidebarHidden.peek(); return () => { sidebarCollapsed.value = c; sidebarHidden.value = h; }; },
  },
  "appearance/sidebar-hover": { kind: "segmented", options: () => ON_OFF, get: () => (sidebarHoverReveal.value ? "on" : "off"), set: (v) => { sidebarHoverReveal.value = v === "on"; } },
  "appearance/sidebar-color": { kind: "select", options: () => TINTS, get: () => sidebarTint.value, set: (v) => setSidebarTint(v as SidebarTint) },
  // What shows in the top bar: the same signals Settings › Appearance › Top bar writes, kept on this device as there.
  "appearance/topbar-search": { kind: "segmented", needsPointLive: true, options: () => ON_OFF, get: () => (topbarSearchEntry.value ? "on" : "off"), set: (v) => { topbarSearchEntry.value = v === "on"; } },
  "appearance/topbar-relay": { kind: "segmented", needsPointLive: true, options: () => ON_OFF, get: () => (topbarRelayChip.value ? "on" : "off"), set: (v) => { topbarRelayChip.value = v === "on"; } },
  "appearance/topbar-voice": { kind: "segmented", needsPointLive: true, options: () => ON_OFF, get: () => (topbarVoiceButton.value ? "on" : "off"), set: (v) => { topbarVoiceButton.value = v === "on"; } },
};

/** The live control for a part's row, if it has one. */
export function controlFor(s: Pick<PartSetting, "section" | "row">): PartControl | undefined {
  const k = `${s.section}/${s.row}`;
  const c = Object.hasOwn(PART_CONTROLS, k) ? PART_CONTROLS[k] : undefined;
  return c?.needsPointLive && !labPointLive.value ? undefined : c;
}

/** A value's words, as the control shows them. */
export function optionLabel(c: PartControl, v: string): string {
  return c.options().find((o) => o.value === v)?.label ?? v;
}

/** What puts the control back to its value now. */
export function captureControl(c: PartControl): () => void {
  if (c.capture) return c.capture();
  const was = c.get();
  return () => c.set(was);
}
