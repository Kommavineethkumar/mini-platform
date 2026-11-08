// Pop-ups over native pages (CONTRACT.md § 5, "Pop-ups over native pages").
//
// Native pages (host.webview) are drawn above the shell's HTML. Any shell overlay that can sit over
// them — menus, the palette, dialogs, sheets, the voice stage — calls `occlude(reason)` while it is
// open and the returned function when it closes. The desktop then swaps the native pages for
// snapshots until the last overlay closes. Outside the desktop window this is a no-op.
//
// Wire protocol (desktop IPC, `window.ipc.postMessage`):
//   shell → desktop  {type:"occlude", on:true}      first hold, then every HEARTBEAT_MS while held (a lease)
//   desktop → shell  __MINI_SHELL__.occlusion({seq, pages:[{id,x,y,w,h,png}]})   snapshots, CSS px of the shell
//   shell → desktop  {type:"occlusionPainted", seq}  after the pictures are on screen; the desktop hides the views
//   shell → desktop  {type:"occlude", on:false}     last overlay closed (after RELEASE_DELAY_MS, so menu → dialog does not flicker)
//   desktop → shell  __MINI_SHELL__.occlusion({seq, pages:[], done:true})        views are back; drop the pictures
//   desktop → shell  __MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})          a page moved while hidden
import { computed, effect, signal } from "@preact/signals";
import { setOverlayHold, setOverlayReady } from "@mini/kit";

const holders = signal<ReadonlyMap<symbol, string>>(new Map());

/** True while at least one overlay holds occlusion. */
export const occluded = computed(() => holders.value.size > 0);

/** Reasons currently holding occlusion (for debugging and tests). */
export const occlusionReasons = computed(() => [...holders.value.values()]);

// ---------------------------------------------------------------- "are the pictures up yet?"

export interface ReadinessTimers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }

/**
 * Tracks whether the native pages have been swapped for pictures since the last overlay opened, for callers that must
 * not start (the voice stage unfolding over the pages) until they have. Pure: the shell wires it to `occlude`, the
 * snapshot acknowledgement and the platform.
 */
export function createReadiness(timers: ReadinessTimers, timeoutMs = 700) {
  let held = false;
  let painted = false;
  let waiters: (() => void)[] = [];
  const flush = () => { const w = waiters; waiters = []; w.forEach((f) => f()); };
  return {
    /** The first overlay opened. */
    hold() { if (!held) { held = true; painted = false; } },
    /** The pictures are on screen and the desktop has been told (or there were no pages to swap). */
    paint() { painted = true; flush(); },
    /** The last overlay closed, or the desktop has put the pages back: nobody is waiting for pictures any more. */
    release() { held = false; flush(); },
    /** Resolves when the pictures are up; at once when nothing is held; after `timeoutMs` at the latest (a hidden window never paints). */
    wait(): Promise<void> {
      if (!held || painted) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const t = timers.setTimeout(() => done(), timeoutMs);
        const done = () => { timers.clearTimeout(t); resolve(); };
        waiters.push(done);
      });
    },
  };
}
const readiness = createReadiness({ setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) });

/**
 * Resolves once the native pages have been swapped for pictures after the latest `occlude()`: the moment something may
 * safely cover them (the voice stage starts its animation here instead of guessing two frames). Resolves at once outside
 * the desktop window, when nothing holds occlusion, and after 700 ms at the latest.
 */
export function whenOcclusionReady(): Promise<void> {
  return isDesktop() ? readiness.wait() : Promise.resolve();
}

/** Hold occlusion while an overlay is open; call the returned function once when it closes. */
export function occlude(reason: string): () => void {
  // peek(): overlays call this from inside effects; reading `.value` there would subscribe the
  // effect to the holders it writes, a "Cycle detected" loop.
  const key = Symbol(reason);
  if (holders.peek().size === 0) readiness.hold();
  const next = new Map(holders.peek());
  next.set(key, reason);
  holders.value = next;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const after = new Map(holders.peek());
    after.delete(key);
    holders.value = after;
    if (after.size === 0) readiness.release();
  };
}

// ---------------------------------------------------------------- snapshots painted by the shell

export interface SnapshotPage { id: string; x: number; y: number; w: number; h: number; png: string }
export interface OcclusionMsg { seq: number; pages: SnapshotPage[]; done?: boolean }

/** The pictures standing in for hidden native pages (rendered by `<OcclusionLayer/>`). */
export const snapshots = signal<{ seq: number; pages: SnapshotPage[] } | null>(null);

const MAX_PAGES = 64;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Validate a message from the desktop (it comes from our own process, but stay strict). */
export function parseOcclusionMsg(raw: unknown): OcclusionMsg | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const seq = num(m.seq);
  if (seq === null || !Array.isArray(m.pages) || m.pages.length > MAX_PAGES) return null;
  const pages: SnapshotPage[] = [];
  for (const p of m.pages as unknown[]) {
    if (!p || typeof p !== "object") return null;
    const r = p as Record<string, unknown>;
    const [x, y, w, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
    if (typeof r.id !== "string" || typeof r.png !== "string" || x === null || y === null || w === null || h === null) return null;
    if (!/^[A-Za-z0-9+/=]*$/.test(r.png.slice(0, 64))) return null;
    pages.push({ id: r.id, x, y, w: Math.max(0, w), h: Math.max(0, h), png: r.png });
  }
  return { seq, pages, done: m.done === true };
}

// ---------------------------------------------------------------- the link to the desktop (testable)

export const HEARTBEAT_MS = 1000;
export const RELEASE_DELAY_MS = 90;

export interface LinkDeps {
  post(msg: Record<string, unknown>): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(t: unknown): void;
}

/** Turns "is anything held" into the IPC conversation: on (+ heartbeat), a short-delayed off. */
export function createLink(d: LinkDeps) {
  let on = false;
  let beat: unknown = null;
  let pendingOff: unknown = null;
  return {
    get on() { return on; },
    set(held: boolean) {
      if (held) {
        if (pendingOff !== null) { d.clearTimeout(pendingOff); pendingOff = null; }
        if (on) return;
        on = true;
        d.post({ type: "occlude", on: true });
        beat = d.setInterval(() => d.post({ type: "occlude", on: true }), HEARTBEAT_MS);
        return;
      }
      if (!on || pendingOff !== null) return;
      pendingOff = d.setTimeout(() => {
        pendingOff = null;
        on = false;
        if (beat !== null) { d.clearInterval(beat); beat = null; }
        d.post({ type: "occlude", on: false });
      }, RELEASE_DELAY_MS);
    },
  };
}

// ---------------------------------------------------------------- desktop wiring

type Ipc = { postMessage(s: string): void };
const w = (typeof window !== "undefined" ? window : undefined) as (Window & { __MINI__?: { desktop?: boolean }; ipc?: Ipc; __MINI_SHELL__?: Record<string, unknown> }) | undefined;

/** True inside the Mini desktop window (native pages exist only there). */
export const isDesktop = () => !!w?.__MINI__?.desktop && !!w?.ipc;

/** Post a message to the desktop (no-op elsewhere). */
export function postDesktop(msg: Record<string, unknown>): void {
  if (!isDesktop()) return;
  try { w!.ipc!.postMessage(JSON.stringify(msg)); } catch { /* the window is closing */ }
}

/** After the pictures are decoded and two frames have been painted, tell the desktop it may hide the views. */
async function acknowledge(seq: number, pages: SnapshotPage[]) {
  const imgs = pages.map((p) => document.querySelector<HTMLImageElement>(`img[data-occlusion="${CSS.escape(p.id)}"]`));
  await Promise.all(imgs.map((i) => (i && i.decode ? i.decode().catch(() => {}) : Promise.resolve())));
  await new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));
  if (snapshots.value?.seq === seq) { postDesktop({ type: "occlusionPainted", seq }); readiness.paint(); }
}

/** Called by the desktop with snapshots (or `done`). Exposed as `window.__MINI_SHELL__.occlusion`. */
export function receiveOcclusion(raw: unknown): boolean {
  const m = parseOcclusionMsg(raw);
  if (!m) return false;
  if (m.done) {
    if (!snapshots.value || snapshots.value.seq <= m.seq) snapshots.value = null;
    readiness.release();
    return true;
  }
  snapshots.value = { seq: m.seq, pages: m.pages };
  // Wait for the DOM to have the images (the layer renders on the next microtask/frame).
  requestAnimationFrame(() => { void acknowledge(m.seq, m.pages); });
  return true;
}

/** A page moved while hidden. Exposed as `window.__MINI_SHELL__.occlusionMove`. */
export function moveSnapshot(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  const cur = snapshots.value;
  const [x, y, ww, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
  if (!cur || r.seq !== cur.seq || typeof r.id !== "string" || x === null || y === null || ww === null || h === null) return false;
  snapshots.value = { seq: cur.seq, pages: cur.pages.map((p) => (p.id === r.id ? { ...p, x, y, w: ww, h } : p)) };
  return true;
}

let installed = false;

/** Wire occlusion to the desktop and the kit overlays. Idempotent; call once at startup. */
export function installOcclusion(): void {
  if (installed || !w) return;
  installed = true;
  // Every kit Popover, Dialog and Sheet holds occlusion while open (also when not on the desktop: harmless).
  setOverlayHold(occlude);
  // ...and waits, invisible, until the pictures are up (a menu must never be seen behind a native page). A promise only on the desktop.
  setOverlayReady(() => (isDesktop() ? whenOcclusionReady() : null));
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { occlusion: receiveOcclusion, occlusionMove: moveSnapshot }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran: add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
  if (!isDesktop()) return;
  const link = createLink({
    post: postDesktop,
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    setInterval: (f, ms) => setInterval(f, ms),
    clearInterval: (t) => clearInterval(t as ReturnType<typeof setInterval>),
  });
  effect(() => link.set(occluded.value));
  // The desktop learns the shell's viewport (CSS px) to check that CSS y = 0 is the window's top.
  let raf = 0;
  const viewport = () => { raf = 0; postDesktop({ type: "viewport", w: window.innerWidth, h: window.innerHeight }); };
  window.addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(viewport); });
  viewport();
}
