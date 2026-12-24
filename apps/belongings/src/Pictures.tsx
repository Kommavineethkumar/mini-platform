// A thing's photos: the row of small pictures on its page, how one is added, and one shown large.
import { Button, Dialog, FilePicker, IconButton, SETTLE_SM, Skeleton, useSettle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { saveFile } from "./api";
import { ACCEPT, jpegOf, pastedPictures } from "./image";
import { PHOTOS_MAX } from "./thing";
import type { Shown } from "./useThings";

/** Chooses pictures, or takes one that is pasted while this is on screen. `have` is how many the thing has already. */
export function PictureAdder({ have, one, busy, onFiles }: { have: number; /** Only one is wanted. */ one?: boolean; busy: boolean; onFiles: (files: File[]) => void }) {
  const take = useRef(onFiles);
  take.current = onFiles;
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = pastedPictures(e);
      // With a dialog over this page, the paste is for the dialog.
      const over = [...document.querySelectorAll('[role="dialog"]')].pop();
      if (!files.length || (over && !over.contains(place.current))) return;
      e.preventDefault();
      take.current(files);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  return (
    <div ref={place}>
      {have >= PHOTOS_MAX ? <p class="hint">{`${PHOTOS_MAX} photos, the most a thing can have.`}</p>
        : <FilePicker accept={ACCEPT} multiple={!one} disabled={busy} buttonLabel={one ? "Add a picture" : "Add photos"} emptyText={busy ? "Adding…" : "or paste a picture"} onFiles={(files) => { if (files.length) onFiles(files); }} />}
    </div>
  );
}

export function PhotoRow({ name, count, photos, onOpen }: { name: string; count: number; photos: readonly Shown[] | null; onOpen: (index: number) => void }) {
  if (!count) return null;
  return (
    <div class="bl-photos">
      {!photos ? Array.from({ length: count }, (_, i) => <Skeleton key={i} height={88} />)
        : photos.map((p, i) => <button key={p.id} data-flip-key={p.id} type="button" class="bl-photo" aria-label={`Open photo ${i + 1} of ${name}`} aria-haspopup="dialog" onClick={() => onOpen(i)}><img src={p.url} alt="" /></button>)}
    </div>
  );
}

export function PhotoDialog({ name, photos, start, onFirst, onRemove, onSaved, onClose }: {
  name: string; photos: readonly Shown[]; start: number; onFirst: (photo: string) => void; onRemove: (photo: string) => void; onSaved: (words: string) => void; onClose: () => void;
}) {
  const [shown, setShown] = useState(photos[start]?.id);
  /** What a press changed, for a screen reader: the focus stays on the button. */
  const [said, setSaid] = useState("");
  /** How wide the picture is drawn when zoomed in; 0 when all of it fits. */
  const [large, setLarge] = useState(0);
  const box = useRef<HTMLElement>(null);
  const index = Math.max(0, photos.findIndex((p) => p.id === shown)), photo = photos[index];
  useSettle(box, photo?.id, SETTLE_SM);
  if (!photo) return null;
  const go = (by: 1 | -1) => { const to = (index + by + photos.length) % photos.length; setShown(photos[to]?.id); setLarge(0); setSaid(`Photo ${to + 1} of ${photos.length}`); };
  const keys = (e: KeyboardEvent) => {
    // Zoomed in, the arrows move over the picture.
    if (large || photos.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    go(e.key === "ArrowRight" ? 1 : -1);
  };
  const zoom = () => {
    const b = box.current, img = b?.querySelector("img");
    if (large || !b || !img) { setLarge(0); return; }
    // Twice as large as it was, and at least the size it was kept in, so small print can be read.
    const fits = Math.min(b.clientWidth / img.naturalWidth, b.clientHeight / img.naturalHeight);
    setLarge(Math.round(img.naturalWidth * Math.max(1, 2 * fits)));
    requestAnimationFrame(() => { b.scrollTo((b.scrollWidth - b.clientWidth) / 2, 0); b.focus(); });
  };
  const words = `Photo ${index + 1} of ${photos.length}`;
  return (
    <Dialog title={name} sub={photos.length > 1 ? words : undefined} width={820} onClose={onClose}
      footer={<>
        <Button kind="ghost" class="bl-foot-start" onClick={() => onRemove(photo.id)}>Remove photo</Button>
        {index > 0 && <Button onClick={() => { onFirst(photo.id); setSaid("This photo shows in the list now"); }}>Show in the list</Button>}
        <Button onClick={() => onSaved(saveFile(`${name}${photos.length > 1 ? ` ${index + 1}` : ""}.jpg`.replace(/[\\/:*?"<>|]/g, "-"), jpegOf(photo.url), "image/jpeg"))}>Save to a file</Button>
        <Button onClick={zoom}>{large ? "Zoom out" : "Zoom in"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys do what the two buttons do */}
      <div class="bl-view" onKeyDown={keys}>
        <span class="sr-only" role="status">{said}</span>
        {photos.length > 1 && <IconButton icon="left" label="Photo before" onClick={() => go(-1)} />}
        <section ref={box} class="bl-large" data-large={large ? "" : undefined} tabIndex={large ? 0 : undefined} aria-label={words}><img key={photo.id} class="bl-large-img" style={large ? { width: large } : undefined} src={photo.url} alt={name} /></section>
        {photos.length > 1 && <IconButton icon="right" label="Next photo" onClick={() => go(1)} />}
      </div>
    </Dialog>
  );
}
