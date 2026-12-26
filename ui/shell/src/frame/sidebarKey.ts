// One key into the sidebar and back out (Ctrl+Shift+`; Settings › Shortcuts can move it), so its rows can be used without the mouse:
// it puts focus on the row in front, where the arrow keys take over (sidebar/rows.tsx `onListKey`), and pressed again there it goes
// back to where the person was working, or into what they opened meanwhile. A sidebar that is hidden, or only a rail of icons, comes
// up over the page for as long as it is needed; in a window of its own, whose sidebar starts closed, it opens beside the page for as long.
// It is beside Ctrl+` (the last app): no app, terminal or common web page uses either.
import { effect } from "@preact/signals";
import { announce } from "../state/announce";
import { postDesktop } from "../state/popWindows";
import { keyFor } from "../state/shortcuts";
import { SIDEBAR_GO } from "../state/shortcutsModel";
import { runtimeSidebarOpen } from "../state/sidebar";
import { focused, isRuntimeWindow, paletteOpen, sidebarSheet } from "../state/store";
import { focusFront } from "./focusKeeper";
import { focusOrigin, returnFocus } from "./focusReturn";
import { tookFromPage } from "./runKeys";
import { focusStop, stopsOf } from "./sidebar/listStops";

/** Where the person was: the control that had focus, and the view that was in front. */
let origin: { el: HTMLElement | null; view: string | undefined; /** A native web page had the keyboard. */ page: boolean } | null = null;
/** What puts a sidebar up that is not on screen: over the page in the main window, beside it in a window of its own. */
const up = isRuntimeWindow ? runtimeSidebarOpen : sidebarSheet;
/** The sidebar is up because this key asked for it. */
let raised = false;
let waiting = 0;

const onScreen = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest('[inert],[hidden],[aria-hidden="true"]');
/** The sidebar with its rows on screen (the one over the page first), or a theme's own; null when there is none or only the rail of icons. */
function sidebar(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>('.sidebar, [data-mini-region="shell.sidebar"]')].filter((el) => !el.matches(".rail") && onScreen(el));
  return all.find((el) => el.matches(".sheet")) ?? all[0] ?? null;
}
const inSidebar = (el: Element | null): boolean => !!el?.closest('.sidebar, [data-mini-region="shell.sidebar"]');
const covered = (): boolean => [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.matches(".sidebar"));

/** A sidebar that just came up draws its rows a moment after itself: how long to wait for the selected one. */
const ROWS_WAIT_MS = 200;
const selected = (side: HTMLElement): boolean => stopsOf(side).some((el) => el.getAttribute("aria-current") === "true");

/** The row to start on: the selected one, the app in front, the first row (not Day's time line), or the first control of a sidebar without rows. */
function startOf(side: HTMLElement): HTMLElement | null {
  const rows = stopsOf(side).filter(onScreen);
  return rows.find((el) => el.getAttribute("aria-current") === "true") ?? rows.find((el) => el.closest("[data-front]")) ?? rows.find((el) => !el.matches(".th-now, .sb-sechead")) ?? rows[0]
    ?? [...side.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex]")].find((el) => el.tabIndex >= 0 && onScreen(el)) ?? null;
}

const frame = (f: () => void) => { requestAnimationFrame(f); };

function enter(turn: number, until: number, rowsBy = 0): void {
  if (turn !== waiting) return;
  // The command bar that ran this gives focus back as it closes: wait for it, and for a sidebar on its way in.
  const side = covered() ? null : sidebar();
  const wait = side ? rowsBy || Date.now() + ROWS_WAIT_MS : 0;
  if (side && raised && !selected(side) && Date.now() < wait) { frame(() => enter(turn, until, wait)); return; }
  const to = side && startOf(side);
  if (to) {
    focusStop(to, { preventScroll: true });
    to.scrollIntoView?.({ block: "nearest" });
    return;
  }
  if (Date.now() < until) { frame(() => enter(turn, until, wait)); return; }
  if (raised) { raised = false; up.value = false; }
  announce("There is no sidebar to go to here.");
}

function back(): void {
  waiting++;
  const from = origin;
  origin = null;
  const view = focused.peek()?.id;
  const same = !!from && from.view === view;
  if (!same || !returnFocus(from.el)) focusFront();
  // A native page is not in this document: the desktop hands the keyboard to the one this view shows, when it shows one.
  if (view && (!same || from.page)) postDesktop({ type: "window", op: "pageKeyboard", instance: view });
}

/** Into the sidebar, or back out of it when focus is there already. */
export function goToSidebar(): void {
  const had = document.activeElement;
  const page = tookFromPage();
  if (!page && inSidebar(had) && !had?.closest(".rail")) {
    // Closing the one over the page gives focus back from the effect below.
    if (raised && up.peek()) up.value = false; else back();
    return;
  }
  const el = focusOrigin();
  origin = { el: el && !el.closest('[aria-modal="true"], .mini-menu, .rail') ? el : null, view: focused.peek()?.id, page };
  paletteOpen.value = false;
  if (!sidebar() && !up.peek()) { raised = true; up.value = true; }
  enter(++waiting, Date.now() + 1000);
}

// However the sidebar this key raised is put away (the key, Escape, a press on the page), focus goes back the same way.
effect(() => {
  if (up.value || !raised) return;
  raised = false;
  frame(back);
});

// Escape in a sidebar this key opened in a window of its own puts it away, as it does the one over the page (Sidebar.tsx).
if (isRuntimeWindow) window.addEventListener("keydown", (e) => {
  if (!raised || e.key !== "Escape" || e.isComposing || e.defaultPrevented || !inSidebar(document.activeElement) || covered()) return;
  e.preventDefault(); e.stopPropagation();
  up.value = false;
});

export const SIDEBAR_KEY_COMMANDS: Record<string, () => void> = { [SIDEBAR_GO]: goToSidebar };
export const SIDEBAR_KEY_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: SIDEBAR_GO, title: "Go to the sidebar", sub: "Then the arrow keys and Enter; the same key goes back", keywords: ["sidebar", "side bar", "side", "bar", "focus", "keyboard", "tabs", "list", "rows"], icon: "sidebar", available: () => true, get shortcut() { return keyFor(SIDEBAR_GO) ?? undefined; } },
];
