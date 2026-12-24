// The words in front of what is looked for (leadWords.ts) and slips in it (state/foundSlips.ts), as the palette uses them.
// Palette.tsx holds the state; what these two make of it is here.
import { useMemo } from "preact/hooks";
import { currentHits, matches, type CrossHit, type CrossResult } from "../../state/crossSearch";
import type { Opened } from "../../state/openedLately";
import type { PaletteItem, Scope } from "../../state/rank";
import { exactFirst } from "../../state/calmRows";
import { slipReader, type FoundWords } from "../../state/foundSlips";
import type { PaletteGroup } from "./bar";
import { goWords, ledRows, placeLed, readLead, typedBetter } from "./leadWords";

const SCOPES: ReadonlySet<string> = new Set(["all", "actions", "apps", "views", "settings"]);

/** What the search over the apps is to look for besides the words as typed. */
export const foundWords = (q: string, only: boolean, all: PaletteItem[], opened: readonly Opened[]): FoundWords => ({
  lead: only ? undefined : readLead(q)?.words, meant: slipReader(all, opened.map((o) => o.title)),
});

export function useLead(o: { on: boolean; scope: string; q: string; all: PaletteItem[]; usage: ReadonlyMap<string, number>; cross: CrossResult & { q: string }; ws: string; rows: (hits: readonly CrossHit[]) => PaletteItem[] }): {
  /** Something was found for what the sentence is about. */
  any: boolean;
  instead: string | null;
  /** Its groups, put into the palette's list. */
  place: (groups: PaletteGroup[]) => PaletteGroup[];
  /** The words "Open now" goes by: those typed, unless the sentence says it in another way than openNow.ts knows. */
  go: (listed: readonly PaletteGroup[]) => string;
} {
  const { on, scope, q, all, usage, cross, ws, rows } = o;
  return useMemo(() => {
    const lead = on && SCOPES.has(scope) ? readLead(q) : null;
    if (!lead) return { any: false, instead: null, place: (g) => g, go: () => q };
    // What came for other words stays only while it has these.
    const hits = scope === "all" ? currentHits({ workspace: cross.workspace, hits: cross.led ?? [] }, ws).filter((h) => cross.q === q.trim() || (!h.close && matches(lead.words, h.title, h.url, h.sub, h.hay))) : [];
    const led = ledRows(lead, { all, scope: scope as Scope, usage, found: exactFirst(hits, lead.words), rows });
    return {
      any: led.groups.length > 0, instead: led.instead,
      place: (groups) => placeLed(groups, led, lead, q),
      go: (listed) => (lead.verb === "none" || typedBetter(listed, led, lead, q) >= 0 ? q : goWords(lead)),
    };
  }, [on, scope, q, all, usage, cross, ws]);
}
