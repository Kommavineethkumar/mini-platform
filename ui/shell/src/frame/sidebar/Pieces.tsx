// The sidebar's live pieces (Labs, `labs.pieces`; docs/design/live-pieces.md): working parts of web pages, drawn by the Browser in one
// frame of its own. The shell gives it room and a heading that folds it away; folded, locked or with nothing in it no page is open.
// This is the one app frame the widget block's neighbourhood has (DECISIONS D23): a piece has to be the real page to be used.
import { AppFrame } from "../AppFrame";
import { BROWSER_APP } from "../premendedPortal";
import { lockedNow, presenting } from "../../state/audience";
import { labPieces } from "../../state/labSignals";
import { PIECES_VIEW, SIDE_PIECES_ITEM, sidePiecesOf } from "../../state/pieces";
import { screenShared } from "../../state/glanceSafeStore";
import { activeWorkspaceId, appById } from "../../state/store";
import { SectionHead, useOpen } from "./rows";
import "./pieces.css";

const FOLD = "pieces";
const ITEM = { id: SIDE_PIECES_ITEM, appId: BROWSER_APP, viewId: PIECES_VIEW, slot: "pane" as const };

export function SidebarPieces() {
  const app = appById.value.get(BROWSER_APP), has = sidePiecesOf(activeWorkspaceId.value ?? ""), open = useOpen(FOLD);
  if (!labPieces.value || !app?.enabled || !has.count) return null;
  // Out of sight while Mini is locked, presenting or shared, but not closed: what was typed in one is still there after.
  const away = lockedNow.value || presenting.value || screenShared.value;
  return (
    <div class="sb-pieces" role="region" aria-label="Pieces">
      <SectionHead id={FOLD} title="Pieces" count={has.count} />
      {open && <div class="sp-frame" data-away={away ? "" : undefined} style={{ height: `${Math.max(24, has.height)}px` }}><AppFrame item={ITEM} app={app} slotOverride="sidebar-panel" hidden={away} /></div>}
      {open && away && <span class="sp-away">Hidden while Mini is locked, presenting or shared.</span>}
    </div>
  );
}
