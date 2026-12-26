// Small copies of the pictures notes show on their cards, rows and covers. A photo is read once, drawn small, and let go: a page
// of a few hundred cards holds a few hundred small pictures and never the photos themselves. The ones seen last are kept.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { PictureProblem, readPicture } from "../pictures/host";

export type Thumb = { kind: "waiting" } | { kind: "ready"; url: string } | { kind: "gone"; words: string };
const WAITING: Thumb = { kind: "waiting" };
/** Wide enough for the largest card on a sharp screen. */
const WIDE = 760;
/** Small pictures kept after they left the screen: about 40 KB each. */
const KEPT = 240;
const AT_ONCE = 3;

interface Entry { path: string; now: Thumb; seen: Set<(t: Thumb) => void>; begun: boolean }
const entries = new Map<string, Entry>();
let reading = 0;

/** The ones asked for last go first: what the person scrolled past can wait. */
function pump(): void {
  while (reading < AT_ONCE) {
    const next = [...entries.values()].reverse().find((e) => !e.begun && e.seen.size);
    if (!next) return;
    next.begun = true; reading++;
    void small(next.path).then((now) => tell(next, now)).finally(() => { reading--; pump(); });
  }
}
const tell = (e: Entry, now: Thumb) => { e.now = now; for (const cb of [...e.seen]) cb(now); };

async function small(path: string): Promise<Thumb> {
  try {
    const { data, mediaType } = await readPicture(path);
    const bin = atob(data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: mediaType });
    return { kind: "ready", url: URL.createObjectURL(await drawnSmall(blob)) };
  } catch (e) { return { kind: "gone", words: e instanceof PictureProblem ? e.message : "This picture can't be shown." }; }
}

/** `blob` no wider than it is ever shown; itself where it is small already or this window cannot draw it. */
async function drawnSmall(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return blob;
  let full: ImageBitmap | undefined;
  try {
    full = await createImageBitmap(blob);
    if (full.width <= WIDE && blob.size < 200_000) return blob;
    const scale = Math.min(1, WIDE / full.width), canvas = new OffscreenCanvas(Math.max(1, Math.round(full.width * scale)), Math.max(1, Math.round(full.height * scale)));
    const g = canvas.getContext("2d");
    if (!g) return blob;
    g.imageSmoothingQuality = "high";
    g.drawImage(full, 0, 0, canvas.width, canvas.height);
    // PNG and WebP may be see-through; an engine without WebP answers a PNG by itself.
    return await canvas.convertToBlob({ type: "image/webp", quality: .82 });
  } catch { return blob; } finally { full?.close(); }
}

function tidy(workspace: string): void {
  const idle = [...entries].filter(([, e]) => !e.seen.size);
  const drop = ([key, e]: [string, Entry]) => { entries.delete(key); if (e.now.kind === "ready") URL.revokeObjectURL(e.now.url); };
  // One that could not be read is asked for again the next time it is on the screen.
  for (const one of idle) if (one[1].now.kind === "gone" || !one[0].startsWith(`${workspace}\n`) || !one[1].begun) drop(one);
  const ready = idle.filter(([key, e]) => entries.has(key) && e.now.kind === "ready");
  for (const one of ready.slice(0, Math.max(0, ready.length - KEPT))) drop(one);
}

/** The small picture of `path`, read once it is wanted. */
export function useThumb(path: string | null, wanted = true): Thumb {
  const key = `${mini.context?.workspace ?? ""}\n${path ?? ""}`;
  const [now, setNow] = useState<Thumb>(() => entries.get(key)?.now ?? WAITING);
  useEffect(() => {
    if (!path || !wanted) { setNow(entries.get(key)?.now ?? WAITING); return; }
    const e = entries.get(key) ?? { path, now: WAITING, seen: new Set<(t: Thumb) => void>(), begun: false };
    // Asked for last, kept longest.
    entries.delete(key); entries.set(key, e);
    e.seen.add(setNow); setNow(e.now); pump();
    return () => { e.seen.delete(setNow); if (!e.seen.size) setTimeout(() => tidy(mini.context?.workspace ?? ""), 0); };
  }, [key, wanted]);
  return now;
}
