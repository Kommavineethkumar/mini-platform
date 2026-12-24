// One key into the sidebar and back out (Ctrl+Shift+`; Settings › Shortcuts can move it), so its rows can be used without the mouse:
// it puts focus on the row in front, where the arrow keys take over (sidebar/rows.tsx `onListKey`), and pressed again there it goes
// back to where the person was working, or into what they opened meanwhile. A sidebar that is hidden, or only a rail of icons, comes
// up over the page for as long as it is needed. It is beside Ctrl+` (the last app): no app, terminal or common web page uses either.
import { effect } from "@preact/signals";
import { announce } from "../state/announce";
import { SIDEBAR_GO } from "../state/shortcutsModel";
import { focused, paletteOpen, sidebarSheet } from "../state/store";
import { focusFront } from "./focusKeeper";
import { focusOrigin, returnFocus } from "./focusReturn";
import { stopsOf } from "./sidebar/listStops";

/** Where the person was: the control that had focus, and the view that was in front. */
let origin: { el: HTMLElement | null; view: string | undefined } | null = null;
/** The sidebar is up over the page because this key asked for it. */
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

/** The row to start on: the selected one, the app in front, the first row (not Day's time line), or the first control of a sidebar without rows. */
function startOf(side: HTMLElement): HTMLElement | null {
  const rows = stopsOf(side).filter(onScreen);
  return rows.find((el) => el.getAttribute("aria-current") === "true") ?? rows.find((el) => el.closest("[data-front]")) ?? rows.find((el) => !el.matches(".th-now, .sb-sechead")) ?? rows[0]
    ?? [...side.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex]")].find((el) => el.tabIndex >= 0 && onScreen(el)) ?? null;
}

const frame = (f: () => void) => { requestAnimationFrame(f); };

function enter(turn: number, until: number): void {
  if (turn !== waiting) return;
  // The command bar that ran this gives focus back as it closes: wait for it, and for a sidebar on its way in.
  const side = covered() ? null : sidebar();
  const to = side && startOf(side);
  if (to) {
    // The press may have come from an app, whose keyboard use this document has not seen: ask for the focus ring.
    to.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    to.scrollIntoView?.({ block: "nearest" });
    return;
  }
  if (Date.now() < until) { frame(() => enter(turn, until)); return; }
  if (raised) { raised = false; sidebarSheet.value = false; }
  announce("There is no sidebar to go to here.");
}

function back(): void {
  waiting++;
  const from = origin;
  origin = null;
  if (from && from.view === focused.peek()?.id && returnFocus(from.el)) return;
  focusFront();
}

/** Into the sidebar, or back out of it when focus is there already. */
export function goToSidebar(): void {
  const had = document.activeElement;
  if (inSidebar(had) && !had?.closest(".rail")) {
    // Closing the one over the page gives focus back from the effect below.
    if (raised && sidebarSheet.peek()) sidebarSheet.value = false; else back();
    return;
  }
  const el = focusOrigin();
  origin = { el: el && !el.closest('[aria-modal="true"], .mini-menu, .rail') ? el : null, view: focused.peek()?.id };
  paletteOpen.value = false;
  if (!sidebar() && !sidebarSheet.peek()) { raised = true; sidebarSheet.value = true; }
  enter(++waiting, Date.now() + 1000);
}

// However the sidebar this key raised is put away (the key, Escape, a press on the page), focus goes back the same way.
effect(() => {
  if (sidebarSheet.value || !raised) return;
  raised = false;
  frame(back);
});

export const SIDEBAR_KEY_COMMANDS: Record<string, () => void> = { [SIDEBAR_GO]: goToSidebar };
export const SIDEBAR_KEY_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: SIDEBAR_GO, title: "Go to the sidebar", sub: "Then the arrow keys and Enter; the same key goes back", keywords: ["sidebar", "side bar", "focus", "keyboard", "tabs", "list", "rows"], icon: "sidebar", available: () => true },
];
