// Labs: the words of a lab as they read on this computer, and the filter over the list. The labs themselves (state/labs.ts) are
// written with a Mac's keys, some with the other keys in brackets; here each key is named once, as this keyboard has it.
import { formatShortcut, isApplePlatform, platformKind, type PlatformKind } from "@mini/kit";
import { LAB_GUEST_APPS, LAB_PARTS } from "../../state/labPlaces";
import { LAB_APP_NAMES, LABS, labPlaceOf, type Lab, type LabPlace } from "../../state/labs";

const MOD_NAME: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Mod" };
const ARROW: Record<string, string> = { "↑": "Up", "↓": "Down" };

/** "Command bar (⌘K)" → "Command bar (Ctrl+K)" off a Mac; "⌘⇧D (Ctrl+Shift+D)" → the one of the two this keyboard has. */
export function labWords(text: string, p: PlatformKind = platformKind()): string {
  const apple = isApplePlatform(p);
  const chord = (mods: string, key: string) => formatShortcut([...[...mods].map((m) => MOD_NAME[m] ?? m), ARROW[key] ?? key].join("+"), p);
  let out = text
    .replace(/([⌃⌥⇧⌘]+)([A-Z]) \(Ctrl\+(?:Shift\+)?\2\)/g, "$1$2")
    .replace(/([⌃⌥⇧⌘]+)([A-Z]), Ctrl\+(?:Shift\+)?\2 elsewhere/g, "$1$2")
    .replace("Control-Tab (Ctrl+Tab off a Mac)", apple ? "Control-Tab" : "Ctrl+Tab")
    .replace("⌃⌥⇧⌘ held", apple ? "⌃⌥⇧⌘ held" : `Ctrl+Alt+Shift+${p === "windows" ? "Win" : "Super"} held`)
    .replace(/([⌃⌥⇧⌘]+)([A-Z↑↓])/g, (_m, mods: string, key: string) => chord(mods, key))
    .replace(/Option \(Alt\)/g, apple ? "Option" : "Alt");
  if (!apple) out = out.replace(/\b([Hh]old(?:ing)?) Option\b/g, "$1 Alt").replace(/\bthis Mac\b/g, "this computer").replace(/\b([Oo])n the Mac\b/g, "$1n this computer");
  return out;
}

export interface LabGroup { place: LabPlace | "other"; name: string; icon?: string; appId?: string; labs: Lab[] }

const APP_NAMES: Record<string, string> = { ...LAB_APP_NAMES, ...LAB_GUEST_APPS };
const PARTS: Record<string, { name: string; icon: string }> = LAB_PARTS;

/** The name of the group a lab sits in: a part of Mini ("Sidebar and rooms") or an app ("Browser"). */
export const labPlaceName = (lab: Lab): string => { const p = labPlaceOf(lab) ?? ""; return PARTS[p]?.name ?? APP_NAMES[p] ?? "Other"; };

/** The labs under their headings: the parts of Mini in the order labPlaces.ts gives them, then the apps by name. */
export function groupLabs(labs: readonly Lab[] = LABS): LabGroup[] {
  const by = new Map<string, Lab[]>();
  for (const l of labs) { const p = labPlaceOf(l) ?? "other"; by.set(p, [...(by.get(p) ?? []), l]); }
  const parts: LabGroup[] = Object.entries(PARTS).flatMap(([id, part]) => (by.has(id) ? [{ place: id as LabPlace, name: part.name, icon: part.icon, labs: by.get(id) ?? [] }] : []));
  const appGroups: LabGroup[] = Object.entries(APP_NAMES).flatMap(([id, name]) => (by.has(id) ? [{ place: id as LabPlace, name, appId: id, labs: by.get(id) ?? [] }] : []));
  const other = by.get("other");
  return [...parts, ...appGroups.sort((a, b) => a.name.localeCompare(b.name)), ...(other ? [{ place: "other" as const, name: "Other", icon: "grid", labs: other }] : [])];
}

/** While searching, the groups the words name come first: "agent" opens on the Agent's own labs, not on every lab that mentions it. */
export function groupsFor(labs: readonly Lab[], q: string): LabGroup[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = groupLabs(labs);
  const named = (g: LabGroup) => words.length > 0 && words.every((w) => g.name.toLowerCase().includes(w));
  return [...groups.filter(named), ...groups.filter((g) => !named(g))];
}

/** Every word typed is somewhere in the lab: its name, what it does, where it shows, or the group it is in. */
export function labMatches(lab: Lab, q: string, p?: PlatformKind): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${lab.name} ${labWords(`${lab.sentence} ${lab.where}`, p)} ${labPlaceName(lab)}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}
