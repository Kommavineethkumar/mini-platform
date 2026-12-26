// The person's own picture on a countdown. It is made small in this window and kept beside the countdowns, under a key of its own; the
// file is not kept, nor what a camera writes into it, like the place it was taken.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

export const PHOTO = "photo:";
const ACCEPT = "image/*,.heic,.heif";
/** Characters of the picture as it is kept, well under what one value may hold. */
const MOST = 700_000;
const STEPS = [[1440, 0.8], [1440, 0.62], [1080, 0.6], [800, 0.5]] as const;
const isPhoto = (v: unknown): v is string => typeof v === "string" && v.length <= MOST && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v);
const CANNOT = "This picture cannot be opened here. Try a JPEG or PNG, or a screenshot of it.";

async function read(file: Blob): Promise<{ image: CanvasImageSource; width: number; height: number; done: () => void } | null> {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: b, width: b.width, height: b.height, done: () => b.close() };
  } catch { /* an <img> reads some kinds that this does not */ }
  const url = URL.createObjectURL(file), img = new Image();
  const ok = await new Promise<boolean>((said) => { img.onload = () => said(true); img.onerror = () => said(false); img.src = url; });
  if (ok && img.naturalWidth && img.naturalHeight) return { image: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  URL.revokeObjectURL(url);
  return null;
}
/** Keeps a small copy of the picture and answers its key. */
export async function keepPhoto(file: Blob): Promise<string> {
  const from = await read(file);
  if (!from) throw new Error(CANNOT);
  try {
    for (const [side, quality] of STEPS) {
      const k = Math.min(1, side / Math.max(from.width, from.height)), canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      canvas.width = Math.max(1, Math.round(from.width * k)); canvas.height = Math.max(1, Math.round(from.height * k));
      if (!ctx) break;
      ctx.fillStyle = "white"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(from.image, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (!isPhoto(url)) continue;
      const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;
      await mini.cap("storage.kv", "set", { key: PHOTO + key, value: url });
      return key;
    }
    throw new Error(CANNOT);
  } finally { from.done(); }
}
/** Opens the system's file picker for one picture. Call it from a press. */
export function pickPhoto(chosen: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ACCEPT;
  input.onchange = () => { const [file] = input.files ?? []; if (file) chosen(file); };
  input.click();
}

const seen = new Map<string, string>();
/** The picture under a key: null while it is read, "" when there is none. */
export function usePhoto(key: string | undefined): string | null {
  const [, again] = useState(0);
  useEffect(() => {
    if (!key || seen.has(key)) return;
    let on = true;
    void mini.cap<{ value: unknown }>("storage.kv", "get", { key: PHOTO + key }).then(({ value }) => { seen.set(key, isPhoto(value) ? value : ""); }, () => { seen.set(key, ""); }).then(() => { if (on) again((n) => n + 1); });
    return () => { on = false; };
  }, [key]);
  return key ? seen.get(key) ?? null : "";
}
