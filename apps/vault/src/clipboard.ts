/** How long a copied secret stays on the clipboard. Matches the Vault page in Mini Settings. */
export const CLIPBOARD_CLEAR_MS = 60_000;

let clearTimer: ReturnType<typeof setTimeout> | null = null;

/** Write text. The clipboard API can be refused inside the app's sandbox; fall back to the old way, and say whether it worked. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* try the old way */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Copy a secret and clear it after a minute. A second copy restarts the wait. */
export async function copyText(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (ok) {
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => { clearTimer = null; void writeClipboard(""); }, CLIPBOARD_CLEAR_MS);
  }
  return ok;
}

/** Clear now if a copy is still waiting to be cleared. Called when the view is hidden. */
export function clearCopied(): void {
  if (!clearTimer) return;
  clearTimeout(clearTimer);
  clearTimer = null;
  void writeClipboard("");
}
