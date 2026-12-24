// The window menu on Windows: a right click on the title bar, or Alt+Space. The native frame would bring it; Mini's window has
// none (titlebar.rs, Frameless), so the shell offers the same commands in its own menu. Move and Size need the native frame
// and are left out: the bar drags and the edges resize.
import { MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import { fullScreen, requestFullScreen } from "../state/fullScreen";
import { postWindowOp } from "../state/windowOps";
import { windowMaximized, windowMenuAt } from "../state/windowState";
import { closeMainWindow } from "./closeMain";

const WIDTH = 220;
/** The three window buttons (windowCaption.css, 3 × 46 px). */
const BUTTONS = 138;

export function WindowMenu({ barHeight }: { barHeight: number }) {
  const at = windowMenuAt.value;
  if (!at) return null;
  const run = (act: () => void) => () => { windowMenuAt.value = null; act(); };
  const max = windowMaximized.value;
  const full = fullScreen.value;
  // The window buttons stay above every menu, so one that would reach under them opens below the bar.
  const y = at.x + WIDTH + 8 > window.innerWidth - BUTTONS ? Math.max(at.y, barHeight + 2) : at.y;
  return (
    <Popover x={at.x} y={y} width={WIDTH} label="Window" onClose={() => { windowMenuAt.value = null; }}>
      {full
        ? <MenuItem shortcut={formatShortcut("F11")} onClick={run(() => { requestFullScreen(false); })}>Exit full screen</MenuItem>
        : <MenuItem disabled={!max} onClick={run(() => { postWindowOp("zoom"); })}>Restore</MenuItem>}
      <MenuItem onClick={run(() => { postWindowOp("minimize"); })}>Minimize</MenuItem>
      {!full && <MenuItem disabled={max} onClick={run(() => { postWindowOp("zoom"); })}>Maximize</MenuItem>}
      <MenuSep />
      <MenuItem shortcut={formatShortcut("Alt+F4")} onClick={run(closeMainWindow)}>Close</MenuItem>
    </Popover>
  );
}
