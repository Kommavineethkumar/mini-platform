// Pictures ready to send (Labs): the work behind the sheet. First every picture is looked into, then a copy of each is made for
// the wish that is chosen, one at a time, so the sizes shown are real ones. Copies are kept while there is room and made again if not.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import type { Taken } from "./blocks";
import { readWhole } from "./disk";
import { make, ReadyProblem, Stopped, tooManyDots, type Made, type Want } from "./make";
import { wantKey, type Outcome } from "./plan";
import { lookAt, type Says } from "./says";
import { draw } from "./studio";
import { shrink } from "../previews/bytes";

export interface Chosen { path: string; name: string; size: number }
/** Copies and originals held in memory at most, each. */
const ROOM = 48 * 1024 * 1024;

/** Holds the newest bytes that fit in `room`. */
export function shelf(room = ROOM) {
  const kept = new Map<string, Uint8Array>();
  let total = 0;
  return {
    get: (key: string) => kept.get(key),
    put(key: string, bytes: Uint8Array) {
      if (bytes.length > room || kept.has(key)) return;
      for (const [old, held] of kept) { if (total + bytes.length <= room) break; kept.delete(old); total -= held.length; }
      kept.set(key, bytes); total += bytes.length;
    },
  };
}

export interface Work {
  /** What each picture says, or why it could not be looked into. */
  says: ReadonlyMap<string, Says | { problem: string }>;
  outcomes: ReadonlyMap<string, Outcome>;
  /** A small picture of each, as an address. */
  thumbs: ReadonlyMap<string, string>;
  /** Pictures looked into so far. */
  looked: number;
  original: (picture: Chosen) => Promise<Uint8Array>;
  /** The copy itself, made again when it is no longer held. It outlives the sheet: the job that writes the copies calls it. */
  copy: (picture: Chosen) => Promise<Made>;
}

export function useWork(pictures: readonly Chosen[], want: Want | undefined, leftOut: ReadonlySet<string>): Work {
  const [, repaint] = useState(0);
  const kept = useRef({ originals: shelf(), copies: shelf(), says: new Map<string, Says | { problem: string }>(), all: new Map<string, Map<string, Outcome>>(), last: Promise.resolve(), thumbs: new Map<string, string>() });
  // A moment after the sheet is gone: it fades out as a copy of itself, whose pictures are read again by these addresses.
  useEffect(() => () => { const gone = [...kept.current.thumbs.values()]; setTimeout(() => { for (const url of gone) URL.revokeObjectURL(url); }, 1000); }, []);
  const key = want && wantKey(want);
  const ways = useMemo(() => {
    const { originals, copies } = kept.current, workspace = mini.context?.workspace;
    const original = async (picture: Chosen) => {
      if (workspace !== mini.context?.workspace) throw new ReadyProblem("The workspace changed. Pick the pictures again.");
      const held = originals.get(picture.path);
      if (held) return held;
      const bytes = await readWhole(picture.path, picture.size);
      originals.put(picture.path, bytes);
      return bytes;
    };
    const made = async (picture: Chosen, wish: Want, go?: () => boolean): Promise<Made> => {
      const bytes = await original(picture), seen: { says: Says; taken?: Taken } | undefined = lookAt(bytes);
      if (!seen) throw new ReadyProblem("This is not a picture Files can open.");
      const out = await make(bytes, seen.says, seen.taken, wish, draw, go);
      copies.put(`${wantKey(wish)}\n${picture.path}`, out.bytes);
      return out;
    };
    return { original, made };
  }, []);

  useEffect(() => {
    let live = true;
    const { says, all, last, thumbs } = kept.current, paint = () => { if (live) repaint((n) => n + 1); };
    const why = (error: unknown) => (error instanceof ReadyProblem ? error.message : explain(error));
    const work = async () => {
      // One picture in memory at a time: what an earlier wish was still drawing ends first.
      await last;
      for (const picture of pictures) {
        if (!live) return;
        if (says.has(picture.path)) continue;
        try {
          const bytes = await ways.original(picture), seen = lookAt(bytes)?.says;
          const small = seen && !tooManyDots(seen.w ?? 1, seen.h ?? 1) ? await shrink(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${seen.kind}` })).catch(() => undefined) : undefined;
          if (!live) return;
          if (small) thumbs.set(picture.path, URL.createObjectURL(small));
          says.set(picture.path, seen ?? { problem: "This is not a picture Files can open." });
        } catch (error) { says.set(picture.path, { problem: why(error) }); }
        paint();
      }
      if (!want || !key) return;
      const done = all.get(key) ?? new Map<string, Outcome>();
      all.set(key, done);
      for (const picture of pictures) {
        if (!live) return;
        if (done.has(picture.path) || leftOut.has(picture.path)) continue;
        const seen = says.get(picture.path);
        if (seen && "problem" in seen) { done.set(picture.path, seen); continue; }
        try { const { bytes, ...made } = await ways.made(picture, want, () => live); done.set(picture.path, { made: { ...made, size: bytes.length } }); }
        catch (error) { if (error instanceof Stopped) return; done.set(picture.path, { problem: why(error) }); }
        paint();
      }
      paint();
    };
    kept.current.last = work().catch(() => {});
    return () => { live = false; };
  }, [pictures, key, leftOut, ways]);

  const { says, all, copies, thumbs } = kept.current, outcomes = (key && all.get(key)) || new Map<string, Outcome>();
  return {
    says, outcomes, thumbs, looked: says.size, original: ways.original,
    copy: async (picture) => {
      if (!want || !key) throw new ReadyProblem("Choose a size first.");
      const known = all.get(key)?.get(picture.path), held = copies.get(`${key}\n${picture.path}`);
      if (known && "problem" in known) throw new ReadyProblem(known.problem);
      return known && held ? { ...known.made, bytes: held } : ways.made(picture, want);
    },
  };
}
