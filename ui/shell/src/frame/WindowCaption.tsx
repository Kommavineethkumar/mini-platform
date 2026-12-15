import { Icon } from "@mini/kit";
import { postDesktop } from "../state/popWindows";
import { isAuxiliaryWindow } from "../state/store";
import { closeMainWindow } from "./closeMain";
import { WINDOW_DRAG_ATTR } from "./windowDrag";

/**
 * For a screen that covers the whole window in place of the shell (Connecting, host unreachable, Host lost, the lock
 * screen): a band-high strip along the top whose bare ground drags the window and, on Windows, holds the window
 * buttons at its right end (a press on a button is not a drag, frame/windowDrag.ts). The palette, menu bar and notch
 * windows are borderless panels that are not moved like a window, so they get neither.
 */
export function BootDrag() {
  if (isAuxiliaryWindow) return null;
  return <div class="boot-drag" {...{ [WINDOW_DRAG_ATTR]: "" }}><WindowCaption /></div>;
}

/** Windows only (`.shell.frameless`): the minimize, maximize and close buttons that the native frame would draw. */
export function WindowCaption() {
  const mini = (window as Window & { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
  if (!mini?.desktop || mini.platform !== "windows") return null;
  const op = (name: string) => () => postDesktop({ type: "window", op: name });
  return (
    // The window itself is the OS's: the remote hand never presses these (`data-mini-hand="refuse"`, @mini/types/remoteHand).
    <div class="win-caption nodrag" role="group" aria-label="Window controls" data-mini-hand="refuse">
      <button type="button" class="win-cap" aria-label="Minimize" title="Minimize" onClick={op("minimize")}>
        <Icon name="minus" size={14} />
      </button>
      <button type="button" class="win-cap" aria-label="Maximize" title="Maximize or restore" onClick={op("zoom")}>
        <Icon name="lay1" size={14} />
      </button>
      {/* Close asks first when it would quit Mini with work running (flow SHL-32, frame/closeWindow.ts). */}
      <button type="button" class="win-cap win-close" aria-label="Close" title="Close" onClick={closeMainWindow}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
