import { postDesktop } from "../state/popWindows";
import { closeMainWindow } from "./closeMain";

/** Windows only (`.shell.frameless`): the minimize, maximize and close buttons that the native frame would draw. */
export function WindowCaption() {
  const mini = (window as Window & { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
  if (!mini?.desktop || mini.platform !== "windows") return null;
  const op = (name: string) => () => postDesktop({ type: "window", op: name });
  return (
    // The window itself is the OS's: the remote hand never presses these (`data-mini-hand="refuse"`, @mini/types/remoteHand).
    <div class="win-caption nodrag" role="group" aria-label="Window controls" data-mini-hand="refuse">
      <button type="button" class="win-cap" aria-label="Minimize" title="Minimize" onClick={op("minimize")}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" stroke-width="1" /></svg>
      </button>
      <button type="button" class="win-cap" aria-label="Maximize" title="Maximize or restore" onClick={op("zoom")}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" /></svg>
      </button>
      {/* Close asks first when it would quit Mini with work running (flow SHL-32, frame/closeWindow.ts). */}
      <button type="button" class="win-cap win-close" aria-label="Close" title="Close" onClick={closeMainWindow}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0L10 10M10 0L0 10" stroke="currentColor" stroke-width="1" /></svg>
      </button>
    </div>
  );
}
