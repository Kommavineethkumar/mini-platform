import { sha256Hex } from "./reuse";

/** How long a copied secret stays on the clipboard. Matches the Vault page in Mini Settings. */
export const CLIPBOARD_CLEAR_MS = 60_000;

let clearTimer: ReturnType<typeof setTimeout> | null = null;
/** What was copied last, as a fingerprint: enough to know it again, nothing to read. */
let copied = "";
const printOf = (text: string) => sha256Hex(new TextEncoder().encode(text));

/** What the clipboard holds now, only where Mini may already read it: asking is not worth a permission question. */
let mayRead = false;
async function askRead(): Promise<void> {
  try { mayRead = (await navigator.permissions.query({ name: "clipboard-read" as PermissionName })).state === "granted"; } catch { mayRead = false; }
}

/** Write text. The clipboard API can be refused inside the app's sandbox; fall back to the old way, and say whether it worked. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* try the old way */
  }
  const area = document.createElement("textarea");
  try {
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

// A window that is not in front may not write to the clipboard, and that is where the person is once they pasted what they copied.
// So a clearing that was refused is tried again when they are back.
const RETRY_ON = ["focus", "pointerup", "keydown"] as const;
let retrying = false;
function retry(on: boolean): void {
  if (retrying === on) return;
  retrying = on;
  for (const name of RETRY_ON) if (on) window.addEventListener(name, empty, true); else window.removeEventListener(name, empty, true);
}

/** Empty the clipboard, unless it is known to hold something copied since. */
async function clearNow(print: string): Promise<void> {
  if (mayRead) {
    let now: string | undefined;
    try { now = await navigator.clipboard.readText(); } catch { /* not every window can read it: then it is emptied unread */ }
    if (copied !== print || clearTimer) return;
    if (now !== undefined && printOf(now) !== print) { retry(false); return; }
  }
  const ok = await writeClipboard("");
  // Copied again meanwhile: that copy has its own minute.
  if (copied === print && !clearTimer) retry(!ok);
}
function empty(): void { void clearNow(copied); }

/** Copy a secret and clear it after a minute. A second copy restarts the wait. */
export async function copyText(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  if (ok) {
    if (clearTimer) clearTimeout(clearTimer);
    retry(false);
    copied = printOf(text);
    clearTimer = setTimeout(() => { clearTimer = null; empty(); }, CLIPBOARD_CLEAR_MS);
    void askRead();
  }
  return ok;
}

/** Clear now if a copy is still waiting to be cleared. Called when the view is hidden. `leaving`: the page goes away, so there is no time to look first. */
export function clearCopied(leaving = false): void {
  if (!clearTimer) return;
  clearTimeout(clearTimer);
  clearTimer = null;
  if (leaving) mayRead = false;
  empty();
}
