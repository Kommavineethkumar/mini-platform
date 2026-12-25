// Opens the computer's own print window for one invoice: everything else in this frame is out of the way while it prints, and
// the paper stands alone in a shadow root, so neither the app's styles nor the paper's reach each other. The same way as Notes.
import { breakRows, PAGE_CSS, PAGE_HIGH, PAPER_CSS, SHEET_CSS } from "./paper";

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
const isLinux = (): boolean => navigator.userAgent.includes("X11");
let clean: (() => void) | null = null;

/** How many lines stand on each page of paper: laid out once out of sight, as wide as on paper, and measured. */
export function pagesFor(html: string): number[] {
  const box = document.createElement("div");
  box.className = "measure";
  box.setAttribute("aria-hidden", "true");
  const root = box.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${PAPER_CSS}${SHEET_CSS}</style>${html}<p class="again"><span>1</span></p><table class="lines"></table><i class="page" style="display:block;height:${PAGE_HIGH}mm"></i>`;
  document.body.append(box);
  try {
    const at = (q: string): DOMRect => root.querySelector(q)?.getBoundingClientRect() ?? new DOMRect(), all = at("article"), head = at("thead"), rows = [...root.querySelectorAll(".lines > tbody > tr")].map((r) => r.getBoundingClientRect().height);
    const table = at(".lines"), after = root.querySelectorAll(".again + .lines")[0]?.getBoundingClientRect().top ?? 0;
    return breakRows({ page: at(".page").height, top: table.top - all.top, head: head.height, again: at("header").top - all.top + after - at(".again").top, rows, end: all.bottom - table.bottom });
  } finally { box.remove(); }
}

/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `name` is what the print window offers for a PDF. `unavailable`: no print window opened. The paper stays until the print window has read it. */
export async function printPaper(name: string, html: string): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "invoice-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}${SHEET_CSS}</style>${html}`;
  sheet.textContent = PAGE_CSS;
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
  // A logo not drawn yet would leave a gap on the paper.
  await Promise.all([...(page.shadowRoot?.querySelectorAll("img") ?? [])].map((img) => img.decode?.().catch(() => { /* the name stands beside it */ })));
  if (clean !== done) return "printed";
  if (isLinux()) { window.addEventListener("blur", away); window.addEventListener("focus", here); }
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
