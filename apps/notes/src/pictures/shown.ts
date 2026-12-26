// The pictures on screen: each read once, shared by every place that shows it (the text, the row under it, the large view),
// and let go of a while after the last one leaves. Three are read at a time, so a note full of photos stays quick.
import { mini } from "@mini/sdk";
import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";
import { drawingIn } from "./draw/png";
import { useDark } from "./draw/theme";
import { PictureProblem, base64Of, readPicture } from "./host";

export type Shown = { kind: "waiting" } | { kind: "ready"; url: string; w: number; h: number; /** What was drawn, when the picture is a drawing (draw/png.ts). */ drawing?: string; /** The bytes of a drawing, for copying the note at once. */ data?: string } | { kind: "gone"; words: string; retry: boolean };
const WAITING: Shown = { kind: "waiting" };

interface Entry { key: string; path: string; now: Shown; seen: Set<(s: Shown) => void>; loading: boolean }
const entries = new Map<string, Entry>();
/** Pictures kept ready after they left the screen, so going between two notes does not read them again. */
const IDLE = 12;
const AT_ONCE = 3;
let reading = 0;
const queue: (() => Promise<void>)[] = [];

const pump = () => {
  while (reading < AT_ONCE) {
    const job = queue.shift();
    if (!job) return;
    reading++;
    void job().finally(() => { reading--; pump(); });
  }
};

const drop = (e: Entry) => {
  entries.delete(e.key);
  if (e.now.kind !== "ready") return;
  URL.revokeObjectURL(e.now.url);
  void nights.get(e.now.url)?.then((url) => { if (url) URL.revokeObjectURL(url); });
  nights.delete(e.now.url);
};
/** Drawings drawn again for a dark window, by the address of the picture as it is kept (on white paper). */
const nights = new Map<string, Promise<string | null>>();
const nightOf = (url: string, drawing: string): Promise<string | null> => {
  let made = nights.get(url);
  if (!made) {
    made = (async () => {
      const [{ unpacked }, { darkPicture }] = await Promise.all([import("./draw/model"), import("./draw/paint")]), d = unpacked(drawing), blob = d && await darkPicture(d);
      return blob ? URL.createObjectURL(blob) : null;
    })().catch(() => null);
    nights.set(url, made);
  }
  return made;
};
/** The address to show a picture from. A drawing on a dark window has one of its own; until it is made, "" (its place is held). */
export function useShade(shown: Shown): string {
  const dark = useDark(), url = shown.kind === "ready" ? shown.url : "", drawing = dark && shown.kind === "ready" ? shown.drawing : undefined;
  const [night, setNight] = useState<{ of: string; url: string } | null>(null);
  useEffect(() => {
    if (!drawing) return;
    let live = true;
    void nightOf(url, drawing).then((made) => { if (live) setNight({ of: url, url: made ?? url }); });
    return () => { live = false; };
  }, [url, drawing]);
  return !drawing ? url : night?.of === url ? night.url : "";
}
/** What was drawn in the picture at `path`, when it is a drawing that is on screen. */
export const drawingAt = (path: string): string | null => { const now = entries.get(`${mini.context?.workspace ?? ""}\n${path}`)?.now; return (now?.kind === "ready" && now.drawing) || null; };
const tell = (e: Entry, now: Shown) => { e.now = now; for (const cb of [...e.seen]) cb(now); };

function tidy(workspace: string) {
  const idle = [...entries.values()].filter((e) => !e.seen.size);
  for (const e of idle) if (e.now.kind === "gone" || !e.key.startsWith(`${workspace}\n`)) drop(e);
  for (const e of idle.filter((x) => entries.has(x.key) && x.now.kind === "ready").slice(0, -IDLE)) drop(e);
}

export const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(base64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Its size, read before it is shown, so that it takes its place on the page once and not twice. */
async function measure(url: string): Promise<{ w: number; h: number }> {
  const img = new Image();
  img.src = url;
  if (typeof img.decode !== "function") return { w: 0, h: 0 };
  try { await img.decode(); } catch { throw new PictureProblem("The file may be damaged.", false); }
  return { w: img.naturalWidth, h: img.naturalHeight };
}

/** A drawing has more dots than it is large, so that it is sharp: its own size is what counts. */
const sized = (size: { w: number; h: number }, bytes: Uint8Array, data: string): { w: number; h: number; drawing?: string; data?: string } => { const held = drawingIn(bytes); return held ? { ...held, data } : size; };
/** The drawings that are here now, as `data:` addresses by path: the clipboard takes only what is ready as the person presses. */
export function drawingsHere(): Map<string, string> {
  if (!entries.size) return new Map();
  const at = `${mini.context?.workspace ?? ""}\n`;
  return new Map([...entries.values()].flatMap((e) => (e.key.startsWith(at) && e.now.kind === "ready" && e.now.data ? [[e.path, `data:image/png;base64,${e.now.data}`] as const] : [])));
}

function load(e: Entry) {
  e.loading = true;
  queue.push(async () => {
    // Everyone who asked has left before its turn came.
    if (!e.seen.size) { e.loading = false; if (entries.get(e.key) === e) entries.delete(e.key); return; }
    let url = "";
    try {
      const { data, mediaType } = await readPicture(e.path);
      const bytes = bytesOf(data);
      url = URL.createObjectURL(new Blob([bytes], { type: mediaType }));
      const size = sized(await measure(url), bytes, data);
      if (entries.get(e.key) !== e) { URL.revokeObjectURL(url); return; }
      tell(e, { kind: "ready", url, ...size });
    } catch (err) {
      if (url) URL.revokeObjectURL(url);
      const p = err instanceof PictureProblem ? err : new PictureProblem("");
      tell(e, { kind: "gone", words: p.here ? `This picture can't be shown. ${p.message}`.trim() : p.message, retry: p.retry });
    } finally { e.loading = false; }
  });
  pump();
}

/** A picture that was just kept from this window: it is here already, so it is not read back. */
export async function seedPicture(workspace: string, path: string, blob: Blob): Promise<void> {
  const key = `${workspace}\n${path}`;
  if (entries.has(key)) return;
  const url = URL.createObjectURL(blob);
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer()), size = sized(await measure(url), bytes, "");
    if (size.drawing) size.data = await base64Of(blob);
    if (!entries.has(key)) { entries.set(key, { key, path, now: { kind: "ready", url, ...size }, seen: new Set(), loading: false }); return; }
  } catch { /* read like any other then */ }
  URL.revokeObjectURL(url);
}

/** The picture at `path`, read once `wanted`; and a way to read it again. */
export function usePicture(path: string, wanted = true): [Shown, () => void] {
  const workspace = mini.context?.workspace ?? "";
  const key = `${workspace}\n${path}`;
  const [shown, setShown] = useState<Shown>(() => entries.get(key)?.now ?? WAITING);
  useEffect(() => {
    if (!wanted) { setShown(entries.get(key)?.now ?? WAITING); return; }
    let e = entries.get(key);
    if (!e) { e = { key, path, now: WAITING, seen: new Set(), loading: false }; entries.set(key, e); }
    const mine = e, fresh = !e.seen.size && !e.loading && e.now.kind !== "ready";
    mine.seen.add(setShown);
    // Last used last, for `tidy`.
    entries.delete(key); entries.set(key, mine);
    if (fresh) { mine.now = WAITING; load(mine); }
    setShown(mine.now);
    return () => { mine.seen.delete(setShown); if (!mine.seen.size) setTimeout(() => tidy(mini.context?.workspace ?? ""), 0); };
  }, [key, wanted]);
  const again = () => { const e = entries.get(key); if (e?.now.kind === "gone") { tell(e, WAITING); load(e); } };
  return [shown, again];
}

/** Whether `ref` is on screen or nearly, once: from then on it stays wanted. */
export function useNear(ref: RefObject<HTMLElement>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return near;
}
