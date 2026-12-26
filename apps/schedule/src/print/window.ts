// Opens the computer's own print window for the pages of a schedule: everything else in this frame is out of the way while it prints,
// and the pages stand alone in a shadow root, so neither the app's styles nor the paper's reach each other. The same way as Notes.
import { svgOf, type Sheet } from "./ops";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = (): boolean => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** The page itself. The margins are in the drawing, so the browser adds none, nor its own line with the address. */
export const pageCss = (sheet: Sheet): string => [
  "@media screen{.schedule-print{display:none}}",
  `@page{size:${Math.round(sheet.w * 100) / 100}pt ${Math.round(sheet.h * 100) / 100}pt;margin:0}`,
  "@media print{html,body{background:#fff!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.schedule-print){display:none!important}}",
].join("");

// A hair less than the page: an engine that rounds up would otherwise put an empty page after each one.
const PAPER_CSS = ":host{all:initial;display:block;print-color-adjust:exact;-webkit-print-color-adjust:exact}svg{display:block;width:100%;height:auto;max-height:99.8vh;margin:0 auto}.page{break-inside:avoid}.page+.page{break-before:page}";

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `name` is what the print window offers for a PDF. `unavailable`: no print window opened. The pages stay until it has read them. */
export async function printSheets(name: string, sheets: readonly Sheet[]): Promise<"printed" | "unavailable"> {
  clearPrint();
  const [first] = sheets;
  if (!first) return "unavailable";
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "schedule-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}</style>${sheets.map((s) => `<div class="page">${svgOf(s, name)}</div>`).join("")}`;
  sheet.textContent = pageCss(first);
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the pages have to wait for it.
  const away = (): void => { begun = true; wake(); };
  const here = (): void => { if (begun) setTimeout(() => { if (!printing) done(); }, CANCELLED_MS); };
  const done = (): void => {
    if (clean !== done) return;
    clean = null;
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", done);
    window.removeEventListener("blur", away);
    window.removeEventListener("focus", here);
    page.remove(); sheet.remove();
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
