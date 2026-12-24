// Make a PDF smaller (Labs): hands pictures to workers, two at most, and does the work here in small steps where none starts.
import { openJpeg } from "./canvas";
import { crunch, type Crunched, type Picture } from "./crunch";
import CrunchWorker from "./crunch.worker?worker&inline";

/** They go away after this long with nothing to do, and what they held with them. */
const IDLE = 20_000;
let none = false;
const free: { worker: Worker; timer?: ReturnType<typeof setTimeout> }[] = [];

export const breathe = (): Promise<void> => new Promise((ok) => { setTimeout(ok, 0); });
/** How many pictures at once. Very large ones go alone. */
export const lanes = (dots: number): number => (dots > 16_000_000 || (globalThis.navigator?.hardwareConcurrency ?? 1) < 4 ? 1 : 2);

/** Only its own bytes: a piece of a large file would take the whole file along. */
const own = (picture: Picture): Picture => ({ ...picture, packed: { ...picture.packed, bytes: picture.packed.bytes.slice() }, ...(picture.clear ? { clear: own(picture.clear) } : {}) });

/** Undefined when the picture can't be opened, which leaves it as it is. */
export async function crunchPicture(picture: Picture, only?: string): Promise<Crunched | undefined> {
  if (none || typeof Worker !== "function") return crunch(picture, openJpeg, breathe, only).catch(() => undefined);
  const had = free.pop();
  let worker: Worker;
  if (had) clearTimeout(had.timer);
  try { worker = had?.worker ?? new CrunchWorker(); } catch { none = true; return crunchPicture(picture, only); }
  const answer = await new Promise<{ done?: Crunched; why?: string } | "gone">((ok) => {
    worker.onmessage = ({ data }) => ok(data);
    worker.onerror = () => ok("gone");
    worker.postMessage({ picture: own(picture), only });
  });
  if (answer === "gone") {
    worker.terminate();
    // It never worked here. One that worked before and broke on this picture leaves only the picture.
    if (had) return undefined;
    none = true;
    return crunchPicture(picture, only);
  }
  const resting: (typeof free)[number] = { worker };
  resting.timer = setTimeout(() => { free.splice(free.indexOf(resting), 1); worker.terminate(); }, IDLE);
  free.push(resting);
  return answer.done;
}
