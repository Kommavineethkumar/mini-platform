// Pictures ready to send (Labs): from one picture and one plain wish ("for a message", "under 2 MB", "full size, private") to the
// bytes of its copy. The drawing itself is handed in, so every choice here is tested without a browser. Pure.
import { dateBlock, saysNothing, strip, withDate, type Kind, type Taken } from "./blocks";
import type { Says } from "./says";

export type Way = "message" | "form" | "private";
export type OutKind = "jpeg" | "png" | "webp";
export interface Want {
  way: Way;
  /** For a form: every copy stays under this many bytes. */
  limit: number;
  keepDate: boolean;
  kind: "auto" | OutKind;
  /** The longest side, when the person typed one. */
  longest?: number;
}
/** A picture opened to be drawn again, upright. */
export interface Drawing {
  w: number; h: number;
  /** Some of it is see-through. */
  clear: boolean;
  /** Few colours in flat areas: a screenshot, a logo, a chart. */
  flat: boolean;
  /** Written at this size. `quality` counts for JPEG and WebP. */
  write(w: number, h: number, kind: OutKind, quality: number): Promise<Uint8Array>;
  close(): void;
}
/** Opens the bytes, turned by `turn` as cameras write it. */
export type Draw = (bytes: Uint8Array, kind: Kind, turn: number) => Promise<Drawing>;

export interface Made {
  bytes: Uint8Array;
  kind: OutKind;
  w: number; h: number;
  /** "same": not a byte differs. "private": every dot is the same, only the talk is gone. "drawn": saved again. */
  how: "same" | "private" | "drawn";
  /** What the person may want to know, as a sentence. */
  note?: string;
}

/** A reason in words, meant for the person as it is. */
export class ReadyProblem extends Error {}
export class Stopped extends Error {}

export const MESSAGE = { longest: 1600, quality: 0.82, light: 600_000 };
/** The most dots drawn at once, and the longest side a canvas takes. */
export const MOST = { dots: 80_000_000, side: 16_000 };
export const tooManyDots = (w: number, h: number): boolean => w * h > MOST.dots || Math.max(w, h) > MOST.side;
/** Beyond this a smaller file would only look worse than a smaller picture. */
const FLOOR = 0.7, TOP = 0.95, LEAST_SIDE = 320;

/** The size with its longest side at most `longest`, never larger than it was and never nothing. */
export function within(w: number, h: number, longest: number | undefined): { w: number; h: number } {
  const scale = longest ? Math.min(1, longest / Math.max(w, h)) : 1;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/**
 * The best picture that stays under `limit`: first the whole size, as good as fits; when even a plain quality is too heavy there,
 * a smaller picture rather than a spoiled one. Undefined when it cannot be done without making it tiny.
 */
export async function fitUnder(limit: number, w: number, h: number, write: (w: number, h: number, quality: number) => Promise<Uint8Array>, { lossless = false } = {}): Promise<{ bytes: Uint8Array; w: number; h: number; quality: number } | undefined> {
  const longest = Math.max(w, h), least = Math.min(longest, LEAST_SIDE);
  let side = longest;
  for (let round = 0; round < 8; round++) {
    const at = within(w, h, side), low = await write(at.w, at.h, lossless ? 1 : FLOOR);
    if (low.length <= limit) {
      if (lossless) return { bytes: low, ...at, quality: 1 };
      const high = await write(at.w, at.h, TOP);
      if (high.length <= limit) return { bytes: high, ...at, quality: TOP };
      let best = { bytes: low, ...at, quality: FLOOR }, from = FLOOR, to = TOP;
      for (let step = 0; step < 5 && best.bytes.length < limit * 0.94; step++) {
        const quality = (from + to) / 2, bytes = await write(at.w, at.h, quality);
        if (bytes.length <= limit) { best = { bytes, ...at, quality }; from = quality; } else to = quality;
      }
      return best;
    }
    if (side <= least) return undefined;
    side = Math.max(least, Math.floor(side * Math.min(0.9, Math.sqrt(limit / low.length) * 0.97)));
  }
  return undefined;
}

const outKind = (kind: Kind): OutKind | undefined => kind === "jpeg" || kind === "png" || kind === "webp" ? kind : undefined;
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
const pad = (n: number) => String(n).padStart(2, "0");
/** The date to keep, as cameras write it. */
export const dateOf = ({ when }: Says): Uint8Array | undefined => when && dateBlock(`${when.day.y}:${pad(when.day.m)}:${pad(when.day.d)} ${pad(when.time?.h ?? 12)}:${pad(when.time?.min ?? 0)}:${pad(when.time?.s ?? 0)}`);

/** Makes the copy of one picture. `go` says whether the person still wants it, asked before each step that takes time. */
export async function make(bytes: Uint8Array, says: Says, taken: Taken | undefined, want: Want, draw: Draw, go: () => boolean = () => true): Promise<Made> {
  const date = want.keepDate ? dateOf(says) : undefined, limit = want.limit - (date ? 200 : 0), own = outKind(says.kind);
  const finish = (made: Made): Made => {
    const dated = date ? withDate(made.bytes, date) : made.bytes;
    // Looked at again from its bytes: a copy that still says something is never handed over.
    if (!dated || !saysNothing(dated, date)) throw new ReadyProblem("Files could not take everything out of this one, so no copy is made.");
    return { ...made, bytes: dated };
  };
  // The same picture without the talk. Not for one that is turned: once the note about that is gone it would lie on its side.
  const upright = says.turn === 1;
  const plain = taken && own && (upright || says.moving) ? strip(bytes, taken) : undefined;
  const asItIs = (): Made => {
    const about = { kind: own ?? "jpeg", w: says.w ?? 0, h: says.h ?? 0 } as const;
    return says.talks && plain ? finish({ bytes: plain, ...about, how: "private" }) : { bytes, ...about, how: "same" };
  };
  const longest = want.way === "private" ? undefined : want.longest, asked = want.way === "private" || want.kind === "auto" ? undefined : want.kind;
  const size = Math.max(says.w ?? 0, says.h ?? 0), small = !longest || size <= longest, kept = plain && (!asked || asked === own) && small;
  if (plain && says.moving) {
    if (want.way === "form" && plain.length > limit) throw new ReadyProblem(`It is a moving picture, and Files can't make those smaller. It is over ${megabytes(want.limit)}.`);
    return { ...asItIs(), ...(asked && asked !== own ? { note: "A moving picture keeps its kind, or it would stop moving." } : {}) };
  }
  if (plain && want.way === "private") return asItIs();
  // Many forms take only JPEG and PNG.
  if (kept && want.way === "form" && plain.length <= limit && (own !== "webp" || asked)) return asItIs();
  if (kept && want.way === "message" && size <= (longest ?? MESSAGE.longest) && plain.length <= MESSAGE.light) return asItIs();

  if (tooManyDots(says.w ?? 0, says.h ?? 0)) throw new ReadyProblem(upright ? "It is too large for Files to draw again. “Full size, private” still works for it." : "It is too large for Files to draw again.");
  if (!go()) throw new Stopped();
  const drawing = await draw(plain ?? (taken ? strip(bytes, taken) : bytes), says.kind, says.turn);
  try {
    const write = async (w: number, h: number, kind: OutKind, quality: number) => { if (!go()) throw new Stopped(); return drawing.write(w, h, kind, quality); };
    const drawn = (at: { bytes: Uint8Array; w: number; h: number }, kind: OutKind, note?: string) => finish({ bytes: at.bytes, w: at.w, h: at.h, kind, how: "drawn", ...(note ? { note } : {}) });
    const white = drawing.clear && asked === "jpeg" ? "See-through parts became white, because a JPEG can't hold them." : undefined;
    if (want.way === "private") {
      const kind = drawing.clear ? "png" : own ?? "jpeg", out = await write(drawing.w, drawing.h, kind, TOP);
      return drawn({ bytes: out, w: drawing.w, h: drawing.h }, kind, upright ? "Saved again as a JPEG, which opens everywhere." : "Turned upright, so it was saved again at full size.");
    }
    const full = within(drawing.w, drawing.h, longest ?? (want.way === "message" ? MESSAGE.longest : undefined));
    // Text and flat colours stay sharp as a PNG, and are often smaller that way. A photo never is.
    const sharp = !asked && (drawing.clear || (drawing.flat && says.kind !== "jpeg"));
    if (want.way === "message") {
      const lossy = asked ?? "jpeg";
      let best: Made | undefined;
      if (sharp) best = drawn({ bytes: await write(full.w, full.h, "png", 1), ...full }, "png");
      // The picture as it was, when making it smaller only made the file larger.
      if (kept && plain.length <= (best?.bytes.length ?? 0)) best = asItIs();
      if (best && (drawing.clear || best.bytes.length <= MESSAGE.light)) return best;
      const other = drawn({ bytes: await write(full.w, full.h, lossy, MESSAGE.quality), ...full }, lossy, white);
      if (best && best.bytes.length <= other.bytes.length * 1.5) return best;
      return kept && plain.length <= other.bytes.length ? asItIs() : other;
    }
    const lossless = asked === "png" || (!asked && drawing.clear);
    if (sharp && !drawing.clear) {
      const whole = await write(full.w, full.h, "png", 1);
      if (whole.length <= limit) return drawn({ bytes: whole, ...full }, "png");
    }
    const kind: OutKind = lossless ? "png" : asked ?? "jpeg";
    const found = await fitUnder(limit, full.w, full.h, (w, h, quality) => write(w, h, kind, quality), { lossless });
    if (!found) throw new ReadyProblem(`Files can't get it under ${megabytes(want.limit)} and still have a picture worth sending.`);
    return drawn(found, kind, white);
  } finally { drawing.close(); }
}
