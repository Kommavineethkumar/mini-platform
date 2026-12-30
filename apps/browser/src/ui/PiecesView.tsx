// The Browser view `pieces` (Labs, `labs.pieces`; docs/design/live-pieces.md): the sidebar's pieces, or, opened with `{ piece }`, one
// piece filling a window of its own. The shell draws the frame around it (frame/PieceWindow.tsx, frame/sidebar/Pieces.tsx) and
// presses its buttons by `pieces.do`. It opens no tab, takes no tab over and publishes nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { siteOf } from "../core/lookAgain";
import { createLinkNotice } from "../linkNotice";
import { mini, openBrowserView } from "../mini";
import { postShell } from "../shell";
import { mayBePiece, pieceOf, piecesInSide, type Box, type KeptPiece, type Piece } from "../pieces/piece";
import { dropPiece, openPieceWindow, piecesKnown, putPiece, restorePiece, startPieces } from "../pieces/pieces";
import { pieces, piecesLabOn, reloadPiece, windowRoom } from "../pieces/piecesLab";
import { PieceSpot } from "./PieceSpot";
import "./Pieces.css";

const notice = createLinkNotice({ toast: (text, action) => mini.ui.toast(text, action), on: (fn) => mini.on("command", fn) });
const failed = () => mini.ui.toastError("That could not be saved. Try again.");
/** In the main window, in the profile the piece has. The shell opens it: a view in a window would open it inside that window. */
const openUrl = (p: Piece, url: string): void => { postShell({ type: "pieces", open: { url, ...(p.profile ? { profile: p.profile } : {}) } }); };

export function PiecesView({ params }: { params: unknown }) {
  const given = (params as { piece?: unknown } | undefined)?.piece;
  const [mine] = useState(() => pieceOf(given));
  useEffect(() => startPieces(), []);
  if (given !== undefined) return mine && mayBePiece(mine.url) ? <OnePiece piece={mine} /> : <p class="lp-none">This piece can’t be shown.</p>;
  return piecesLabOn.value ? <SidePieces /> : null;
}

/** The most of a screen a window takes for one piece, before the piece scrolls in it. */
const WINDOW_MOST = 720;
function OnePiece({ piece }: { piece: Piece }) {
  const heard = useRef("");
  useEffect(() => { mini.ui.setTitle?.(piece.name); }, []);
  useEffect(() => mini.on("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name !== "pieces.do") return;
    const what = (cmd.args as { do?: unknown } | undefined)?.do;
    if (what === "open") openUrl(piece, piece.url);
    else if (what === "side") void putPiece(piece, { in: "side" }).then((r) => {
      if (r === "ok") postShell({ type: "pieces", close: true });
      else mini.ui.toastError(r === "full" ? "The sidebar has as many pieces as fit. Remove one first." : "That could not be saved. Try again.");
    });
  }), []);
  return (
    <div class="lp-window">
      <PieceSpot piece={piece} most={WINDOW_MOST} fill open={(u) => openUrl(piece, u)} say={(t) => mini.ui.toast(t)}
        area={() => ({ x: 0, y: 0, w: 4000, h: 4000 })}
        onNow={(n) => {
          const h = n.is === "shown" ? n.height : n.is === "asleep" ? n.rest : n.is === "opening" ? 0 : 96;
          const k = String(h);
          if (h && k !== heard.current) { heard.current = k; postShell({ type: "pieces", height: h }); }
        }} />
    </div>
  );
}

/** The height one of `n` pieces in the sidebar may have in a window this tall: together they leave the larger half to the rest of it. */
export const sideMost = (h: number, n: number): number => h ? Math.min(280, Math.max(48, Math.floor((h * 0.45) / Math.max(1, n)) - 30)) : 180;

function SidePieces() {
  const list = piecesInSide(pieces.value), box = useRef<HTMLDivElement>(null);
  // The shell gives this view the height it takes.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Not before they are read: told that there are none, the shell takes this view away.
    const say = () => { if (piecesKnown()) postShell({ type: "pieces", side: piecesInSide(pieces.peek()).length, height: Math.ceil(el.getBoundingClientRect().height) }); };
    const ro = new ResizeObserver(say);
    ro.observe(el); say();
    return () => ro.disconnect();
  }, []);
  const area = (): Box | null => { const w = windowRoom.peek(); return w && { x: 0, y: 0, ...w }; };
  return (
    <div ref={box} class="lp-side">
      {list.map((p) => (
        <section key={p.id} class="lp-card" aria-label={p.name}>
          <header class="lp-head"><span class="lp-name" title={siteOf(p.url) ?? ""}>{p.name}</span>
            <IconButton icon="more" size={13} label={`${p.name} options`} haspopup="menu" onClick={(e) => void menu(p, (e.currentTarget as HTMLElement).getBoundingClientRect())} />
          </header>
          <PieceSpot piece={p} most={sideMost(windowRoom.value?.h ?? 0, list.length)} area={area} open={(u) => openUrl(p, u)} say={(t) => mini.ui.toast(t)} />
        </section>
      ))}
    </div>
  );
}

async function menu(p: KeptPiece, at: DOMRect) {
  const did = await mini.ui.contextMenu([
    { id: "open", label: "Open its page", icon: "popout" },
    { id: "again", label: "Reload", icon: "refresh" },
    { id: "window", label: "Put in a small window", icon: "pip" },
    { id: "move", label: "Move…", icon: "window" },
    { id: "gone", label: "Remove", icon: "trash", danger: true },
  ], { x: at.left, y: at.bottom + 4 }).catch(() => null);
  if (did === "open") openUrl(p, p.url);
  else if (did === "again") reloadPiece(p.id);
  else if (did === "window") { if (await dropPiece(p.id)) openPieceWindow(p); else failed(); }
  else if (did === "move") openBrowserView({ view: "main", params: { movePiece: p.id } });
  else if (did === "gone") {
    const was = await dropPiece(p.id);
    if (was) notice.say(`“${p.name}” is gone.`, { label: "Undo", run: () => void restorePiece(was).then((ok) => { if (!ok) failed(); }) }); else failed();
  }
}
