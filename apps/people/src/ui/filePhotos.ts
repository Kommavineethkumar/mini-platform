// The pictures of a contacts file. They are made into small photos while the person looks the file over, two at a time and with
// a pause after each, so a thousand of them never hold the page up; nothing is kept before the button. On the press the photos
// go ahead of the import in calls of a bounded size, and the import, which is one change with one Undo, names them by id.
import { useEffect, useMemo, useState } from "preact/hooks";
import { call } from "../client";
import { type FilePicture, PHOTO_BATCH } from "../core/photo";
import type { ImportPlan } from "../types";
import { drawPhoto } from "./drawPhoto";

const AT_ONCE = 2;
/** Characters of finished photos that wait for the press. Beyond this they are made again then. */
const HELD_CHARS = 24_000_000;
/** The page is drawn again at most this often while pictures are read. */
const SAY_MS = 120;

const pause = () => new Promise((r) => setTimeout(r, 0));
type WithPicture = { picture?: FilePicture; photo?: string };

export class FilePhotos {
  /** A photo, "read" when it was good and is made again later, or null when it cannot be read. */
  private made = new Map<FilePicture, string | null>();
  private held = 0;
  private said = 0;
  private stopped = false;
  done = 0;
  bad = 0;
  readonly total: number;
  constructor(private pictures: FilePicture[], private onChange: () => void, private draw = drawPhoto) { this.total = pictures.length; }

  private async make(picture: FilePicture): Promise<string | null> {
    try { const bytes = picture(); return bytes && await this.draw(bytes); } catch { return null; }
  }
  /** Reads all of them, the first ones first: those are the faces at the top of the page. */
  async start(): Promise<void> {
    const waiting = [...this.pictures];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let next = waiting.shift(); next && !this.stopped; next = waiting.shift()) {
        const photo = await this.make(next);
        if (this.stopped) return;
        this.held += photo?.length ?? 0;
        this.made.set(next, photo && this.held > HELD_CHARS ? "read" : photo);
        this.done++;
        if (!photo) this.bad++;
        if (this.done === this.total || Date.now() - this.said >= SAY_MS) { this.said = Date.now(); this.onChange(); }
        await pause();
      }
    }));
  }
  stop(): void { this.stopped = true; }

  /** For the page: the photo, undefined while it is being made, null when there is none. */
  of({ picture }: WithPicture): string | null | undefined {
    const made = picture ? this.made.get(picture) : null;
    return made === "read" ? null : made;
  }

  /**
   * Keeps the photos of these cards and answers the cards with the ids in the pictures' place, in the same order. A picture
   * that cannot be read is left out. Null when the page was closed in between: then nothing is imported.
   */
  async send<T extends WithPicture>(cards: readonly T[], onSent: (done: number, total: number) => void): Promise<T[] | null> {
    const out = cards.map(({ picture: _picture, ...card }) => card as unknown as T);
    const total = cards.filter((c) => c.picture).length;
    let batch: { at: number; photo: string }[] = [], chars = 0, sent = 0;
    const flush = async () => {
      if (!batch.length || this.stopped) return;
      const { ids } = await call("people.photos.keep.v1", { photos: batch.map((b) => b.photo) });
      for (const [n, b] of batch.entries()) out[b.at] = { ...out[b.at] as T, photo: ids[n] };
      batch = []; chars = 0;
    };
    for (const [at, { picture }] of cards.entries()) {
      if (!picture) continue;
      if (this.stopped) return null;
      const made = this.made.get(picture), photo = made === undefined || made === "read" ? await this.make(picture) : made;
      if (photo) {
        if (batch.length >= PHOTO_BATCH.most || chars + photo.length > PHOTO_BATCH.chars) await flush();
        batch.push({ at, photo });
        chars += photo.length;
      }
      onSent(++sent, total);
    }
    await flush();
    return this.stopped ? null : out;
  }
}

/** The pictures of a plan, being read for as long as the page is open. */
export function useFilePhotos(plan: ImportPlan): FilePhotos {
  const [, again] = useState(0);
  const photos = useMemo(() => new FilePhotos([...plan.add, ...plan.fill.map((f) => f.next)].flatMap((d) => d.picture ?? []), () => again((n) => n + 1)), [plan]);
  useEffect(() => { void photos.start(); return () => photos.stop(); }, [photos]);
  return photos;
}
