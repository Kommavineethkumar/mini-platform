/** Clipboard access shared by page editing and Browser chrome, without a page lifecycle dependency. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* sandbox fallback */ }
  const previous = document.activeElement as HTMLElement | null;
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-999px";
  try {
    document.body.appendChild(ta); ta.select();
    return document.execCommand("copy");
  } catch { return false; }
  finally { ta.remove(); previous?.focus({ preventScroll: true }); }
}
