// Opens the computer's own print window for one document, where it can be saved as a PDF. The same way as Notes and Invoices: the rest
// of this frame is out of the way while it prints, and the document stands alone in a shadow root, so no style reaches the other.
import { type Look, PAPER, SHEET, styleSheet } from "../../core/takeout/styles";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = (): boolean => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

const AROUND = (look: Look): string => [
  "@media screen{.chat-print{display:none}}",
  `@media print{html,body{background:${look.page[1]}!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}`,
  "body>:not(.chat-print){display:none!important}}",
].join("");

/** `name` is what the print window offers for a PDF. `unavailable`: no print window opened. The document stays until the print window has read it. */
export async function printDocument(name: string, html: string, look: Look): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "chat-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${styleSheet(look)}${PAPER(look)}</style>${html}`;
  sheet.textContent = SHEET(look) + AROUND(look);
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the document has to wait for it.
  const away = (): void => { begun = true; wake(); };
  const here = (): void => { if (begun) setTimeout(() => { if (!printing) done(); }, CANCELLED_MS); };
  const done = (): void => {
    if (clean !== done) return;
    clean = null;
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", done);
    window.removeEventListener("blur", away);
    window.removeEventListener("focus", here);
    page.remove();
    sheet.remove();
    document.title = was;
    wake();
  };
  clean = done;
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", done);
  document.head.append(sheet);
  document.body.append(page);
  document.title = name;
  if (isLinux()) { window.addEventListener("blur", away); window.addEventListener("focus", here); }
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
