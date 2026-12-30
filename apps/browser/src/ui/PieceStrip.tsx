// Live pieces on another site's page (Labs; docs/design/live-pieces.md): a strip along an edge of the page, for which the page makes
// room. The piece is a page of its own above this strip. The page beside it is told nothing and can't read, cover or press it.
import { IconButton } from "@mini/kit";
import { siteOf } from "../core/lookAgain";
import { mini } from "../mini";
import { quietToast } from "../live";
import { openTab } from "../tabActions";
import { piecesOn, type KeptPiece } from "../pieces/piece";
import { dropPiece, putPiece, restorePiece } from "../pieces/pieces";
import { pieceMoving, pieces, reloadPiece } from "../pieces/piecesLab";
import { PieceSpot } from "./PieceSpot";

const failed = () => mini.ui.toastError("That could not be saved. Try again.");
export const openPiecePage = (p: { profile?: string }, url: string): void => void openTab(url, { profile: p.profile ?? null }).catch(() => mini.ui.toastError("The page could not be opened."));

export async function removePiece(p: KeptPiece): Promise<void> {
  const was = await dropPiece(p.id);
  if (!was) { failed(); return; }
  quietToast(`“${p.name}” is gone.`, { label: "Undo", run: () => void restorePiece(was).then((ok) => { if (!ok) failed(); }) });
}

async function menu(p: KeptPiece, url: string, at: DOMRect) {
  if (p.place.in !== "page") return;
  const place = p.place, down = place.edge === "top";
  const did = await mini.ui.contextMenu([
    { id: "open", label: "Open its page", icon: "popout" },
    { id: "again", label: "Reload", icon: "refresh" },
    { id: "edge", label: down ? "Put at the bottom" : "Put at the top", icon: down ? "down" : "up" },
    place.url ? { id: "site", label: `Show on all of ${place.site}`, icon: "globe" } : { id: "only", label: "Show only on this page", icon: "doc" },
    { id: "move", label: "Move…", icon: "window" },
    { id: "gone", label: "Remove", icon: "trash", danger: true },
  ], { x: at.right, y: at.bottom + 4 }).catch(() => null);
  const put = (to: typeof place) => void putPiece(p, to).then((r) => { if (r !== "ok") failed(); });
  const { url: _only, ...whole } = place;
  if (did === "open") openPiecePage(p, p.url);
  else if (did === "again") reloadPiece(p.id);
  else if (did === "edge") put({ ...place, edge: down ? "bottom" : "top" });
  else if (did === "site") put(whole);
  else if (did === "only") put({ ...whole, url: url.replace(/#.*$/s, "") });
  else if (did === "move") pieceMoving.value = p;
  else if (did === "gone") void removePiece(p);
}

/** The pieces on one edge of this page. */
export function PieceStrip({ url, edge }: { url: string; edge: "top" | "bottom" }) {
  const list = piecesOn(pieces.value, url).filter((p) => p.place.in === "page" && p.place.edge === edge);
  if (!list.length) return null;
  return (
    <section class="lp-strip" data-edge={edge} aria-label="Pieces of other pages">
      {list.map((p) => (
        <div class="lp-row" key={p.id}>
          <span class="lp-site" title={p.url}>{siteOf(p.url)}</span>
          <div class="lp-hold" style={{ maxWidth: `${Math.max(320, p.size.w)}px` }}>
            <PieceSpot piece={p} most={240} open={(u) => openPiecePage(p, u)} say={(t) => quietToast(t)} />
          </div>
          <IconButton icon="more" label={`${p.name} options`} haspopup="menu" onClick={(e) => void menu(p, url, (e.currentTarget as HTMLElement).getBoundingClientRect())} />
        </div>
      ))}
    </section>
  );
}
