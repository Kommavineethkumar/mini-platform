// "Change it by pointing" (docs/design/mini-vision/settings.html#point, BUILD.md queue row 3): the part registry. Each shell region
// (`data-mini-region="shell.*"`, shellRegions.ts) names the few Settings rows that style it, as (section, row) pairs that Settings
// search can open and light (pages/settings/search.ts ROW_IDS, `data-setting` in SettingsUi.tsx). Pure, so the pointing overlay and
// a test that every id resolves both read the same table.
import { onLinux, rowHere } from "../../state/desktopWords";
import { ROW_IDS } from "../../pages/settings/search";
import { TOPBAR_ACTION_PREFIX } from "../../state/layoutEdit";
import { REMOTE_LABEL } from "../../pages";
import { LAYOUTS } from "../../state/sidebarModel";

/** One Settings row that styles a part: where it lives, and the words the popover shows for it. */
export interface PartSetting {
  /** The Settings section (`settings/<section>`). */
  section: string;
  /** The row's id in that section (`data-setting`, a value of `ROW_IDS[section]`). */
  row: string;
  /** The row's title, as Settings words it. */
  title: string;
  /** One line: what it changes on this part. */
  sub: string;
}

export interface Part {
  /** What the part is, when its region carries no label of its own. */
  name: string;
  /** The rows that style it, most useful first. A part lists a few, never the whole page. */
  settings: readonly PartSetting[];
}

/** The section names the popover's "Open … settings" uses, as the Settings page's list words them. */
export const SECTION_LABELS: Record<string, string> = { appearance: "Appearance", general: "General", notifications: "Notifications" };

/** "A, B or C." from the current layout names, so the sub-label follows renames in LAYOUTS. */
const LAYOUT_NAMES = ((names: string[]) => `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}.`)(LAYOUTS.map((l) => l.label));

// The rows, worded once and shared by the parts that use them.
const S = {
  look: { section: "appearance", row: "look", title: "Look", sub: "Classic, or Liquid Glass for the bars and surfaces." },
  theme: { section: "appearance", row: "theme", title: "Theme", sub: onLinux("Light, dark, or follow your system.", "Light, dark, or follow your Mac.") },
  accent: { section: "appearance", row: "accent", title: "Accent colour", sub: "Buttons, selection and focus rings." },
  density: { section: "appearance", row: "density", title: "Density", sub: "Compact tightens rows and controls." },
  textSize: { section: "appearance", row: "text-size", title: "Text size", sub: "Scales Mini's text on this device." },
  contrast: { section: "appearance", row: "contrast", title: "Increase contrast", sub: "Stronger borders and secondary text." },
  transparency: { section: "appearance", row: "transparency", title: "Reduce transparency", sub: "Glass and menus turn solid." },
  appLooks: { section: "appearance", row: "app-looks", title: "Per-app looks", sub: "An app's own accent on its pane." },
  sidebarLayout: { section: "appearance", row: "sidebar-layout", title: "Sidebar layout", sub: LAYOUT_NAMES },
  sidebar: { section: "appearance", row: "sidebar", title: "Sidebar", sub: "Collapse the sidebar for more room." },
  sidebarHover: { section: "appearance", row: "sidebar-hover", title: "Sidebar hover reveal", sub: "Show it when the pointer rests at the edge. Off while presenting, locked or hiding details from others." },
  sidebarColor: { section: "appearance", row: "sidebar-color", title: "Sidebar colour", sub: "Tint the sidebar's glass." },
  sidebarTransparency: { section: "appearance", row: "sidebar-transparency", title: "Sidebar transparency", sub: "How much shows through the sidebar." },
  island: { section: "appearance", row: "island", title: "Live activity in the top bar", sub: "What the island in the top bar shows." },
  islandNotch: { section: "general", row: "island-notch", title: "Show the island at the notch", sub: "Live activity at the notch." },
  layoutMode: { section: "general", row: "layout-mode", title: "Layout mode", sub: "The full workspace, or one surface." },
  myLayout: { section: "general", row: "my-layout", title: "My layout", sub: "Your spacing, sizes, order and what shows." },
  // What shows in the top bar (the hub's "a band that is too busy"): each changes in place only with Change it in place (labs.pointlive).
  topbarSearch: { section: "appearance", row: "topbar-search", title: "Search in the top bar", sub: "Shows Search in the top bar. It opens the same bar as the shortcut." },
  topbarRelay: { section: "appearance", row: "topbar-relay", title: "Remote sessions in the top bar", sub: `Devices connected to this Mini at a glance. Hidden, ${REMOTE_LABEL} stays in Controls.` },
  topbarVoice: { section: "appearance", row: "topbar-voice", title: "Voice button in the top bar", sub: "Starts Voice from the top bar. Hidden, the talk shortcut still works." },
  topbarAlerts: { section: "notifications", row: "topbar-alerts", title: "Alerts in the top bar", sub: "Short alerts from apps you allowed." },
} satisfies Record<string, PartSetting>;

/** Every registered part, by its region id. A region not listed here falls back to its nearest registered parent. */
const ALL_PARTS: Readonly<Record<string, Part>> = {
  // The whole top bar lists what shows in it first, as the hub's Top band panel does ("a band that is too busy"), then its look. The
  // island's own row stays on the island, the part that draws it, so the bar keeps to six.
  "shell.topband": { name: "Top bar", settings: [S.topbarSearch, S.topbarRelay, S.topbarVoice, S.look, S.transparency, S.myLayout] },
  "shell.topband.title": { name: "Title", settings: [S.textSize, S.appLooks] },
  "shell.topband.centre": { name: "Island", settings: [S.island, S.islandNotch, S.topbarVoice] },
  "shell.topband.status": { name: "Status", settings: [S.topbarAlerts, S.island] },
  "shell.topband.right": { name: "Top-bar controls", settings: [S.topbarSearch, S.topbarRelay, S.topbarAlerts, S.myLayout, S.density] },
  "shell.topband.layouts": { name: "Layout buttons", settings: [S.layoutMode, S.myLayout] },
  "shell.banddock": { name: "Docked band", settings: [S.look, S.density, S.myLayout] },
  "shell.sidebar": { name: "Sidebar", settings: [S.sidebarLayout, S.sidebarColor, S.sidebarTransparency, S.sidebar, S.sidebarHover] },
  "shell.sidebar.header": { name: "Workspace header", settings: [S.sidebarColor, S.sidebarTransparency, S.sidebar] },
  "shell.sidebar.top": { name: "Search and apps", settings: [S.sidebarLayout, S.density] },
  "shell.sidebar.pins": { name: "Favourites", settings: [S.sidebarLayout, S.density, S.accent] },
  "shell.sidebar.list": { name: "Sidebar list", settings: [S.sidebarLayout, S.density, S.textSize] },
  "shell.sidebar.apps": { name: "Apps", settings: [S.sidebarLayout, S.density] },
  "shell.sidebar.footer": { name: "Sidebar footer", settings: [S.sidebar, S.sidebarHover] },
  "shell.pane-header": { name: "Pane header", settings: [S.appLooks, S.accent, S.density, S.textSize] },
  "shell.pane-body": { name: "Pane", settings: [S.textSize, S.contrast, S.theme] },
};

/** The parts with the rows this desktop shows: a Linux desktop has no Look (glass) or notch row to open. */
export const PARTS: Readonly<Record<string, Part>> = Object.fromEntries(Object.entries(ALL_PARTS).map(([id, p]) => [id, { ...p, settings: p.settings.filter((s) => rowHere(s.section, s.row)) }]));

/** The registry entry for a region id, if it has one. A top-bar action (`shell.topbar-action.<app>.<id>`) is part of the top-bar controls. */
export function partFor(id: string): Part | undefined {
  if (Object.hasOwn(PARTS, id)) return PARTS[id];
  if (id.startsWith(TOPBAR_ACTION_PREFIX)) return PARTS["shell.topband.right"];
  return undefined;
}

/** Whether a (section, row) pair is one Settings search opens and lights (a value of `ROW_IDS[section]`). */
export function rowResolves(section: string, row: string): boolean {
  const rows = ROW_IDS[section];
  return !!rows && Object.values(rows).includes(row);
}

/** Every (part, setting) pair, for checks. */
export function allPartSettings(): { region: string; setting: PartSetting }[] {
  return Object.entries(PARTS).flatMap(([region, p]) => p.settings.map((setting) => ({ region, setting })));
}
