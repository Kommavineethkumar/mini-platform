// Where a live piece goes (Labs; docs/design/live-pieces.md): asked right after a part of a page was picked, and again for Move….
import { useState } from "preact/hooks";
import { Dialog, Icon } from "@mini/kit";
import { siteOf } from "../core/lookAgain";
import { quietToast } from "../live";
import { activate } from "../tabActions";
import { tabs } from "../state";
import { mayGoOnPage, type KeptPiece, type Piece, type Place } from "../pieces/piece";
import { dropPiece, openPieceWindow, putPiece, sitesForPiece } from "../pieces/pieces";
import { useOcclusion } from "../tabActions";
import "./Pieces.css";

export function PieceDialog({ piece, onClose }: { piece: Piece | KeptPiece; onClose(): void }) {
  useOcclusion(true, "piece");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const moved = "place" in piece ? piece.place : null, sites = sitesForPiece(piece);
  const put = async (place: Place, then: () => void) => {
    if (busy) return;
    setBusy(true); setError("");
    const r = await putPiece(piece, place);
    setBusy(false);
    if (r === "ok") { onClose(); then(); return; }
    setError(r === "full" ? "There are as many pieces there as fit. Remove one first." : "That could not be saved. Try again.");
  };
  const toWindow = async () => { if (moved && !(await dropPiece(piece.id))) { setError("That could not be saved. Try again."); return; } onClose(); openPieceWindow(piece); };
  return (
    <Dialog title={moved ? `Move “${piece.name}”` : `Use “${piece.name}”`} sub={`From ${siteOf(piece.url)}. It keeps working and stays signed in.`} width={440} onClose={onClose}>
      <div class="pc-places">
        <button type="button" class="pc-place" disabled={busy} onClick={() => void toWindow()}><Icon name="pip" size={16} /><span><b>In a small window</b><small>It stays on top of other windows.</small></span></button>
        {moved?.in !== "side" && <button type="button" class="pc-place" disabled={busy} onClick={() => void put({ in: "side" }, () => {})}><Icon name="sidebar" size={16} /><span><b>In the sidebar</b><small>There in every app.</small></span></button>}
        {mayGoOnPage(piece.url)
          ? <>
            <div class="sec-title">On another website</div>
            {sites.map((s) => (
              <button type="button" class="pc-place" key={s.site} disabled={busy} onClick={() => void put({ in: "page", site: s.site, edge: "top" }, () => {
                const t = tabs.peek().tabs.find((x) => x.url === s.url);
                if (t) void activate(t.id);
              })}><Icon name="globe" size={16} /><span><b>{s.site}</b><small>{s.title}</small></span></button>
            ))}
            {!sites.length && <p class="pc-none">Open the website you want it on in a tab, then come back here.</p>}
          </>
          : <p class="pc-none">Mail and health pages stay off other websites.</p>}
        {error && <p class="pc-error" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
/** What is said when a part can't be used. */
export const sayNotTaken = (why: "unavailable" | "secret" | "never"): void => {
  quietToast(why === "secret" ? "That part asks for a password or card, so it stays on its own page."
    : why === "never" ? "Parts of bank, payment and sign-in pages can’t be used elsewhere." : "This page’s parts can’t be used elsewhere.");
};
