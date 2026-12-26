// "Move to Work" in the menus of a Browser tab, of several picked ones and of a tab group (labs.pagesacross; moveAcross.ts), and the
// list of workspaces it opens when there are several to choose from. With the lab off, or nowhere to go, there is no row.
import { useEffect } from "preact/hooks";
import { MenuItem, Popover } from "@mini/kit";
import { acrossPick, acrossTargets, nameWithTeam, refreshAcross } from "../../state/pagesAcross";
import { canGoAcross, moveLabel } from "../../state/pagesAcrossWords";
import type { SbEntry } from "../../state/sidebarModel";
import { MORE_LABEL, useMoreFold } from "../menuFold";
import { MenuRoom } from "./MenuRoom";
import { moveAcross } from "./moveAcross";
import { WorkspaceMenuItem } from "./WorkspaceMosaic";

export interface AcrossRow { words: string; /** The one workspace it goes to; without it the row opens the list. */ to?: string; run: () => void }

/** The row for these tabs, or null. `at` is where the list opens. */
export function acrossMenuFor(rows: readonly SbEntry[], at: { x: number; y: number }, group = false): AcrossRow | null {
  const targets = acrossTargets.value, only = targets.length === 1 ? targets[0] : undefined;
  const can = targets.length ? rows.filter(canGoAcross) : [];
  if (!can.length) return null;
  const what = { tabs: rows.length > 1 ? can.length : 1, group };
  return only
    ? { words: moveLabel({ ...what, to: only.label }), to: only.context.workspace, run: () => { void moveAcross(can, only); } }
    : { words: moveLabel(what), run: () => { acrossPick.value = { rows: can, x: at.x, y: at.y }; } };
}

/** Its row in a menu. A workspace has its own mark, so it does not read as one of the tab groups. */
export function AcrossMenuItem({ row, onPick }: { row: AcrossRow; onPick: () => void }) {
  const go = () => { onPick(); row.run(); };
  return row.to ? <WorkspaceMenuItem seed={row.to} onClick={go}>{row.words}</WorkspaceMenuItem> : <MenuItem icon="layers" onClick={go}>{row.words}</MenuItem>;
}

/** As a menu that may hold the row opens: ask again which workspaces have the Browser. */
export const refreshAcrossOnOpen = () => refreshAcross();
export const useAcross = () => { useEffect(refreshAcrossOnOpen, []); };

/** Workspaces listed before "More…". */
const PICK_SHOWN = 8;

/** Mounted once, in FrameOverlays. */
export function AcrossPickMount() {
  const at = acrossPick.value;
  return at && acrossTargets.value.length ? <AcrossPick key={`${at.x}:${at.y}`} {...at} /> : null;
}
function AcrossPick({ rows, x, y }: { rows: readonly SbEntry[]; x: number; y: number }) {
  const [more, showMore] = useMoreFold();
  const close = () => { acrossPick.value = null; };
  const all = acrossTargets.value, shown = more || all.length <= PICK_SHOWN + 1 ? all : all.slice(0, PICK_SHOWN);
  const head = rows.length === 1 ? "Move to" : `Move ${rows.length} tabs to`;
  return (
    <Popover x={x} y={y} width={244} onClose={close} label={`${head} another workspace`}>
      <div class="sb-mh">{head}</div>
      <MenuRoom shows={more}>{shown.map((w) => <WorkspaceMenuItem key={w.context.workspace} seed={w.context.workspace} onClick={() => { close(); void moveAcross(rows, w); }}>{nameWithTeam(w)}</WorkspaceMenuItem>)}
      {shown.length < all.length && <MenuItem icon="more" onClick={showMore}>{MORE_LABEL}</MenuItem>}</MenuRoom>
    </Popover>
  );
}
