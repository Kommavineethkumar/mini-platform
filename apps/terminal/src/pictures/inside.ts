// The few things a picture needs from inside xterm, which it does not offer to others: to move the cursor and to empty cells while
// it is reading a sequence (a `write` from there would come after everything already waiting), and the size of a cell. xterm's own
// picture addon does the same. All of it is looked for first: a version without it shows no pictures and is otherwise untouched.
import type { Terminal } from "@xterm/xterm";

interface Line { replaceCells(start: number, end: number, fill: unknown): void }
interface Buf { x: number; y: number; ybase: number; lines: { get(i: number): Line | undefined }; getNullCell(attr?: unknown): unknown }
interface Core {
  buffer: Buf;
  _inputHandler: { lineFeed(): unknown };
  _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } };
}
export interface Inside {
  /** The active buffer, with the cursor in it. */
  readonly buffer: Buf;
  lineFeed(): void;
  /** Empty `n` cells of the cursor's row from column `x`. */
  empty(x: number, n: number): void;
  cell(): { w: number; h: number } | null;
}

export function inside(term: Terminal): Inside | null {
  const core = (term as unknown as { _core?: Core })._core;
  if (!core || typeof core._inputHandler?.lineFeed !== "function" || typeof core.buffer?.y !== "number" || typeof core.buffer.lines?.get !== "function" || typeof core.buffer.getNullCell !== "function") return null;
  return {
    get buffer() { return core.buffer; },
    lineFeed: () => { core._inputHandler.lineFeed(); },
    empty: (x, n) => { const b = core.buffer; b.lines.get(b.ybase + b.y)?.replaceCells(x, Math.min(term.cols, x + n), b.getNullCell()); },
    cell: () => { const c = core._renderService?.dimensions?.css?.cell; return c && c.width > 0 && c.height > 0 ? { w: c.width, h: c.height } : null; },
  };
}
