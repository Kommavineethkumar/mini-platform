// Printing one part of an app, or saving it as a PDF: an invoice, a label, a signed-off list (docs/design/builder-app-capabilities.md,
// "Printing"). `await mini.print(element, "INV-1002 Harbor Coffee")` hides everything around the element, gives it a white page and
// the light colours, and opens the computer's own print window, where a PDF is one of the choices. Where a page has no way to print,
// the same part is saved as a web page of its own, which any browser prints.
//
// `printer` is serialised into the page with `toString()`: it may not reference anything outside its own body. Mini's own windows in
// a made app print with it too (reportsPanel.ts, takeOutPanel.ts).
import type { Say } from "./say";

/** `mini.print` in a script. */
export const PRINT_USE = /(?<![\w$.])mini\s*\.\s*print(?![\w$])/;

export const PRINT_CSS = [
  "@page{margin:16mm}",
  "@media print{",
  // The theme bridge sets these on :root for the app's theme; paper is always light.
  // style-ok: ink on paper. A printed or saved app is black on white whatever theme it is shown in
  ":root,:root.dark,:root[data-theme]{--page:#fff!important;--card:#fff!important;--text:#18181b!important;--muted:#52525b!important;--border:#d4d4d8!important;color-scheme:light!important}",
  // style-ok: ink on paper. A printed or saved app is black on white whatever theme it is shown in
  "html,body{background:#fff!important;color:#18181b!important}",
  "[data-mini-print-off],[data-mini-print] button,[data-mini-print] .button,[data-mini-print] [data-no-print]{display:none!important}",
  // What the part sits in keeps its place in the page's styles, and takes no room.
  "[data-mini-print-in]{display:block!important;position:static!important;inset:auto!important;transform:none!important;width:auto!important;height:auto!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:none!important;overflow:visible!important;opacity:1!important}",
  "[data-mini-print]{width:100%!important;max-width:none!important;max-height:none!important;margin:0!important;border:0!important;box-shadow:none!important;overflow:visible!important}",
  "[data-mini-print] tr,[data-mini-print] li,[data-mini-print] img{break-inside:avoid}",
  "}",
].join("");

/** The source the page runs before the app's script when the script uses `mini.print`, or "" (runtime.ts `appBootSource`). */
export const printBootSource = (html: string): string => (PRINT_USE.test(html) ? `\n((print)=>{const mb=window.__mb;if(mb&&typeof mb.plug==="function")mb.plug(()=>({print}))})((${printer.toString()})(window,${JSON.stringify(PRINT_CSS)}));` : "");

export function printer(win: Window, css: string, own?: Say) {
  /** In the app's language, where the page has it. */
  const say = own ?? ((text: string, ...put: unknown[]) => text.replace(/\{(\d)\}/g, (_, i) => String(put[Number(i)] ?? "")));
  const doc = win.document;
  let clean: (() => void) | null = null;

  // Where a browser never sends `afterprint`, a press or a key in the page says that the print window is gone.
  const BACK = ["pointerdown", "keydown"];
  const print = async (part: unknown, title?: unknown): Promise<"printed" | "saved"> => {
    clean?.();
    const el = part && typeof part === "object" && (part as Element).nodeType === 1 && doc.contains(part as Element) ? (part as HTMLElement) : null;
    if (!el) throw new Error(say("There is nothing to print."));
    const name = String(title ?? doc.title ?? "").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || say("Document");
    const style = doc.createElement("style");
    // WebKit on Linux counts a page's length without the margin a page asks for, so rows would be cut in two at the foot of every
    // page. There the print window's own margins hold.
    const agent = win.navigator?.userAgent ?? "";
    style.textContent = /Linux/.test(agent) && !/Chrome|Android|Firefox/.test(agent) ? css.replace(/@page\{margin:[^}]*\}/, "") : css;
    doc.head.append(style);
    const was = doc.title;
    const marked: Array<[Element, string]> = [];
    const mark = (e: Element, as: string) => {
      e.setAttribute(as, "");
      marked.push([e, as]);
    };
    mark(el, "data-mini-print");
    for (let at: Element = el; at !== doc.body && at.parentElement; at = at.parentElement) {
      for (const other of Array.from(at.parentElement.children)) if (other !== at) mark(other, "data-mini-print-off");
      mark(at.parentElement, "data-mini-print-in");
    }
    doc.title = name;
    let begun = false;
    let printing = false;
    let isBack: () => void = () => undefined;
    const back = new Promise<void>((resolve) => { isBack = resolve; });
    const opened = () => {
      begun = true;
      for (const name of BACK) win.addEventListener(name, isBack, true);
    };
    const before = () => {
      printing = true;
      opened();
    };
    // On Linux the page hears of a print only once Print is pressed: until then, the page losing the focus says that the print
    // window is open. Back for five seconds without a print, it was cancelled.
    const here = () => {
      if (begun) setTimeout(() => { if (!printing) done(); }, 5000);
    };
    const done = () => {
      if (clean !== done) return;
      clean = null;
      win.removeEventListener("beforeprint", before);
      win.removeEventListener("afterprint", done);
      win.removeEventListener("blur", opened);
      win.removeEventListener("focus", here);
      for (const name of BACK) win.removeEventListener(name, isBack, true);
      isBack();
      for (const [e, as] of marked) e.removeAttribute(as);
      style.remove();
      doc.title = was;
    };
    clean = done;
    win.addEventListener("beforeprint", before);
    win.addEventListener("afterprint", done);
    if (win.navigator.userAgent.includes("X11")) {
      win.addEventListener("blur", opened);
      win.addEventListener("focus", here);
    }
    try {
      win.print();
    } catch {
      // Said below: nothing began.
    }
    // Some browsers open the window a moment after the call.
    for (let i = 0; i < 15 && !begun; i++) await new Promise((r) => setTimeout(r, 100));
    // An app draws its page again after this, so the answer waits until the window is closed: a page drawn under the open
    // window would be the one on the paper. The marks stay until `afterprint` or the next print. After five minutes
    // without a word the app goes on.
    if (begun) {
      const late = setTimeout(isBack, 300_000);
      await back;
      clearTimeout(late);
      return "printed";
    }
    const copy = el.cloneNode(true) as HTMLElement;
    const drawn = Array.from(el.querySelectorAll("canvas"));
    Array.from(copy.querySelectorAll("canvas")).forEach((c, i) => {
      const img = doc.createElement("img");
      try {
        img.src = drawn[i]?.toDataURL() ?? "";
      } catch {
        // A canvas that may not be read stays out.
      }
      c.replaceWith(img);
    });
    for (const e of Array.from(copy.querySelectorAll("script,button,.button,[data-no-print]"))) e.remove();
    // The theme bridge asks for Mini's own variables (sanitize.ts), which a page outside Mini does not have. Without it the kit's
    // and the app's own rules hold, on the light values set last. The page is marked light, whatever its reader's computer is set to.
    const styles = Array.from(doc.querySelectorAll("style:not([data-mini-bridge])")).map((s) => s.textContent ?? "").join("\n").replace(/<\/style/gi, "<\\/style");
    const plain = doc.createElement("title");
    plain.textContent = name;
    const font = (win.getComputedStyle(doc.body).fontFamily || "system-ui,sans-serif").replace(/[<>{};]/g, "");
    done();
    // style-ok: ink on paper. A printed or saved app is black on white whatever theme it is shown in
    const page = `<!doctype html><html lang="${doc.documentElement.lang || "en"}"${doc.documentElement.dir === "rtl" ? ' dir="rtl"' : ""} class="light" data-theme="light"><head><meta charset="utf-8">${plain.outerHTML}<style>${styles}</style><style>:root,:root.light{--page:#fff;--card:#fff;--text:#18181b;--muted:#52525b;--border:#d4d4d8;--accent:#2459d6;--on-accent:#fff;--danger:#b8232a;color-scheme:light}body{background:#fff;color:#18181b;font-family:${font};max-width:800px;margin:0 auto;padding:32px}</style></head><body>${copy.outerHTML}</body></html>`;
    const link = doc.createElement("a");
    link.href = URL.createObjectURL(new Blob([page], { type: "text/html" }));
    link.download = `${name}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return "saved";
  };
  return print;
}

export const PRINT_PLAN_TEXT = `one part of a view (an invoice, a label, a report) can be printed or saved as a PDF: a Print or save PDF button opens the computer's own print window for just that part, on white, without buttons. Plan it wherever people hand something over on paper or as a file; never plan a PDF drawn by the app itself.`;

export const PRINT_BUILD_TEXT = `- Printing and PDF: await mini.print(document.getElementById("invoice"), "INV-1002 Harbor Coffee") from a "Print or save PDF" button opens the computer's print window with only that visible element, on white, without its buttons and anything marked data-no-print. It resolves to "printed", or "saved" when it became a file to print from a browser: say so then. No hand-written PDF, no window.print().`;
