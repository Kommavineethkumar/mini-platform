// Lanes by pane (flow TAB-19, docs/design/mini-vision/sidebar.html#flow=TAB-19), part of the Lanes lab (labs.lanes): the
// hub's first Lanes mock, beside the named lanes built earlier. The room's rows sit in one lane per pane, left to right as
// the panes stand (then the dock and the side panel), each lane that pane's own trail, newest first; rows the room holds
// that no pane shows (a stack's tabs, notes moved in) come last under "Also in this room". Zipped, the lanes become one
// timeline, newest first, each row keeping its pane. Pure: read from `roomRows`, nothing stored.
import { PANE_KEYS, type PaneKey, type RoomRow } from "./rooms";
import { timeOf } from "./sidebarModel";

export interface PaneLane {
  /** The pane, or null for the room's rows that no pane shows. */
  pane: PaneKey | null;
  rows: RoomRow[];
}

const newestFirst = (rows: readonly RoomRow[]): RoomRow[] =>
  rows.map((r, i) => ({ r, i, t: timeOf(r.entry) }))
    .sort((a, b) => (b.t ?? -Infinity) - (a.t ?? -Infinity) || a.i - b.i)
    .map((x) => x.r);

/** One lane per pane that has rows, in screen order, each newest first; then the rows no pane shows. */
export function paneLanes(rows: readonly RoomRow[]): PaneLane[] {
  const out: PaneLane[] = [];
  for (const k of PANE_KEYS) {
    const mine = rows.filter((r) => r.pane === k);
    if (mine.length) out.push({ pane: k, rows: newestFirst(mine) });
  }
  const rest = rows.filter((r) => !r.pane);
  if (rest.length) out.push({ pane: null, rows: newestFirst(rest) });
  return out;
}

/** The lanes zipped into one timeline, newest first; each row keeps its pane. */
export const zipLanes = (lanes: readonly PaneLane[]): RoomRow[] => newestFirst(lanes.flatMap((l) => l.rows));

/** A lane's name: "Left pane · Browser", "Dock · Terminal", "Also in this room". */
export function paneLaneName(pane: PaneKey | null, cols: number, app: string): string {
  if (!pane) return "Also in this room";
  const where = pane === "dock" ? "Dock" : pane === "side" ? "Side panel"
    : cols < 2 ? "Pane" : pane === "c0" ? "Left pane" : pane === "c2" || cols === 2 ? "Right pane" : "Middle pane";
  return app ? `${where} · ${app}` : where;
}
