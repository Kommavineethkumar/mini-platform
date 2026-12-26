/** Put `text` on the clipboard as it is; false when the browser allows neither way. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed in this frame: the older way may be */ }
  let put = false;
  const onCopy = (e: ClipboardEvent) => { e.clipboardData?.setData("text/plain", text); e.preventDefault(); e.stopImmediatePropagation(); put = !!e.clipboardData; };
  document.addEventListener("copy", onCopy, true);
  try { return document.execCommand("copy") && put; } catch { return false; } finally { document.removeEventListener("copy", onCopy, true); }
}
