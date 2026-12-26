// Quick look and details (Labs): what the camera wrote into a photo, as facts. The bytes may be anything; the reader (inside/exif.ts)
// checks every place before it looks there. Pure.
import { readExif, type Entry, type Exif, type Tags } from "../inside/exif";
import type { Fact } from "./words";

/** The camera's notes, wherever in the first part of the file they stand (JPEG, HEIC and WebP all write them the same way). */
export function exifIn(b: Uint8Array): Exif | undefined {
  for (let at = b.indexOf(0x45); at >= 0 && at + 14 < b.length; at = b.indexOf(0x45, at + 1)) {
    if (b[at + 1] !== 0x78 || b[at + 2] !== 0x69 || b[at + 3] !== 0x66 || b[at + 4] !== 0 || b[at + 5] !== 0) continue;
    const exif = readExif(b.subarray(at + 6));
    if (exif) return exif;
  }
  return undefined;
}

const neat = (n: number, digits = 1): string => String(Number(n.toFixed(digits)));
/** "1/250 s", "0.5 s", "30 s". */
export const shutter = (s: number): string => s <= 0 ? "" : s < 0.3 ? `1/${Math.round(1 / s)} s` : `${neat(s)} s`;
/** "Canon EOS R6": the make once, though many cameras write it in both places. */
export function cameraName(make: string | undefined, model: string | undefined): string {
  if (!model) return make ?? "";
  const first = make?.split(/[\s,]/)[0] ?? "";
  return !first || model.toLowerCase().startsWith(first.toLowerCase()) ? model : `${first === first.toUpperCase() && first.length > 4 ? first[0] + first.slice(1).toLowerCase() : first} ${model}`;
}

function spot(exif: Exif): Fact | undefined {
  const gps = exif.inside(0x8825), side = (ref: number, at: number, minus: string, most: number): number | undefined => {
    const parts = exif.parts(gps.get(at), 3), word = exif.text(gps.get(ref))?.toUpperCase();
    if (!parts || !word) return undefined;
    const n = (parts[0] ?? 0) + (parts[1] ?? 0) / 60 + (parts[2] ?? 0) / 3600;
    return n > most ? undefined : word.startsWith(minus) ? -n : n;
  };
  const lat = side(1, 2, "S", 90), lon = side(3, 4, "W", 180);
  // A phone that did not know where it was writes zeros.
  if (lat === undefined || lon === undefined || (lat === 0 && lon === 0)) return undefined;
  const text = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  return { key: "spot", label: "Taken at", value: `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? "W" : "E"}`, sub: "Goes along when you share this photo", copy: text };
}

export function cameraFacts(exif: Exif): Fact[] {
  const shot: Tags = exif.inside(0x8769), one = (entry: Entry | undefined) => exif.parts(entry, 1)?.[0], out: Fact[] = [];
  const put = (key: string, label: string, value: string | undefined, sub?: string) => { if (value) out.push({ key, label, value, ...(sub ? { sub } : {}) }); };
  const when = exif.when(shot.get(0x9003)) ?? exif.when(shot.get(0x9004));
  if (when) {
    const { day, time } = when, at = new Date(day.y, day.m - 1, day.d, time?.h ?? 12, time?.min ?? 0, time?.s ?? 0);
    put("taken", "Taken", at.toLocaleString(undefined, time ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }));
  }
  put("camera", "Camera", cameraName(exif.text(exif.main.get(0x010f)), exif.text(exif.main.get(0x0110))));
  put("lens", "Lens", exif.text(shot.get(0xa434)));
  const seconds = one(shot.get(0x829a)), stop = one(shot.get(0x829d)), iso = exif.number(shot.get(0x8827)), mm = one(shot.get(0x920a)), as35 = exif.number(shot.get(0xa405));
  put("exposure", "Exposure", [seconds && seconds > 0 ? shutter(seconds) : "", stop && stop > 0 ? `f/${neat(stop)}` : "", iso ? `ISO ${iso}` : ""].filter(Boolean).join(", "));
  if (mm && mm > 0) put("focal", "Focal length", `${neat(mm)} mm`, as35 && Math.abs(as35 - mm) > 1 ? `Like ${as35} mm on a full-frame camera` : undefined);
  const place = spot(exif);
  if (place) out.push(place);
  return out;
}

const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8), u24le = (b: Uint8Array, at: number) => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const four = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));
/** A WebP picture's size, which photos/facts.ts leaves to the browser. */
export function webpSize(b: Uint8Array): { w: number; h: number } | undefined {
  if (b.length < 30 || four(b, 0) !== "RIFF" || four(b, 8) !== "WEBP") return undefined;
  const kind = four(b, 12);
  if (kind === "VP8X") return { w: u24le(b, 24) + 1, h: u24le(b, 27) + 1 };
  if (kind === "VP8 ") return { w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
  if (kind === "VP8L") { const n = u16le(b, 21) | (u16le(b, 23) << 16); return { w: (n & 0x3fff) + 1, h: ((n >>> 14) & 0x3fff) + 1 }; }
  return undefined;
}
/** The size a drawing (SVG) says it has, or that of its own page. */
export function svgSize(text: string): { w: number; h: number } | undefined {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "", side = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(tag)?.[1]);
  const box = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag), w = side("width") || Number(box?.[1]), h = side("height") || Number(box?.[2]);
  return w > 0 && h > 0 ? { w: Math.round(w), h: Math.round(h) } : undefined;
}
