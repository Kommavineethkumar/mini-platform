// Images in a note (the rules are images.ts, the actions worker.ts): an image pasted or dropped into the text is kept with
// the note and named there as `![words](note-image:id)`; the preview draws it from what the note keeps. Nothing is ever
// fetched from the web: only the note's own images are drawn.
//
// Images are for this device's own notes. In a shared space or a view-only one a pasted image is refused in words before
// anything is kept, and the note's text is not touched.
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain } from "../api";
import { MAX_IMAGE_BYTES, MAX_IMAGE_WORDS, NOT_AN_IMAGE, dataUrl, imageMarkdown, newImageId, sniffImage, tooLargeWords, type ImageMime } from "../images";
import { imageApi } from "./imageApi";
import type { Announce, NotesRefs } from "./types";

// ---------------------------------------------------------------- from a file to what the worker takes

export interface PreparedImage { data: string; mime: ImageMime; bytes: number; shrunk: boolean }
type Shrink = (image: Blob) => Promise<Blob | null>;

/** Bytes as base64, a chunk at a time so a large file does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Sizes tried, largest first, when an image is over the cap: its longest side in pixels and the JPEG quality. */
const SHRINK_STEPS: readonly [number, number][] = [[2000, 0.85], [1600, 0.8], [1200, 0.75], [800, 0.7]];

/**
 * A smaller copy of a still image, drawn on a canvas and saved as JPEG over white (what a screenshot or a photo survives
 * well). Null where this frame cannot draw one. Not for a GIF: its animation would be lost.
 */
export const shrinkOnCanvas: Shrink = async (image) => {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(image); } catch { return null; }
  try {
    let best: Blob | null = null;
    for (const [side, quality] of SHRINK_STEPS) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const pen = canvas.getContext("2d");
      if (!pen) return null;
      pen.fillStyle = "#fff"; // style-ok: the page behind a transparent image once it is a JPEG, not a colour of Mini's
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (!blob) return null;
      best = blob;
      if (blob.size <= MAX_IMAGE_BYTES) return blob;
    }
    return best;
  } finally { bitmap.close?.(); }
};

/**
 * A pasted or dropped file as the image Notes will keep, or a refusal in plain words. The kind is read from the file's own
 * first bytes. One over the cap is made smaller when it is a still image and this frame can draw; otherwise it is refused
 * with its size and the limit.
 */
export async function prepareImage(file: Blob, shrink: Shrink = shrinkOnCanvas): Promise<PreparedImage> {
  const kind = sniffImage(toBase64(new Uint8Array(await file.slice(0, 12).arrayBuffer())));
  if (!kind) throw new Error(NOT_AN_IMAGE);
  let blob = file;
  let shrunk = false;
  if (file.size > MAX_IMAGE_BYTES) {
    const smaller = kind === "image/gif" ? null : await shrink(file).catch(() => null);
    if (!smaller || smaller.size > MAX_IMAGE_BYTES) throw new Error(`${tooLargeWords(file.size)}${smaller ? " It is still too large after being made smaller." : ""}`);
    blob = smaller; shrunk = true;
  }
  const data = toBase64(new Uint8Array(await blob.arrayBuffer()));
  const mime = sniffImage(data);
  if (!mime) throw new Error(NOT_AN_IMAGE);
  return { data, mime, bytes: blob.size, shrunk };
}

/** The image files a paste or a drop carries. */
export function imageFiles(from: DataTransfer | null | undefined): File[] {
  const out: File[] = [];
  for (const f of Array.from(from?.files ?? [])) if (f.type.startsWith("image/")) out.push(f);
  if (!out.length) for (const item of Array.from(from?.items ?? [])) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const f = item.getAsFile();
    if (f) out.push(f);
  }
  return out;
}

// ---------------------------------------------------------------- what the preview draws

type Shown = { state: "loading" } | { state: "ready"; src: string } | { state: "missing" };
/** The images this view has asked for, newest last. Held in memory only, and only a screenful of them. */
const shown = new Map<string, Shown>();
const watchers = new Set<() => void>();
const SHOWN_MAX = 40;
const keyOf = (ws: string | undefined, noteId: string, id: string) => `${ws ?? ""}|${noteId}|${id}`;
function put(key: string, value: Shown | null) {
  shown.delete(key);
  if (value) shown.set(key, value);
  while (shown.size > SHOWN_MAX) { const oldest = shown.keys().next().value; if (oldest === undefined) break; shown.delete(oldest); }
  for (const w of watchers) w();
}
function ask(ws: string | undefined, noteId: string, id: string) {
  const key = keyOf(ws, noteId, id);
  if (shown.has(key)) return;
  put(key, { state: "loading" });
  Promise.resolve().then(() => imageApi.get(noteId, id)).then(
    (image) => { if (shown.get(key)?.state === "loading") put(key, { state: "ready", src: dataUrl({ mime: image.mime as ImageMime, data: image.data }) }); },
    () => { if (shown.get(key)?.state === "loading") put(key, { state: "missing" }); },
  );
}
/** Forget every image this view holds (tests, and a change of workspace). */
export function forgetShownImages() { shown.clear(); for (const w of watchers) w(); }

/** One of the note's own images in the preview: the picture, or words while it loads or when it is not kept any more. */
function NoteImage({ ws, noteId, id, alt }: { ws: string | undefined; noteId: string; id: string; alt: string }) {
  const [, repaint] = useState(0);
  useEffect(() => {
    const w = () => repaint((n) => n + 1);
    watchers.add(w);
    ask(ws, noteId, id);
    return () => { watchers.delete(w); };
  }, [ws, noteId, id]);
  const now = shown.get(keyOf(ws, noteId, id)) ?? { state: "loading" as const };
  if (now.state === "ready") return <img class="md-image" src={now.src} alt={alt} title={alt} />;
  return <span class={`md-image-words ${now.state}`} role="img" aria-label={now.state === "loading" ? `Loading image: ${alt}` : `Image not found: ${alt}`}>{now.state === "loading" ? "Loading image…" : `Image not found: ${alt}`}</span>;
}

// ---------------------------------------------------------------- the hook

export interface NoteImages {
  onPaste: (e: ClipboardEvent) => void;
  onDrop: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  /** Draws `![alt](note-image:id)` for the open note. Absent where the note keeps no images here (a shared space). */
  render: ((id: string, alt: string) => ComponentChildren) | undefined;
  /** Reads one of the open note's images, for an export. Absent where the note keeps no images here. */
  read: ((noteId: string, id: string) => Promise<{ mime: ImageMime; data: string } | null>) | undefined;
}

/** Images taken from one paste or drop, at most: more is a slip of the hand, and each is a megabyte to send. */
const PASTE_MAX = 5;
const SHARED = "Images can be kept only in notes on this device, not in a shared space.";
const VIEW_ONLY = "View only: you can't add images here.";

export function useNoteImages({ refs: { selRef, draftRef, taRef, workspace, readOnlyRef }, enabled, noteId, type, flush, announce }: {
  refs: Pick<NotesRefs, "selRef" | "draftRef" | "taRef" | "workspace" | "readOnlyRef">;
  /** Images apply here: this device's own notes, not view only. */
  enabled: boolean;
  /** The note that is open, when it is one that can keep images. */
  noteId: string | undefined;
  /** Put `text` in the editor as the person's own typing (saved like any edit). */
  type: (text: string) => void;
  flush: () => Promise<boolean>;
  announce: Announce;
}): NoteImages {
  const on = useRef(enabled); on.current = enabled;
  const busy = useRef(false);

  /** The draft with `md` on a line of its own where the caret is (or at the end when no text box is showing). */
  const place = (md: string): string => {
    const cur = draftRef.current, ta = taRef.current;
    const start = ta ? Math.min(ta.selectionStart, cur.length) : cur.length, end = ta ? Math.min(ta.selectionEnd, cur.length) : cur.length;
    const before = cur.slice(0, start), after = cur.slice(end);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const trail = after.startsWith("\n") ? "" : "\n";
    const at = before.length + lead.length + md.length + trail.length;
    if (ta) setTimeout(() => { if (taRef.current === ta) try { ta.setSelectionRange(at, at); } catch { /* the box went away */ } }, 0);
    return `${before}${lead}${md}${trail}${after}`;
  };
  const takeOut = (md: string) => {
    const cur = draftRef.current;
    if (!cur.includes(md)) return;
    const without = cur.replace(`${md}\n`, "").replace(md, "");
    draftRef.current = without;
    type(without);
  };

  const keep = async (file: File): Promise<void> => {
    const ws = workspace.current;
    const prepared = await prepareImage(file);
    if (!on.current || ws !== workspace.current) return;
    const imageId = newImageId();
    const md = imageMarkdown(imageId, file.name);
    // The words go into the text first and are saved like any typing, so a new note exists before its image is kept.
    const withImage = place(md);
    // The ref is what the next step reads; it must not wait for a render to hold this text.
    draftRef.current = withImage;
    type(withImage);
    const failed = (why: string) => { takeOut(md); throw new Error(why); };
    if (!await flush()) return failed("The note could not be saved, so the image was not kept.");
    const s = selRef.current;
    if (s.kind !== "note" || ws !== workspace.current || ws !== mini.context?.workspace) return failed("The note changed, so the image was not kept.");
    const key = keyOf(ws, s.id, imageId);
    put(key, { state: "loading" });
    try {
      await imageApi.add(s.id, { imageId, data: prepared.data, mime: prepared.mime, name: file.name || undefined }, ws);
    } catch (e) {
      put(key, null);
      return failed(explain(e));
    }
    put(key, { state: "ready", src: dataUrl(prepared) });
    const said = prepared.shrunk ? `Image added, made smaller to fit the ${MAX_IMAGE_WORDS} limit. It shows in Preview.` : "Image added. It shows in Preview.";
    announce(said); void mini.ui.toast(said);
  };

  const take = (files: File[]) => {
    if (readOnlyRef.current) { mini.ui.toastError(VIEW_ONLY); return; }
    if (!on.current) { mini.ui.toastError(SHARED); return; }
    const s = selRef.current;
    if (s.kind !== "note" && s.kind !== "new") return;
    if (busy.current) { mini.ui.toastError("Still adding the last image. Try again in a moment."); return; }
    busy.current = true;
    void (async () => {
      try {
        if (files.length > PASTE_MAX) mini.ui.toastError(`Only the first ${PASTE_MAX} images were taken. Add the rest ${PASTE_MAX} at a time.`);
        for (const file of files.slice(0, PASTE_MAX)) {
          try { await keep(file); }
          catch (e) { const why = String((e as Error)?.message ?? e); announce(why, true); mini.ui.toastError(why); }
        }
      } finally { busy.current = false; }
    })();
  };

  const onPaste = (e: ClipboardEvent) => {
    const files = imageFiles(e.clipboardData);
    // No image: an ordinary paste of text goes on as it always did.
    if (!files.length) return;
    // Text with a picture of it beside (Word, a spreadsheet and web pages copy both): the text is what the person copied, and
    // the text box pastes it as always. The image is taken only when no text came with it.
    let text = "";
    try { text = e.clipboardData?.getData("text/plain") ?? ""; } catch { /* a clipboard that cannot be read as text has none */ }
    if (text.trim()) return;
    e.preventDefault();
    take(files);
  };
  const onDrop = (e: DragEvent) => {
    const files = imageFiles(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    take(files);
  };
  const onDragOver = (e: DragEvent) => { if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) e.preventDefault(); };

  const ws = workspace.current;
  const render = useCallback((id: string, alt: string): ComponentChildren => (noteId ? <NoteImage key={id} ws={ws} noteId={noteId} id={id} alt={alt} /> : null), [noteId, ws]);
  const read = useCallback(async (note: string, id: string) => {
    const held = shown.get(keyOf(workspace.current, note, id));
    if (held?.state === "ready") { const m = /^data:([^;]+);base64,(.*)$/.exec(held.src); if (m?.[1] && m[2] !== undefined) return { mime: m[1] as ImageMime, data: m[2] }; }
    try { const image = await imageApi.get(note, id); return { mime: image.mime as ImageMime, data: image.data }; } catch { return null; }
  }, [workspace]);

  return { onPaste, onDrop, onDragOver, render: enabled && noteId ? render : undefined, read: enabled ? read : undefined };
}
