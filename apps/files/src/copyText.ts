/** Copy text; the sandbox may refuse the async clipboard, so fall back to the old way and report whether it worked. */
export async function copyText(text: string, current: () => boolean = () => true): Promise<boolean> {
  if (!current()) return false;
  try { await navigator.clipboard.writeText(text); return current(); } catch { /* try the old way */ }
  if (!current()) return false;
  const ta = document.createElement("textarea");
  try {
    ta.value = text; ta.setAttribute("readonly", ""); ta.className = "copy-buffer";
    document.body.append(ta); ta.select();
    return document.execCommand("copy");
  } catch { return false; }
  finally { ta.remove(); }
}
