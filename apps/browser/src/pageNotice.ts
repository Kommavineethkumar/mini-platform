// A short message about the web page in front. A native page lies over what the Browser draws in the page area, so a quiet toast
// (live.ts) is out of sight there: this one goes on Mini's own toast, which the shell shows above the page.
import { createLinkNotice, type LinkNoticeAction } from "./linkNotice";
import { mini } from "./mini";

let notice: ReturnType<typeof createLinkNotice> | undefined;
/** Say it where it is seen over the page. The button's label must be one no other notice uses: the shell sends the label back. */
export function sayOverPage(text: string, action?: LinkNoticeAction): void {
  if (!action && !notice) { mini.ui.toast(text); return; }
  notice ??= createLinkNotice({ toast: (t, a) => (a ? mini.ui.toast(t, a) : mini.ui.toast(t)), on: (fn) => mini.on("command", fn) });
  notice.say(text, action);
}
