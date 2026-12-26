// Sixel pictures (DEC's own format: `ESC P … q … ESC \`), in plain JavaScript. Each letter is a column of six dots.
//
// Read twice: once for the size, which costs nothing whatever it says, and once to paint, when that size is one Mini draws.
import { tooLarge } from "./format";

export interface Dots { width: number; height: number; /** Red, green, blue and see-through for each dot. */ rgba: Uint8ClampedArray; /** How tall a dot is for its width. */ tall: number }

/** The sixteen colours a VT340 starts with, in percent. */
const FIRST = [[0, 0, 0], [20, 20, 80], [80, 13, 13], [20, 80, 20], [80, 20, 80], [20, 80, 80], [80, 80, 20], [53, 53, 53], [26, 26, 26], [33, 33, 60], [60, 26, 26], [33, 60, 33], [60, 33, 60], [33, 60, 60], [60, 60, 33], [80, 80, 80]] as const;
const MAX_COLOURS = 65_536;
const pc = (n: number) => Math.round((Math.min(100, n) * 255) / 100);

/** DEC's hue, lightness, saturation: blue is at 0 degrees. */
function hls(h: number, l: number, s: number): [number, number, number] {
  const L = Math.min(100, l) / 100, S = Math.min(100, s) / 100, H = (((h + 240) % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * L - 1)) * S, x = c * (1 - Math.abs(((H / 60) % 2) - 1)), m = L - c / 2;
  const [r, g, b] = H < 60 ? [c, x, 0] : H < 120 ? [x, c, 0] : H < 180 ? [0, c, x] : H < 240 ? [0, x, c] : H < 300 ? [x, 0, c] : [c, 0, x];
  return [pc((r! + m) * 100), pc((g! + m) * 100), pc((b! + m) * 100)];
}

interface Sink { put(x: number, y: number, n: number, bits: number): void; colour(p: number[]): void; raster(p: number[]): void }

function walk(s: string, to: Sink): void {
  let x = 0, y = 0, i = 0;
  const numbers = (): number[] => {
    const out = [0];
    for (; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 48 && c <= 57) out[out.length - 1] = Math.min(1e6, out[out.length - 1]! * 10 + c - 48);
      else if (c === 59) { if (out.length < 8) out.push(0); else return out; }
      else break;
    }
    return out;
  };
  while (i < s.length) {
    const c = s.charCodeAt(i++);
    if (c >= 63 && c <= 126) { to.put(x, y, 1, c - 63); x++; }
    else if (c === 33) { // !n: the next letter n times
      const n = Math.max(1, numbers()[0]!), d = s.charCodeAt(i);
      if (d >= 63 && d <= 126) { i++; to.put(x, y, n, d - 63); x += n; }
    } else if (c === 35) to.colour(numbers());
    else if (c === 36) x = 0;
    else if (c === 45) { x = 0; y += 6; }
    else if (c === 34) to.raster(numbers());
  }
}

/** The picture, "large" when it is one Mini does not draw, or null when there is nothing in it. `clear`: dots nobody painted are see-through. */
export function readSixel(s: string, clear: boolean): Dots | "large" | null {
  let width = 0, height = 0, tall = 1, said: [number, number] = [0, 0];
  walk(s, {
    put: (x, y, n, bits) => { if (!bits) return; width = Math.max(width, x + n); height = Math.max(height, y + 32 - Math.clz32(bits)); },
    colour: () => {},
    raster: (p) => { if (p[0] && p[1]) tall = Math.min(8, Math.max(1 / 8, p[0] / p[1])); said = [p[2] ?? 0, p[3] ?? 0]; },
  });
  if (!width || !height) return null;
  width = Math.max(width, said[0]); height = Math.max(height, said[1]);
  if (tooLarge(width, height)) return "large";
  const rgba = new Uint8ClampedArray(width * height * 4);
  const map: (readonly [number, number, number])[] = FIRST.map(([r, g, b]) => [pc(r), pc(g), pc(b)] as const);
  if (!clear) { const [r, g, b] = map[0]!; for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; } }
  let ink = map[0]!, left = width * height * 8 + 1_000_000; // painting the same dots over and over ends here
  walk(s, {
    put: (x, y, n, bits) => {
      if (!bits || left <= 0) return;
      for (let k = 0; k < 6; k++) {
        if (!(bits & (1 << k))) continue;
        left -= n;
        for (let i = ((y + k) * width + x) * 4, end = i + n * 4; i < end; i += 4) { rgba[i] = ink[0]; rgba[i + 1] = ink[1]; rgba[i + 2] = ink[2]; rgba[i + 3] = 255; }
      }
    },
    colour: (p) => {
      const n = p[0]! % MAX_COLOURS;
      if (p.length >= 5) map[n] = p[1] === 1 ? hls(p[2]!, p[3]!, p[4]!) : [pc(p[2]!), pc(p[3]!), pc(p[4]!)];
      ink = map[n] ?? map[0]!;
    },
    raster: () => {},
  });
  return { width, height, rgba, tall };
}
