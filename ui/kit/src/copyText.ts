// Plain text to the clipboard, for every app. An app's frame may not be allowed the Clipboard API; copying a selection still works there.

/** Copies `text`. False when this window can do neither way, or once `current` says the copy is no longer wanted. */
export async function copyText(text: string, current: () => boolean = () => true): Promise<boolean> {
  if (!current()) return false;
  try { await navigator.clipboard.writeText(text); return current(); } catch { /* not allowed in this frame: the older way below */ }
  if (!current()) return false;
  const before = document.activeElement, area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  // Inside the dialog when there is one: its focus stays in it.
  (before?.closest('[role="dialog"]') ?? document.body).append(area);
  try { area.focus({ preventScroll: true }); area.select(); return document.execCommand("copy"); }
  catch { return false; }
  finally { area.remove(); if (before instanceof HTMLElement) before.focus({ preventScroll: true }); }
}
