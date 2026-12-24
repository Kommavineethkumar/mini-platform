// Copying from the Vault: the value goes to the clipboard, and the clipboard is emptied a minute later. One clock for the page,
// started again by each copy, so a user name copied first never takes the password copied after it.

/** How long a value copied from the Vault stays on the clipboard. */
export const COPY_CLEARS_MS = 60_000;

let clearing: ReturnType<typeof setTimeout> | undefined;

/** What the clipboard holds now, only where Mini may already read it: asking is not worth a permission question. */
async function readable(): Promise<string | undefined> {
  try {
    const p = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
    return p.state === "granted" ? await navigator.clipboard.readText() : undefined;
  } catch { return undefined; }
}

/** Empty the clipboard, unless it is known to hold something copied since. */
async function clearCopied(value: string): Promise<void> {
  const now = await readable();
  if (now !== undefined && now !== value) return;
  try { await navigator.clipboard.writeText(""); } catch { /* the window is not in front, or the system said no */ }
}

/** Copy `value` and empty the clipboard after `COPY_CLEARS_MS`. False when the system did not allow the copy. */
export async function copyFromVault(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); } catch { return false; }
  clearTimeout(clearing);
  clearing = setTimeout(() => { clearing = undefined; void clearCopied(value); }, COPY_CLEARS_MS);
  return true;
}
