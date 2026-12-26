// Someone's face: their photo, or their initials when there is none. And the one on their page, or on
// the card being added, which takes a photo: press it,
// paste a picture while the page is open, or drop one on People. The name always stands beside a face, so a photo has no words
// of its own for a screen reader.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Icon, MenuItem, platformKind, Popover } from "@mini/kit";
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

/**
 * A face that takes a picture: press it, paste one, or drop one on People. `boxes`: a picture pasted into one of the page's text
 * boxes counts too, when no words come with it. A copy from a spreadsheet has both, and is meant as words.
 */
export function TakePhoto({ name, has, over, file, boxes, small, onFiles, onRemove, children }: PagePhotoProps & {
  name: string; has: boolean; boxes?: boolean; small?: boolean; children: ComponentChildren;
  /** The file button, for a menu elsewhere that presses it too. */
  file?: RefObject<HTMLInputElement>;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLButtonElement>(null), own = useRef<HTMLInputElement>(null), input = file ?? own;
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      // A page that is hidden or covered takes nothing.
      if (e.defaultPrevented || covered() || root.current?.closest("[hidden]")) return;
      // Text that is pasted belongs to the box it is pasted in.
      if (typing(e.target) && !(boxes && root.current?.closest(".pp-page")?.contains(e.target as Node) && !e.clipboardData?.getData("text/plain"))) return;
      const pictures = [...(e.clipboardData?.files ?? [])].filter(saysPicture);
      if (!pictures.length) return;
      e.preventDefault();
      // One picture may come in several kinds: the first is the one that was copied.
      take.current(pictures.slice(0, 1));
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [boxes]);
  const choose = () => { setMenu(null); input.current?.click(); };
  const of = name ? ` of ${name}` : "";
  return (
    <>
      <button type="button" class="pp-photo" ref={root} data-over={over ? "" : undefined} data-small={small ? "" : undefined} aria-label={has ? `Photo${of}` : `Add a photo${of}`} aria-haspopup={has ? "menu" : undefined} aria-expanded={has ? !!menu : undefined}
        title={has ? "Change or remove the photo" : `Add a photo. You can also paste a picture${platformKind() === "linux" ? "" : ", or drop one here"}`}
        onClick={(e) => { if (!has) { choose(); return; } const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>
        {children}
        <span class="pp-photo-mark" aria-hidden="true"><Icon name="image" size={14} /></span>
      </button>
      <input ref={input} type="file" hidden accept={ACCEPT} aria-label="Choose a picture" onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ""; if (files.length) onFiles(files); }} />
      {menu && <Popover x={menu.x} y={menu.y} width={200} label={`Photo${of}`} onClose={() => setMenu(null)}><PhotoRows has={has} choose={choose} onRemove={() => { setMenu(null); onRemove(); }} /></Popover>}
    </>
  );
}

export function PagePhoto({ contact, name, ...photo }: PagePhotoProps & { contact: Contact; name: string; /** The page's More menu presses it too. */ file: RefObject<HTMLInputElement> }) {
  return <TakePhoto {...photo} name={name} has={!!contact.photo}><Face name={name} size={72} photo={contact.photo} /></TakePhoto>;
}

/** The round preview while someone is being added. The photo is not kept before the card is. */
export function NewPhoto({ name, photo, ...take }: PagePhotoProps & { /** "" while there is none. */ name: string; photo?: string }) {
  return (
    <TakePhoto {...take} name={name} has={!!photo} boxes small>
      {photo || name ? <FaceOf name={name} size={44} src={photo ?? null} /> : <span class="pp-blank-face"><Icon name="user" size={20} /></span>}
    </TakePhoto>
  );
}
