// Printing one part of an app, or saving it as a PDF: an invoice, a label, a signed-off list (docs/design/builder-app-capabilities.md,
// "Printing"). `await mini.print(element, "INV-1002 Harbor Coffee")` hides everything around the element, gives it a white page and
// the light colours, and opens the computer's own print window, where a PDF is one of the choices. Where a page has no way to print,
// the same part is saved as a web page of its own, which any browser prints.
//
// `printer` is serialised into the page with `toString()`: it may not reference anything outside its own body. Mini's own windows in
// a made app print with it too (reportsPanel.ts, takeOutPanel.ts).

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
  "[data-mini-print] tr,[data-mini-print] li,[data-mini-print] img,[data-mini-print] thead{break-inside:avoid}",
  // The names of the columns come again on every page, a sum stands once, under the last row.
  "[data-mini-print] thead{display:table-header-group}[data-mini-print] tfoot{display:table-row-group}",
  // A list in a box that scrolls goes on the paper whole.
  "[data-mini-print] :has(>table){overflow:visible!important;max-height:none!important}",
  "}",
  // The copy that goes on the paper is out of sight on the screen.
  "@media screen{[data-mini-print-copy]{position:fixed!important;top:0!important;left:-99999px!important;max-width:none!important}}",
].join("");

/** The source the page runs before the app's script when the script uses `mini.print`, or "" (runtime.ts `appBootSource`). */
export const printBootSource = (html: string): string => (PRINT_USE.test(html) ? `\n((print)=>{const mb=window.__mb;if(mb&&typeof mb.plug==="function")mb.plug(()=>({print}))})((${printer.toString()})(window,${JSON.stringify(PRINT_CSS)}));` : "");

export function printer(win: Window, css: string) {
  const doc = win.document;
  let clean: (() => void) | null = null;
  // WebKit on Linux, which Mini's windows are there: it names the columns on the first page only, and never turns the paper by itself.
  const plain = () => /Linux/.test(win.navigator?.userAgent ?? "") && !/Chrome|Android|Firefox/.test(win.navigator.userAgent);
  /** Mini's own window there turns it when asked right before (crates/mini-desktop/src/print_gtk.rs). */
  const turner = () => (win as unknown as { webkit?: { messageHandlers?: { miniPaper?: { postMessage(s: string): void } } } }).webkit?.messageHandlers?.miniPaper;

  /**
   * A list looked over before it goes on paper: whether it needs the paper on its side, and in WebKit on Linux a copy whose long
   * tables are parted, one for each page, each with the names of the columns. The app's own page is never changed for it.
   */
  const lists = (el: HTMLElement): { wide: boolean; copy: HTMLElement | null } => {
    const own = "wide" in el.dataset;
    if (!el.querySelector("table") || !el.parentElement) return { wide: own, copy: null };
    const copy = el.cloneNode(true) as HTMLElement;
    const pairs = <E extends Element>(q: string, each: (from: E, to: E) => void) => {
      const to = copy.querySelectorAll<E>(q);
      el.querySelectorAll<E>(q).forEach((from, i) => { const t = to[i]; if (t) each(from, t); });
    };
    pairs<HTMLSelectElement>("select", (from, to) => { to.selectedIndex = from.selectedIndex; });
    pairs<HTMLTextAreaElement>("textarea", (from, to) => { to.value = from.value; });
    pairs<HTMLCanvasElement>("canvas", (from, to) => { try { to.getContext("2d")?.drawImage(from, 0, 0); } catch { /* It stays empty. */ } });
    // Two groups of radio buttons with one name would take each other's choice.
    for (const input of Array.from(copy.querySelectorAll("input"))) input.removeAttribute("name");
    copy.setAttribute("data-mini-print-copy", "");
    const size = (w: number) => copy.style.setProperty("width", `${w}px`, "important");
    size(674);
    el.after(copy);
    const box = (e: Element) => e.getBoundingClientRect();
    const tables = Array.from(copy.querySelectorAll("table")).filter((t) => !t.parentElement?.closest("table"));
    const wide = own || tables.some((t) => box(t).width > 720);
    let parted = false;
    if (plain() && box(copy).height > 0) {
      // What fits on the shortest paper there is, US Letter, with the narrow margins that the print window starts with. The page is
      // as many times longer than wide as the paper is, whatever its width, so a list that needs more room gets it both ways.
      const [w, h] = wide && turner() ? [1000, 650] : [720, 900];
      size(w);
      let top = box(copy).top;
      const breaks = (e: HTMLElement) => e.style.setProperty("break-before", "page", "important");
      for (const table of tables) {
        const head = table.tHead;
        const rows = Array.from(table.tBodies).flatMap((b) => Array.from(b.rows));
        const wideOf = (r: HTMLTableRowElement) => (Array.from(r.cells).some((c) => c.colSpan > 1) ? 0 : r.cells.length);
        const model = [...Array.from(head?.rows ?? []), ...rows].reduce<HTMLTableRowElement | null>((a, r) => (wideOf(r) > (a ? wideOf(a) : 0) ? r : a), null);
        const lead = /^H\d$/.test(table.previousElementSibling?.tagName ?? "") ? (table.previousElementSibling as HTMLElement) : table;
        let flows = true;
        for (let at = table.parentElement; at; at = at === copy ? null : at.parentElement) if (!/^(block|flow-root|list-item)$/.test(win.getComputedStyle(at).display)) flows = false;
        // Cells over several rows can't be parted, and nothing starts a new page inside a grid.
        if (!head || !model || !flows || rows.length === 0 || rows.some((r) => Array.from(r.cells).some((c) => c.rowSpan > 1))) continue;
        const at = rows.map(box);
        const foot = table.tFoot ? box(table.tFoot).height : 0;
        const names = box(head);
        const start = box(lead).top;
        if (start > top && (at[0]?.bottom ?? 0) - top > h) {
          breaks(lead);
          parted = true;
          top = start;
        }
        const cuts: number[] = [];
        rows.forEach((_, i) => {
          const r = at[i] as DOMRect;
          if (i === 0 || r.bottom + (i === rows.length - 1 ? foot : 0) - top <= h) return;
          cuts.push(i);
          top = r.top - names.height;
        });
        if (cuts.length === 0) continue;
        parted = true;
        // The same columns on every page, as wide as they are in the whole list.
        const cols = doc.createElement("colgroup");
        for (const c of Array.from(model.cells)) {
          const col = doc.createElement("col");
          col.style.width = `${box(c).width}px`;
          cols.append(col);
        }
        const full = box(table).width;
        for (const old of Array.from(table.querySelectorAll(":scope>colgroup"))) old.remove();
        head.before(cols);
        table.style.setProperty("table-layout", "fixed", "important");
        table.style.setProperty("width", `${full}px`, "important");
        const end = table.tFoot;
        let last = table;
        cuts.forEach((from, n) => {
          const next = table.cloneNode(false) as HTMLTableElement;
          next.removeAttribute("id");
          next.style.setProperty("margin-top", "0", "important");
          breaks(next);
          next.append(cols.cloneNode(true), head.cloneNode(true));
          let was: Element | null = null;
          let body: Element | null = null;
          for (const r of rows.slice(from, cuts[n + 1])) {
            if (r.parentElement !== was || !body) {
              was = r.parentElement;
              body = was?.cloneNode(false) as Element;
              next.append(body);
            }
            body.append(r);
          }
          last.after(next);
          last = next;
        });
        if (end) last.append(end);
        top = box(last).top;
      }
    }
    if (!parted) copy.remove();
    return { wide, copy: parted ? copy : null };
  };

  // Where a browser never sends `afterprint`, a press or a key in the page says that the print window is gone.
  const BACK = ["pointerdown", "keydown"];
  const print = async (part: unknown, title?: unknown): Promise<"printed" | "saved"> => {
    clean?.();
    const el = part && typeof part === "object" && (part as Element).nodeType === 1 && doc.contains(part as Element) ? (part as HTMLElement) : null;
    if (!el) throw new Error("There is nothing to print.");
    const name = String(title ?? doc.title ?? "").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Document";
    const style = doc.createElement("style");
    // WebKit on Linux counts a page's length without the margin a page asks for, so rows would be cut in two at the foot of every
    // page. There the print window's own margins hold.
    // The figures of equal width that some fonts have, and a colon raised between figures, would be drawn without saying what they
    // are: nobody could search a saved PDF for a number, or copy one out of it.
    style.textContent = plain() ? `${css.replace(/@page\{margin:[^}]*\}/, "")}:is([data-mini-print],[data-mini-print-copy]),:is([data-mini-print],[data-mini-print-copy]) *{font-variant-numeric:normal!important;font-variant-ligatures:no-contextual!important}` : css;
    doc.head.append(style);
    let { wide, copy: pages }: ReturnType<typeof lists> = { wide: "wide" in el.dataset, copy: null };
    try {
      ({ wide, copy: pages } = lists(el));
    } catch {
      // It is printed as it stands.
      for (const left of Array.from(doc.querySelectorAll("[data-mini-print-copy]"))) left.remove();
    }
    if (wide) style.textContent += "@page{size:landscape}";
    const was = doc.title;
    const marked: Array<[Element, string]> = [];
    const mark = (e: Element, as: string) => {
      e.setAttribute(as, "");
      marked.push([e, as]);
    };
    const sheet = pages ?? el;
    mark(sheet, "data-mini-print");
    for (let at: Element = sheet; at !== doc.body && at.parentElement; at = at.parentElement) {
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
      pages?.remove();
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
      const turn = wide && turner();
      if (turn) {
        turn.postMessage("landscape");
        // The word goes by another way than the print, which could overtake it.
        await new Promise((r) => setTimeout(r, 100));
      }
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
    const titled = doc.createElement("title");
    titled.textContent = name;
    const font = (win.getComputedStyle(doc.body).fontFamily || "system-ui,sans-serif").replace(/[<>{};]/g, "");
    done();
    // style-ok: ink on paper. A printed or saved app is black on white whatever theme it is shown in
    const page = `<!doctype html><html lang="${doc.documentElement.lang || "en"}" class="light" data-theme="light"><head><meta charset="utf-8">${titled.outerHTML}<style>${styles}</style><style>:root,:root.light{--page:#fff;--card:#fff;--text:#18181b;--muted:#52525b;--border:#d4d4d8;--accent:#2459d6;--on-accent:#fff;--danger:#b8232a;color-scheme:light}body{background:#fff;color:#18181b;font-family:${font};max-width:800px;margin:0 auto;padding:32px}</style></head><body>${copy.outerHTML}</body></html>`;
    const link = doc.createElement("a");
    link.href = URL.createObjectURL(new Blob([page], { type: "text/html" }));
    link.download = `${name}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return "saved";
  };
  /** Whether a wide list can lie on its side here. */
  return Object.assign(print, { turns: () => !plain() || turner() !== undefined });
}

export const PRINT_PLAN_TEXT = `one part of a view (an invoice, a label, a report) can be printed or saved as a PDF: a Print or save PDF button opens the computer's own print window for just that part, on white, without buttons. Plan it wherever people hand something over on paper or as a file; never plan a PDF drawn by the app itself.`;

export const PRINT_BUILD_TEXT = `- Printing and PDF: await mini.print(document.getElementById("invoice"), "INV-1002 Harbor Coffee") from a "Print or save PDF" button opens the computer's print window with only that visible element, on white, without its buttons and anything marked data-no-print. It resolves to "printed", or "saved" when it became a file to print from a browser: say so then. No hand-written PDF, no window.print().`;
