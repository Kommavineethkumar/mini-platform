// Copy rich text with a plain version beside it, so words land formatted in a document and as Markdown in a plain field. The
// copy event goes first: it works in the app's frame, where the Clipboard API's own write may not be allowed. When neither takes
// the rich text, the plain text alone is copied as before (clipboard.ts).
import { copyText } from "./clipboard";

function byCopyEvent(text: string, html: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const previous = document.activeElement as HTMLElement | null;
  const sel = document.getSelection();
  const ranges = sel ? Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i).cloneRange()) : [];
  let set = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData("text/html", html);
    e.preventDefault();
    set = true;
  };
  // Some engines copy only when something is selected; a hidden field gives them that.
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-999px";
  document.addEventListener("copy", onCopy, true);
  try {
    document.body.appendChild(ta); ta.select();
    return document.execCommand("copy") && set;
  } catch { return false; }
  finally {
    document.removeEventListener("copy", onCopy, true);
    ta.remove();
    previous?.focus?.({ preventScroll: true });
    // The words the person selected stay selected.
    if (sel && ranges.length) { sel.removeAllRanges(); for (const r of ranges) sel.addRange(r); }
  }
}

export async function copyRich(rich: { text: string; html: string }, current: () => boolean = () => true): Promise<boolean> {
  if (!current()) return false;
  if (byCopyEvent(rich.text, rich.html)) return true;
  try {
    const Item = globalThis.ClipboardItem;
    if (typeof Item === "function" && typeof navigator.clipboard?.write === "function") {
      await navigator.clipboard.write([new Item({
        "text/plain": new Blob([rich.text], { type: "text/plain" }), "text/html": new Blob([rich.html], { type: "text/html" }),
      })]);
      return current();
    }
  } catch { /* the plain text may still be allowed */ }
  return copyText(rich.text, current);
}
