// Opens the computer's own print window for one note: everything else in this frame is out of the way while it prints, and the
// note stands alone in a shadow root, so neither the app's styles nor the paper's reach each other.
import { PAGE_CSS, PAPER_CSS, type Paper } from "./paper";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = () => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `unavailable`: this window cannot print (no print window opened). The pages stay in place until the print window has read them. */
export async function printPaper(paper: Paper): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "note-print";
  page.setAttribute("aria-hidden", "true");
  let away: (() => void) | undefined;
  if (!paper.draw) page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}</style>${paper.html}`;
  sheet.textContent = paper.page ?? PAGE_CSS;
  let begun = false, printing = false, wake = () => {};
  const before = () => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the paper has to wait for it.
  const over = () => { begun = true; wake(); };
  const here = () => { if (begun) setTimeout(() => { if (!printing) done(); }, CANCELLED_MS); };
  const done = () => {
    if (clean !== done) return;
    clean = null;
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", done);
    window.removeEventListener("blur", over);
    window.removeEventListener("focus", here);
    away?.(); page.remove(); sheet.remove();
    document.title = was;
    wake();
  };
  clean = done;
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", done);
  document.head.append(sheet);
  document.body.append(page);
  document.title = paper.name;
  away = paper.draw?.(page);
  // A picture not drawn yet would leave a gap on the paper.
  await Promise.all([...(page.shadowRoot ?? page).querySelectorAll("img")].map((img) => img.decode?.().catch(() => { /* its words stand in */ })));
  if (clean !== done) return "printed";
  if (isLinux()) { window.addEventListener("blur", over); window.addEventListener("focus", here); }
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
