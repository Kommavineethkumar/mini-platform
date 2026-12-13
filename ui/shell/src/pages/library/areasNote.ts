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
export const UNDRAWN_LEDGER_TEXT = "If it was taken back in the last 30 days, you may be able to restore that access in the Trust ledger.";

/** Round one hundred and seventy-two: the ledger answered that every one of those areas has a line Restore can put back. */
export const UNDRAWN_RESTORE_TEXT = "That access was taken back in the last 30 days, and you can restore it in the Trust ledger.";
/** The ledger answered that some of those areas have such a line. */
export const UNDRAWN_RESTORE_SOME_TEXT = "Some of that access was taken back in the last 30 days, and you can restore it in the Trust ledger.";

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
