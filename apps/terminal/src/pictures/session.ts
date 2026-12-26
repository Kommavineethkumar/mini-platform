// Pictures in the terminal, for one session: the sequences that carry them, the room they take in the grid, and what is drawn there.
//
// iTerm2's inline images (OSC 1337) and sixel (DCS q). xterm hands over a whole sequence at the moment it reaches it, up to ten
// million letters, so the cursor stands where the picture goes and nothing has to look at the output before xterm does. The rows
// are real, empty rows: they scroll, are trimmed and are cleared as lines are, and what is copied, searched or exported has no
// trace of the picture. The picture itself lies over them in xterm's screen, placed each time xterm has drawn, in either renderer.
import type { IBufferCell, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import { fromBase64, type Grid, MAX_BASE64, type FileArgs, type ImageType, type Place, placeOf, readArgs, readHeader, spoken, tooLarge, whole } from "./format";
import { type Inside, inside } from "./inside";
import { MAX_KEPT, shelf } from "./keep";
import { readSixel } from "./sixel";
import "./pictures.css";

/** A picture as the app sees it: to open, copy and save. */
export interface Shot { id: number; name: string; type: ImageType; width: number; height: number; animated: boolean; blob: Blob }
export interface PictureHooks {
  open(id: number): void;
  menu(id: number, x: number, y: number): void;
}
type State = "making" | "shown" | "gone" | "large" | "broken";
const WORDS: Partial<Record<State, string>> = { gone: "Picture no longer kept", large: "Picture too large to show", broken: "Picture could not be shown" };

interface Pic {
  id: number; name: string; type: ImageType; width: number; height: number; animated: boolean;
  mark: IMarker; alt: boolean; col: number; place: Place; rows: number; cols: number; stretch: boolean;
  /** Rows of it that a program has written or erased over since. */
  over: Set<number>;
  state: State; blob: Blob | null; url: string; bytes: number; el: HTMLElement | null;
  /** Read already, for its first drawing. */
  img: HTMLImageElement | null;
  /** Pictures in the same place, which stay until this one can be seen. */
  under: Pic[];
  letGo(): void;
}

let ids = 0;
/** Places remembered in one session, with the words that say a picture is gone. */
const MAX_PLACES = 600;
/** The longest a picture waits to be read before it takes the place of the one under it. */
const READ_MS = 400;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const AUTO = { width: { unit: "auto" }, height: { unit: "auto" }, keepShape: true } as const;

/** The first picture of something that moves, held still. */
async function firstFrame(blob: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob), c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

export class TermPictures {
  private pics: Pic[] = [];
  private box: HTMLDivElement | null = null;
  private offs: IDisposable[] = [];
  private readonly in: Inside | null;
  private parts: { args: FileArgs; text: string[]; size: number } | null = null;
  private placing = false;
  /** One cell to read all others into: a screen of them is read each time xterm has drawn. */
  private cell: IBufferCell | undefined;
  private readonly sizes: Terminal["options"]["windowOptions"];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly hooks: PictureHooks) {
    this.in = inside(term);
    this.sizes = term.options.windowOptions;
    if (!this.in) return;
    const p = term.parser;
    this.offs = [
      p.registerOscHandler(1337, (data) => this.guard(() => this.iterm(data))),
      p.registerDcsHandler({ final: "q" }, (data, params) => this.guard(() => { this.sixel(data, params[1] === 1); return true; })),
      // What this terminal can do, asked by a program: the usual answer (a VT220 with colour) and sixel pictures.
      p.registerCsiHandler({ final: "c" }, (params) => { if (Number(params[0] ?? 0) > 0) return false; term.input("\x1b[?62;4;22c", false); return true; }),
      p.registerCsiHandler({ final: "J" }, (params) => { this.erased("J", Number(params[0] ?? 0)); return false; }),
      p.registerCsiHandler({ final: "K" }, (params) => { this.erased("K", Number(params[0] ?? 0)); return false; }),
      p.registerEscHandler({ final: "c" }, () => { this.wipe(); return false; }),
      term.onRender(() => this.draw()),
      term.onResize(() => this.draw()),
      // A full-screen program's pictures go with its screen.
      term.buffer.onBufferChange((b) => { if (b.type === "normal") this.drop((x) => x.alt); this.draw(); }),
    ];
    // How large the screen and a cell are, for programs that ask before they draw one.
    term.options.windowOptions = { ...this.sizes, getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true };
    host.classList.add("has-pictures");
  }

  /** The pictures that can be opened, as they stand in the session. */
  list(): Shot[] {
    return this.pics.flatMap((p) => (p.state === "shown" && p.blob ? [{ id: p.id, name: p.name, type: p.type, width: p.width, height: p.height, animated: p.animated, blob: p.blob }] : []))
      .sort((a, b) => a.id - b.id);
  }

  /** Whatever a program sends, the rest of its output still comes through. */
  private guard(fn: () => boolean): boolean { try { return fn(); } catch { this.parts = null; return true; } }

  // ---- What programs send

  private iterm(data: string): boolean {
    if (data.startsWith("File=")) {
      const colon = data.indexOf(":");
      if (colon < 0) return true;
      const args = readArgs(data.slice(5, colon));
      if (args.inline) this.file(args, data.slice(colon + 1));
      return true;
    }
    if (data.startsWith("MultipartFile=")) { this.parts = { args: readArgs(data.slice(14)), text: [], size: 0 }; return true; }
    if (data.startsWith("FilePart=")) {
      const p = this.parts;
      if (!p) return true;
      p.size += data.length - 9;
      if (p.size > MAX_BASE64) p.text = []; else p.text.push(data.slice(9));
      return true;
    }
    if (data === "FileEnd") {
      const p = this.parts;
      this.parts = null;
      if (!p?.args.inline) return true;
      if (p.size > MAX_BASE64) this.note("large", p.args.name); else this.file(p.args, p.text.join(""));
      return true;
    }
    return false;
  }

  private file(args: FileArgs, base64: string): void {
    const bytes = fromBase64(base64), facts = bytes && readHeader(bytes);
    if (!bytes || !facts) { this.note("broken", args.name); return; }
    if (tooLarge(facts.width, facts.height)) { this.note("large", args.name); return; }
    const pic = this.add(args.name, facts, placeOf(facts, args, this.grid()), "making", args);
    this.ready(pic, new Blob([bytes as BlobPart], { type: `image/${facts.type}` }));
  }

  private sixel(data: string, clear: boolean): void {
    const dots = readSixel(data, clear);
    if (!dots) return;
    if (dots === "large") { this.note("large", ""); return; }
    const { width, height } = dots;
    const pic = this.add("", { type: "png", width, height, animated: false }, placeOf({ width, height: height * dots.tall }, AUTO, this.grid()), "making", { below: true, stretch: dots.tall !== 1 });
    const c = document.createElement("canvas");
    c.width = width; c.height = height;
    const g = c.getContext("2d");
    if (!g || typeof c.toBlob !== "function") { this.fail(pic); return; }
    g.putImageData(new ImageData(dots.rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    c.toBlob((b) => { if (b) this.ready(pic, b); else this.fail(pic); }, "image/png");
  }

  /** One line where a picture would have been. */
  private note(state: "large" | "broken", name: string): void {
    this.add(name, { type: "png", width: 0, height: 0, animated: false }, { cols: Math.min(WORDS[state]!.length + 4, this.grid().room), rows: 1 }, state, {});
  }

  // ---- Its room in the grid

  private grid(): Grid {
    const c = this.in!.cell(), size = Number(this.term.options.fontSize) || 13;
    return { cellW: c?.w ?? size * 0.6, cellH: c?.h ?? size * 1.2, cols: this.term.cols, rows: this.term.rows, room: this.term.cols - Math.min(this.in!.buffer.x, this.term.cols - 1) };
  }

  /**
   * Take the room at the cursor. Afterwards the cursor stands where the format says: to the right of the picture on its last row
   * (iTerm2), or at the start of the line below it (sixel). A full-screen program's screen is not scrolled for a picture.
   */
  private add(name: string, px: { type: ImageType; width: number; height: number; animated: boolean }, place: Place, state: State, how: { stay?: boolean; below?: boolean; stretch?: boolean; keepShape?: boolean }): Pic {
    const buf = this.in!.buffer, alt = this.term.buffer.active.type === "alternate";
    const col = Math.min(buf.x, this.term.cols - 1), top = buf.y, cols = Math.min(whole(place.cols), this.term.cols - col), rows = whole(place.rows);
    const mark = this.term.registerMarker(0)!;
    const at = { col, cols, rows };
    const under = this.pics.filter((p) => p.alt === alt && !p.mark.isDisposed && p.mark.line >= mark.line && p.mark.line + p.rows <= mark.line + rows && p.col >= col && p.col + p.cols <= col + cols);
    this.placing = true;
    buf.x = col;
    const take = alt || how.stay ? Math.min(rows, this.term.rows - top) : rows;
    for (let r = 0; r < take; r++) { this.in!.empty(col, cols); if (r < take - 1) this.in!.lineFeed(); }
    if (how.stay) { buf.x = col; buf.y = Math.max(0, buf.y - (take - 1)); }
    else if (how.below && !alt) { this.in!.lineFeed(); buf.x = 0; }
    else buf.x = how.below ? col : Math.min(this.term.cols - 1, col + cols);
    this.placing = false;
    const pic: Pic = { ...px, ...at, id: ++ids, name, mark, alt, place, stretch: how.stretch ?? how.keepShape === false, over: new Set(), state, blob: null, url: "", bytes: 0, el: null, img: null, under, letGo: () => this.gone(pic) };
    this.pics.push(pic);
    if (state !== "making") this.settle(pic);
    if (this.pics.length > MAX_PLACES) { const old = this.pics[0]!; this.drop((p) => p === old); }
    return pic;
  }

  private ready(pic: Pic, blob: Blob): void {
    if (!this.pics.includes(pic)) return;
    pic.blob = blob; pic.bytes = blob.size;
    pic.url = URL.createObjectURL(blob);
    shelf.add(pic);
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      if (!this.pics.includes(pic) || pic.state !== "making") return;
      pic.state = "shown";
      const kept = this.pics.filter((p) => p.state === "shown");
      if (kept.length > MAX_KEPT) this.gone(kept[0]!);
      this.draw(); // before the one under it goes
      this.settle(pic);
    };
    if (!pic.under.length) { show(); return; }
    // One that is drawn over another, as a moving picture's next one is, waits until it is read, so there is no gap between them.
    const img = new Image();
    img.addEventListener("load", show); img.addEventListener("error", show);
    setTimeout(show, READ_MS);
    img.src = pic.url;
    pic.img = img;
  }
  /** It can be seen: what it covers is not needed any more. */
  private settle(pic: Pic): void { const under = pic.under; pic.under = []; if (under.length) this.drop((p) => under.includes(p)); }
  private fail(pic: Pic): void { this.release(pic); pic.state = "broken"; this.settle(pic); this.unmount(pic); this.draw(); }
  private gone(pic: Pic): void { this.release(pic); pic.state = "gone"; this.unmount(pic); this.draw(); }
  private release(pic: Pic): void {
    shelf.remove(pic);
    if (pic.url) URL.revokeObjectURL(pic.url);
    pic.url = ""; pic.img = null; pic.blob = null; pic.bytes = 0;
  }

  /** Part of the screen or of a line was erased: that part of a picture goes too. */
  private erased(what: "J" | "K", n: number): void {
    if (!this.pics.length || this.placing) return;
    const buf = this.in!.buffer, line = buf.ybase + buf.y, alt = this.term.buffer.active.type === "alternate";
    for (const p of this.pics) {
      if (p.alt !== alt || p.mark.isDisposed) continue;
      for (let r = Math.max(0, buf.ybase - p.mark.line); r < p.rows; r++) {
        const y = p.mark.line + r;
        if (y >= buf.ybase + this.term.rows) break;
        const here = y === line && (n === 2 || (n === 0 ? buf.x < p.col + p.cols : buf.x >= p.col));
        if (here || (what === "J" && (n === 2 || (n === 0 && y > line) || (n === 1 && y < line)))) p.over.add(r);
      }
    }
  }

  // ---- Drawing

  private draw(): void {
    if (!this.pics.length) return;
    const b = this.term.buffer.active, { rows, cols } = this.term, top = b.viewportY, alt = b.type === "alternate";
    const seen: Pic[] = [];
    let left = false;
    for (const p of this.pics) {
      if (p.mark.isDisposed || p.mark.line < 0) { left = true; continue; }
      const y = p.mark.line - top;
      if (p.alt !== alt || y >= rows || y + p.rows <= 0 || p.col >= cols) { this.unmount(p); continue; }
      for (let r = Math.max(0, -y); r < p.rows && y + r < rows; r++) if (!p.over.has(r) && this.written(p, r)) p.over.add(r);
      if (p.over.size >= p.rows) { left = true; continue; }
      seen.push(p);
    }
    if (left) this.drop((p) => p.mark.isDisposed || p.mark.line < 0 || p.over.size >= p.rows);
    for (const p of seen) if (p.state !== "making") this.lay(p, p.mark.line - top);
  }

  /** Has a program printed over this row of it? Its cells were left empty, and even a space is not that. */
  private written(p: Pic, r: number): boolean {
    const line = this.term.buffer.active.getLine(p.mark.line + r);
    if (!line) return false;
    this.cell ??= this.term.buffer.active.getNullCell();
    for (let x = p.col, end = Math.min(p.col + p.cols, this.term.cols); x < end; x++) if (line.getCell(x, this.cell)?.getChars()) return true;
    return false;
  }

  private lay(p: Pic, y: number): void {
    const el = p.el ?? this.mount(p), { rows, cols } = this.term, st = el.style, pct = (n: number) => `${n * 100}%`;
    st.top = pct(y / rows); st.left = pct(p.col / cols); st.width = pct(p.place.cols / cols); st.height = pct(p.place.rows / rows);
    if (!p.over.size) { st.clipPath = ""; return; }
    // What is left of it, row by row, as one outline that comes back to the left edge between rows.
    const pts: string[] = [];
    for (let r = 0; r < p.rows; r++) {
      if (p.over.has(r)) continue;
      const a = pct(Math.min(1, r / p.place.rows)), z = pct(Math.min(1, (r + 1) / p.place.rows));
      pts.push(`0% ${a}`, `100% ${a}`, `100% ${z}`, `0% ${z}`);
    }
    st.clipPath = `polygon(${pts.join(", ")})`;
  }

  private mount(p: Pic): HTMLElement {
    if (!this.box) { this.box = document.createElement("div"); this.box.className = "term-pics"; }
    const screen = this.host.querySelector(".xterm-screen");
    if (screen && this.box.parentElement !== screen) screen.appendChild(this.box);
    let el: HTMLElement;
    const words = WORDS[p.state];
    if (words) {
      el = document.createElement("div");
      el.className = "term-pic-note";
      const says = document.createElement("span");
      says.textContent = words;
      el.appendChild(says);
      el.title = p.name ? `${words}: ${p.name}` : words;
      if (p.rows > 2) el.dataset.tall = "";
    } else {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "term-pic";
      b.tabIndex = -1; // Tab belongs to the shell; with the keyboard, More lists the pictures.
      b.title = p.name || "Picture";
      b.setAttribute("aria-label", `${spoken(p)}. Press to see it larger`);
      if (p.stretch) b.dataset.stretch = "";
      // The press goes on to xterm, so text can be selected from here too. Only one that stays in its place opens the picture.
      let from: [number, number] | null = null;
      b.addEventListener("mousedown", (e) => { from = e.button === 0 && this.term.modes.mouseTrackingMode === "none" ? [e.clientX, e.clientY] : null; });
      b.addEventListener("click", (e) => {
        if (e.detail > 0 && (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4)) return;
        this.hooks.open(p.id);
      });
      b.addEventListener("contextmenu", (e) => { if (this.term.modes.mouseTrackingMode !== "none") return; e.preventDefault(); e.stopPropagation(); this.hooks.menu(p.id, e.clientX, e.clientY); });
      this.fill(b, p);
      el = b;
    }
    p.el = el;
    // Later ones lie over earlier ones.
    const next = this.pics.find((q) => q.id > p.id && q.el?.parentElement === this.box)?.el ?? null;
    this.box.insertBefore(el, next);
    return el;
  }

  private fill(b: HTMLElement, p: Pic): void {
    if (p.animated && still() && p.blob) { void firstFrame(p.blob).then((c) => { if (p.el === b) b.appendChild(c); }, () => { if (p.el === b) this.fail(p); }); return; }
    const img = p.img ?? document.createElement("img");
    p.img = null;
    img.alt = ""; img.draggable = false; img.decoding = "async";
    img.addEventListener("error", () => { if (p.el === b) this.fail(p); });
    if (!img.src) img.src = p.url;
    b.appendChild(img);
  }

  private unmount(p: Pic): void { p.el?.remove(); p.el = null; }

  private drop(which: (p: Pic) => boolean): void {
    const out = this.pics.filter(which);
    if (!out.length) return;
    this.pics = this.pics.filter((p) => !out.includes(p));
    for (const p of out) { this.release(p); this.unmount(p); p.mark.dispose(); }
  }
  /** The screen starts over. */
  wipe(): void { this.parts = null; this.drop(() => true); }

  dispose(): void {
    for (const o of this.offs) o.dispose();
    this.offs = [];
    this.wipe();
    if (this.in) this.term.options.windowOptions = this.sizes ?? {};
    this.box?.remove(); this.box = null;
    this.host.classList.remove("has-pictures");
  }
}
