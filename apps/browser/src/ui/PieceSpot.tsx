// The place of one live piece (Labs; docs/design/live-pieces.md): an empty box its page lies over, and what is said there while the
// page can't be seen. The page is drawn by the system above this document, so nothing here can cover it: a menu has to put it away.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { siteOf } from "../core/lookAgain";
import { mini, refreshRect, isVisible } from "../mini";
import { cookiePolicy, ownPagesAway, projectArg } from "../pages";
import { wv } from "../webview";
import type { Box, Piece } from "../pieces/piece";
import { pieceReloads } from "../pieces/piecesLab";
import { runPiece, type PageOps, type PieceNow, type RunningPiece } from "../pieces/runPiece";
import "./Pieces.css";

/** The page's own word for what a piece can't answer. */
const REFUSED = { permission: "asked for your microphone, camera or location", "sign-in": "asked you to sign in", file: "asked for a file", download: "wants to download a file" } as const;

export interface PieceSpotProps {
  piece: Piece;
  /** The height it may have at rest. */
  most: number;
  /** The room of the window it may grow into, in window coordinates. Without it, down to the end of this view. */
  area?: () => Box | null;
  /** Its height is the place's own (a window), not the piece's. */
  fill?: boolean;
  open(url: string): void;
  say(text: string): void;
  onNow?(now: PieceNow): void;
  ops?: PageOps;
}

export function PieceSpot({ piece, most, area, fill, open, say, onNow, ops }: PieceSpotProps) {
  const spot = useRef<HTMLDivElement>(null), run = useRef<RunningPiece>();
  const [now, setNow] = useState<PieceNow>({ is: "opening" });
  const live = useRef({ most, area, open, say, onNow });
  live.current = { most, area, open, say, onNow };
  const site = siteOf(piece.url) ?? "", key = JSON.stringify([piece.id, piece.url, piece.find, piece.profile, pieceReloads.value[piece.id] ?? 0]);

  useEffect(() => {
    let frame: Box | null = null, over = false, shown = isVisible();
    const r = runPiece(ops ?? (wv as unknown as PageOps), {
      piece, cookies: cookiePolicy(), ...projectArg({ private: false, agent: false, profile: piece.profile }), ...(piece.profile ? { store: piece.profile } : {}),
      place: () => {
        const b = spot.current?.getBoundingClientRect();
        if (!frame || !b || b.width < 40) return null;
        const at = { x: frame.x + b.left, y: frame.y + b.top, w: b.width };
        const room = live.current.area?.() ?? { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
        return { at, most: live.current.most, area: room };
      },
      open: (url) => live.current.open(url),
      tell: (n) => { if (!over) { setNow(n); live.current.onNow?.(n); } },
      refused: (what) => live.current.say(`${site} ${REFUSED[what]}. Open its page to answer.`),
    });
    run.current = r;
    const see = () => r.seen(shown && !ownPagesAway.peek());
    void refreshRect().then((x) => { if (!over && x) { frame = x; r.placed(); } });
    const size = new ResizeObserver(() => r.placed());
    if (spot.current) size.observe(spot.current);
    // A bar above it that comes or goes moves it without changing its size.
    const again = () => r.placed();
    window.addEventListener("resize", again);
    const slow = setInterval(again, 1000);
    const stops = [
      mini.on("rect", (x: Box) => { frame = x; r.placed(); }),
      mini.on("visibility", (v: boolean) => { shown = v; see(); }),
      ownPagesAway.subscribe(see),
    ];
    const gone = () => r.close();
    window.addEventListener("pagehide", gone);
    return () => { over = true; size.disconnect(); clearInterval(slow); window.removeEventListener("resize", again); window.removeEventListener("pagehide", gone); for (const s of stops) s(); r.close(); run.current = undefined; };
  }, [key]);
  // What stands above this one changed the layout of the view: follow it before the next look.
  useEffect(() => { run.current?.placed(); });

  const height = fill ? undefined : `${now.is === "shown" || now.is === "asleep" ? now.rest : now.is === "opening" ? Math.min(piece.size.h, most) : 64}px`;
  return (
    <div ref={spot} class="lp-spot" data-now={now.is} data-fill={fill ? "" : undefined} style={{ height }} aria-label={`${piece.name}, ${site}`} role="group">
      {now.is === "opening" && <span class="lp-wait">Opening {site}</span>}
      {now.is === "asleep" && <button type="button" class="lp-still" onClick={() => run.current?.wake()} aria-label={`Wake ${piece.name}`}><img src={now.picture} alt="" draggable={false} /></button>}
      {now.is === "missing" && <Note text="This part isn’t on the page now." act="Try again" run={() => run.current?.wake()} open={() => open(piece.url)} />}
      {now.is === "failed" && <Note text={`${site} didn’t open.`} act="Try again" run={() => run.current?.wake()} open={() => open(piece.url)} />}
      {now.is === "secret" && <Note text="This part asks for a password or card, so it stays on its own page." open={() => open(piece.url)} />}
    </div>
  );
}

function Note({ text, act, run, open }: { text: string; act?: string; run?: () => void; open: () => void }) {
  return (
    <div class="lp-note" role="status">
      <span>{text}</span>
      {act && <Button size="sm" onClick={run}>{act}</Button>}
      <Button size="sm" kind="ghost" onClick={open}>Open the page</Button>
    </div>
  );
}
