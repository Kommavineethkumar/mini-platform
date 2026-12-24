// Opens the computer's own print window for one note: everything else in this frame is out of the way while it prints, and the
// note stands alone in a shadow root, so neither the app's styles nor the paper's reach each other.
import { PAGE_CSS, PAPER_CSS, type Paper } from "./paper";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
let clean: (() => void) | null = null;

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `unavailable`: this window cannot print (no print window opened). The pages stay in place until the print window has read them. */
export async function printPaper(paper: Paper): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "note-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}</style>${paper.html}`;
  sheet.textContent = PAGE_CSS;
  let begun = false, wake = () => {};
  const before = () => { begun = true; wake(); };
  const done = () => {
    if (clean !== done) return;
    clean = null;
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", done);
    page.remove(); sheet.remove();
    document.title = was;
    wake();
  };
  clean = done;
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", done);
  document.head.append(sheet);
  document.body.append(page);
  document.title = paper.name;
  // A picture not drawn yet would leave a gap on the paper.
  await Promise.all([...(page.shadowRoot?.querySelectorAll("img") ?? [])].map((img) => img.decode?.().catch(() => { /* its words stand in */ })));
  if (clean !== done) return "printed";
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
