// The page operations a board uses (CONTRACT § 3.1 `host.webview`), as the SDK carries them. The built-in engine always: it is on every
// desktop, and its pages are views of the system's that lie over the board.
import { mini } from "@mini/sdk";
import type { Rect } from "../model";

export interface PageEvent { id: string; event: string; url?: string; title?: string; error?: string; requestId?: string; kind?: string; state?: string; downloadId?: string; awaitsAnswer?: boolean }
export interface PageOps {
  create(a: { url: string; bounds: Rect; visible: boolean; private?: boolean; stayOut?: { ownNetwork: true } }): Promise<{ id: string }>;
  call(op: string, args: Record<string, unknown>): Promise<unknown>;
  eval(id: string, script: string): Promise<unknown>;
  /** The page as it is on the screen, as a `data:` address. */
  capture(id: string): Promise<string | null>;
  on(fn: (e: PageEvent) => void): () => void;
}
export const whole = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });
const cap = <T>(op: string, args: Record<string, unknown>): Promise<T> => mini.cap("host.webview", op, args) as Promise<T>;

/** Where this frame is in the window: the shell says so, and says it again when that changes. A page's place is counted from the window. */
let frame: { x: number; y: number } | null = null, heard = false;
const inWindow = async (r: Rect): Promise<Rect> => {
  if (!heard) { heard = true; mini.on("rect", (at: unknown) => { const a = at as { x: number; y: number }; frame = { x: a.x, y: a.y }; }); }
  frame ??= await mini.ui.rect().then((a) => ({ x: a.x, y: a.y }), () => ({ x: 0, y: 0 }));
  return whole({ ...r, x: r.x + frame.x, y: r.y + frame.y });
};

/** Bounds are in this frame's CSS pixels, as everything on the board is. */
export const pageOps: PageOps = {
  create: async (a) => cap("create", { ...a, bounds: await inWindow(a.bounds), engine: "system", holdDownloads: true }),
  call: async (op, args) => cap(op, op === "setBounds" ? { ...args, bounds: await inWindow(args.bounds as Rect) } : args),
  eval: async (id, script) => (await cap<{ result?: unknown }>("eval", { id, script })).result,
  capture: async (id) => {
    const read = (c: { data?: string; png?: string; mime?: string }) => { const data = c.data ?? c.png; return data ? `data:${c.data ? c.mime ?? "image/png" : "image/png"};base64,${data}` : null; };
    // macOS takes a picture of a page as PNG alone.
    try { return read(await cap("capture", { id, format: "jpeg", quality: 86 })); } catch { return read(await cap("capture", { id, format: "png" })); }
  },
  on: (fn) => mini.on("webview.event", (e: unknown) => fn(e as PageEvent)),
};
