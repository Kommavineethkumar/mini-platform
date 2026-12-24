// Someone's face: their photo, or their initials when there is none. And the one on their page, which takes a photo: press it,
// paste a picture while the page is open, or drop one on People. The name always stands beside a face, so a photo has no words
// of its own for a screen reader.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Icon, MenuItem, Popover } from "@mini/kit";
import type { Contact } from "../types";
import { ACCEPT, saysPicture } from "./drawPhoto";
import { covered, typing } from "./focus";
import { brokenPhoto, usePhoto } from "./photos";
import "./photo.css";

/** `src`: the photo; undefined while it is read, which is a quiet disc and not initials that then change; null for the initials. */
export function FaceOf({ name, size, src, onBroken }: { name: string; size: number; src: string | null | undefined; onBroken?: () => void }) {
  if (src === null) return <Avatar name={name} size={size} />;
  const style = { width: size, height: size };
  return <span class="pp-face" style={style} aria-hidden={src === undefined ? "true" : undefined}>{src !== undefined && <img src={src} alt="" width={size} height={size} draggable={false} decoding="sync" onError={onBroken} />}</span>;
}

/** `photo`: the id on their card. */
export function Face({ name, size, photo }: { name: string; size: number; photo?: string }) {
  const src = usePhoto(photo);
  return <FaceOf name={name} size={size} src={src} onBroken={() => { if (photo) brokenPhoto(photo); }} />;
}

export interface PagePhotoProps {
  /** A picture is held over People. */
  over: boolean;
  onFiles: (files: File[]) => void;
  onRemove: () => void;
}

/** What can be done with the photo, as rows of a menu. `choose` opens the system's own window for a file. */
export function PhotoRows({ has, choose, onRemove }: { has: boolean; choose: () => void; onRemove: () => void }) {
  return (
    <>
      <MenuItem icon="image" onClick={choose}>{has ? "Change photo…" : "Add a photo…"}</MenuItem>
      {has && <MenuItem icon="x" onClick={onRemove}>Remove photo</MenuItem>}
    </>
  );
}

export function PagePhoto({ contact, name, file, over, onFiles, onRemove }: PagePhotoProps & { contact: Contact; name: string; /** The file button, which the page's More menu presses too. */ file: RefObject<HTMLInputElement> }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLButtonElement>(null);
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      // Text that is pasted belongs to the box it is pasted in; a page that is hidden or covered takes nothing.
      if (e.defaultPrevented || typing(e.target) || covered() || root.current?.closest("[hidden]")) return;
      const pictures = [...(e.clipboardData?.files ?? [])].filter(saysPicture);
      if (!pictures.length) return;
      e.preventDefault();
      // One picture may come in several kinds: the first is the one that was copied.
      take.current(pictures.slice(0, 1));
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  const choose = () => { setMenu(null); file.current?.click(); };
  const has = !!contact.photo;
  return (
    <>
      <button type="button" class="pp-photo" ref={root} data-over={over ? "" : undefined} aria-label={has ? `Photo of ${name}` : `Add a photo of ${name}`} aria-haspopup={has ? "menu" : undefined} aria-expanded={has ? !!menu : undefined}
        title={has ? "Change or remove the photo" : "Add a photo. You can also paste a picture, or drop one here"}
        onClick={(e) => { if (!has) { choose(); return; } const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>
        <Face name={name} size={72} photo={contact.photo} />
        <span class="pp-photo-mark" aria-hidden="true"><Icon name="image" size={13} /></span>
      </button>
      <input ref={file} type="file" hidden accept={ACCEPT} aria-label="Choose a picture" onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ""; if (files.length) onFiles(files); }} />
      {menu && <Popover x={menu.x} y={menu.y} width={200} label={`Photo of ${name}`} onClose={() => setMenu(null)}><PhotoRows has choose={choose} onRemove={() => { setMenu(null); onRemove(); }} /></Popover>}
    </>
  );
}
