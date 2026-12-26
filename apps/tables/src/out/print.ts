// Opens the computer's own print window for the pages of paper.ts: everything else in this frame is out of the way while it prints,
// and the pages stand alone in a shadow root, so neither the app's styles nor the paper's reach each other. The same way as Invoices.
import { Work } from "@mini/tables/file";
import { BASE, FONT, type Measure, pageCss, type Paper, PAPER_CSS, type PaperHow, PRINT_CSS } from "./paper";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = (): boolean => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** Measures words in the type of the pages. Digits are all as wide as a nought there, so that figures stand under each other. */
export function measuring(): Measure {
  const ctx = document.createElement("canvas").getContext?.("2d") ?? null;
  if (!ctx) return (t, bold) => t.length * BASE * (bold ? 0.6 : 0.56);
  if ("fontKerning" in ctx) ctx.fontKerning = "none";
  let is: boolean | null = null;
  return (t, bold) => { if (is !== bold) { ctx.font = `${bold ? 700 : 400} ${BASE}px ${FONT}`; is = bold; } return ctx.measureText(t.replace(/[1-9]/g, "0")).width; };
}

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `name` is what the print window offers for a PDF. The pages stay until the print window has read them. */
export async function printPages(name: string, paper: Paper, how: PaperHow, signal?: AbortSignal): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title, work = new Work(signal), root = page.attachShadow({ mode: "open" });
  page.className = "tables-print";
  page.setAttribute("aria-hidden", "true");
  root.innerHTML = `<style>${PAPER_CSS}${PRINT_CSS}</style>`;
  // Ten pages at a time, so that the window goes on answering.
  for (let i = 0; i < paper.pages.length; i += 10) {
    const some = document.createElement("template");
    some.innerHTML = paper.pages.slice(i, i + 10).map((_, k) => paper.html(i + k)).join("");
    root.append(some.content);
    if (work.due()) await work.rest(i / paper.pages.length);
  }
  sheet.textContent = pageCss(how);
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the paper has to wait for it.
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
