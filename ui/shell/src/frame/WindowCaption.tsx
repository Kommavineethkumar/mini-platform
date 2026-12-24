import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { effect, type ReadonlySignal, signal } from "@preact/signals";
import { fullScreen, requestFullScreen } from "../state/fullScreen";
import { isAuxiliaryWindow } from "../state/store";
import { postWindowOp, windowChromePlatform } from "../state/windowOps";
import { watchMaximized, windowMaximized } from "../state/windowState";
import { closeMainWindow } from "./closeMain";
import { WINDOW_DRAG_ATTR } from "./windowDrag";
import { WindowMenu } from "./WindowMenu";
import "./windowCaption.css";

/**
 * For a screen that covers the whole window in place of the shell (Connecting, host unreachable, Host lost, the lock
 * screen): a band-high strip along the top whose bare ground drags the window and, on Windows, holds the window
 * buttons at its right end (a press on a button is not a drag, frame/windowDrag.ts). The palette, menu bar and notch
 * windows are borderless panels that are not moved like a window, so they get neither.
 */
export function BootDrag() {
  if (isAuxiliaryWindow) return null;
  return <div class="boot-drag" {...{ [WINDOW_DRAG_ATTR]: "" }}><WindowCaption cover /></div>;
}

/** The three buttons, 46px each (windowCaption.css). */
export const CAPTION_W = 138;
/** The window buttons' height where the bar they end does not say (a skin or a frame with no bar): Windows' own. */
const CAPTION_H = 32;

let shown = false;
/** Who asked for the window buttons, in order: the last one shows them, so a screen over the shell has its own live set. */
interface Holder { height: ReadonlySignal<number> }
const holders = signal<readonly Holder[]>([]);

/** What the overlays and the frames read on <html> to stay clear of the buttons (windowCaption.css). In one place, so it never
 *  blinks while one screen hands the buttons to another. */
effect(() => {
  const top = holders.value.at(-1);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!top) {
    // At start the page itself says so before there is a shell (index.html): that stands until the first buttons arrive.
    if (!shown) return;
    root.removeAttribute("data-win-caption"); root.removeAttribute("data-win-maximized"); root.style.removeProperty("--win-cap-h");
    return;
  }
  shown = true;
  root.setAttribute("data-win-caption", "");
  root.toggleAttribute("data-win-maximized", windowMaximized.value);
  root.style.setProperty("--win-cap-h", `${top.height.value}px`);
});

/**
 * Windows only (`.shell.frameless`, and a Fledge standalone window, which is frameless the same way): the minimize, maximize
 * and close buttons that the native frame would draw.
 *
 * What stands in the bar is only their room (`.win-room`), as tall as the bar. The buttons themselves are drawn at the window's
 * top-right corner from the end of <body>, above every scrim, sheet and dialog and outside every part of the shell that can
 * be hidden or made inert (Voice in the band, a stage skin): like native ones, they can always be pressed. `cover` is for a
 * screen over the shell, whose buttons wear the plain ink and not a page's or a pack's.
 */
export function WindowCaption({ cover }: { cover?: boolean }) {
  if (windowChromePlatform() !== "windows") return null;
  return <CaptionRoom cover={cover} />;
}

function CaptionRoom({ cover }: { cover?: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  const [host] = useState(() => { const d = document.createElement("div"); d.className = "win-host"; return d; });
  useLayoutEffect(() => {
    const height = signal(CAPTION_H);
    const me: Holder = { height };
    const measure = () => { const h = Math.round(room.current?.offsetHeight ?? 0); height.value = h >= CAPTION_H ? h : CAPTION_H; };
    measure();
    document.body.appendChild(host);
    holders.value = [...holders.peek(), me];
    render(<CaptionButtons me={me} cover={!!cover} />, host);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (room.current) ro?.observe(room.current);
    return () => {
      ro?.disconnect();
      holders.value = holders.peek().filter((h) => h !== me);
      render(null, host);
      host.remove();
    };
  }, []);
  return <div ref={room} class="win-room" aria-hidden="true" />;
}

function CaptionButtons({ me, cover }: { me: Holder; cover: boolean }) {
  const mine = holders.value.at(-1) === me;
  const full = fullScreen.value;
  const max = windowMaximized.value;
  useLayoutEffect(() => (mine ? watchMaximized() : undefined), [mine]);
  if (!mine) return null;
  const middle = full ? "Exit full screen" : max ? "Restore" : "Maximize";
  return (
    <>
      {/* The window itself is the OS's: the remote hand never presses these (`data-mini-hand="refuse"`, @mini/types/remoteHand).
          As on Windows they are not Tab stops: Alt+Space opens the same commands (WindowMenu.tsx) and Alt+F4 closes. */}
      <div class="win-caption nodrag" role="group" aria-label="Window controls" data-mini-hand="refuse" data-cover={cover ? "" : undefined}>
        <button type="button" class="win-cap" tabIndex={-1} aria-label="Minimize" title="Minimize" onClick={() => { postWindowOp("minimize"); }}>
          <Glyph d="M0 5.5h10" />
        </button>
        <button type="button" class="win-cap" tabIndex={-1} aria-label={middle} title={full ? "Exit full screen (F11)" : middle}
          onClick={() => { if (full) requestFullScreen(false); else postWindowOp("zoom"); }}>
          <Glyph d={full ? "M4.5 0v4.5H0M5.5 10V5.5H10" : max ? "M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" : "M.5 .5h9v9h-9z"} />
        </button>
        {/* Close asks first when it would quit Mini with work running (flow SHL-32, frame/closeWindow.ts). */}
        <button type="button" class="win-cap win-close" tabIndex={-1} aria-label="Close" title="Close" onClick={closeMainWindow}>
          <Glyph d="M0 0l10 10M10 0L0 10" diagonal />
        </button>
      </div>
      <WindowMenu barHeight={me.height.value} />
    </>
  );
}

/** Windows' own caption glyphs: 10 px, a line one screen pixel wide, square corners (windowCaption.css keeps them on the pixels). */
function Glyph({ d, diagonal }: { d: string; diagonal?: boolean }) {
  return <svg class={diagonal ? "win-gl win-gl-x" : "win-gl"} viewBox="0 0 10 10" aria-hidden="true"><path d={d} /></svg>;
}
