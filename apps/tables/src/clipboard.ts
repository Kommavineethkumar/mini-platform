// Puts a table on the clipboard twice over: as cells for a spreadsheet, and as a table for a letter. A frame may not use the
// newer way everywhere, so the plain copy event is the second try.
export async function copyTable({ text, html }: { text: string; html: string }): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
    return true;
  } catch { /* the older way */ }
  let set = false;
  const on = (e: ClipboardEvent) => { if (!e.clipboardData) return; e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData("text/plain", text); e.clipboardData.setData("text/html", html); set = true; };
  window.addEventListener("copy", on, true);
  try { document.execCommand?.("copy"); } catch { /* not allowed */ } finally { window.removeEventListener("copy", on, true); }
  return set;
}
