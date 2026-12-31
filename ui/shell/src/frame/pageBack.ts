// The keyboard goes back to the web page when something over it closes: Find, a menu or a dialog of the Browser's (which says so with
// `toolbar.page`), or a menu, a dialog or the command bar of the shell's. A native page is not in this document, so the desktop hands
// it the keyboard (`pageKeyboard`). Left alone when the person went on to something else, and when a key on a control opened it:
// that control has the keyboard again then.
import { markActed } from "@mini/kit";
import { effect } from "@preact/signals";
import { onNativePagePress } from "../state/menusCore";
import { desktopHeld, occlusionReasons, postDesktop } from "../state/occlusion";
import { desktopWindowId } from "../state/popWindows";
import { focused, windowMode } from "../state/store";
import { toolbarCall, toolbarStates } from "../state/toolbar";
import { focusFrontView, returnFocus } from "./focusReturn";

/** What of the shell's own the keyboard comes back from. The address field and the sidebar over the page see to it themselves. */
const OURS: ReadonlySet<string> = new Set(["menu", "menu-backdrop", "dialog", "dialog-backdrop", "sheet", "palette"]);
/** Small boxes that stay up beside the page, which goes on being used under them. */
const BESIDE: ReadonlySet<string> = new Set(["toast", "seam", "tide", "desk-tab", "kept-widget", "site-card", "first-hint"]);
/** How long the page may take to be on screen again. */
const WAIT_MS = 1000;

/** Presses this window's shell saw or was told of: a dialog that opens with none since a menu closed belongs to that menu. */
let presses = 0;
/** The last one: a key on one of the shell's controls, the pointer, a key in the page, or a key in an app's frame. */
let by: "key" | "pointer" | "page" | "frame" = "pointer";
let button: HTMLElement | null = null;

/** A key pressed in a native page came to the shell. */
export function pageKeyed(): void { presses++; by = "page"; button = null; markActed(); }

/** A native page has the keyboard and something of Mini's opens over it: this window's shell takes it, and the view in front in it. */
export function leavePage(): void {
  const win = windowMode.kind === "main" ? "main" : desktopWindowId();
  if (win) postDesktop({ type: "runtime.focus", windowId: win });
  focusFrontView();
}

/** One of the band's buttons was pressed: whether by a key, so what it opens gives the keyboard back to that button. */
export function bandPressed(el: Element | null | undefined): boolean {
  button = by === "key" && el instanceof HTMLElement ? el : null;
  return !!button;
}

const editable = (el: Element | null): boolean => !!el?.matches("input, textarea, select, [contenteditable='true'], [contenteditable='']");

/** Nothing takes the page's place now, and it is on screen (with a box beside it the desktop goes on holding, so that says nothing). */
const pageShows = (): boolean => {
  const over = occlusionReasons.peek();
  return over.every((r) => BESIDE.has(r)) && (over.length > 0 || !desktopHeld.peek());
};

/** The page of `view`, in front, may have the keyboard now: nothing is over it and no field of the shell's is being typed in. */
export const pageTakesKeys = (view: string): boolean => focused.peek()?.id === view && pageShows() && !editable(document.activeElement);

/** Run `then` once nothing is over the page and it is back on screen, unless the person pressed something meanwhile. */
function settled(then: () => void, at = presses, until = Date.now() + WAIT_MS): void {
  if (presses !== at) return;
  if (pageShows()) then();
  else if (Date.now() < until) setTimeout(() => settled(then, at, until), 30);
}

/** A page that just came up may take this long to be on screen: until then it cannot have the keyboard. */
const SHOWN_MS = 300;

/** The Browser view `view` asks: the page it shows gets the keyboard, or the band's button that opened what closed. */
export function pageBack(view: string, op: "focus" | "button" | "shown" | "leave"): void {
  if (op === "leave") { if (focused.peek()?.id === view && !editable(document.activeElement)) { pageKeyed(); leavePage(); } return; }
  const free = () => {
    const a = document.activeElement;
    if (focused.peek()?.id !== view || editable(a)) return false;
    return op !== "shown" || !a || a === document.body || a.matches(`iframe[data-item="${CSS.escape(view)}"]`);
  };
  settled(() => {
    if (!free()) return;
    if (op === "button") { returnFocus(button); return; }
    const give = () => postDesktop({ type: "window", op: "pageKeyboard", instance: view });
    give();
    const at = presses;
    setTimeout(() => { if (presses === at && pageShows() && free()) give(); }, SHOWN_MS);
  });
}

/** Watch what the shell itself puts over the page. Returns the function that stops. */
export function installPageBack(): () => void {
  let open: { by: typeof by; view: string | undefined } | null = null;
  let last: { by: typeof by; presses: number } | null = null;
  let turn = 0;
  const onKey = () => { presses++; by = "key"; };
  const onPointer = () => { presses++; by = "pointer"; };
  // The keyboard is in an app's frame or in a page now: a press here is no longer the last one.
  const onBlur = () => { if (by === "key") by = "frame"; };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("blur", onBlur);
  const offPress = onNativePagePress(pageKeyed);
  const stop = effect(() => {
    const ours = occlusionReasons.value.some((r) => OURS.has(r));
    if (ours && !open) { turn++; open = { by: last?.presses === presses ? last.by : by, view: focused.peek()?.id }; }
    if (ours || !open) return;
    const { by: from, view } = open;
    open = null;
    const closed = { by: from, presses }, at = turn;
    last = closed;
    // After the press that closed it: that one may reach the menu before it is counted here.
    setTimeout(() => {
      closed.presses = presses;
      if (at !== turn || from === "key" || !view) return;
      // The Browser knows whether one of its own fields has the keyboard, so it is asked, and answers with `toolbar.page`.
      settled(() => { if (focused.peek()?.id === view && toolbarStates.peek()[view]) void toolbarCall(view, "toolbar.item", { id: "focusPage", ...(from === "frame" ? { soft: true } : {}) }); });
    });
  });
  return () => { stop(); offPress(); document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true); window.removeEventListener("blur", onBlur); };
}
