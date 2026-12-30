// The Browser's Ctrl+Tab list while the keyboard is not in the Browser's own window: in the shell's document (a view focused in
// the strip, the sidebar, the rail) or, through the desktop, on a native page. The Browser draws the list and decides what
// "next" means (apps/browser/src/ui/useRecentTabs.ts); the shell only says what the person did, as a `shell.recents {act}` the
// frame's runtime replays as the keys the list already reads (sdk/js/src/shellKeys.ts `installRecentsListener`).
//
// One session at a time: it starts with a Ctrl+Tab the Browser took, and ends when Control comes up (land on the highlighted
// tab), Escape is pressed, or the window loses the keyboard (close, land nowhere).
import type { RecentAct } from "@mini/types/shellKeys";
import { isRecentAct } from "@mini/types/shellKeys";
import { focused } from "../state/store";
import { frameById, post } from "./bridge";

export type SendRecents = (act: RecentAct) => boolean;

let open = false;
export const recentsOpen = (): boolean => open;
export const resetRecentsForTest = (): void => { open = false; view = null; };

/** Ctrl+Tab or Ctrl+Shift+Tab: Control itself on a Mac too, never with ⌘ or Alt (the system's own switchers). */
export const isRecentsChord = (e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing">): boolean =>
  e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing;

/** The Browser view the list is open in. Another pane may be pressed while Control is held: the end of the session is still that view's. */
let view: string | null = null;
const tell = (id: string | null, act: RecentAct): boolean => {
  const ctx = id ? frameById(id) : undefined;
  if (!ctx?.ready) return false;
  post(ctx, { type: "shell.recents", act });
  return true;
};

/**
 * Tell the Browser one step: a Tab goes to the view in front (the focused view, when it is the Browser), and what ends the session to the
 * view it was opened in. False when there is no such frame to take it.
 */
export const sendToBrowser: SendRecents = (act) => {
  const was = view;
  if (act !== "next" && act !== "back") { view = null; return tell(was, act); }
  const item = focused.peek();
  if (item?.appId !== "dev.mini.browser" || !tell(item.id, act)) return false;
  if (was && was !== item.id) tell(was, "cancel");
  view = item.id;
  return true;
};

/** A keydown in the shell's document: true when the shell took it (the caller stops the event). */
export function recentsKeyDown(e: KeyboardEvent, send: SendRecents = sendToBrowser): boolean {
  if (isRecentsChord(e)) {
    // A held Tab repeats: taken (so nothing else steps) but it is one press.
    if (e.repeat) return open;
    if (!send(e.shiftKey ? "back" : "next")) return false;
    open = true;
    return true;
  }
  if (open && e.key === "Escape") { open = false; send("cancel"); return true; }
  return false;
}

/** A keyup in the shell's document: Control coming up lands the highlighted tab. */
export function recentsKeyUp(e: Pick<KeyboardEvent, "key">, send: SendRecents = sendToBrowser): boolean {
  if (!open || e.key !== "Control") return false;
  open = false;
  send("release");
  return true;
}

/** The window lost the keyboard: close the list, landing nowhere. */
export function recentsBlur(send: SendRecents = sendToBrowser): void {
  if (!open) return;
  open = false;
  send("cancel");
}

/** A step a native page reported through the desktop (`__MINI_SHELL__.recentTabs`): the same rules, with the same session. */
export function recentsStep(act: unknown, send: SendRecents = sendToBrowser): boolean {
  if (!isRecentAct(act)) return false;
  if (act === "next" || act === "back") { if (!send(act)) return false; open = true; return true; }
  if (!open) return false;
  open = false;
  return send(act);
}
