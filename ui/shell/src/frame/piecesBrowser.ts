// Live pieces (Labs: `labs.pieces`, off; docs/design/live-pieces.md) between the shell and the Browser. The switch is a core setting
// the Browser cannot read, so the shell tells every Browser frame, as for live cards (siteCardsBrowser.ts), with the size of this
// window: a piece in the sidebar may grow past its own frame, and a frame can't see how much room there is.
// Back come the pieces the sidebar has, and what a piece's own page or window asks for: a tab, its height, to be closed.
import { labPieces } from "../state/labSignals";
import { setSidePieces, SIDE_PIECES_ITEM } from "../state/pieces";
import { activeWorkspaceId, isRuntimeWindow, openView } from "../state/store";
import { handleCentrally, onFrameReady, broadcast, post } from "./bridge";
import { wireLabBroadcast } from "./labBroadcast";
import { BROWSER_APP } from "./premendedPortal";

/** The command the Browser listens for (apps/browser/src/pieces/piecesLab.ts). */
export const PIECES_COMMAND = "labs.pieces";
const room = () => ({ type: "command", name: PIECES_COMMAND, args: { w: window.innerWidth, h: window.innerHeight } });

/** Where an address of a piece opens: an ordinary tab of the Browser in the main window, in the profile the piece has. */
export const pieceTab = (url: string, profile?: string) => ({ appId: BROWSER_APP, viewId: "main", params: { url, historyProfile: profile ?? null } });

let wired = false;
/** Idempotent. */
export function wirePiecesBrowser(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labPieces, PIECES_COMMAND, (id) => id === BROWSER_APP);
  onFrameReady((ctx) => { if (ctx.itemId === SIDE_PIECES_ITEM) post(ctx, room()); });
  window.addEventListener("resize", () => { if (labPieces.peek()) broadcast(room(), (c) => c.itemId === SIDE_PIECES_ITEM); });
  // A piece's own window answers for itself (PieceWindow.tsx).
  if (!isRuntimeWindow) handleCentrally("pieces", (ctx, msg) => {
    if (ctx.appId !== BROWSER_APP || !labPieces.peek()) return;
    if (msg.side !== undefined) setSidePieces(ctx.context?.workspace ?? activeWorkspaceId.peek() ?? "", { count: msg.side, ...(msg.height !== undefined ? { height: msg.height } : {}) });
    if (msg.open) openView(pieceTab(msg.open.url, msg.open.profile));
  });
}
