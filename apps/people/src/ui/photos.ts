// The photos this view shows. They are read for the rows in sight and the open page, a few dozen in one call and one call at a
// time, and the last few hundred are kept at hand. A photo never changes under its id, so one that was read is never old.
import { useEffect, useState } from "preact/hooks";
import { call } from "../client";
import { PHOTO_BATCH } from "../core/photo";
import { writeVcard } from "../core/vcard";
import type { Change, Contact, Related } from "../types";
import { asJpeg, PhotoProblem, photoOfFile } from "./drawPhoto";

/** Photos at hand beside those on screen: 10 KB each as a rule, and never more than 55. */
const AT_HAND = 300;

/** The photo, or null when there is none to show. The oldest comes first. */
const read = new Map<string, string | null>();
/** Not there because Mini did not answer: asked again when someone looks again. */
const failed = new Set<string>();
const watching = new Map<string, Set<() => void>>();
let timer = 0, busy = false;

function put(id: string, photo: string | null): void {
  read.delete(id);
  read.set(id, photo);
  for (const old of read.keys()) {
    if (read.size <= AT_HAND) break;
    if (!watching.has(old)) read.delete(old);
  }
  for (const again of watching.get(id) ?? []) again();
}

async function readSome(): Promise<void> {
  timer = 0;
  // Only what is still in sight: rows that went by while the last call was out are not asked for.
  const ids = [...watching.keys()].filter((id) => !read.has(id)).slice(-PHOTO_BATCH.most);
  if (!ids.length) return;
  busy = true;
  try {
    const { photos } = await call("people.photos.v1", { ids });
    for (const id of ids) put(id, photos[id] ?? null);
  } catch { for (const id of ids) { failed.add(id); put(id, null); } }
  finally { busy = false; }
  ask();
}
function ask(): void { if (!busy && !timer) timer = window.setTimeout(() => { void readSome(); }, 0); }

function watch(id: string, again: () => void): () => void {
  if (failed.delete(id)) read.delete(id);
  const all = watching.get(id) ?? new Set();
  watching.set(id, all.add(again));
  if (!read.has(id)) ask();
  return () => { all.delete(again); if (!all.size && watching.get(id) === all) watching.delete(id); };
}

/** The photo of this id; undefined while it is read; null when there is none to show. */
export function usePhoto(id: string | undefined): string | null | undefined {
  const [, again] = useState(0);
  useEffect(() => (id ? watch(id, () => again((n) => n + 1)) : undefined), [id]);
  return id ? read.get(id) : null;
}

/** An <img> could not draw it. The initials stand in its place from now on. */
export const brokenPhoto = (id: string): void => put(id, null);

/** The small photo of the one picture among `files`. Throws a sentence. */
export function pictureOf(files: readonly File[]): Promise<string> {
  const [file, more] = files;
  return file && !more ? photoOfFile(file) : Promise.reject(new PhotoProblem("Choose one picture for one person."));
}

/** A photo that was just kept under this id is here already, so the page shows it at once. */
export const showPhoto = (id: string | undefined, photo: string | undefined): void => { if (id && photo) put(id, photo); };

/** Puts the picture among `files` on a card, or takes the photo off (`null`). Throws a sentence. */
export async function changePhoto(id: string, files: File[] | null): Promise<{ contact: Contact; change: Change | null }> {
  const photo = files ? await pictureOf(files) : null;
  const done = await call("people.photo.set.v1", { id, photo });
  showPhoto(done.contact.photo, photo ?? undefined);
  return done;
}

/** Cards of one part of a contacts file: a part is written and let go before the next one is read. */
const PART = 200;
/** A contacts file with everyone's photo, in parts. `missed`: photos that could not be read. */
export async function fileWithPhotos(people: Contact[], relatedTo: (c: Contact) => readonly Related[]): Promise<{ parts: Blob[]; missed: number }> {
  const parts: Blob[] = [];
  let missed = 0;
  for (let i = 0; i < people.length; i += PART) {
    const some = people.slice(i, i + PART), ids = some.flatMap((c) => c.photo ?? []), photos = new Map<string, string>();
    for (let n = 0; n < ids.length; n += PHOTO_BATCH.most) {
      const got = (await call("people.photos.v1", { ids: ids.slice(n, n + PHOTO_BATCH.most) })).photos;
      for (const [id, photo] of Object.entries(got)) { const jpeg = await asJpeg(photo); if (jpeg) photos.set(id, jpeg); }
    }
    missed += ids.filter((id) => !photos.has(id)).length;
    parts.push(new Blob([writeVcard(some, false, relatedTo, (c) => photos.get(c.photo ?? ""))]));
  }
  return { parts, missed };
}
