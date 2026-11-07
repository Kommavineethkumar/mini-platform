import type { Bridge } from "./bridge";

/** Pop-up room over native pages (CONTRACT § 5, "Pop-ups over native pages"). */
export interface OccludeUi {
  /**
   * Native pages (`mini.webview`, desktop only) are drawn above every HTML layer, including this app's own
   * menus and popovers. Call `occlude(true)` while a menu, popover or suggestion list of yours may cover
   * one of your pages, and `occlude(false)` when it closes: the shell swaps the pages for pictures in
   * between. Harmless outside the desktop window.
   */
  occlude(on: boolean): void;
}

export function makeOcclude(bridge: Bridge): OccludeUi {
  return { occlude: (on) => bridge.post("occlude", { on: !!on }) };
}
