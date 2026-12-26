// One terminal's highlights: the colours on its screen, and its new lines while nobody looks at it.
//
// The colours are xterm's own decorations, not boxes laid over the text (coverSecrets.ts): a letter keeps its place and shape, both renderers
// draw them, and the selection is drawn over them. Only the rows in sight and a few around them have any. A row's decorations hang on one
// marker, so they move with it while output scrolls, and go when it does; a row whose highlights did not change is left alone.
import type { IBuffer, IDecoration, IDisposable, IMarker, ITheme, Terminal } from "@xterm/xterm";
import { NewLines } from "./alerts";
import type { Engine } from "./engine";
import type { Rule, Span } from "./model";
import { Painter, type Paint } from "./paint";
import "./layer.css";

/** Rows above and below the screen that are ready before they scroll into it. */
const AROUND = 12;
/** A line that began above, or goes on below, is followed this far. */
const WRAP_ROWS = 50;
/** Stretches coloured at once. A screen that has more is full of colour already. */
const PIECES_MAX = 1200;
const DRAW_GAP_MS = 40, READ_GAP_MS = 250;

export interface LayerDeps {
  engine: Engine;
  profile: () => string;
  /** The theme it shows now. */
  theme: () => ITheme;
  shown: () => boolean;
  /** Is the person looking at it? */
  looking: () => boolean;
  isTold: (rule: Rule) => boolean;
  tell: (rule: Rule, line: string) => void;
}
interface Row { mark: IMarker; sig: string }
interface Piece { x: number; w: number; span: Span }

export class HighlightLayer {
  private rows: Row[] = [];
  private known = new Map<string, Span[]>();
  private paints = new Map<string, Paint>();
  private painter: Painter | null = null;
  private plain = false;
  private version = -1;
  private readonly offs: IDisposable[];
  private drawTimer: ReturnType<typeof setTimeout> | undefined;
  private drawAt = 0;
  private drawGap = DRAW_GAP_MS;
  private readonly fresh: NewLines;
  private readTimer: ReturnType<typeof setTimeout> | undefined;
  private readGap = READ_GAP_MS;
  /** Chunks on their way that were printed earlier. */
  private late = 0;
  private gone = false;
  /** The person was looking at it, when last asked. */
  seen = false;

  constructor(private readonly term: Terminal, private readonly d: LayerDeps) {
    this.fresh = new NewLines((row) => { const b = term.buffer.normal, now = term.buffer.active; return now.type === "alternate" ? null : term.registerMarker(row - (b.baseY + b.cursorY)); });
    this.offs = [
      term.onWriteParsed(() => this.soon()),
      term.onRender(() => this.soon()),
      term.onResize(() => { this.wipe(); this.soon(); }),
      // A full-screen program has rows of its own: what was on the others must not colour them.
      term.buffer.onBufferChange(() => { this.wipe(); this.soon(); }),
    ];
    this.looked();
    this.draw();
  }

  // ---- drawing

  /** Draw now, or as soon as the last drawing is long enough ago for output not to wait for this. */
  private soon(): void {
    if (this.drawTimer !== undefined || this.gone || !this.d.shown()) return;
    const wait = this.drawAt + this.drawGap - performance.now();
    if (wait <= 0) this.draw(); else this.drawTimer = setTimeout(() => { this.drawTimer = undefined; if (!this.gone && this.d.shown()) this.draw(); }, wait);
  }
  private wipe(): void { for (const r of this.rows) r.mark.dispose(); this.rows = []; }
  /** Other colours, or other rules: everything again. */
  refresh(): void { this.painter = null; this.version = -1; this.soon(); }
  /** The find bar marks what it found with grounds of its own. */
  finding(on: boolean): void { if (this.plain === on) return; this.plain = on; this.refresh(); }

  private draw(): void {
    const from = performance.now(), list = this.d.engine.for(this.d.profile()).all;
    if (this.version !== this.d.engine.version || !this.painter) { this.wipe(); this.known.clear(); this.paints.clear(); this.painter = new Painter(this.d.theme(), this.plain); this.version = this.d.engine.version; }
    if (list.length) this.lay(list); else this.wipe();
    this.drawAt = performance.now();
    this.drawGap = Math.max(DRAW_GAP_MS, (this.drawAt - from) * 10);
  }

  private lay(list: ReturnType<Engine["for"]>["all"]): void {
    const b = this.term.buffer.active, { rows, cols } = this.term;
    const top = Math.max(0, b.viewportY - AROUND), bottom = Math.min(b.length, b.viewportY + rows + AROUND);
    const had = new Map<number, Row>();
    for (const r of this.rows) if (!r.mark.isDisposed && r.mark.line >= 0) { if (had.has(r.mark.line)) r.mark.dispose(); else had.set(r.mark.line, r); }
    const next: Row[] = [], known = new Map<string, Span[]>();
    let row = top, left = PIECES_MAX;
    while (row > 0 && top - row < WRAP_ROWS && b.getLine(row)?.isWrapped) row--;
    while (row < bottom) {
      const { text, starts } = readLine(b, row, Math.min(b.length, bottom + WRAP_ROWS));
      const spans = text.trim() ? (known.get(text) ?? this.known.get(text) ?? this.d.engine.spans(list, text)) : [];
      if (spans.length) {
        known.set(text, spans);
        for (let k = 0; k < starts.length && left > 0; k++) {
          const y = row + k, start = starts[k]!, stop = starts[k + 1] ?? text.length;
          if (y < top || y >= bottom) continue;
          const pieces = piecesOf(b, y, spans, start, stop, cols).slice(0, left);
          if (!pieces.length) continue;
          left -= pieces.length;
          const sig = pieces.map((p) => `${p.x} ${p.w} ${p.span.rule.id} ${p.span.ground?.id ?? ""}`).join();
          const was = had.get(y);
          if (was?.sig === sig) { had.delete(y); next.push(was); continue; }
          const made = this.make(b, y, pieces);
          if (made) next.push({ mark: made, sig });
        }
      }
      row += starts.length;
    }
    for (const r of had.values()) r.mark.dispose();
    this.rows = next;
    this.known = known;
  }

  private make(b: IBuffer, y: number, pieces: readonly Piece[]): IMarker | null {
    const mark = this.term.registerMarker(y - (b.baseY + b.cursorY));
    if (!mark) return null;
    for (const { x, w, span } of pieces) {
      const id = `${span.rule.id} ${span.ground?.id ?? ""}`;
      let paint = this.paints.get(id);
      if (!paint) { paint = this.painter!.of(span); this.paints.set(id, paint); }
      const { fg, bg, under } = paint;
      const deco = this.term.registerDecoration({ marker: mark, x, width: w, ...(fg ? { foregroundColor: fg } : {}), ...(bg ? { backgroundColor: bg } : {}) });
      if (deco && under) this.underline(deco, mark, under);
    }
    return mark;
  }
  private underline(deco: IDecoration, mark: IMarker, color: string): void {
    deco.onRender((el) => {
      el.classList.add("hl-under");
      el.style.setProperty("--hl", color);
      const b = this.term.buffer.active, y = mark.line - b.viewportY;
      // xterm hides these in a full-screen program and stops placing them; the colours of letters it draws there too.
      if (b.type === "alternate" && y >= 0 && y < this.term.rows) { el.style.display = "block"; el.style.top = `${y * parseFloat(el.style.height)}px`; }
    });
  }

  // ---- new lines, while nobody looks

  /** Output is about to be written. `late`: it was printed earlier (what a link sends first, or after it was lost). */
  chunk(late: boolean): void { if (late) { this.late++; clearTimeout(this.readTimer); this.readTimer = undefined; } }
  /** ... and now it is on the screen. */
  parsed(late: boolean): void {
    if (late) this.late = Math.max(0, this.late - 1);
    if (!this.d.engine.for(this.d.profile()).tell.length) return;
    if (late) { this.looked(); return; }
    if (!this.late) this.readTimer ??= setTimeout(() => { this.readTimer = undefined; if (!this.gone) this.read(); }, this.readGap);
  }
  /** The person looks at it now, or did until now: what is there is not new. */
  looked(): void {
    clearTimeout(this.readTimer);
    this.readTimer = undefined;
    if (this.d.engine.for(this.d.profile()).tell.length) this.fresh.baseline(this.term.buffer.active);
  }
  private read(): void {
    const from = performance.now(), b = this.term.buffer.active;
    let waiting = this.d.engine.for(this.d.profile()).tell.filter((m) => !this.d.isTold(m.rule));
    // Everything was told already, so nothing is looked for until the person has been here.
    if (this.d.looking() || !waiting.length) this.fresh.baseline(b);
    else for (const { text, old } of this.fresh.take(b)) {
      // One line, one alert: of the first highlight it matches.
      const hit = waiting.find((m) => this.d.engine.find(m, text).some((r) => r[1] > old));
      if (!hit) continue;
      this.d.tell(hit.rule, text);
      waiting = waiting.filter((m) => m !== hit);
      if (!waiting.length) break;
    }
    this.readGap = Math.max(READ_GAP_MS, (performance.now() - from) * 20);
  }

  dispose(): void {
    this.gone = true;
    clearTimeout(this.drawTimer); clearTimeout(this.readTimer);
    for (const o of this.offs) o.dispose();
    this.wipe();
    this.fresh.dispose();
  }
}

/** One line of the program from its rows, starting at `row`, and where each row starts in it. */
export function readLine(b: Pick<IBuffer, "getLine">, row: number, end: number): { text: string; starts: number[] } {
  const starts: number[] = [];
  let text = "";
  for (let i = row; i < end; i++) {
    const line = b.getLine(i), below = i + 1 < end ? b.getLine(i + 1) : undefined, wraps = !!below?.isWrapped;
    starts.push(text.length);
    let part = line?.translateToString(!wraps) ?? "";
    // A wide letter that did not fit left the last place empty: that is no space between two words.
    if (wraps && line && below.getCell(0)?.getWidth() === 2 && !line.getCell(line.length - 1)?.getChars() && line.getCell(line.length - 1)?.getWidth() === 1) part = part.slice(0, -1);
    text += part;
    if (!wraps) break;
  }
  return { text, starts: starts.length ? starts : [0] };
}

/** Where the spans lie in one row: a wide letter fills two places, a joined one none of its own. */
export function piecesOf(b: Pick<IBuffer, "getLine">, y: number, spans: readonly Span[], start: number, stop: number, cols: number): Piece[] {
  const here = spans.filter((s) => s.from < stop && s.to > start), line = b.getLine(y), out: Piece[] = [];
  if (!here.length || !line) return out;
  let at = start, i = 0, open: Piece | null = null;
  for (let x = 0; x < cols && at < stop && i < here.length; x++) {
    const cell = line.getCell(x), width = cell?.getWidth() ?? 1;
    if (width === 0) continue;
    const next = at + (cell?.getChars().length || 1);
    while (i < here.length && here[i]!.to <= at) { i++; open = null; }
    const s = here[i];
    if (s && s.from < next) {
      const w = Math.min(width, cols - x);
      if (open) open.w = x + w - open.x; else { open = { x, w, span: s }; out.push(open); }
    }
    at = next;
  }
  return out;
}
