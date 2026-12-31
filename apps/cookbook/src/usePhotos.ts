// The photos of dishes as the pages show them, read straight from this app's own storage (photos.ts).
import { mini } from "@mini/sdk";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call } from "./api";
import { CANNOT, pastedPictures, readPicture } from "./image";
import { isPhoto, isPhotoId, type Photo, photoKey, THUMB_MAX, thumbKey, URL_MAX } from "./photos";

/** Values read in one call: small pictures, up to 4 MB together. */
const STEP = 100;
/** What was read stays while the app is open. A photo never changes under its id. */
const read = new Map<string, string>();
const READ_MAX = 1200;

async function urlsOf(keys: readonly string[], max: number): Promise<Map<string, string>> {
  const out = new Map(keys.flatMap((k) => { const url = read.get(k); return url ? [[k, url] as const] : []; })), left = keys.filter((k) => !out.has(k));
  for (let i = 0; i < left.length; i += STEP) {
    const { values } = await mini.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: left.slice(i, i + STEP) });
    for (const [k, v] of Object.entries(values ?? {})) {
      const url = (v as Partial<Photo> | null)?.url;
      if (!isPhoto(url, max)) continue;
      out.set(k, url);
      if (read.size >= READ_MAX) read.clear();
      if (max === THUMB_MAX) read.set(k, url);
    }
  }
  return out;
}
/** One photo as it is kept, or null when it is gone. */
export const photoOf = async (id: string): Promise<string | null> => (await urlsOf([photoKey(id)], URL_MAX)).get(photoKey(id)) ?? null;

/** The photo with this id, once it is read. */
export function usePhoto(id: string | undefined | null): string | null {
  const [shown, setShown] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    if (!isPhotoId(id)) return;
    let live = true;
    photoOf(id).then((url) => { if (live && url) setShown({ id, url }); }, () => { /* the page is whole without it */ });
    return () => { live = false; };
  }, [id]);
  return shown && shown.id === id ? shown.url : null;
}

/** The small pictures of these photos, by their ids, as they are read. */
export function useThumbs(ids: readonly (string | undefined)[]): ReadonlyMap<string, string> {
  const wanted = ids.filter(isPhotoId), key = wanted.join(" "), [, setRead] = useState(0);
  useEffect(() => {
    const left = wanted.filter((id) => !read.has(thumbKey(id)));
    if (!left.length) return;
    let live = true;
    urlsOf(left.map(thumbKey), THUMB_MAX).then(() => { if (live) setRead((n) => n + 1); }, () => { /* a drawing stands in for it */ });
    return () => { live = false; };
  }, [key]);
  return new Map(wanted.flatMap((id) => { const url = read.get(thumbKey(id)); return url ? [[id, url]] : []; }));
}

/** Makes a chosen file small and keeps it. Answers with the photo's id. */
export async function keepFile(file: Blob): Promise<string> {
  const made = await readPicture(file);
  if (!made) throw new Error(CANNOT);
  const { photo: id } = await call("cookbook.photo.keep.v1", made);
  read.set(thumbKey(id), made.thumb);
  return id;
}

/** A picture that is pasted, or dropped anywhere on `area`, while this is on screen. What is under a dialog hears nothing of it. */
export function usePictureIn(area: RefObject<HTMLElement>, onFile: (file: File) => void, on = true): { over: boolean } {
  const take = useRef(onFile), [over, setOver] = useState(false);
  take.current = onFile;
  useEffect(() => {
    if (!on) return;
    const covered = (): boolean => { const top = [...document.querySelectorAll('[role="dialog"]')].pop(); return !!top && !top.contains(area.current); };
    const paste = (e: ClipboardEvent): void => {
      const [file] = pastedPictures(e);
      // A table or a page that is copied often brings a picture of itself: in a field, its words are what is meant.
      const words = !!e.clipboardData?.getData("text/plain").trim() && !!(e.target as HTMLElement | null)?.closest?.("input, textarea");
      if (!file || words || covered() || e.defaultPrevented) return;
      e.preventDefault();
      take.current(file);
    };
    const files = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes("Files") && !covered();
    const drag = (e: DragEvent): void => { if (!files(e) || e.defaultPrevented) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); };
    const leave = (e: DragEvent): void => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent): void => {
      setOver(false);
      const file = files(e) && !e.defaultPrevented ? [...(e.dataTransfer?.files ?? [])].find((f) => !f.type || f.type.startsWith("image/")) : undefined;
      if (!file) return;
      e.preventDefault();
      take.current(file);
    };
    document.addEventListener("paste", paste); document.addEventListener("dragover", drag); document.addEventListener("dragleave", leave); document.addEventListener("drop", drop);
    return () => { document.removeEventListener("paste", paste); document.removeEventListener("dragover", drag); document.removeEventListener("dragleave", leave); document.removeEventListener("drop", drop); };
  }, [on]);
  return { over };
}
