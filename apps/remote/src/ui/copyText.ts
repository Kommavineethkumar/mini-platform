// Copy on a phone. A phone paired on the same network opens Remote over plain http, where the browser offers no clipboard, so
// the older way (select a field, copy) is the fallback. False when neither worked: the caller says how to copy by hand.
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  const clip = (doc.defaultView?.navigator as Navigator | undefined)?.clipboard;
  if (clip?.writeText) {
    try { await clip.writeText(text); return true; } catch { /* not allowed here: the older way */ }
  }
  const back = doc.activeElement as HTMLElement | null;
  const box = doc.createElement("textarea");
  box.value = text;
  box.readOnly = true;
  box.setAttribute("aria-hidden", "true");
  box.className = "tp-copybox";
  doc.body.append(box);
  try {
    box.select();
    box.setSelectionRange(0, text.length);
    return doc.execCommand?.("copy") === true;
  } catch { return false; } finally {
    box.remove();
    back?.focus?.({ preventScroll: true });
  }
}
