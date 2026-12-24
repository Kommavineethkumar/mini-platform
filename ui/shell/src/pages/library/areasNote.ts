// Round one hundred and sixty-nine: Open in Library on a widget that stopped, for an area the map does not draw.
// Round one hundred and forty-five's open names the areas a widget stopped for, and the app's page lights each one on its map. But
// the map draws an area with no fixed tile (Connected chats, Messages to your chats, a helper program, an area this version of Mini
// does not know) only while the app holds it, so once it is taken back it has no tile, nothing is lit and the page opened at
// Granted with no word of why. These say so in plain words, from what the page already read. Pure: nothing is asked or changed.
// Round one hundred and seventy-two: the words beside Open the Trust ledger drop "may" when the ledger's lines answer it.
import type { TrustLine as HostTrustLine } from "@mini/types";
import { andList, inSentence, tileName } from "../common/touchMap";
import { areaLines, restorableAreaLine } from "../settings/trustLogic";

/**
 * The areas an open names that the app declares in its manifest and that the map does not draw, in the order named, each once.
 * An area the app does not declare is passed by (a widget never needs more than its app), and so is one the map draws, lit or dim.
 */
export function undrawnAreas(areas: readonly string[] | undefined, declared: readonly { readonly id: string }[], drawn: ReadonlySet<string>): string[] {
  if (!areas?.length) return [];
  const ids = new Set(declared.map((c) => c.id));
  return [...new Set(areas)].filter((id) => ids.has(id) && !drawn.has(id));
}

/** An area this version of Mini has no name for: said as such, never by its id. */
export const UNNAMED_AREA = "an area this version of Mini can't name";

/** Plain names for those areas: a known area by its name, every unknown one as one "area ... can't name". */
export function undrawnNames(ids: readonly string[]): string[] {
  const names: string[] = [];
  for (const id of ids) {
    const n = tileName(id);
    const name = n && n !== id ? inSentence(n) : UNNAMED_AREA;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The line in Granted: "The widget stopped for Connected chats, which has no tile on this map now that System Monitor no longer
 * has it." At most three names are listed and the rest counted. Empty with no area.
 */
export function undrawnText(ids: readonly string[], appName: string): string {
  const names = undrawnNames(ids);
  if (!names.length) return "";
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const one = names.length === 1;
  return `The widget stopped for ${andList(shown)}, which ${one ? "has" : "have"} no tile on this map now that ${appName} no longer has ${one ? "it" : "them"}.`;
}

/**
 * What the person can do about it, beside Open the Trust ledger. TRUST-HOST.md: a grant made on a request and struck there is kept
 * 30 days with Restore; not every way of taking access back leaves such a line, so it says "may".
 */
export const UNDRAWN_LEDGER_TEXT = "If it was taken back in the last 30 days, you may be able to restore that access in Settings › Agent.";

/** Round one hundred and seventy-two: the ledger answered that every one of those areas has a line Restore can put back. */
export const UNDRAWN_RESTORE_TEXT = "That access was taken back in the last 30 days, and you can restore it in Settings › Agent.";
/** The ledger answered that some of those areas have such a line. */
export const UNDRAWN_RESTORE_SOME_TEXT = "Some of that access was taken back in the last 30 days, and you can restore it in Settings › Agent.";

/**
 * The words beside Open the Trust ledger, from the ledger's own lines read as the Trust page reads them (read-only): plain only
 * where a struck line for that app and area can still be restored (taking access back on the map strikes such a line; deleting
 * a grant leaves none), else "may" as before, also when the ledger could not be read.
 */
export function undrawnLedgerText(lines: readonly HostTrustLine[] | null | undefined, appId: string, areas: readonly string[], now: number): string {
  if (!lines || !areas.length) return UNDRAWN_LEDGER_TEXT;
  const back = new Set(areaLines(lines, { app: appId, areas: [...areas] }).filter((l) => restorableAreaLine(l, now)).map((l) => l.action.slice(4)));
  const n = areas.filter((a) => back.has(a)).length;
  return n === 0 ? UNDRAWN_LEDGER_TEXT : n === areas.length ? UNDRAWN_RESTORE_TEXT : UNDRAWN_RESTORE_SOME_TEXT;
}

// Round one hundred and seventy-five: Restore on the Library page itself. Round one hundred and seventy-two's words said the access
// could be restored in the Trust ledger, but the person had to leave the app's page to do it. Now the line offers Restore access
// beside Open the Trust ledger, only where the ledger has a struck line Restore can put back, and only on the person's press.

/** The button's words. */
export const UNDRAWN_RESTORE_BUTTON = "Restore access";

/**
 * The ledger lines Restore access puts back, in the order the areas are named: for each area, the line struck last that can still
 * be restored (round one hundred and seventy-two's `restorableAreaLine`), and never two for one area, so a press gives back at most
 * what was taken and never a second grant. An area with no such line is passed by.
 */
export function restorableUndrawn(lines: readonly HostTrustLine[] | null | undefined, appId: string, areas: readonly string[], now: number): HostTrustLine[] {
  if (!lines || !areas.length) return [];
  const found = areaLines(lines, { app: appId, areas: [...areas] }).filter((l) => restorableAreaLine(l, now));
  const out: HostTrustLine[] = [];
  for (const area of areas) {
    const last = found.filter((l) => l.action === `cap:${area}`).sort((a, b) => (b.revokedAt ?? 0) - (a.revokedAt ?? 0))[0];
    if (last && !out.includes(last)) out.push(last);
  }
  return out;
}

/** The toast after a press: "Chat Watch can reach Connected chats again" (unknown areas never by their id). */
export function undrawnRestoredText(appName: string, areas: readonly string[]): string {
  return `${appName} can reach ${andList(undrawnNames(areas))} again`;
}

/** The line under the button when a restore stopped part-way: what came back, then why the rest did not. */
export function undrawnRestoreStopped(appName: string, back: readonly string[], why: string): string {
  return back.length ? `${undrawnRestoredText(appName, back)}. The rest was not restored: ${why}` : why;
}

// Round one hundred and eighty-four: the words about a restore that stopped part-way stay once the page reads the app again.
// Restore access reloads the app, so the areas that came back are drawn under Other and leave the line's list; the line used to
// treat that as a new set of areas and drop the words, so the person lost why the rest did not come back just as it was said.

/** A restore that stopped part-way: its plain words, the areas the press named, and the ones that came back. In memory only. */
export interface RestoreStop {
  readonly text: string;
  readonly named: readonly string[];
  readonly back: readonly string[];
}

/**
 * Whether the words of a restore that stopped part-way still hold for the areas the line names now: every area left is one the
 * press named and none of them is one it said came back (an area taken back again since makes "can reach ... again" untrue, so
 * the words go). With no area left the line itself goes, so nothing stays.
 */
export function restoreStopStays(stop: RestoreStop | null, areas: readonly string[]): boolean {
  if (!stop || !areas.length) return false;
  return areas.every((a) => stop.named.includes(a) && !stop.back.includes(a));
}
