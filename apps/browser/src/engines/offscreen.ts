// Off-screen engines: the host streams frames (`webview.frame`), the Browser paints them on a canvas, acknowledges each one
// (`frameAck`, which is the flow control) and sends the person's input back (`input`). CONTRACT § 3.6.
//
// This file holds the parts that need no Preact: the frame pump, the registry of surfaces, and the wiring of pointer, keyboard,
// IME and paste on a canvas plus a hidden textarea.
import { mini } from "../mini";
import { copyText } from "../clipboard";
import { wv } from "../webview";
import { postShell } from "../shell";
import { InputQueue, isAppShortcut, keyEvent, mouseEvent, toPage, wheelEvent, type InputEvent, type ScrollMark } from "./input";
import { parseWireFrame } from "./frameWire";

export interface FrameEvent {
  /** The image: base64 in the text event, the raw bytes (a view into the message) in the binary one (`frameWire.ts`). */
  id: string; seq: number; mime: string; data: string | Uint8Array; width: number; height: number; scale: number;
  /** A CSS cursor name, when the host reports one with the frame. */
  cursor?: string; generation?: number;
}

// ---------------------------------------------------------------- the pump

export interface PumpOps<D> {
  decode(f: FrameEvent): Promise<D>;
  draw(d: D, f: FrameEvent): void;
  ack(seq: number, generation?: number): unknown;
  /** Coalesce burst frames arriving within the same display refresh onto one requestAnimationFrame. */
  coalesceRaf?: boolean;
  /** Acknowledge as soon as decode begins so Chromium encodes frame N+1 in parallel with decoding frame N (120Hz pipeline). */
  earlyAck?: boolean;
  /** Maximum concurrent decode slots (defaults to 2 when `earlyAck` is true, 1 otherwise). */
  maxInFlight?: number;
}

/**
 * Processes incoming frames and acknowledges each one after drawing or skipping it (or as soon as decode starts when
 * `earlyAck` is set, overlapping Chrome's capture/encode with parallel multi-core `createImageBitmap` decode for >120Hz
 * throughput). When multiple decode slots are in flight, monotonic `(generation, seq)` ordering ensures a slower older
 * decode is closed and discarded rather than drawing backwards. Excess frames coalesce to the single newest pending frame.
 */
export class FramePump<D = ImageBitmap> {
  private inFlight = 0;
  private lastDrawnGen = -1;
  private lastDrawnSeq = -1;
  private pending: FrameEvent | null = null;
  private rafId: number | null = null;
  private rafQueued: { d: D; f: FrameEvent } | null = null;
  drawn = 0;
  dropped = 0;
  failed = 0;
  constructor(private ops: PumpOps<D>) {}

  private get maxInFlight(): number {
    return this.ops.maxInFlight ?? (this.ops.earlyAck ? 2 : 1);
  }

  push(f: FrameEvent) {
    if (this.inFlight >= this.maxInFlight) {
      if (this.pending) { this.dropped++; this.safeAck(this.pending.seq, this.pending.generation); }
      this.pending = f;
      return;
    }
    void this.run(f);
  }

  private scheduleRafWindow() {
    if (this.rafId !== null || typeof requestAnimationFrame !== "function") return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      const q = this.rafQueued;
      this.rafQueued = null;
      if (q) {
        this.ops.draw(q.d, q.f);
        this.drawn++;
      }
    });
  }

  private async run(f: FrameEvent) {
    const limit = this.maxInFlight;
    this.inFlight++;
    const early = !!this.ops.earlyAck;
    if (early) queueMicrotask(() => this.safeAck(f.seq, f.generation));
    try {
      const d = await this.ops.decode(f);
      const gen = f.generation ?? 0;
      if (limit > 1 && this.lastDrawnGen !== -1 && (gen < this.lastDrawnGen || (gen === this.lastDrawnGen && f.seq < this.lastDrawnSeq))) {
        // A newer frame already finished decoding and drew first; close this stale bitmap to avoid visual rollback or GPU leaks.
        (d as unknown as { close?: () => void } | null)?.close?.();
        this.dropped++;
      } else {
        if (gen > this.lastDrawnGen || (gen === this.lastDrawnGen && f.seq > this.lastDrawnSeq)) {
          this.lastDrawnGen = gen;
          this.lastDrawnSeq = f.seq;
        }
        if (this.ops.coalesceRaf && typeof requestAnimationFrame === "function") {
          if (this.rafId === null) {
            // Leading edge: paint immediately for 0 ms interactive latency, then coalesce any burst until next vsync.
            this.ops.draw(d, f);
            this.drawn++;
            this.scheduleRafWindow();
          } else {
            // Inside an active display frame: replace any queued unrendered bitmap and close it to prevent GPU leaks.
            if (this.rafQueued) {
              (this.rafQueued.d as unknown as { close?: () => void } | null)?.close?.();
              this.dropped++;
            }
            this.rafQueued = { d, f };
          }
        } else {
          this.ops.draw(d, f);
          this.drawn++;
        }
      }
    } catch { this.failed++; }
    this.inFlight--;
    if (!early) this.safeAck(f.seq, f.generation);
    if (this.inFlight < this.maxInFlight && this.pending) {
      const next = this.pending;
      this.pending = null;
      void this.run(next);
    }
  }

  private safeAck(seq: number, generation?: number) { try { void Promise.resolve(this.ops.ack(seq, generation)).catch(() => {}); } catch { /* the host is gone */ } }
  get idle() { return this.inFlight === 0 && !this.pending && !this.rafQueued; }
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
  ctx?: CanvasRenderingContext2D | ImageBitmapRenderingContext | null;
  cssCursor?: string;
  /** The page's viewport in CSS pixels, from the frames (pixels / scale). */
  viewport: { width: number; height: number };
  scale: number;
  cursor: string;
  frames: number;
  /** The newest frame, kept to paint when a canvas is attached later. */
  latest: FrameEvent | null;
  pump: FramePump<ImageBitmap | HTMLImageElement | null>;
  decode(f: FrameEvent): Promise<ImageBitmap | HTMLImageElement>;
  queue: InputQueue;
  listeners: Set<() => void>;
}

const surfaces = new Map<string, Surface>();
export const surfaceOf = (wvId: string) => surfaces.get(wvId);
export const surfaceCount = () => surfaces.size;

export interface SurfaceDeps {
  ack(id: string, seq: number, generation?: number): unknown;
  /** `scroll` marks a scroll gesture's start or end ([`InputQueue`]); absent on every other request. */
  input(id: string, events: InputEvent[], scroll?: ScrollMark): unknown;
  decode?(f: FrameEvent): Promise<any>;
}

export async function decodeFrame(f: FrameEvent): Promise<ImageBitmap> {
  if (f.mime && f.mime !== "image/jpeg" && f.mime !== "image/png" && f.mime !== "image/webp") throw new Error("Unsupported frame format");
  const bytes = typeof f.data === "string" ? fromBase64(f.data) : f.data;
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: f.mime || "image/jpeg" });
  try {
    return await createImageBitmap(blob, { premultiplyAlpha: "none" });
  } catch {
    return createImageBitmap(blob);
  }
}

/** Base64 -> bytes: the native decoder where the engine has one, else `atob` and a copy loop. */
function fromBase64(s: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (native) return native(s);
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const syncFramePages = () => {
  (mini as { setFramePages?: (ids: readonly string[]) => boolean }).setFramePages?.([...surfaces.keys()]);
};

export function openSurface(wvId: string, tabId: string, deps: SurfaceDeps = { ack: (id, seq, generation) => wv.frameAck(id, seq, generation), input: (id, ev, scroll) => wv.input(id, ev, scroll) }): Surface {
  closeSurface(wvId);
  const s: Surface = {
    wvId, tabId, canvas: null, viewport: { width: 0, height: 0 }, scale: 1, cursor: "default", frames: 0, latest: null, listeners: new Set(),
    queue: new InputQueue((events, scroll) => Promise.resolve(scroll ? deps.input(wvId, events, scroll) : deps.input(wvId, events)) as Promise<unknown>),
    decode: deps.decode ?? decodeFrame,
    pump: new FramePump<ImageBitmap | HTMLImageElement | null>({
      decode: (f) => s.canvas ? s.decode(f) : Promise.resolve(null),
      draw: (img, f) => { if (surfaces.get(wvId) === s) paint(s, img, f); else if (img) (img as ImageBitmap).close?.(); },
      ack: (seq, generation) => { if (surfaces.get(wvId) === s) return deps.ack(wvId, seq, generation); },
      coalesceRaf: false,
      earlyAck: true,
    }),
  };
  surfaces.set(wvId, s);
  syncFramePages();
  return s;
}

export function closeSurface(wvId: string) {
  const s = surfaces.get(wvId);
  if (!s) return;
  s.queue.clear();
  attachCanvas(wvId, null);
  s.latest = null;
  surfaces.delete(wvId);
  syncFramePages();
}

// WebKit/WKWebView has a known IOSurface partial-clipping bug with `bitmaprenderer` and `desynchronized: true`
// when a canvas loses focus or transitions `display: none -> block` across tab switches.
const IS_WEBKIT = typeof navigator !== "undefined" && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent);

function paint(s: Surface, img: ImageBitmap | HTMLImageElement | null, f: FrameEvent) {
  s.frames++;
  s.scale = f.scale > 0 ? f.scale : 1;
  const vw = f.width / s.scale, vh = f.height / s.scale;
  if (s.viewport.width !== vw || s.viewport.height !== vh) s.viewport = { width: vw, height: vh };
  if (f.cursor) s.cursor = cursorName(f.cursor);
  const c = s.canvas;
  let transferred = false;
  try {
    if (c && img) {
      if (!s.ctx) {
        if (IS_WEBKIT) {
          s.ctx = c.getContext("2d", { alpha: false }) ?? c.getContext("2d");
        } else {
          const br = c.getContext("bitmaprenderer");
          s.ctx = (br && "transferFromImageBitmap" in br)
            ? br
            : (c.getContext("2d", { alpha: false, desynchronized: true }) ?? c.getContext("2d", { alpha: false }) ?? c.getContext("2d"));
        }
      }
      if (s.cssCursor !== s.cursor) { s.cssCursor = s.cursor; c.style.cursor = s.cursor; }
      // Each assignment clears the bitmap, even if the value is unchanged.
      // CSS owns the display box while a new frame is in flight.
      if (c.width !== f.width) c.width = f.width;
      if (c.height !== f.height) c.height = f.height;
      if (s.ctx && "transferFromImageBitmap" in s.ctx && typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) {
        s.ctx.transferFromImageBitmap(img);
        transferred = true;
      } else {
        (s.ctx as CanvasRenderingContext2D | null)?.drawImage(img as CanvasImageSource, 0, 0);
      }
    }
  } finally {
    if (!transferred) (img as ImageBitmap | null)?.close?.();
  }
  if (s.listeners.size) s.listeners.forEach((l) => l());
}

/** Only the pane owning the surface may acknowledge its frames. */
export function onFrame(f: FrameEvent, _deps?: Pick<SurfaceDeps, "ack">): boolean {
  const s = surfaces.get(f.id);
  if (!s) return false;
  if ((typeof f.data !== "string" && !(f.data instanceof Uint8Array)) || !Number.isFinite(f.width) || !Number.isFinite(f.height) || f.width <= 0 || f.height <= 0) return false;
  s.latest = f;
  s.pump.push(f);
  return true;
}

export function attachCanvas(wvId: string, canvas: HTMLCanvasElement | null) {
  const s = surfaces.get(wvId);
  if (!s) return;
  if (s.canvas && s.canvas !== canvas) { s.canvas.width = 0; s.canvas.height = 0; }
  s.canvas = canvas;
  s.ctx = null;
  s.cssCursor = undefined;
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
  if (s.canvas && s.cssCursor !== s.cursor) { s.cssCursor = s.cursor; s.canvas.style.cursor = s.cursor; }
}

let stopFrames: (() => void) | null = null;
/** Subscribe to this app's `webview.frame` events (once). */
export function startFrames(): () => void {
  if (stopFrames) return stopFrames;
  const off = mini.on("webview.frame", (e: any) => {
    // A socket that hands over the binary message as it is (ArrayBuffer or a view) rather than a parsed event.
    if (e instanceof ArrayBuffer || ArrayBuffer.isView(e)) { const f = parseWireFrame(e); if (f) onFrame(f); return; }
    if (e && (!e.appId || e.appId === mini.app.id)) onFrame(e as FrameEvent);
  });
  stopFrames = () => { off(); stopFrames = null; };
  return stopFrames;
}

// ---------------------------------------------------------------- input on the canvas

export interface InputBinding { focus(): void; unbind(): void }

const TOUCH_SLOP = 8;
const LONG_PRESS_MS = 500;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DIST = 24;
const MOMENTUM_FRICTION = 0.92;
const MOMENTUM_MIN_SPEED = 0.25;
const MOMENTUM_MIN_STEP = 0.5;
const MOMENTUM_STALE_MS = 64;

interface TouchPoint { identifier?: number; clientX: number; clientY: number }
interface TouchLikeEvent extends Event { touches?: ArrayLike<TouchPoint>; changedTouches?: ArrayLike<TouchPoint> }

let clipboardRequest = 0;

/**
 * Pointer, touch and wheel on the canvas, keys, soft-keyboard `beforeinput`, IME and paste on a hidden textarea next to it.
 * Click or tap puts the keyboard on the textarea; a key the Browser keeps for itself (⌘T, ⌘L …) is not forwarded and keeps
 * bubbling to the Browser's own shortcuts.
 */
export function bindInput(s: Surface, canvas: HTMLElement, ta: HTMLTextAreaElement, interactive = true): InputBinding {
  const viewportOf = () => (s.viewport.width ? s.viewport : { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 });
  let cachedRect: DOMRect | null = null;
  let cachedAt = 0;
  const rectOf = () => {
    const now = performance.now();
    // Reuse rect within a frame (~16ms) during high-frequency mousemove/wheel/momentum bursts; avoids sync reflow thrashing.
    if (cachedRect && now - cachedAt < 16) return cachedRect;
    cachedRect = canvas.getBoundingClientRect();
    cachedAt = now;
    return cachedRect;
  };
  const pointAt = (clientX: number, clientY: number) => toPage(clientX, clientY, rectOf(), viewportOf());
  const point = (e: MouseEvent) => pointAt(e.clientX, e.clientY);
  const scaleDelta = (dx: number, dy: number) => {
    const r = rectOf();
    const vp = viewportOf();
    return { deltaX: dx * (r.width ? vp.width / r.width : 1), deltaY: dy * (r.height ? vp.height / r.height : 1) };
  };
  const send = (ev: InputEvent, now = false) => { if (!interactive || surfaces.get(s.wvId) !== s) return; s.queue.push(ev, now); };
  let composing = false;
  let handledBeforeInput: { inputType: string; data: string | null } | null = null;
  let justComposed = false;

  const focus = () => { if (!interactive) return; try { ta.focus({ preventScroll: true }); } catch { ta.focus(); } };
  const moveTaAt = (clientX: number, clientY: number) => {
    // The IME's candidate window opens where the textarea is: put it where the person clicked or tapped.
    const r = rectOf();
    ta.style.left = `${Math.max(0, Math.min(r.width - 2, clientX - r.left))}px`;
    ta.style.top = `${Math.max(0, Math.min(r.height - 2, clientY - r.top))}px`;
  };

  let touching = false;
  let ignoreMouseUntil = 0;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let momentumTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTap: { at: number; x: number; y: number; count: number } | null = null;
  let touch: {
    id: number; startX: number; startY: number; lastX: number; lastY: number; lastTime: number;
    vx: number; vy: number; panning: boolean; longPressed: boolean; multi: boolean;
  } | null = null;

  const clearLongPress = () => { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; } };
  const stopMomentum = () => { if (momentumTimer) { clearTimeout(momentumTimer); momentumTimer = null; } };
  const suppressedMouse = () => touching || Date.now() < ignoreMouseUntil;

  const pressed = new Map<number, MouseEvent>();
  let lastMouse: MouseEvent | null = null;
  const down = (e: MouseEvent) => {
    if (!interactive || suppressedMouse()) return;
    stopMomentum();
    e.preventDefault(); pressed.set(e.button, e); lastMouse = e; moveTaAt(e.clientX, e.clientY); focus(); send(mouseEvent("down", e, point(e)), true);
  };
  const up = (e: MouseEvent) => { if (suppressedMouse() || !pressed.delete(e.button)) return; send(mouseEvent("up", e, point(e)), true); };
  const move = (e: MouseEvent) => { if (suppressedMouse()) return; lastMouse = e; send(mouseEvent("move", e, point(e)), e.buttons !== 0); };
  const outsideMove = (e: MouseEvent) => { if (!suppressedMouse() && pressed.size && e.target !== canvas) move(e); };
  const release = () => {
    for (const [button, e] of pressed) send(mouseEvent("up", { button, buttons: 0, detail: 1, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, point(lastMouse ?? e)), true);
    pressed.clear();
  };
  // WebKit says that the capture ended just before it sends the ordinary release, which has the keys held and the number of clicks:
  // let that one go first, or a Ctrl+click opens its page in front and a double click is two single ones.
  const lostCapture = () => { setTimeout(release, 0); };
  const capture = (e: PointerEvent) => { if (interactive && e.pointerType !== "touch") { try { canvas.setPointerCapture(e.pointerId); } catch { /* window mouseup is the fallback */ } } };
  const wheel = (e: WheelEvent) => { stopMomentum(); e.preventDefault(); send(wheelEvent(e, point(e)), true); };
  const menu = (e: Event) => e.preventDefault();

  const touchStart = (e: TouchLikeEvent) => {
    if (!interactive) return;
    const wasCoasting = momentumTimer !== null;
    stopMomentum();
    clearLongPress();
    touching = true;
    if (e.cancelable) e.preventDefault();
    const list = e.touches ? Array.from(e.touches) : [];
    if (list.length !== 1) {
      if (touch) { touch.multi = true; touch.longPressed = false; }
      return;
    }
    const t = list[0];
    touch = {
      id: t.identifier ?? 0, startX: t.clientX, startY: t.clientY, lastX: t.clientX, lastY: t.clientY,
      lastTime: performance.now(), vx: 0, vy: 0, panning: wasCoasting, longPressed: false, multi: false,
    };
    if (!wasCoasting) {
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        if (!touch || touch.panning || touch.multi || !interactive) return;
        touch.longPressed = true;
        canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: touch.lastX, clientY: touch.lastY, button: 2 }));
      }, LONG_PRESS_MS);
    }
  };
  const touchMove = (e: TouchLikeEvent) => {
    if (!interactive || !touch) return;
    if (e.cancelable) e.preventDefault();
    const list = e.touches ? Array.from(e.touches) : [];
    if (list.length !== 1) { clearLongPress(); touch.multi = true; return; }
    const t = list.find((x) => (x.identifier ?? 0) === touch!.id) ?? list[0];
    if (!touch.panning) {
      if (Math.hypot(t.clientX - touch.startX, t.clientY - touch.startY) < TOUCH_SLOP) return;
      touch.panning = true;
      clearLongPress();
    }
    if (touch.longPressed || touch.multi) return;
    const rawDx = touch.lastX - t.clientX;
    const rawDy = touch.lastY - t.clientY;
    const now = performance.now();
    const dt = Math.max(1, now - touch.lastTime);
    const ivx = rawDx / dt, ivy = rawDy / dt;
    touch.vx = touch.vx ? 0.7 * ivx + 0.3 * touch.vx : ivx;
    touch.vy = touch.vy ? 0.7 * ivy + 0.3 * touch.vy : ivy;
    touch.lastX = t.clientX; touch.lastY = t.clientY; touch.lastTime = now;
    if (rawDx !== 0 || rawDy !== 0) {
      const p = pointAt(touch.startX, touch.startY);
      const { deltaX, deltaY } = scaleDelta(rawDx, rawDy);
      send({ type: "wheel", x: Math.round(p.x), y: Math.round(p.y), deltaX, deltaY, modifiers: 0 });
    }
  };
  const touchEnd = (e: TouchLikeEvent) => {
    clearLongPress();
    const remaining = e.touches ? e.touches.length : 0;
    if (!touch) { touching = remaining > 0; ignoreMouseUntil = Date.now() + 400; return; }
    if (e.cancelable) e.preventDefault();
    const cur = touch;
    if (remaining === 0) { touch = null; touching = false; ignoreMouseUntil = Date.now() + 400; }
    else { cur.multi = true; return; }
    if (!interactive || cur.multi || cur.longPressed) return;
    const changed = e.changedTouches ? Array.from(e.changedTouches) : [];
    const end = changed.find((x) => (x.identifier ?? 0) === cur.id) ?? changed[0];
    const endX = end ? end.clientX : cur.lastX;
    const endY = end ? end.clientY : cur.lastY;
    if (!cur.panning) {
      const nowMs = Date.now();
      const count = lastTap && nowMs - lastTap.at <= DOUBLE_TAP_MS && Math.hypot(endX - lastTap.x, endY - lastTap.y) <= DOUBLE_TAP_DIST ? Math.min(3, lastTap.count + 1) : 1;
      lastTap = { at: nowMs, x: endX, y: endY, count };
      moveTaAt(endX, endY);
      focus();
      const p = pointAt(endX, endY);
      const base = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, detail: count };
      send(mouseEvent("move", { ...base, button: 0, buttons: 0 }, p));
      send(mouseEvent("down", { ...base, button: 0, buttons: 1 }, p));
      send(mouseEvent("up", { ...base, button: 0, buttons: 0 }, p), true);
      return;
    }
    const age = performance.now() - cur.lastTime;
    if (age <= MOMENTUM_STALE_MS && Math.hypot(cur.vx, cur.vy) >= MOMENTUM_MIN_SPEED) {
      const anchor = pointAt(cur.startX, cur.startY);
      let stepX = cur.vx * 16;
      let stepY = cur.vy * 16;
      const coast = () => {
        momentumTimer = null;
        if (!interactive || surfaces.get(s.wvId) !== s) return;
        stepX *= MOMENTUM_FRICTION;
        stepY *= MOMENTUM_FRICTION;
        if (Math.hypot(stepX, stepY) < MOMENTUM_MIN_STEP) return;
        const { deltaX, deltaY } = scaleDelta(stepX, stepY);
        send({ type: "wheel", x: Math.round(anchor.x), y: Math.round(anchor.y), deltaX, deltaY, modifiers: 0 }, true);
        momentumTimer = setTimeout(coast, 16);
      };
      momentumTimer = setTimeout(coast, 16);
    }
  };
  const touchCancel = () => { clearLongPress(); stopMomentum(); touch = null; touching = false; ignoreMouseUntil = Date.now() + 400; };

  const clipboard = async (action: "copy" | "cut") => {
    if (!interactive) return;
    const request = ++clipboardRequest;
    // A newer explicit copy or cut supersedes a delayed copy. A cut may already have removed text, so keep its result.
    const current = () => action === "cut" || request === clipboardRequest;
    try {
      const result = await wv.edit(s.wvId, action);
      if (typeof result.text === "string" && current()) await copyText(result.text, current);
    } catch { /* engine does not expose editing */ }
  };
  const copy = (e: ClipboardEvent) => { e.preventDefault(); void clipboard("copy"); };
  const cut = (e: ClipboardEvent) => { e.preventDefault(); void clipboard("cut"); };
  const wantsPaste = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && (e.code === "KeyV" || e.key.toLowerCase() === "v");
  const editing = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && ["KeyC", "KeyX"].includes(e.code || `Key${e.key.toUpperCase()}`);
  const compositionKey = (e: KeyboardEvent) => composing || e.isComposing || e.keyCode === 229 || e.key === "Unidentified";
  const skip = (e: KeyboardEvent) => isAppShortcut(e) || wantsPaste(e);
  const altGraphKeys = new Set<string>();
  const keydown = (e: KeyboardEvent) => {
    if (compositionKey(e)) return;
    const physical = e.code || e.key;
    if (!e.metaKey && e.getModifierState("AltGraph") && [...e.key].length === 1) {
      // AltGr can arrive as Ctrl+Alt; send the resulting character, not a Browser shortcut or a clipboard command.
      altGraphKeys.add(physical);
      e.preventDefault(); e.stopPropagation();
      send({ type: "text", text: e.key }, true);
      return;
    }
    altGraphKeys.delete(physical);
    if (skip(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (editing(e)) { void clipboard(e.code === "KeyX" || e.key.toLowerCase() === "x" ? "cut" : "copy"); return; }
    send(keyEvent("down", e), true);
    // The Menu key and Shift+F10: the page has the key, and Mini's page menu opens as it does for a right-click (ui/Offscreen.tsx).
    if (interactive && !e.repeat && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey))) ta.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  };
  const keyup = (e: KeyboardEvent) => {
    if (altGraphKeys.delete(e.code || e.key)) { e.preventDefault(); e.stopPropagation(); return; }
    if (compositionKey(e) || skip(e) || editing(e)) return;
    e.preventDefault(); e.stopPropagation();
    send(keyEvent("up", e));
  };
  const paste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain");
    if (text) send({ type: "text", text }, true);
  };
  const cstart = () => { composing = true; justComposed = false; handledBeforeInput = null; };
  const cupdate = (e: Event) => send({ type: "ime", text: String((e as CompositionEvent).data ?? ""), selectionStart: ta.selectionStart ?? 0, selectionEnd: ta.selectionEnd ?? 0 }, true);
  const cend = (e: Event) => {
    composing = false;
    justComposed = true;
    queueMicrotask(() => { justComposed = false; });
    const text = String((e as CompositionEvent).data ?? "");
    send(text ? { type: "ime", text, commit: true } : { type: "ime", text: "" }, true);
    ta.value = "";
  };
  const sendSoftKey = (key: string, code: string, keyCode: number, altKey = false) => {
    const init = { key, code, keyCode, altKey, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false };
    send(keyEvent("down", init));
    send(keyEvent("up", init), true);
  };
  const applySoftInput = (inputType: string | undefined, data: string | null | undefined): boolean => {
    if (!inputType) return false;
    if (inputType === "insertText" || inputType === "insertReplacementText") {
      if (!data) return false;
      if (data === "\n" || data === "\r") sendSoftKey("Enter", "Enter", 13);
      else send({ type: "text", text: data }, true);
      return true;
    }
    if (inputType === "insertLineBreak" || inputType === "insertParagraph") { sendSoftKey("Enter", "Enter", 13); return true; }
    if (inputType === "deleteContentBackward") { sendSoftKey("Backspace", "Backspace", 8); return true; }
    if (inputType === "deleteWordBackward") { sendSoftKey("Backspace", "Backspace", 8, true); return true; }
    if (inputType === "deleteContentForward") { sendSoftKey("Delete", "Delete", 46); return true; }
    return false;
  };
  // Mobile virtual keyboards often emit keyCode 229 + beforeinput/input without composition*; forward non-IME edits once and clear ta.
  const beforeinput = (e: Event) => {
    const ie = e as globalThis.InputEvent;
    if (!interactive || composing || justComposed || ie.isComposing) return;
    const inputType = ie.inputType;
    const data = ie.data ?? null;
    if (applySoftInput(inputType, data)) {
      if (e.cancelable) e.preventDefault();
      const token = { inputType, data };
      handledBeforeInput = token;
      queueMicrotask(() => { if (handledBeforeInput === token) handledBeforeInput = null; });
      ta.value = "";
    }
  };
  const input = (e: Event) => {
    const ie = e as globalThis.InputEvent;
    if (composing || ie.isComposing) return;
    const inputType = ie.inputType;
    const data = ie.data ?? null;
    const wasHandled = handledBeforeInput !== null && handledBeforeInput.inputType === inputType && handledBeforeInput.data === data;
    const wasComposed = justComposed;
    handledBeforeInput = null;
    justComposed = false;
    if (interactive && !wasHandled && !wasComposed) applySoftInput(inputType, data);
    ta.value = "";
  };

  const onResume = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    if (s.canvas !== canvas || !s.latest) return;
    const latest = s.latest;
    void s.decode(latest).then((img) => {
      if (s.canvas === canvas && s.latest === latest) paint(s, img, latest);
      else (img as ImageBitmap).close?.();
    }).catch(() => {});
  };

  canvas.addEventListener("mousedown", down as EventListener);
  canvas.addEventListener("mouseup", up);
  window.addEventListener("mouseup", up);
  window.addEventListener("mousemove", outsideMove);
  window.addEventListener("blur", release);
  window.addEventListener("focus", onResume);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onResume);
  canvas.addEventListener("pointerdown", capture as EventListener);
  canvas.addEventListener("lostpointercapture", lostCapture);
  canvas.addEventListener("touchstart", touchStart as EventListener, { passive: false });
  canvas.addEventListener("touchmove", touchMove as EventListener, { passive: false });
  canvas.addEventListener("touchend", touchEnd as EventListener, { passive: false });
  canvas.addEventListener("touchcancel", touchCancel);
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
  ta.addEventListener("beforeinput", beforeinput);
  ta.addEventListener("input", input);
  return {
    focus,
    unbind() {
      clearLongPress();
      stopMomentum();
      canvas.removeEventListener("mousedown", down as EventListener);
      s.queue.clear(true);
      release();
      canvas.removeEventListener("mouseup", up);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("mousemove", outsideMove);
      window.removeEventListener("blur", release);
      window.removeEventListener("focus", onResume);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onResume);
      canvas.removeEventListener("pointerdown", capture as EventListener);
      canvas.removeEventListener("lostpointercapture", lostCapture);
      canvas.removeEventListener("touchstart", touchStart as EventListener);
      canvas.removeEventListener("touchmove", touchMove as EventListener);
      canvas.removeEventListener("touchend", touchEnd as EventListener);
      canvas.removeEventListener("touchcancel", touchCancel);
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
      ta.removeEventListener("beforeinput", beforeinput);
      ta.removeEventListener("input", input);
    },
  };
}

/** Restore keyboard focus after switching tabs, Find, or a page dialog. */
export function focusSurface(wvId: string | undefined, opts: { passive?: boolean } = {}) {
  if (!wvId) return;
  const active = document.activeElement;
  // Attaching a page is not a request to leave an active Browser control, even when it is not an editor.
  if (opts.passive && active && active !== document.body && !active.matches(".eng-ime")) return;
  if (active?.matches("input, textarea:not(.eng-ime), [contenteditable=true]")) return;
  const surface = [...document.querySelectorAll<HTMLElement>(".eng-surface")].find((el) => el.dataset.wv === wvId);
  if (surface) surface.querySelector<HTMLTextAreaElement>(".eng-ime:not(:disabled)")?.focus({ preventScroll: true });
  // A page the system draws is not in this document: the shell has the desktop hand it the keyboard.
  else postShell({ type: "toolbar.page", op: opts.passive ? "shown" : "focus" });
}
