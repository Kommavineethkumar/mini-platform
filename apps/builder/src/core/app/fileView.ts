// A file of a record, opened: `mini.viewFile(kept, all)` in the page of a made app (docs/design/builder-app-records.md, "Files").
// Pictures are shown large, text and spreadsheets saved as text can be read, and everything else has its name and Save. A PDF, a Word,
// an Excel or a PowerPoint file is shown by a script that Mini serves to every app (ui/filetext/src/show), fetched when the first one
// is opened: where there is none (a page saved as a file, an older Mini) it has its name and Save. Builder's preview, which has no
// network, is handed that script by Builder (`miniDocumentsFrom`, core/preview.ts). With `all`, the
// files that stand beside it, one goes to the next. Mini draws it over the app, in a shadow root, in the app's own colours.
//
// A file's content comes from people: it is only ever a picture's address or text, never markup.
//
// `fileViewer` is serialised into the page with `toString()`: it may not reference anything outside its own body.
import type { KeptFile } from "./files";

export function fileViewer(doc: Document, address: (file: KeptFile) => Promise<string>) {
  const CSS = [
    ":host{all:initial}",
    "[hidden]{display:none!important}",
    "dialog{box-sizing:border-box;width:min(60rem,calc(100vw - 2rem));height:min(46rem,calc(100dvh - 2rem));max-width:none;max-height:none;padding:0;border:1px solid var(--border,var(--hair));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));font:400 calc(14px*var(--text-scale,1))/1.45 var(--font,system-ui,sans-serif);overflow:hidden}",
    "dialog[open]{display:flex;flex-direction:column}",
    // style-ok: over the made app, whose kit has no word for it
    "dialog::backdrop{background:var(--scrim-modal,rgba(0,0,0,.5))}",
    "header{display:flex;align-items:center;gap:8px;padding:12px 12px 12px 16px;border-bottom:1px solid var(--border,var(--hair))}",
    "header>div{flex:1;min-width:0}",
    "h2{margin:0;font-size:calc(14px*var(--text-scale,1));font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;outline:none}",
    ".about{margin:0;color:var(--muted);font-size:calc(12px*var(--text-scale,1));font-variant-numeric:tabular-nums}",
    ".stage{position:relative;flex:1;min-height:0;display:flex;background:var(--page,transparent)}",
    ".hold{flex:1;min-width:0;min-height:0;overflow:auto;display:flex;outline-offset:-2px}",
    ".look{display:flex;margin:auto;padding:0;border:0;border-radius:0;background:none;max-width:100%;max-height:100%;min-height:0;cursor:zoom-in}",
    ".look img{display:block;max-width:100%;max-height:100%;object-fit:contain;margin:auto}",
    ".look.plain{cursor:default}",
    ".look.whole{max-width:none;max-height:none;cursor:zoom-out}",
    ".look.whole img{max-width:none;max-height:none}",
    "pre{flex:1;margin:0;padding:16px;font:calc(12px*var(--text-scale,1))/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}",
    ".sheet{flex:1;padding:0 16px 16px}",
    // The two buttons that go to the next file stand over a picture, and beside words.
    ".many :is(pre,.sheet){padding-inline:64px}",
    "table{border-collapse:collapse;font-size:calc(12px*var(--text-scale,1));user-select:text;-webkit-user-select:text}",
    "th,td{padding:6px 12px 6px 0;border-bottom:1px solid var(--border,var(--hair));text-align:start;vertical-align:top;max-width:24rem;overflow-wrap:anywhere}",
    "th{position:sticky;top:0;background:var(--page,var(--card,Canvas));color:var(--muted);font-weight:500;white-space:nowrap}",
    ".say{margin:auto;padding:24px;max-width:26rem;display:grid;justify-items:center;gap:12px;text-align:center;color:var(--muted)}",
    ".say p{margin:0}",
    ".more{padding:12px 0 0;color:var(--muted);font-size:calc(12px*var(--text-scale,1))}",
    "button,a.save{box-sizing:border-box;font:inherit;font-weight:500;color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:0 12px;border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:var(--card,transparent);text-decoration:none;white-space:nowrap}",
    "button:hover,a.save:hover{border-color:var(--muted)}",
    "button.icon{flex:none;width:36px;padding:0;border-color:transparent;background:none;color:var(--muted)}",
    "button.icon:hover{color:inherit}",
    "button.turn{position:absolute;inset-block-start:calc(50% - 20px);width:40px;height:40px;padding:0;border-radius:999px;z-index:1}",
    "button.turn.back{inset-inline-start:12px}",
    "button.turn.next{inset-inline-end:12px}",
    "button.turn:dir(rtl) svg{transform:scaleX(-1)}",
    ":is(button,a,.hold):focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    ":is(.hold,.look):focus-visible{outline-offset:-2px}",
    "@media (pointer:coarse){button,a.save{min-height:44px}button.icon{width:44px}}",
    "@media (max-width:560px){dialog{width:100vw;height:100dvh;border:0;border-radius:0}.sheet{padding:0 12px 12px}.many :is(pre,.sheet){padding-inline:12px}.many button.turn{inset-block:auto 12px}}",
  ].join("\n");
  const ICONS = { close: "M6 6l12 12M18 6L6 18", back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", save: "M12 4v11m-5-4.5 5 5 5-5M5 20h14", file: "M7 3h7l5 5v13H7zM14 3v5h5" };
  const NS = "http://www.w3.org/2000/svg";
  /** Characters of a text and rows of a sheet that are shown; the rest is in the file that Save gives. */
  const TEXT = 200_000;
  const ROWS = 200;

  const el = (tag: string, cls = "", text = ""): HTMLElement => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const icon = (d: string, size = 16) => {
    const svg = doc.createElementNS(NS, "svg");
    const path = doc.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  };
  const button = (cls: string, name: string, d: string, press: () => void) => {
    const b = el("button", cls) as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("aria-label", name);
    b.title = name;
    b.append(icon(d));
    b.addEventListener("click", press);
    return b;
  };

  const holder = doc.createElement("mini-file");
  const root = holder.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = CSS;
  const dialog = doc.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "name");
  dialog.setAttribute("aria-describedby", "about");
  const name = el("h2");
  name.id = "name";
  name.tabIndex = -1;
  const about = el("p", "about");
  about.id = "about";
  const save = el("a", "save") as HTMLAnchorElement;
  save.append(icon(ICONS.save), "Save");
  const close = () => {
    turn++;
    shown?.end();
    shown = null;
    if (dialog.open) dialog.close();
    holder.remove();
    hold.replaceChildren();
    const from = opener;
    opener = null;
    if (from?.isConnected) from.focus?.();
  };
  const hold = el("div", "hold");
  hold.setAttribute("aria-live", "polite");
  const back = button("turn back", "Previous file", ICONS.back, () => go(-1));
  const next = button("turn next", "Next file", ICONS.next, () => go(1));
  const head = el("header");
  const texts = el("div");
  texts.append(name, about);
  head.append(texts, save, button("icon", "Close", ICONS.close, close));
  const stage = el("div", "stage");
  stage.append(hold, back, next);
  dialog.append(head, stage);
  root.append(style, dialog);

  let files: KeptFile[] = [];
  let at = 0;
  /** Counts what was asked for: an answer that comes after the person went on is not shown. */
  let turn = 0;
  let opener: HTMLElement | null = null;
  /** A document that is open, and what shows one (`/shared/v1/documents.js`). */
  let shown: { end(): void } | null = null;
  interface Documents { show(o: { name: string; bytes: Uint8Array; into: HTMLElement; fail(words: string): void }): { end(): void } }
  let documents: Promise<Documents> | null = null;
  const from = (doc.defaultView as unknown as { miniDocumentsFrom?: () => Promise<Documents> } | null)?.miniDocumentsFrom;
  const reader = () => documents ??= from ? from().catch((err) => { documents = null; throw err; }) : new Promise<Documents>((ready, no) => {
    const script = doc.createElement("script");
    script.type = "module";
    // The page has no origin of its own.
    script.crossOrigin = "anonymous";
    script.onload = () => { const it = (doc.defaultView as unknown as { miniDocuments?: Documents }).miniDocuments; if (it) ready(it); else no(); };
    script.onerror = () => { script.remove(); documents = null; no(); };
    script.src = "/shared/v1/documents.js";
    doc.head.append(script);
  });

  const ending = (f: KeptFile) => (/\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1] ?? "").toLowerCase();
  const kindOf = (f: KeptFile): "picture" | "sheet" | "text" | "paper" | "" => {
    if (/^image\//.test(f.type)) return "picture";
    const end = ending(f);
    if (f.type === "application/pdf" || ["pdf", "docx", "xlsx", "pptx"].includes(end)) return "paper";
    if (f.type === "text/csv" || end === "csv" || end === "tsv") return "sheet";
    if (/^text\/(?!html|calendar)/.test(f.type) || f.type === "application/json" || ["txt", "md", "json", "log"].includes(end)) return "text";
    return "";
  };
  const sized = (bytes: number) => (!(bytes > 0) ? "" : bytes < 1000 ? `${bytes} bytes` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
  const bytesOf = (src: string) => {
    const comma = src.indexOf(",");
    const said = src.slice(comma + 1);
    return /;base64$/i.test(src.slice(0, comma)) ? Uint8Array.from(atob(said), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(said));
  };
  const textOf = (src: string) => {
    const bytes = bytesOf(src);
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
    if (wide) return new TextDecoder(wide).decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  };
  /** The first rows of a text whose columns are parted by a comma, a semicolon or a tab. */
  const rowsOf = (text: string, end: string) => {
    const first = text.slice(0, text.search(/[\r\n]|$/));
    const many = (c: string) => first.split(c).length;
    const by = end === "tsv" ? "\t" : ([",", ";", "\t"].sort((a, b) => many(b) - many(a))[0] ?? ",");
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length && rows.length <= ROWS; i++) {
      const c = text.charAt(i);
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') cell += text[++i];
        else quoted = false;
      } else if (c === '"' && !cell) quoted = true;
      else if (c === by || c === "\n") {
        row.push(cell);
        cell = "";
        if (c === "\n") {
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else if (c !== "\r") cell += c;
    }
    row.push(cell);
    if (row.some(Boolean) && rows.length <= ROWS) rows.push(row);
    return rows;
  };

  const say = (words: string, ...more: Node[]) => {
    const box = el("div", "say");
    box.append(...more.slice(0, 1), el("p", "", words), ...more.slice(1));
    hold.replaceChildren(box);
  };
  const noPreview = () => say("There is no preview for this kind of file. Save it to open it in another app.", icon(ICONS.file, 32));

  const picture = (f: KeptFile, src: string, mine: number) => {
    const look = el("button", "look plain") as HTMLButtonElement;
    look.type = "button";
    const img = doc.createElement("img");
    img.alt = f.name;
    const size = (whole: boolean) => {
      look.classList.toggle("whole", whole);
      look.setAttribute("aria-pressed", String(whole));
      look.title = whole ? "Fit to the window" : "Show at full size";
    };
    look.addEventListener("click", (e) => {
      if (look.classList.contains("plain")) return;
      const whole = !look.classList.contains("whole");
      const box = img.getBoundingClientRect();
      const x = box.width ? (e.clientX - box.left) / box.width : 0.5;
      const y = box.height ? (e.clientY - box.top) / box.height : 0.5;
      size(whole);
      // What was pressed stays in view. From the keyboard there is no such place.
      if (whole) hold.scrollTo?.(img.naturalWidth * (e.detail ? x : 0.5) - hold.clientWidth / 2, img.naturalHeight * (e.detail ? y : 0) - hold.clientHeight / 2);
    });
    img.onload = () => {
      const large = img.naturalWidth > img.clientWidth + 8 || img.naturalHeight > img.clientHeight + 8;
      look.classList.toggle("plain", !large);
      if (large) size(false);
      else look.tabIndex = -1;
    };
    img.onerror = () => { if (mine === turn) noPreview(); };
    img.src = src;
    look.append(img);
    hold.replaceChildren(look);
  };
  const sheet = (text: string, end: string) => {
    const rows = rowsOf(text, end);
    if (rows.length === 0) return say("This file is empty.");
    const box = el("div", "sheet");
    const table = el("table");
    rows.slice(0, ROWS).forEach((cells, i) => {
      const tr = el("tr");
      for (const c of cells.slice(0, 40)) tr.append(el(i === 0 ? "th" : "td", "", c));
      table.append(tr);
    });
    box.append(table);
    if (rows.length > ROWS) box.append(el("p", "more", `These are the first ${ROWS} rows. Save the file to see them all.`));
    hold.replaceChildren(box);
  };

  const paper = async (f: KeptFile, src: string, mine: number) => {
    const wait = setTimeout(() => { if (mine === turn) say("Opening the file…"); }, 250);
    try {
      const it = await reader();
      if (mine !== turn) return;
      shown = it.show({ name: f.name, bytes: bytesOf(src), into: hold, fail: (words) => { if (mine === turn) say(words, icon(ICONS.file, 32)); } });
      hold.tabIndex = 0;
    } catch {
      if (mine === turn) say("This file can't be shown here. Save it to open it in another app.", icon(ICONS.file, 32));
    } finally {
      clearTimeout(wait);
    }
  };

  const draw = async () => {
    const mine = ++turn;
    shown?.end();
    shown = null;
    hold.setAttribute("aria-live", "polite");
    const f = files[at] as KeptFile;
    const kind = kindOf(f);
    name.textContent = f.name;
    name.title = f.name;
    about.textContent = [sized(f.size), files.length > 1 ? `${at + 1} of ${files.length}` : ""].filter(Boolean).join(" · ");
    back.hidden = next.hidden = files.length < 2;
    stage.classList.toggle("many", files.length > 1);
    save.hidden = true;
    save.removeAttribute("href");
    hold.removeAttribute("tabindex");
    hold.scrollTo?.(0, 0);
    hold.replaceChildren();
    const slow = setTimeout(() => { if (mine === turn) say("Getting the file…"); }, 250);
    let src = "";
    try {
      src = await address(f);
    } catch (err) {
      clearTimeout(slow);
      if (mine !== turn) return;
      const again = el("button", "", "Try again");
      again.addEventListener("click", () => { name.focus(); void draw(); });
      // It opens by itself once it can: the person is back online, or the file has come from the person who added it.
      const look = () => setTimeout(() => { if (mine === turn && holder.isConnected) address(f).then(() => { if (mine === turn && holder.isConnected) { if (root.activeElement === again) name.focus(); void draw(); } }, look); }, 4000);
      look();
      return say(err instanceof Error && err.message ? err.message : "This file could not be opened.", icon(ICONS.file, 32), again);
    }
    clearTimeout(slow);
    if (mine !== turn) return;
    save.href = src;
    save.download = f.name;
    save.hidden = false;
    try {
      if (kind === "picture") picture(f, src, mine);
      else if (kind === "paper") await paper(f, src, mine);
      else if (kind) {
        const text = textOf(src);
        if (kind === "sheet") sheet(text.slice(0, TEXT * 5), ending(f));
        else if (!text.trim()) say("This file is empty.");
        else {
          hold.replaceChildren(el("pre", "", text.slice(0, TEXT)));
          if (text.length > TEXT) (hold.firstChild as HTMLElement).append(el("p", "more", "This is the beginning. Save the file to read it all."));
        }
        // What is longer than the window is read with the arrow keys.
        hold.tabIndex = 0;
      } else noPreview();
    } catch {
      noPreview();
    }
  };
  const go = (by: number) => {
    if (files.length < 2) return;
    at = (at + by + files.length) % files.length;
    void draw();
  };

  dialog.addEventListener("keydown", (e) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    // A picture at its full size is moved with the arrows.
    if (!by || e.altKey || e.ctrlKey || e.metaKey || hold.querySelector(".whole")) return;
    e.preventDefault();
    go(doc.dir === "rtl" || doc.documentElement.dir === "rtl" ? -by : by);
  });
  // The app's own shortcuts and "press outside to close" are for its page.
  for (const type of ["keydown", "keyup", "keypress", "pointerdown", "mousedown", "paste"]) dialog.addEventListener(type, (e) => e.stopPropagation());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });

  /** `mini.viewFile(kept, all)`. False when there is no file. */
  return (kept: unknown, all?: unknown): boolean => {
    const isFile = (v: unknown): v is KeptFile => Boolean(v) && typeof v === "object" && typeof (v as KeptFile).id === "string" && typeof (v as KeptFile).name === "string";
    if (!isFile(kept)) return false;
    const beside = (Array.isArray(all) ? all : []).filter(isFile);
    files = beside.some((f) => f.id === kept.id) ? beside.filter((f, i) => beside.findIndex((o) => o.id === f.id) === i) : [kept];
    at = files.findIndex((f) => f.id === kept.id);
    if (!holder.isConnected) {
      opener = doc.activeElement as HTMLElement | null;
      doc.body.append(holder);
      // `all: initial` takes this with the rest: without it the scrollbars are light over a dark app.
      holder.style.colorScheme = doc.defaultView?.getComputedStyle(doc.documentElement).colorScheme || "";
    }
    if (!dialog.open) dialog.showModal();
    void draw();
    name.focus();
    return true;
  };
}
