// The rows for a phrase about what the team did ("what Priya shared last week"), while the whole of what is typed is one. They come
// from what the window holds (state/teamFindLive.ts), so nothing is asked for a key pressed. Nothing in a personal workspace, or
// while Mini is locked.
import { useMemo, useState } from "preact/hooks";
import { readByTeam, type ByTeam } from "../../state/byTeam";
import { readingAt } from "../../state/byTime";
import type { PaletteItem } from "../../state/rank";
import { teamItems, teamKnown, teamRead } from "../../state/teamFindLive";
import { apps } from "../../state/store";
import { appCommandRows } from "../picker/rows";
import { byTeamItems, byTeamOf, placeByTeam, teamSearchRow } from "./byTeam";
import type { PaletteGroup } from "./bar";

const NONE: PaletteItem[] = [];
export interface ByTeamNow {
  items: PaletteItem[];
  /** The place on screen is a team's, so such a phrase can be typed. */
  here: boolean;
  /** It was asked in so many words: the same words are no search of the person's own things then. */
  asked: boolean;
  place: (groups: PaletteGroup[], keep?: number) => PaletteGroup[];
  /** Return on a row of its own; false for any other row. */
  run: (it: PaletteItem) => boolean;
}
export function useByTeam({ on, q, opening, type }: { on: boolean; q: string; /** Which opening of the command bar this is. */ opening: number; /** Puts these words in the field. */ type: (words: string) => void }): ByTeamNow {
  const known = on ? teamKnown.value : null;
  const r = useMemo(() => readingAt(Date.now()), [q, on, opening]);
  const read = useMemo((): ByTeam | null => (known ? readByTeam(q, r, known) : null), [known, q, r]);
  const index = read ? teamItems.value : null, state = read ? teamRead.value : "ready";
  const search = useMemo(() => (read ? teamSearchRow(appCommandRows(apps.value)) : undefined), [!!read, apps.value]);
  const [all, setAll] = useState("");
  const items = useMemo(() => (read && index ? byTeamItems(read, index, state, known?.me, r.now, all === `${opening} ${q}`, search) : NONE), [search, read, index, state, known, r, all, opening, q]);
  return useMemo(() => ({
    items, here: !!known, asked: items.length > 0 && !read?.quiet,
    place: (groups, keep) => placeByTeam(groups, read, items, r.now, keep),
    run: (it) => {
      const d = byTeamOf(it);
      if (!d) return false;
      if (d.byTeam === "more") setAll(`${opening} ${q}`);
      else if (d.byTeam === "none" && d.typed) type(d.typed);
      return true;
    },
  }), [items, known, read, r, opening, q]);
}
