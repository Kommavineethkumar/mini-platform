// Go through photos (Labs): a photo for the large view. What is there already shows at once, and the sharp one takes its place when it
// is ready to be drawn, so going from one to the next never shows an empty page.
import { useEffect, useState } from "preact/hooks";
import type { PictureProblem } from "../previews/bytes";
import type { Photo } from "./photo";
import type { Pictures, Shown } from "./pictures";

const idOf = (photo: Photo) => `${photo.path}\n${photo.mtime}`;
/** Wait until the browser can draw it without a pause. */
async function decoded(url: string): Promise<{ w: number; h: number } | undefined> {
  const image = new Image();
  image.src = url;
  await image.decode?.();
  return image.naturalWidth ? { w: image.naturalWidth, h: image.naturalHeight } : undefined;
}
/** `whole`: the file itself (or up to `side`) is wanted; else a small version of about `need` pixels is enough. */
export function useLarge(photo: Photo, pictures: Pictures, side: number | undefined, whole: boolean, need: number): { shown?: { url: string; w: number; h: number }; sharp: boolean; failed?: PictureProblem } {
  const id = idOf(photo), [got, setGot] = useState<{ id: string; shown?: { url: string; w: number; h: number }; sharp: boolean; failed?: PictureProblem }>({ id: "", sharp: false });
  const now = got.id === id ? got : undefined;
  useEffect(() => pictures.hold(photo), [id]);
  useEffect(() => {
    if (!need) return;
    let live = true, sharp = false;
    const put = (shown: { url: string; w: number; h: number }, isSharp: boolean) => { if (live && (isSharp || !sharp)) { sharp ||= isSharp; setGot({ id, shown, sharp: isSharp }); } };
    const failed = (error: unknown) => { if (live && !sharp) setGot((was) => ({ id, sharp: false, ...(was.id === id && was.shown ? { shown: was.shown } : {}), failed: error as PictureProblem })); };
    const back = pictures.small(photo, need * (globalThis.devicePixelRatio || 1), (shown: Shown | PictureProblem) => { if ("url" in shown) put(shown, false); else failed(shown); });
    if (whole) void (async () => {
      try {
        const shown = await (side ? pictures.version(photo, side) : pictures.whole(photo));
        if (!live) return;
        const size = await decoded(shown.url).catch(() => undefined);
        // Turned by the browser as the camera asked, so its own word on its size is the last one.
        if (size) put(side ? shown : { url: shown.url, ...size }, true);
      } catch (error) { failed(error); }
    })();
    return () => { live = false; back(); };
  }, [id, side, whole, need > 0]);
  if (now?.shown || now?.failed) return now;
  const ready = pictures.ready(photo), quick = ready ? undefined : pictures.quick(photo);
  return { sharp: false, ...(ready ? { shown: ready } : quick ? { shown: { url: quick, w: 0, h: 0 } } : {}) };
}
