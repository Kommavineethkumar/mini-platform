// Opens the computer's own print window for a report: everything else in this frame is out of the way while it prints, and the report
// stands alone in a shadow root, so neither the app's styles nor the paper's reach each other. The same way as Notes and Invoices.
import { PAGE_CSS, REPORT_CSS } from "./reportPaper";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = (): boolean => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `name` is what the print window offers for a PDF. `unavailable`: no print window opened. The report stays until the print window has read it. */
export async function printReport(name: string, html: string): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "report-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${REPORT_CSS}</style>${html}`;
  sheet.textContent = PAGE_CSS;
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the report has to wait for it.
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
  // A picture not drawn yet would leave a gap on the paper.
  await Promise.all([...(page.shadowRoot?.querySelectorAll("img") ?? [])].map((img) => img.decode?.().catch(() => { /* the card's words stand under it */ })));
  if (clean !== done) return "printed";
  if (isLinux()) { window.addEventListener("blur", away); window.addEventListener("focus", here); }
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
