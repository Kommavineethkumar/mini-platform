// The photos chosen for a new thing, kept while its form is open as its words are (kit keptForm): each is a value of its own, written
// once when it is chosen and gone once the form is closed by choice.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Picture } from "./image";
import { isPhoto, THUMB_MAX, URL_MAX } from "./photos";
import { PHOTOS_MAX } from "./thing";

const PREFIX = "typed.photo.";
/** `put` is given the photos that were in the form when Mini closed, unless it was opened `afresh` for another thing. Answers whether there were any. */
export function useKeptPictures(on: boolean, afresh: boolean, pictures: readonly Picture[], put: (all: Picture[]) => void): boolean {
  const keys = useRef(new Map<Picture, string>()), live = useRef({ pictures, put }), count = useRef(0), line = useRef<Promise<unknown>>(Promise.resolve());
  live.current = { pictures, put };
  const [read, setRead] = useState(false), [back, setBack] = useState(false), [ws] = useState(() => mini.context?.workspace);
  const later = (work: () => Promise<unknown>) => { line.current = line.current.then(work).catch(() => {}); };
  useEffect(() => {
    if (!on || typeof mini.kv?.list !== "function") return;
    let here = true;
    void (async () => {
      const found: [string, Picture][] = [];
      for (const key of (await mini.kv.list(PREFIX, ws)).filter((k) => k.startsWith(PREFIX)).sort()) {
        const p = await mini.kv.get<Partial<Picture>>(key, ws);
        if (isPhoto(p?.photo, URL_MAX) && isPhoto(p?.thumb, THUMB_MAX) && found.length < PHOTOS_MAX) found.push([key, { photo: p?.photo as string, thumb: p?.thumb as string }]);
        else later(() => mini.kv.delete(key, ws));
      }
      if (!here) return;
      for (const [key, p] of found) keys.current.set(p, key);
      // Chosen meanwhile: those count, and the old ones go.
      if (found.length && !afresh && !live.current.pictures.length) { live.current.put(found.map(([, p]) => p)); setBack(true); }
      setRead(true);
    })().catch(() => {});
    return () => { here = false; for (const key of keys.current.values()) later(() => mini.kv.delete(key, ws)); keys.current.clear(); };
  }, []);
  useEffect(() => {
    if (!read) return;
    for (const [p, key] of [...keys.current]) if (!pictures.includes(p)) { keys.current.delete(p); later(() => mini.kv.delete(key, ws)); }
    for (const p of pictures) if (!keys.current.has(p)) {
      const key = `${PREFIX}${Date.now().toString(36)}.${String(count.current++).padStart(3, "0")}`;
      keys.current.set(p, key);
      later(() => mini.kv.set(key, p, ws));
    }
  }, [read, pictures]);
  return back && pictures.length > 0;
}
