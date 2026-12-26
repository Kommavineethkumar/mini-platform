// What a terminal shows now, as output that draws the same: where a recording starts, so its first picture is not empty. Reads xterm's
// buffer only. Text the program hid (SGR 8) is drawn as spaces.
import type { IBuffer, IBufferCell } from "@xterm/xterm";

/** A line that began above the screen is followed up this far, so a value cut by the screen's edge is still seen whole. */
const UP = 50;
const ATTRS = [["isBold", 1], ["isDim", 2], ["isItalic", 3], ["isUnderline", 4], ["isBlink", 5], ["isInverse", 7], ["isStrikethrough", 9], ["isOverline", 53]] as const;

const color = (n: number, rgb: boolean, palette: boolean, base: 38 | 48): string =>
  rgb ? `${base};2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}` : palette ? (n < 8 ? `${base - 8 + n}` : n < 16 ? `${base + 52 + n - 8}` : `${base};5;${n}`) : "";

function style(c: IBufferCell): string {
  const out: string[] = ATTRS.filter(([is]) => c[is]()).map(([, n]) => String(n));
  const fg = color(c.getFgColor(), c.isFgRGB(), c.isFgPalette(), 38), bg = color(c.getBgColor(), c.isBgRGB(), c.isBgPalette(), 48);
  if (fg) out.push(fg);
  if (bg) out.push(bg);
  return out.join(";");
}

function drawBuffer(b: IBuffer, rows: number, cols: number): string {
  let from = b.baseY;
  while (from > 0 && b.baseY - from < UP && b.getLine(from)?.isWrapped) from--;
  let last = Math.min(b.length, b.baseY + rows) - 1;
  while (last > b.baseY + b.cursorY && !b.getLine(last)?.translateToString(true)) last--;
  let out = "", now = "";
  const cell = b.getNullCell();
  for (let y = from; y <= last; y++) {
    const line = b.getLine(y);
    const on = b.getLine(y + 1)?.isWrapped === true && y < last;
    let blank = "";
    for (let x = 0; line && x < cols; x++) {
      const c = line.getCell(x, cell);
      if (!c || c.getWidth() === 0) continue;
      const s = style(c), chars = c.isInvisible() ? "" : c.getChars();
      // What is empty to the end of the row is left out: it would only push the cursor on.
      if (!chars && !s && !on) { blank += " "; continue; }
      if (blank) { out += (now ? "\x1b[0m" : "") + blank; blank = ""; now = ""; }
      if (s !== now) { out += `\x1b[0${s ? `;${s}` : ""}m`; now = s; }
      out += chars || " ".repeat(c.getWidth());
    }
    if (now) { out += "\x1b[0m"; now = ""; }
    if (y < last && !on) out += "\r\n";
  }
  return `${out}\x1b[${b.cursorY + 1};${Math.min(b.cursorX, cols - 1) + 1}H`;
}

export function drawScreen(t: { rows: number; cols: number; buffer: { active: IBuffer; normal: IBuffer } }): string {
  const { normal, active } = t.buffer;
  return drawBuffer(normal, t.rows, t.cols) + (active.type === "alternate" ? `\x1b[?1049h\x1b[H${drawBuffer(active, t.rows, t.cols)}` : "");
}
