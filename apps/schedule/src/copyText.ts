// Plain text to the clipboard. A frame that may not use the Clipboard API can still copy a selection.
export async function copyText(text: string, current: () => boolean): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed in this frame: the older way below */ }
  if (!current()) return false;
  const before = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.className = "sr-only";
  // Inside the dialog when there is one: its focus stays in it.
  (before?.closest('[role="dialog"]') ?? document.body).append(area);
  try { area.select(); return document.execCommand("copy"); }
  catch { return false; }
  finally { area.remove(); if (before instanceof HTMLElement) before.focus({ preventScroll: true }); }
}
