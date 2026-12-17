import { TOOLBAR_LIMITS } from "@mini/types/toolbar";

const RGB = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
const HEX6 = /^#([0-9a-f]{6})$/i;
const HEX3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;

const byte = (n: number) => n.toString(16).padStart(2, "0");

/**
 * A page's colour as `#rrggbb`, or undefined. Takes the `rgb(r, g, b)` text the page-colour script reads back (and plain hex), and
 * nothing else: no alpha, no functions, no extra text. It does not judge whether the colour is worth showing; the shell owns the look.
 */
export function accentHex(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > TOOLBAR_LIMITS.color) return undefined;
  const text = raw.trim();
  const six = HEX6.exec(text);
  if (six) return `#${six[1]!.toLowerCase()}`;
  const three = HEX3.exec(text);
  if (three) return `#${three[1]}${three[1]}${three[2]}${three[2]}${three[3]}${three[3]}`.toLowerCase();
  const rgb = RGB.exec(text);
  if (!rgb) return undefined;
  const ch = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  if (ch.some((c) => c > 255)) return undefined;
  return `#${ch.map(byte).join("")}`;
}
