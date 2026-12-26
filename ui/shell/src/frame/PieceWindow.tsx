// A live piece in a window of its own (Labs, `labs.pieces`; docs/design/live-pieces.md): the Browser's view of one piece under a low
// bar with its name. The window has no title bar of the system's, stays above other windows and is as tall as the piece, also while
// something of it is open, like a search bar's suggestions (mini-desktop native/piece.rs). It is one of the pop-out windows, so it comes
// back after a restart. The bar is there all the time: the page lies over everything below it, so nothing could come up on it.
import { useEffect, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { lockedNow, presenting } from "../state/audience";
import { labPieces, labsKnown } from "../state/labSignals";
import { wireLabs } from "../state/labs";
import { isDesktop, popFrameId, desktopWindowId, postDesktop, setNativeTitle, showMainWindow } from "../state/popWindows";
import { urlPopParams } from "../state/popHandoff";
import { PIECES_VIEW } from "../state/pieces";
import { appById, closeRuntimeWindow, forwardOpen, popFrameHandoff, popParamsOverride, titles } from "../state/store";
import { AppFrame } from "./AppFrame";
import { broadcast, handleCentrally } from "./bridge";
import { Overlays } from "./FrameOverlays";
import { pieceTab, wirePiecesBrowser } from "./piecesBrowser";
import { BROWSER_APP } from "./premendedPortal";
import "./pieceWindow.css";

/** The bar's height, which the window has on top of the piece's. */
export const PIECE_BAR = 24;

export function PieceWindow() {
  const webKey = new URLSearchParams(location.search).get("window");
  const [item] = useState(() => ({ id: popFrameId(BROWSER_APP, PIECES_VIEW, desktopWindowId() ?? webKey ?? undefined), appId: BROWSER_APP, viewId: PIECES_VIEW, slot: "pane" as const, params: popParamsOverride.peek()?.params ?? urlPopParams(location.search) }));
  const app = appById.value.get(BROWSER_APP), name = titles.value[item.id]?.title ?? "Piece";
  const off = labsKnown.value && !labPieces.value, away = lockedNow.value || presenting.value;
  useEffect(() => {
    document.documentElement.classList.add("piece-root");
    wireLabs(); wirePiecesBrowser();
    handleCentrally("pieces", (ctx, msg) => {
      if (ctx.itemId !== item.id) return;
      if (msg.height !== undefined) { if (isDesktop()) postDesktop({ type: "window", op: "fit", h: msg.height + PIECE_BAR }); else window.resizeTo(window.outerWidth, msg.height + PIECE_BAR + (window.outerHeight - window.innerHeight)); }
      if (msg.open) { forwardOpen(pieceTab(msg.open.url, msg.open.profile)); showMainWindow(); }
      if (msg.close) closeRuntimeWindow();
    });
  }, []);
  useEffect(() => { document.title = name; setNativeTitle(name); }, [name]);
  const ask = (what: "open" | "side") => broadcast({ type: "command", name: "pieces.do", args: { do: what } }, (c) => c.itemId === item.id);
  return (
    <main class="pw" aria-label={name}>
      <div class="pop-bar pw-bar">
        <span class="pw-name">{name}</span>
        {!off && <><IconButton icon="popout" size={12} label="Open its page" onClick={() => ask("open")} /><IconButton icon="sidebar" size={12} label="Put in the sidebar" onClick={() => ask("side")} /></>}
        <IconButton icon="x" size={12} label="Close" onClick={closeRuntimeWindow} />
      </div>
      <div class="pw-body">
        {off || !app?.enabled ? <p class="pw-off">{off ? "Live pieces is off in Settings › Advanced › Labs." : "The Browser is off."}</p>
          : <><AppFrame item={item} app={app} slotOverride="window" handoff={popFrameHandoff(item.id)} hidden={away} />{away && <p class="pw-off">Hidden while Mini is locked or presenting.</p>}</>}
      </div>
      <Overlays />
    </main>
  );
}
