// Photos on a page: rows that keep each photo's shape, and one shown large, with its words, the cover and the way to take it off.
import { Button, Dialog, Field, IconButton, MenuItem, Popover } from "@mini/kit";
import { saveFile } from "@mini/bring/save";
import { useEffect, useRef, useState } from "preact/hooks";
import { CAPTION_MAX, type PhotoRef } from "./journal";
import { dayTitle } from "./days";
import { jpegOf } from "./photo";
import { under, type Desk } from "./shared";
import { type JournalDesk, usePicture } from "./useJournal";

export type OnDay = PhotoRef & { day: string };
const MENU = 220;

/** One picture, with its place kept while it is read. */
export function Pic({ trip, photo, large, alt, class: extra }: { trip: string; photo: PhotoRef; large?: boolean; /** "" where the words are beside it. */ alt?: string; class?: string }) {
  const url = usePicture(trip, photo.id, large);
  return url ? <img class={extra} src={url} alt={alt ?? photo.caption ?? ""} draggable={false} decoding="async" /> : <span class={extra} data-empty={url === "" ? "" : undefined} aria-hidden="true" />;
}

/** Photos in rows, each as wide as its shape asks for. `onOpen` is left out where they are only looked at. */
export function Mosaic({ trip, photos, of, large, captions, onOpen }: { trip: string; photos: readonly PhotoRef[]; /** What they are of, for a screen reader. */ of: string; large?: boolean; captions?: boolean; onOpen: (id: string) => void }) {
  if (!photos.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="tr-mosaic" data-one={photos.length === 1 ? "" : undefined}>
      {photos.map((p, i) => (
        <li key={p.id} style={{ "--r": p.ratio }}>
          <button type="button" aria-haspopup="dialog" aria-label={`Open photo ${i + 1} of ${photos.length}, ${p.caption ?? of}`} onClick={() => onOpen(p.id)}><Pic trip={trip} photo={p} large={large} alt="" /></button>
          {captions && p.caption && <p class="tr-caption" aria-hidden="true">{p.caption}</p>}
        </li>
      ))}
    </ul>
  );
}

export function PhotoView({ trip, name, photos, start, cover, book, desk, onClose }: { trip: string; name: string; photos: readonly OnDay[]; start: string; /** The photo that is the cover now. */ cover?: string; book: JournalDesk; desk: Desk; onClose: () => void }) {
  const [shown, setShown] = useState(start), [said, setSaid] = useState(""), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** Where the one on screen stands, for when it is taken off. */
  const place = useRef(0), found = photos.findIndex((p) => p.id === shown), index = found < 0 ? Math.min(place.current, photos.length - 1) : found, photo = photos[index];
  place.current = Math.max(0, index);
  const url = usePicture(trip, photo?.id, true);
  const [words, setWords] = useState(photo?.caption ?? ""), typed = useRef({ photo, words });
  typed.current = { photo, words };
  useEffect(() => setWords(photo?.caption ?? ""), [photo?.id]);
  /** Words under a photo are kept when the person goes on, without a button for it. */
  const keep = () => { const { photo: p, words: w } = typed.current; if (p && w.trim() !== (p.caption ?? "")) void book.caption(p.day, p.id, w); };
  useEffect(() => { if (!photo) onClose(); }, [photo]);
  if (!photo) return null;
  const go = (by: 1 | -1) => { keep(); const to = (index + by + photos.length) % photos.length; setShown(photos[to]?.id ?? shown); setSaid(`Photo ${to + 1} of ${photos.length}`); };
  const keys = (e: KeyboardEvent) => {
    if (photos.length < 2 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || (e.target as HTMLElement).matches("input")) return;
    e.preventDefault();
    go(e.key === "ArrowRight" ? 1 : -1);
  };
  const close = () => { keep(); onClose(); };
  const save = () => { setMenu(null); const file = `${name} ${index + 1}.jpg`.replace(/[\\/:*?"<>|]/g, "-"); if (url && saveFile(file, jpegOf(url), "image/jpeg")) desk.tell(`Saving “${file}” to your downloads`); else desk.fail(new Error("The photo could not be saved from this window.")); };
  return (
    <Dialog title={dayTitle(photo.day)} sub={photos.length > 1 ? `Photo ${index + 1} of ${photos.length}` : undefined} width={900} class="tr-view-dialog" onClose={close}
      footer={<><IconButton icon="more" label="More for this photo" haspopup="menu" onClick={(e) => setMenu(under(e, MENU))} /><span class="tr-foot-start" /><Button kind="primary" onClick={close}>Done</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys do what the two buttons do */}
      <div class="tr-view" onKeyDown={keys}>
        <span class="sr-only" role="status">{said}</span>
        <figure class="tr-view-pic">
          {url ? <img key={photo.id} src={url} alt={photo.caption ?? `Photo ${index + 1}`} /> : <span aria-hidden="true" />}
          {photos.length > 1 && <><IconButton icon="left" label="Photo before" onClick={() => go(-1)} /><IconButton icon="right" label="Next photo" onClick={() => go(1)} /></>}
        </figure>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: leaving the field keeps its words */}
        <div onFocusOut={keep}><Field ariaLabel="Words under this photo" placeholder="Say something about this photo" value={words} onInput={(v) => setWords(v.slice(0, CAPTION_MAX))} onEnter={close} /></div>
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More for this photo" onClose={() => setMenu(null)}>
        {cover !== photo.id && <MenuItem icon="image" onClick={() => { setMenu(null); void book.cover(photo.id); }}>Make it the cover</MenuItem>}
        <MenuItem icon="download" onClick={save}>Save to a file</MenuItem>
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); void book.remove(photo.day, photo.id); }}>Remove photo</MenuItem>
      </Popover>}
    </Dialog>
  );
}
