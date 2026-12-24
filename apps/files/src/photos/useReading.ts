// Go through photos (Labs): reads the start of every photo (when it was taken, its shape), then puts shots of one moment together. The
// first part is quick and shown as it goes; the second goes on quietly for photos that carry no small picture of their own.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Print } from "../copies/alike";
import { cutShort, factsOf, HEAD, HEAD_MORE, takenAt, type Facts } from "./facts";
import { couldBeOne, inTime, type Shot } from "./moments";
import type { Photo } from "./photo";
import { makePictures, readPart, type Pictures } from "./pictures";

const AT_ONCE = 8;
/** The cameras' small pictures kept for the rows, all together. */
const SMALL_PICTURES = 32 * 1024 * 1024;
/** What was read stays while Files is open, so coming back to a folder shows it at once. Let go when it is of another workspace or grows large. */
interface Memory { workspace: string | undefined; known: Map<string, Facts>; prints: Map<string, Print>; tried: Set<string>; kept: number }
const MOST_KEPT = 6000;
let memory: Memory | undefined;
function memoryNow(): Memory {
  const workspace = mini.context?.workspace;
  if (!memory || memory.workspace !== workspace || memory.known.size > MOST_KEPT) memory = { workspace, known: new Map(), prints: new Map(), tried: new Set(), kept: 0 };
  return memory;
}
const keyOf = (photo: Photo) => `${photo.path}\n${photo.size}\n${photo.mtime}`;

export interface Reading {
  /** In the order they were taken. Empty until all were read. */
  shots: Shot[];
  prints: ReadonlyMap<string, Print>;
  done: number;
  ready: boolean;
  /** Shapes learned while drawing change this, so the rows are laid out again. */
  facts: (photo: Photo) => Facts | undefined;
  shapes: number;
  pictures: Pictures;
}

export function useReading(photos: readonly Photo[]): Reading {
  const [mine] = useState(memoryNow), { known, prints, tried } = mine;
  const [done, setDone] = useState(0), [ready, setReady] = useState(false), [shapes, setShapes] = useState(0), [printed, setPrinted] = useState<ReadonlyMap<string, Print>>(prints);
  const [read, setRead] = useState<readonly Photo[]>([]);
  const later = useRef<ReturnType<typeof setTimeout>>();
  const [facts] = useState(() => (photo: Photo) => known.get(keyOf(photo)));
  const [pictures] = useState(() => makePictures(facts, (photo, w, h) => {
    known.set(keyOf(photo), { ...(facts(photo) ?? { turn: 1 }), w, h });
    // Learned one by one while they are drawn; laid out again once in a while.
    later.current ??= setTimeout(() => { later.current = undefined; setShapes((n) => n + 1); }, 400);
  }));
  useEffect(() => () => { pictures.dispose(); clearTimeout(later.current); }, [pictures]);

  useEffect(() => {
    let live = true, next = 0, count = 0, said = 0;
    const todo = photos.filter((photo) => !known.has(keyOf(photo)));
    const one = async (photo: Photo) => {
      let facts: Facts = { turn: 1 };
      if (photo.kind === "photo" && photo.size) try {
        const start = await readPart(photo.path, 0, Math.min(HEAD, photo.size));
        facts = factsOf(start);
        if (photo.size > HEAD && cutShort(start, facts)) facts = factsOf(await readPart(photo.path, 0, Math.min(HEAD_MORE, photo.size)));
      } catch { /* Its name and its changed time still say something. */ }
      if (!live) return;
      if (facts.small) { if (mine.kept + facts.small.bytes.length > SMALL_PICTURES) facts = { ...facts, small: undefined }; else mine.kept += facts.small.bytes.length; }
      known.set(keyOf(photo), facts);
      // Drawn while the next ones are read, which leaves this thread little else to do.
      if (facts.small) await printOne(photo);
      count++;
      if (live && performance.now() - said > 120) { said = performance.now(); setDone(count); }
    };
    void (async () => {
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, async () => { while (live && next < todo.length) { const photo = todo[next++]; if (photo) await one(photo); } }));
      if (!live) return;
      const shots = shotsOf(photos, facts), rest = await printThem(shots, true, () => live);
      if (!live) return;
      setPrinted(new Map(prints)); setRead(photos); setReady(true);
      // Photos without a small picture have to be drawn first, which takes a while: not before what is on screen is there.
      if (rest) { await printThem(shots, false, () => live); if (live) setPrinted(new Map(prints)); }
    })();
    return () => { live = false; };
    async function printOne(photo: Photo): Promise<boolean> {
      if (tried.has(keyOf(photo))) return false;
      tried.add(keyOf(photo));
      const print = await pictures.print(photo);
      // Closed in the middle of it: another time, then. Its edges, which only "Clear out copies" looks at, are not kept.
      if (print) prints.set(photo.path, { ...print, detail: new Float32Array(0) }); else if (!live) tried.delete(keyOf(photo));
      return !!print;
    }
    /** Drawings of the photos that stand close in time. `quick`: only those with a small picture. Answers whether any is left. */
    async function printThem(shots: readonly Shot[], quick: boolean, go: () => boolean): Promise<boolean> {
      let left = false, fresh = 0;
      for (const [i, shot] of shots.entries()) {
        const near = [shots[i - 1], shots[i + 1]].some((other) => other && couldBeOne(shot, other)), { photo } = shot;
        if (!near || tried.has(keyOf(photo))) continue;
        if (quick && !facts(photo)?.small) { left = true; continue; }
        while (!quick && go() && pictures.busy()) await new Promise((ok) => setTimeout(ok, 120));
        if (!go()) return true;
        if (await printOne(photo)) fresh++;
        if (!quick && fresh >= 40) { fresh = 0; if (go()) setPrinted(new Map(prints)); }
      }
      return left;
    }
  }, [photos]);
  const shots = useMemo(() => shotsOf(read, facts), [read]);
  return { shots, prints: printed, done, ready, facts, shapes, pictures };
}
const shotsOf = (photos: readonly Photo[], facts: (photo: Photo) => Facts | undefined): Shot[] => photos.map((photo): Shot => ({ photo, ...takenAt(photo, facts(photo)) })).sort(inTime);
