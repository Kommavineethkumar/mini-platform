// Make a PDF smaller (Labs): one picture of a PDF, looked at for what it is and written again in several sizes, from "not one
// dot changed" to "black and white". A scanned page of print needs sharp edges and few colours, a photo neither, so each has
// a ladder of its own. How much of it is taken is decided elsewhere (fit.ts). Nothing here knows of PDFs or of a screen.
import { lightOf, looksPrinted, paperRow, type Light } from "../../papers/tone";
import { deflate, lessRows, plainRows, unflate, type Rows } from "../pdf/unpack";
import { writeFax } from "./fax";
import { deepFor, inFew, packDots, paperOf, type Few } from "./few";
import { writeJpeg } from "./jpeg";
import { fewer, greyOf, lightAt, shrink, shrinker, type Raster } from "./raster";

/** How a picture lies in the file. */
export type Packed =
  | { how: "jpeg"; bytes: Uint8Array; parts: 1 | 3 }
  | { how: "plain" | "flate"; bytes: Uint8Array; rows?: Rows; bits: 1 | 2 | 4 | 8 | 16; parts: 1 | 3; /** The colours its numbers stand for, three bytes (or one) each. */ palette?: Uint8Array; paletteParts?: 1 | 3 };
export interface Picture {
  w: number; h: number; packed: Packed;
  /** Turned over: least is most. */
  over?: boolean;
  /** Has a say in its numbers that is more than that, so they may be packed again but not changed. */
  fixed?: boolean;
  /** How large it is drawn at most, in points. Without it nothing is known, and no dot is given up. */
  drawn?: { w: number; h: number };
  /** It says how much of another picture shows. */
  veil?: boolean;
  /** How much of each of its dots shows. */
  clear?: Picture;
  /** Grey may be written as grey: its colours are plain red, green and blue. */
  plain?: boolean;
  /** What it weighs now. */
  bytes: number;
}
export type Kind = "print" | "mixed" | "photo" | "drawing" | "veil";
export interface Rung {
  /** The same for the same way of writing it, so it can be made again. */
  key: string;
  /** 0: nothing changed. More is worse; from 40 it is black and white. */
  loss: number;
  w: number; h: number;
  /**
   * How the bytes are to be read. `space`: what the numbers (or the colours in `palette`) mean, as before or plain grey.
   * `asWas`: they are the same numbers as before, so what the file says about them still holds.
   */
  write: { filter: "jpeg" | "flate" | "fax"; bits: 1 | 2 | 4 | 8; parts: 1 | 3; space: "same" | "grey"; asWas?: true; palette?: Uint8Array; rows?: 15 };
  size: number;
  bytes: Uint8Array;
}
export interface Crunched { kind: Kind; /** It has colour worth missing. */ colour: boolean; rungs: Rung[] }

/** The most dots that are opened: more does not fit in memory beside everything else. */
export const MOST_DOTS = 60_000_000;
const INCH = 72;

/** Opens a JPEG and hands it over a band at a time, four bytes a dot, as a canvas gives it. Handed in, as it needs a browser. */
export type OpenJpeg = (bytes: Uint8Array, w: number, h: number, band: (rgba: ArrayLike<number>, count: number) => void) => Promise<void>;

const loose = (data: Uint8Array, w: number, h: number, parts: number, bits: number): Uint8Array => {
  if (bits === 8) return data;
  const stride = Math.ceil((w * parts * bits) / 8), out = new Uint8Array(w * h * parts);
  if (bits === 16) { for (let y = 0, to = 0; y < h; y++) for (let x = 0; x < w * parts; x++) out[to++] = data[y * stride + x * 2]; return out; }
  const each = 8 / bits, mask = (1 << bits) - 1;
  for (let y = 0, to = 0; y < h; y++) for (let x = 0; x < w * parts; x++) out[to++] = (data[y * stride + Math.floor(x / each)] >> (8 - bits - (x % each) * bits)) & mask;
  return out;
};

async function numbers({ packed, w, h }: Picture): Promise<Uint8Array | undefined> {
  if (packed.how === "jpeg") return undefined;
  const row = Math.ceil((w * packed.parts * packed.bits) / 8), out = packed.how === "flate" ? await unflate(packed.bytes) : packed.bytes, data = out && packed.rows ? plainRows(out, packed.rows) : out;
  // Cut short: the rest would be made up.
  return data && data.length >= row * h ? data.subarray(0, row * h) : undefined;
}

/** The picture in one byte a part, at most `most` dots to the inch where it is drawn largest. */
async function open(picture: Picture, data: Uint8Array | undefined, w: number, h: number, jpeg: OpenJpeg): Promise<Raster | undefined> {
  const { packed } = picture, clear = picture.clear && await veilOf(picture.clear, picture.w, picture.h, jpeg);
  if (packed.how === "jpeg") {
    const into = shrinker({ w: picture.w, h: picture.h, parts: packed.parts }, w, h);
    let row = 0;
    await jpeg(packed.bytes, picture.w, picture.h, (rgba, count) => { into.rows(rgba, count, 4, clear?.subarray(row * picture.w)); row += count; });
    return row < picture.h ? undefined : turned(into.done(), picture.over);
  }
  if (!data) return undefined;
  const { bits, parts, palette, paletteParts } = packed, all = loose(data, picture.w, picture.h, parts, bits);
  let full: Raster = { data: all, w: picture.w, h: picture.h, parts };
  if (palette) {
    const each = paletteParts ?? 3, out = new Uint8Array(picture.w * picture.h * each);
    for (let i = 0; i < all.length; i++) for (let p = 0; p < each; p++) out[i * each + p] = palette[all[i] * each + p] ?? 0;
    full = { data: out, w: picture.w, h: picture.h, parts: each };
  } else if (bits < 8) { const most = (1 << bits) - 1; for (let i = 0; i < all.length; i++) all[i] = (all[i] * 255) / most; }
  if (clear) { const into = shrinker(full, w, h); into.rows(full.data, full.h, full.parts, clear); return turned(into.done(), picture.over); }
  return turned(shrink(full, w, h), picture.over);
}
const turned = (raster: Raster, over: boolean | undefined): Raster => { if (over) { const data = raster.data.slice(); for (let i = 0; i < data.length; i++) data[i] = 255 - data[i]; return { ...raster, data }; } return raster; };

/** How much shows of each dot of a picture of another size. */
async function veilOf(veil: Picture, w: number, h: number, jpeg: OpenJpeg): Promise<Uint8Array | undefined> {
  if (veil.w * veil.h > MOST_DOTS) return undefined;
  const own = await open(veil, await numbers(veil), veil.w, veil.h, jpeg);
  if (own?.parts !== 1) return undefined;
  if (own.w === w && own.h === h) return own.data;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { const row = Math.floor((y * own.h) / h) * own.w; for (let x = 0; x < w; x++) out[y * w + x] = own.data[row + Math.floor((x * own.w) / w)]; }
  return out;
}

// ---- what it is ----

const TILE = 16;
export interface Look { kind: Exclude<Kind, "veil">; colour: boolean; /** Print, with the light falling unevenly on it. */ bent: boolean; few: (most: number) => Few; light: () => Light; most: number }

/** Print, a photo, or both on one page: told by whether a few colours are enough, part by part. */
export function lookAt(raster: Raster): Look {
  const paper = paperOf(raster), clean = paper.grain < 0.7, few = inFew(raster, paper), most = clean ? 64 : 16, tried = few(most), { w, h } = raster;
  const small = shrink(raster, fewer(w, Math.max(200, w * Math.min(1, 640 / Math.max(w, h)))), fewer(h, Math.max(200, h * Math.min(1, 640 / Math.max(w, h))))), rgba = new Uint8ClampedArray(small.w * small.h * 4);
  for (let i = 0; i < small.w * small.h; i++) { for (let c = 0; c < 3; c++) rgba[i * 4 + c] = small.data[i * small.parts + (small.parts === 3 ? c : 0)]; rgba[i * 4 + 3] = 255; }
  const { share, tiles, colour } = spoiled(raster, paper, tried), page = { rgba, w: small.w, h: small.h };
  let light: Light | undefined;
  const lit = () => (light ??= lightOf(page)), as = (kind: Look["kind"], bent = false): Look => ({ kind, bent, colour: colour > tiles * 0.002 || colour > 6, few, light: lit, most });
  if (share < SPOILED && paper.share > (clean ? 0.35 : 0.6)) return clean ? as("drawing") : as("print", uneven(lit()));
  if (w <= 200 || h <= 200 || !looksPrinted(page, 0.002)) return as("photo");
  // Looked at once more as if the light were even: a page with a shadow over it is still print.
  const even = evened(page, lit()), ground = paperOf(even), shaded = shades(lit());
  // Paper in the shade is still paper. What is far darker is the sea under a sky.
  if (shaded(0.05) > shaded(0.95) * 0.5 && ground.share > 0.6 && spoiled(even, ground, inFew(even, ground)(16)).share < SPOILED) return as("print", true);
  return as(paper.share > 0.4 || ground.share > 0.4 ? "mixed" : "photo");
}
const SPOILED = 0.015;
/** A page with more colour than this says something with it, as a list with red and green marks does. It never becomes black and white. */
const COLOURFUL = 0.01;

/** The part of the page a few colours are not enough for, and how many parts have strong colour. */
function spoiled({ data, w, h, parts }: Raster, paper: ReturnType<typeof paperOf>, tried: Few): { share: number; tiles: number; colour: number } {
  const most = paper.grain < 0.7 ? 4 : 6.5 + paper.grain * 0.5;
  let bad = 0, tiles = 0, colour = 0;
  for (let ty = 0; ty < h; ty += TILE) for (let tx = 0; tx < w; tx += TILE) {
    let off = 0, inked = 0, n = 0, strong = 0;
    for (let y = ty; y < Math.min(h, ty + TILE); y++) for (let x = tx; x < Math.min(w, tx + TILE); x++, n++) {
      const k = y * w + x, dot = tried.dots[k];
      if (!dot) continue;
      inked++;
      for (let p = 0; p < parts; p++) off += (data[k * parts + p] - tried.colours[dot * parts + p]) ** 2;
      if (parts === 3) {
        // Colour is what differs from grey by more than the paper itself does.
        const r = data[k * 3] - paper.colour[0], g = data[k * 3 + 1] - paper.colour[1], b = data[k * 3 + 2] - paper.colour[2];
        if (Math.max(r, g, b) - Math.min(r, g, b) > 48) strong++;
      }
    }
    tiles++;
    if (strong > n * 0.12) colour++;
    if (inked > n * 0.3 && Math.sqrt(off / (inked * parts)) > most) bad++;
  }
  return { share: bad / Math.max(1, tiles), tiles, colour };
}
/** The page as it would look with the same light all over it. */
function evened({ rgba, w, h }: { rgba: Uint8ClampedArray; w: number; h: number }, light: Light): Raster {
  const data = new Uint8Array(w * h * 3), row = new Float32Array(w * 3);
  for (let y = 0; y < h; y++) { paperRow(light, w, h, y, row); for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = Math.min(255, (rgba[(y * w + x) * 4 + c] / row[x * 3 + c]) * 240); }
  return { data, w, h, parts: 3 };
}

/** Print as ink on nothing. The light of each part of the page is taken into account, so a shadow stays paper. */
function inkOf(raster: Raster, look: Look): Uint8Array {
  const light = look.light(), { data, w, h, parts } = raster, row = new Float32Array(w * 3), stride = (w + 7) >> 3, bits = new Uint8Array(stride * h), cut = light.ink + (light.white - light.ink) * 0.68;
  for (let y = 0; y < h; y++) {
    paperRow(light, w, h, y, row);
    for (let x = 0; x < w; x++) if (lightAt(data, y * w + x, parts) * 256 < cut * (row[x * 3] * 77 + row[x * 3 + 1] * 151 + row[x * 3 + 2] * 28)) bits[y * stride + (x >> 3)] |= 128 >> (x & 7);
  }
  return bits;
}

// ---- the ladders ----

type Step = { dpi: number; loss: number } & ({ as: "jpeg"; quality: number } | { as: "few"; most: number } | { as: "ink" });
/** No ladder has more dots to the inch: a page is made smaller once, from what it was, and not twice. */
const TOP = 200;
const INK: Step = { dpi: 200, loss: 40, as: "ink" };
export const LADDERS: Record<Exclude<Kind, "veil">, readonly Step[]> = {
  print: [{ dpi: 200, loss: 3, as: "few", most: 16 }, { dpi: 150, loss: 9, as: "few", most: 16 }, { dpi: 150, loss: 14, as: "few", most: 8 }, { dpi: 150, loss: 24, as: "few", most: 4 }, INK],
  drawing: [{ dpi: 200, loss: 3, as: "few", most: 64 }, { dpi: 150, loss: 9, as: "few", most: 64 }, { dpi: 150, loss: 14, as: "few", most: 16 }, { dpi: 120, loss: 24, as: "few", most: 16 }],
  mixed: [{ dpi: 200, loss: 3, as: "jpeg", quality: 76 }, { dpi: 170, loss: 8, as: "jpeg", quality: 66 }, { dpi: 150, loss: 14, as: "jpeg", quality: 56 }, { dpi: 130, loss: 24, as: "jpeg", quality: 48 }, { dpi: 115, loss: 36, as: "jpeg", quality: 40 }],
  photo: [{ dpi: 200, loss: 1, as: "jpeg", quality: 86 }, { dpi: 150, loss: 4, as: "jpeg", quality: 78 }, { dpi: 150, loss: 8, as: "jpeg", quality: 64 }, { dpi: 125, loss: 14, as: "jpeg", quality: 58 }, { dpi: 105, loss: 22, as: "jpeg", quality: 52 }, { dpi: 90, loss: 32, as: "jpeg", quality: 45 }, { dpi: 75, loss: 44, as: "jpeg", quality: 40 }],
};
/** "For reading on a screen" takes what loses no more than this. */
export const SCREEN_LOSS = 4;
/** A rung has to weigh this much less than a better one, or it is not worth what it costs. */
const WORTH = 0.92;

/** Written with the fewest numbers, with every dot as it is. */
async function exact({ packed, w, h, plain, fixed, over, veil, drawn }: Picture, data: Uint8Array): Promise<Rung[]> {
  if (packed.how === "jpeg" || packed.bits === 16) return [];
  const { bits, parts, palette } = packed, out: Rung[] = [], base = { key: "same", loss: 0, w, h };
  const put = (write: Rung["write"], bytes: Uint8Array) => out.push({ ...base, write, bytes, size: bytes.length });
  if (bits === 1 && parts === 1) {
    // 1 is ink for the way it is written: what the numbers mean stays as the file says it.
    const ink = data.slice();
    for (let i = 0; i < ink.length; i++) ink[i] ^= 255;
    put({ filter: "fax", bits, parts, space: "same", asWas: true }, writeFax(ink, w, h));
  }
  const row = Math.ceil((w * parts * bits) / 8);
  put({ filter: "flate", bits, parts, space: "same", asWas: true }, await deflate(data));
  if (bits === 8 && !palette) { const rows = lessRows(data, row, parts); put({ filter: "flate", bits, parts, space: "same", asWas: true, rows: 15 }, await deflate(rows)); }
  if (bits === 8 && !palette && !fixed && !over && !veil && drawn) {
    const grey = plain && greyOf({ data, w, h, parts }, 0);
    if (grey) { put({ filter: "flate", bits, parts: 1, space: "grey" }, await deflate(grey.data)); put({ filter: "flate", bits, parts: 1, space: "grey", rows: 15 }, await deflate(lessRows(grey.data, w, 1))); }
    const few = grey ? undefined : colours({ data, w, h, parts });
    if (few) { const deep = deepFor(few.colours.length / 3); put({ filter: "flate", bits: deep, parts: 1, space: "same", palette: few.colours }, await deflate(packDots(few.dots, w, h, deep))); }
  }
  return out.sort((a, b) => a.size - b.size).slice(0, 1);
}
/** All its colours, when there are no more than 256. */
function colours({ data, w, h, parts }: Raster): { dots: Uint8Array; colours: Uint8Array } | undefined {
  if (parts === 1) return undefined;
  const known = new Map<number, number>(), dots = new Uint8Array(w * h);
  for (let i = 0, k = 0, last = -1, of = 0; k < dots.length; i += 3, k++) {
    const v = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (v !== last) { last = v; const had = known.get(v); if (had === undefined) { if (known.size === 256) return undefined; of = known.size; known.set(v, of); } else of = had; }
    dots[k] = of;
  }
  return { dots, colours: Uint8Array.from([...known.keys()].flatMap((v) => [v >> 16, (v >> 8) & 255, v & 255])) };
}

async function fewRung(few: Few, w: number, h: number, space: Rung["write"]["space"]): Promise<Pick<Rung, "write" | "bytes">> {
  const deep = deepFor(few.colours.length / few.parts);
  return { write: { filter: "flate", bits: deep, parts: 1, space, palette: few.colours }, bytes: await deflate(packDots(few.dots, w, h, deep)) };
}

/**
 * All ways of writing the picture that are worth it, best first, the lightest last. The picture as it is counts as the first and is
 * not among them. `rest` is awaited between the steps, so a page that does this itself stays alive.
 */
export async function crunch(picture: Picture, jpeg: OpenJpeg, rest: () => Promise<void> = async () => {}, only?: string): Promise<Crunched | undefined> {
  const { w, h, drawn, fixed, veil } = picture;
  if (w * h > MOST_DOTS || w < 1 || h < 1) return undefined;
  const data = await numbers(picture);
  if (picture.packed.how !== "jpeg" && !data) return undefined;
  const rungs = data && (!only || only === "same") ? await exact(picture, data) : [];
  await rest();
  const done = (kind: Kind, colour: boolean): Crunched => {
    // Each has to be lighter than all that are better.
    let least = picture.bytes;
    return { kind, colour, rungs: only ? rungs : rungs.sort((a, b) => a.loss - b.loss || a.size - b.size).filter((rung) => { const worth = rung.size < least * (rung.loss ? WORTH : 0.98); if (worth) least = rung.size; return worth; }) };
  };
  if (only === "same" || !drawn || fixed) return done("drawing", true);
  const across = (dpi: number) => ({ w: fewer(w, (drawn.w / INCH) * dpi), h: fewer(h, (drawn.h / INCH) * dpi) });
  const put = (key: string, loss: number, at: { w: number; h: number }, made: Pick<Rung, "write" | "bytes">) => rungs.push({ key, loss, ...at, ...made, size: made.bytes.length });

  if (veil) {
    for (const [dpi, loss, quality] of [[200, 2, 90], [150, 4, 84], [110, 14, 76]] as const) {
      const at = across(dpi), key = `veil ${dpi}`;
      if (only && only !== key) continue;
      const raster = await open(picture, data, at.w, at.h, jpeg);
      if (raster?.parts !== 1) return done("veil", false);
      // Turned back: what its numbers mean is left as it was.
      const as = turned(raster, picture.over), flat = await deflate(lessRows(as.data, at.w, 1)), soft = writeJpeg(as, quality);
      put(key, loss, at, flat.length <= soft.length * 1.1 ? { write: { filter: "flate", bits: 8, parts: 1, space: "same", asWas: true, rows: 15 }, bytes: flat } : { write: { filter: "jpeg", bits: 8, parts: 1, space: "same", asWas: true }, bytes: soft });
      await rest();
    }
    return done("veil", false);
  }
  // Dots that are only black or white and lie as close as in a newspaper picture turn to mud when they are made fewer.
  if (data && picture.packed.how !== "jpeg" && picture.packed.bits === 1 && restless(data, w, h)) return done("drawing", false);

  const top = across(TOP), first = await open(picture, data, top.w, top.h, jpeg);
  if (!first) return done("photo", true);
  await rest();
  // Only where nobody could tell: warm paper stays warm.
  const plainGrey = picture.plain && first.parts === 3 ? greyOf(first, 5) : undefined, full = plainGrey ?? first, space = plainGrey ? "grey" as const : "same" as const;
  const held = new Map<string, { raster: Raster; look?: Look }>(), at = (dpi: number) => {
    const size = across(dpi), key = `${size.w} ${size.h}`, had = held.get(key);
    if (had) return had;
    const made: { raster: Raster; look?: Look } = { raster: shrink(full, size.w, size.h) };
    held.set(key, made);
    return made;
  };
  const main = at(TOP), look = lookAt(main.raster);
  main.look = look;
  await rest();
  // Light that falls unevenly would leave stripes in few colours. As ink it can still be read.
  const { bent } = look;
  const two = picture.packed.how !== "jpeg" && picture.packed.bits === 1, asInk = drawn.w > 140 && drawn.h > 140 && !picture.clear && main.raster.w > 300 && look.few(16).strong < COLOURFUL;
  const ladder = (two ? [INK] : bent ? [...LADDERS.mixed, INK] : LADDERS[look.kind]).filter((step) => asInk || step !== INK);
  for (const step of ladder) {
    const key = `${step.as} ${step.dpi} ${"quality" in step ? step.quality : "most" in step ? step.most : ""}`;
    if (only && only !== key) continue;
    const here = at(step.dpi), { raster } = here;
    if (step.as === "jpeg") put(key, step.loss, raster, { write: { filter: "jpeg", bits: 8, parts: raster.parts, space }, bytes: writeJpeg(raster, step.quality, look.kind === "mixed" && look.colour) });
    else if (step.as === "few") {
      here.look ??= { ...look, few: inFew(raster) };
      // A red mark stays red: where these are too few to tell colours apart, it gets twice as many.
      let few = here.look.few(step.most);
      for (let most = step.most * 2; few.faded > 0.25 && most <= 16; most *= 2) few = here.look.few(most);
      put(key, step.loss, raster, await fewRung(few, raster.w, raster.h, space));
    } else put(key, step.loss, raster, { write: { filter: "fax", bits: 1, parts: 1, space: "grey" }, bytes: writeFax(inkOf(raster, look), raster.w, raster.h) });
    await rest();
  }
  return done(look.kind, look.colour);
}

function restless(data: Uint8Array, w: number, h: number): boolean {
  const stride = (w + 7) >> 3;
  let turns = 0, n = 0;
  for (let y = 0; y < h; y += 3) for (let i = 0; i < stride; i++) { const v = data[y * stride + i], d = (v ^ (v >> 1)) & 127; n += 7; for (let k = d; k; k &= k - 1) turns++; }
  return turns > n * 0.14;
}
/** How light the paper is, from its darkest part (0) to its lightest (1). */
function shades({ paper }: Light): (part: number) => number {
  const all = Float32Array.from({ length: paper.length / 3 }, (_, c) => paper[c * 3 + 1]).sort();
  return (part) => all[Math.floor((all.length - 1) * part)];
}
/** The paper is clearly darker in one part of the page than in another. */
const uneven = (light: Light): boolean => { const shade = shades(light); return shade(0.95) - shade(0.05) > 22; };
