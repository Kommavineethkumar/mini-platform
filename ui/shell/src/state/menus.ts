// When the shell ends its menus on its own: everything the kit's popup manager cannot know (it sees the DOM and the window;
// this file knows the shell). Menus and popovers are kit `Popover`s (ui/kit/src/popup.ts), which already end on Escape, a
// press outside, focus leaving, the window blurring, a resize and `hashchange`/`popstate`. Here:
//
//  - navigation inside the shell: another view got focus, a view closed (views opening and taking focus is apps starting: the menu stays), the palette or the launcher opened, the
//    workspace switched, the sidebar sheet opened, Mini locked;
//  - the command palette and a pop-up are never open together (D-30): the palette opening ends the pop-ups (above), and a
//    pop-up opening (the layout menu, the account menu, a frame's menu, the inbox, Quick Style) closes the palette;
//  - the desktop's report that a native page was clicked (`window.__MINI_SHELL__.nativeClick()`): a click on a native
//    page is not a DOM event in the shell, and the window may not blur when the page already had the keyboard.
import { closeAllPopups, popups } from "@mini/kit";
import { activeWorkspaceId, focusedId, layout, paletteOpen, sidebarSheet } from "./store";
import { launcherOpen } from "./launcher";
import { protection, showsLock } from "./lock";
import { bindShellHooks, appsStarting, paletteClosedOnly, watchNavigation, type CloseAll } from "./menusCore";

/** One string that changes whenever the person has gone somewhere else. */
export function navigationKey(): string {
  const ids = layout.value.items.map((i) => i.id).join(",");
  return [focusedId.value ?? "", ids, paletteOpen.value ? "palette" : "", launcherOpen.value ? "launcher" : "", activeWorkspaceId.value, sidebarSheet.value ? "sheet" : "", showsLock(protection.value) ? "locked" : ""].join("|");
}

let installed = false;

/**
 * Wire menus to the shell. Idempotent; call once at startup. Adds `nativeClick()`, `windowBlur()` and `windowFocus()` to
 * `window.__MINI_SHELL__` for the desktop (docs/CONTRACT.md § 5, "Pop-ups over native pages").
 */
export function installMenus(close: CloseAll = closeAllPopups): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  watchNavigation(navigationKey, close, (a, b) => appsStarting(a, b) || paletteClosedOnly(a, b));
  closePaletteOnPopup();
  const w = window as unknown as Parameters<typeof bindShellHooks>[0];
  bindShellHooks(w, close);
  // main.tsx replaces `__MINI_SHELL__` after the imports ran (as occlusion.ts does): add ours again once it did.
  queueMicrotask(() => bindShellHooks(w, close));
  setTimeout(() => bindShellHooks(w, close), 0);
}

/** A pop-up opening closes the command palette, so the two never overlap (D-30). The palette opens none of its own. */
export function closePaletteOnPopup(m = popups()): () => void {
  if (!m) return () => {};
  // After the pop-up's own registration has finished: closing the palette is navigation, which reaches the pop-up that is
  // still opening (Quick Style re-registers on navigation and would lose its handle mid-open).
  return m.onOpen(() => { if (paletteOpen.peek()) queueMicrotask(() => { paletteOpen.value = false; }); });
}
