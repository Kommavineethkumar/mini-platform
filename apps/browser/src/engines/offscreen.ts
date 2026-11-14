// Off-screen engines: the host streams frames (`webview.frame`), the Browser paints them on a canvas, acknowledges each one
// (`frameAck`, which is the flow control) and sends the person's input back (`input`). CONTRACT § 3.6.
//
// This file holds the parts that need no Preact: the frame pump, the registry of surfaces, and the wiring of pointer, keyboard,
// IME and paste on a canvas plus a hidden textarea.
import { mini } from "../mini";
import { copyText } from "../clipboard";
import { wv } from "../webview";
import { InputQueue, isAppShortcut, keyEvent, mouseEvent, toPage, wheelEvent, type InputEvent } from "./input";

export interface FrameEvent {
  id: string; seq: number; mime: string; data: string; width: number; height: number; scale: number;
  /** A CSS cursor name, when the host reports one with the frame. */
  cursor?: string; generation?: number;
}

// ---------------------------------------------------------------- the pump

export interface PumpOps<D> {
  decode(f: FrameEvent): Promise<D>;
  draw(d: D, f: FrameEvent): void;
  ack(seq: number, generation?: number): unknown;
}

/**
 * Decodes and draws one frame at a time and acknowledges it after it is on the canvas, so the host never has more than one
 * frame in flight that the app has not shown. While one is decoding only the newest later frame is kept; a frame that is
 * replaced is acknowledged at once (nothing is left waiting for it). A frame that cannot be decoded is acknowledged too.
 */
export class FramePump<D = ImageBitmap> {
  private busy = false;
  private pending: FrameEvent | null = null;
  drawn = 0;
  dropped = 0;
  failed = 0;
  constructor(private ops: PumpOps<D>) {}

  push(f: FrameEvent) {
    if (this.busy) {
      if (this.pending) { this.dropped++; this.safeAck(this.pending.seq, this.pending.generation); }
      this.pending = f;
      return;
    }
    void this.run(f);
  }

  private async run(f: FrameEvent) {
    this.busy = true;
    try {
      const d = await this.ops.decode(f);
      this.ops.draw(d, f);
      this.drawn++;
    } catch { this.failed++; }
    this.busy = false;
    this.safeAck(f.seq, f.generation);
    const next = this.pending;
    this.pending = null;
    if (next) void this.run(next);
  }

  private safeAck(seq: number, generation?: number) { try { void Promise.resolve(this.ops.ack(seq, generation)).catch(() => {}); } catch { /* the host is gone */ } }
  get idle() { return !this.busy && !this.pending; }
}

// ---------------------------------------------------------------- surfaces

const CURSORS = new Set(["default", "pointer", "text", "crosshair", "move", "wait", "progress", "help", "not-allowed", "grab", "grabbing", "zoom-in", "zoom-out", "ew-resize", "ns-resize", "nesw-resize", "nwse-resize", "col-resize", "row-resize", "vertical-text", "copy", "alias", "context-menu", "cell", "no-drop", "all-scroll", "e-resize", "n-resize", "ne-resize", "nw-resize", "s-resize", "se-resize", "sw-resize", "w-resize"]);
/** A cursor name from the host, reduced to a CSS cursor the canvas may show. Chromium's "hand" is a "pointer", "ibeam" is "text". */
export function cursorName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.toLowerCase().trim() : "";
  const alias: Record<string, string> = { hand: "pointer", ibeam: "text", cross: "crosshair", none: "default", pointer: "pointer" };
  const v = alias[s] ?? s;
  return CURSORS.has(v) ? v : "default";
}

export interface Surface {
  wvId: string;
  tabId: string;
  canvas: HTMLCanvasElement | null;
  /** The page's viewport in CSS pixels, from the frames (pixels / scale). */
  viewport: { width: number; height: number };
  scale: number;
  cursor: string;
  frames: number;
  /** The newest frame, kept to paint when a canvas is attached later. */
  latest: FrameEvent | null;
  pump: FramePump<ImageBitmap | HTMLImageElement>;
  decode(f: FrameEvent): Promise<ImageBitmap | HTMLImageElement>;
  queue: InputQueue;
  listeners: Set<() => void>;
}

const surfaces = new Map<string, Surface>();
export const surfaceOf = (wvId: string) => surfaces.get(wvId);
export const surfaceCount = () => surfaces.size;

export interface SurfaceDeps {
  ack(id: string, seq: number, generation?: number): unknown;
  input(id: string, events: InputEvent[]): unknown;
  decode?(f: FrameEvent): Promise<any>;
}

export async function decodeFrame(f: FrameEvent): Promise<ImageBitmap> {
  if (f.mime && !["image/jpeg", "image/png"].includes(f.mime)) throw new Error("Unsupported frame format");
  const bin = atob(f.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return createImageBitmap(new Blob([bytes], { type: f.mime || "image/jpeg" }));
}

export function openSurface(wvId: string, tabId: string, deps: SurfaceDeps = { ack: (id, seq, generation) => wv.frameAck(id, seq, generation), input: (id, ev) => wv.input(id, ev) }): Surface {
  surfaces.get(wvId)?.queue.clear();
  const s: Surface = {
    wvId, tabId, canvas: null, viewport: { width: 0, height: 0 }, scale: 1, cursor: "default", frames: 0, latest: null, listeners: new Set(),
    queue: new InputQueue((events) => Promise.resolve(deps.input(wvId, events)) as Promise<unknown>),
    decode: deps.decode ?? decodeFrame,
    pump: new FramePump<any>({
      decode: deps.decode ?? decodeFrame,
      draw: (img, f) => { if (surfaces.get(wvId) === s) paint(s, img, f); else img.close?.(); },
      ack: (seq, generation) => { if (surfaces.get(wvId) === s) return deps.ack(wvId, seq, generation); },
    }),
  };
  surfaces.set(wvId, s);
  return s;
}

export function closeSurface(wvId: string) {
  const s = surfaces.get(wvId);
  if (!s) return;
  s.queue.clear();
  s.canvas = null;
  surfaces.delete(wvId);
}

function paint(s: Surface, img: ImageBitmap | HTMLImageElement, f: FrameEvent) {
  s.frames++;
  s.scale = f.scale > 0 ? f.scale : 1;
  s.viewport = { width: f.width / s.scale, height: f.height / s.scale };
  if (f.cursor) s.cursor = cursorName(f.cursor);
  const c = s.canvas;
  try {
    if (c) {
      // The backing store is in device pixels, the CSS size follows the box, so a 2x display stays sharp.
      if (c.width !== f.width || c.height !== f.height) { c.width = f.width; c.height = f.height; }
      c.style.width = `${s.viewport.width}px`;
      c.style.height = `${s.viewport.height}px`;
      c.style.cursor = s.cursor;
      c.getContext("2d")?.drawImage(img as CanvasImageSource, 0, 0);
    }
  } finally { (img as ImageBitmap).close?.(); }
  s.listeners.forEach((l) => l());
}

/** Only the pane owning the surface may acknowledge its frames. */
export function onFrame(f: FrameEvent, _deps?: Pick<SurfaceDeps, "ack">): boolean {
  const s = surfaces.get(f.id);
  if (!s) return false;
  if (typeof f.data !== "string" || !Number.isFinite(f.width) || !Number.isFinite(f.height) || f.width <= 0 || f.height <= 0) return false;
  s.latest = f;
  s.pump.push(f);
  return true;
}

export function attachCanvas(wvId: string, canvas: HTMLCanvasElement | null) {
  const s = surfaces.get(wvId);
  if (!s) return;
  s.canvas = canvas;
  // A canvas mounted after the frame arrived (switching back to the tab): paint what the host sent last.
  if (canvas && s.latest) {
    const latest = s.latest;
    void s.decode(latest).then((img) => { if (s.canvas === canvas && s.latest === latest) paint(s, img, latest); else (img as ImageBitmap).close?.(); }).catch(() => {});
  }
}

export function setCursor(wvId: string, raw: unknown) {
  const s = surfaces.get(wvId);
  if (!s) return;
  s.cursor = cursorName(raw);
  if (s.canvas) s.canvas.style.cursor = s.cursor;
}

let stopFrames: (() => void) | null = null;
/** Subscribe to this app's `webview.frame` events (once). */
export function startFrames(): () => void {
  if (stopFrames) return stopFrames;
  const off = mini.on("webview.frame", (e: any) => {
    if (e && (!e.appId || e.appId === mini.app.id)) onFrame(e as FrameEvent);
  });
  stopFrames = () => { off(); stopFrames = null; };
  return stopFrames;
}

// ---------------------------------------------------------------- input on the canvas

export interface InputBinding { focus(): void; unbind(): void }

/**
 * Pointer and wheel on the canvas, keys, IME and paste on a hidden textarea next to it. Click puts the keyboard on the textarea;
 * a key the Browser keeps for itself (⌘T, ⌘L …) is not forwarded and keeps bubbling to the Browser's own shortcuts.
 */
export function bindInput(s: Surface, canvas: HTMLElement, ta: HTMLTextAreaElement, interactive = true): InputBinding {
  const point = (e: MouseEvent) => toPage(e.clientX, e.clientY, canvas.getBoundingClientRect(), s.viewport.width ? s.viewport : { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 });
  const send = (ev: InputEvent, now = false) => { if (!interactive || surfaces.get(s.wvId) !== s) return; s.queue.push(ev); if (now) void s.queue.flush(); };
  let composing = false;

  const focus = () => { if (!interactive) return; try { ta.focus({ preventScroll: true }); } catch { ta.focus(); } };
  const moveTa = (e: MouseEvent) => {
    // The IME's candidate window opens where the textarea is: put it where the person clicked.
    const r = canvas.getBoundingClientRect();
    ta.style.left = `${Math.max(0, Math.min(r.width - 2, e.clientX - r.left))}px`;
    ta.style.top = `${Math.max(0, Math.min(r.height - 2, e.clientY - r.top))}px`;
  };

  const pressed = new Map<number, MouseEvent>();
  let lastMouse: MouseEvent | null = null;
  const down = (e: MouseEvent) => {
    if (!interactive) return;
    e.preventDefault(); pressed.set(e.button, e); lastMouse = e; moveTa(e); focus(); send(mouseEvent("down", e, point(e)), true);
  };
  const up = (e: MouseEvent) => { if (!pressed.delete(e.button)) return; send(mouseEvent("up", e, point(e)), true); };
  const move = (e: MouseEvent) => { lastMouse = e; send(mouseEvent("move", e, point(e))); };
  const outsideMove = (e: MouseEvent) => { if (pressed.size && e.target !== canvas) move(e); };
  const release = () => {
    for (const [button, e] of pressed) send(mouseEvent("up", { button, buttons: 0, detail: 1, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, point(lastMouse ?? e)), true);
    pressed.clear();
  };
  const capture = (e: PointerEvent) => { if (interactive) { try { canvas.setPointerCapture(e.pointerId); } catch { /* window mouseup is the fallback */ } } };
  const wheel = (e: WheelEvent) => { e.preventDefault(); send(wheelEvent(e, point(e))); };
  const menu = (e: Event) => e.preventDefault();

  const clipboard = async (action: "copy" | "cut") => {
    if (!interactive) return;
    try { const result = await wv.edit(s.wvId, action); if (typeof result.text === "string") await copyText(result.text); } catch { /* engine does not expose editing */ }
  };
  const copy = (e: ClipboardEvent) => { e.preventDefault(); void clipboard("copy"); };
  const cut = (e: ClipboardEvent) => { e.preventDefault(); void clipboard("cut"); };
  const wantsPaste = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && (e.code === "KeyV" || e.key.toLowerCase() === "v");
  const editing = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && ["KeyC", "KeyX"].includes(e.code || `Key${e.key.toUpperCase()}`);
  const skip = (e: KeyboardEvent) => composing || e.isComposing || e.keyCode === 229 || isAppShortcut(e) || wantsPaste(e);
  const keydown = (e: KeyboardEvent) => {
    if (skip(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (editing(e)) { void clipboard(e.code === "KeyX" || e.key.toLowerCase() === "x" ? "cut" : "copy"); return; }
    send(keyEvent("down", e), true);
  };
  const keyup = (e: KeyboardEvent) => { if (skip(e) || editing(e)) return; e.preventDefault(); e.stopPropagation(); send(keyEvent("up", e)); };
  const paste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain");
    if (text) send({ type: "text", text }, true);
  };
  const cstart = () => { composing = true; };
  const cupdate = (e: Event) => send({ type: "ime", text: String((e as CompositionEvent).data ?? ""), selectionStart: ta.selectionStart ?? 0, selectionEnd: ta.selectionEnd ?? 0 }, true);
  const cend = (e: Event) => {
    composing = false;
    const text = String((e as CompositionEvent).data ?? "");
    send(text ? { type: "ime", text, commit: true } : { type: "ime", text: "" }, true);
    ta.value = "";
  };
  // Anything the textarea still collects (a dead key, a mobile keyboard) is not typed twice: drop it.
  const input = () => { if (!composing) ta.value = ""; };

  canvas.addEventListener("mousedown", down as EventListener);
  canvas.addEventListener("mouseup", up);
  window.addEventListener("mouseup", up);
  window.addEventListener("mousemove", outsideMove);
  window.addEventListener("blur", release);
  canvas.addEventListener("pointerdown", capture as EventListener);
  canvas.addEventListener("lostpointercapture", release);
  ta.addEventListener("copy", copy);
  ta.addEventListener("cut", cut);
  canvas.addEventListener("mousemove", move as EventListener);
  canvas.addEventListener("wheel", wheel as EventListener, { passive: false });
  canvas.addEventListener("contextmenu", menu);
  ta.addEventListener("keydown", keydown as EventListener);
  ta.addEventListener("keyup", keyup as EventListener);
  ta.addEventListener("paste", paste as EventListener);
  ta.addEventListener("compositionstart", cstart);
  ta.addEventListener("compositionupdate", cupdate);
  ta.addEventListener("compositionend", cend);
  ta.addEventListener("input", input);
  return {
    focus,
    unbind() {
      canvas.removeEventListener("mousedown", down as EventListener);
      s.queue.clear();
      release();
      canvas.removeEventListener("mouseup", up);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("mousemove", outsideMove);
      window.removeEventListener("blur", release);
      canvas.removeEventListener("pointerdown", capture as EventListener);
      canvas.removeEventListener("lostpointercapture", release);
      ta.removeEventListener("copy", copy);
      ta.removeEventListener("cut", cut);
      canvas.removeEventListener("mousemove", move as EventListener);
      canvas.removeEventListener("wheel", wheel as EventListener);
      canvas.removeEventListener("contextmenu", menu);
      ta.removeEventListener("keydown", keydown as EventListener);
      ta.removeEventListener("keyup", keyup as EventListener);
      ta.removeEventListener("paste", paste as EventListener);
      ta.removeEventListener("compositionstart", cstart);
      ta.removeEventListener("compositionupdate", cupdate);
      ta.removeEventListener("compositionend", cend);
      ta.removeEventListener("input", input);
    },
  };
}

/** Restore keyboard focus after switching tabs, Find, or a page dialog. */
export function focusSurface(wvId: string | undefined) {
  if (!wvId) return;
  const active = document.activeElement;
  if (active?.matches("input, textarea:not(.eng-ime), [contenteditable=true]")) return;
  const surface = [...document.querySelectorAll<HTMLElement>(".eng-surface")].find((el) => el.dataset.wv === wvId);
  surface?.querySelector<HTMLTextAreaElement>(".eng-ime:not(:disabled)")?.focus({ preventScroll: true });
}
