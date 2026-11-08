// Which island is in the top band, and what the person is told when that changes. Pure (tested in islandChoice.test.ts).
//
// Rules (docs/INTEGRATION.md, "Installing and removing Island"):
//   • Island installed and enabled      → the shell mounts its `bar` view at once; the built-in island stays until the app says hello
//     (a second or less), then the app's pill replaces it. Nothing to restart, no grant to give (Island asks for none).
//   • Island removed, disabled or silent → the built-in island is back at once.
//   • Retired Voice Island only          → it keeps the band until the migration (state/islandMigration.ts) replaces it.
import { islandApp, takeoverApp, ISLAND_ID, VOICE_ISLAND_ID, type TakeoverApp } from "./island";

export type IslandKind = "island" | "voice-island" | "builtin";
export interface IslandChoice {
  kind: IslandKind;
  /** The app drawing the band, when it is not the built-in island. */
  appId?: string;
  version?: string;
  /** The app has said hello and is the one on screen now. False while it loads, and for the built-in island. */
  live: boolean;
  /** One line for Settings. */
  text: string;
}

export function chooseIsland<T extends TakeoverApp & { version: string }>(apps: readonly T[], presenterIsApp: boolean): IslandChoice {
  const installed = apps.find((a) => a.id === ISLAND_ID);
  const winner = takeoverApp(apps);
  if (winner?.id === ISLAND_ID) {
    return presenterIsApp
      ? { kind: "island", appId: ISLAND_ID, version: winner.version, live: true, text: `Island ${winner.version}: the island in your top bar.` }
      : { kind: "island", appId: ISLAND_ID, version: winner.version, live: false, text: "Island is starting. The built-in island shows until it is ready." };
  }
  if (winner?.id === VOICE_ISLAND_ID) return { kind: "voice-island", appId: VOICE_ISLAND_ID, version: winner.version, live: true, text: "The old Voice Island app. Install Island and Voice from the Library to replace it." };
  if (installed && !islandApp(apps)) return { kind: "builtin", live: false, text: installed.enabled ? "Island is installed but cannot show its bar view, so the built-in island is showing." : "Island is turned off, so the built-in island is showing." };
  return { kind: "builtin", live: false, text: "The built-in island. Install Island from the Library for the voice orb, stage and activity card." };
}

export type IslandSwitch = "to-island" | "to-builtin" | null;
/** What changed between two app lists, as far as the person is concerned. */
export function islandSwitch(prev: readonly TakeoverApp[], next: readonly TakeoverApp[]): IslandSwitch {
  const was = !!islandApp(prev), is = !!islandApp(next);
  if (!was && is) return "to-island";
  if (was && !is) return "to-builtin";
  return null;
}

export const ISLAND_HINT_KEY = "mini.island.hint.v1";
export const ISLAND_ON_TEXT = "Island is on. The pill in the top bar shows runs, timers, downloads and voice. Click it for every entry.";
export const ISLAND_OFF_TEXT = "Island was removed. The built-in island is back in the top bar.";

/** The text to toast for a switch, or null (the first-use hint is shown once per profile; `seen` says whether it was). */
export function switchNotice(sw: IslandSwitch, seen: boolean): string | null {
  if (sw === "to-island") return seen ? null : ISLAND_ON_TEXT;
  if (sw === "to-builtin") return ISLAND_OFF_TEXT;
  return null;
}
