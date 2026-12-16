// Motion preference: "system" follows prefers-reduced-motion; "full", "reduced" and "off" override it.
// Applied as <html data-motion="full|reduced"> so tokens.css can shorten durations and stop loops. "off" is "reduced"
// with a second mark (<html data-motion="reduced" data-motion-off>): every reduced rule still applies (loops stop,
// movement is gone) and motion.css then makes what is left, the fades, instant.
// Stored in localStorage where there is one (the shell); app frames follow a `motion` message from the shell.

export type MotionPref = "system" | "full" | "reduced" | "off";
/** What is allowed to move now: everything, fades only, or nothing. */
export type MotionLevel = "full" | "reduced" | "off";
const KEY = "mini.motion";
const isPref = (v: unknown): v is MotionPref => v === "system" || v === "full" || v === "reduced" || v === "off";

function store(): Storage | undefined {
  if (typeof window !== "undefined" && window.origin === "null") return undefined;
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

/** The stored preference ("system" when nothing was picked). */
export function getMotion(): MotionPref {
  try { const v = JSON.parse(store()?.getItem(KEY) ?? "null"); return isPref(v) ? v : "system"; } catch { return "system"; }
}

/** Apply a preference to this document without storing it. */
export function applyMotion(p: MotionPref, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  if (!el || typeof el.setAttribute !== "function") return;
  if (p === "system") el.removeAttribute("data-motion"); else el.setAttribute("data-motion", p === "off" ? "reduced" : p);
  if (p === "off") el.setAttribute("data-motion-off", ""); else el.removeAttribute("data-motion-off");
  listeners.forEach((f) => f(p));
}

/** Store and apply a preference. */
export function setMotion(p: MotionPref): void {
  try { store()?.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ }
  applyMotion(p);
}

/** True when motion should be reduced now (the setting, else the system). */
export function reducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  let a: string | null | undefined;
  try { a = document.documentElement?.getAttribute?.("data-motion"); } catch { a = null; }
  if (a === "reduced") return true;
  if (a === "full") return false;
  try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

/** The level in force now: "off" (the setting), "reduced" (the setting, else the system) or "full". */
export function motionLevel(): MotionLevel {
  if (typeof document === "undefined") return "full";
  let off = false;
  try { const a = document.documentElement?.getAttribute?.("data-motion-off"); off = a !== null && a !== undefined; } catch { off = false; }
  return off ? "off" : reducedMotion() ? "reduced" : "full";
}

const listeners = new Set<(p: MotionPref) => void>();
/** Called whenever a preference is applied. Returns an unsubscribe function. */
export function onMotion(f: (p: MotionPref) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

/**
 * Mark this document as hidden (<html data-frame-hidden>) or shown, so tokens.css can stop loops nobody can see.
 * A frame the shell keeps alive off screen still reports itself visible, so the shell's word is needed too.
 * This has its own attribute: `data-frame` on the shell's root names the theme pack's frame (lamp, ruler, ...), and
 * hiding the window must never overwrite or remove it.
 */
export const FRAME_HIDDEN_ATTR = "data-frame-hidden";
export function applyFrameHidden(hidden: boolean, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  if (!doc || !el || typeof el.setAttribute !== "function") return;
  const was = frameHidden(doc);
  if (hidden) el.setAttribute(FRAME_HIDDEN_ATTR, ""); else el.removeAttribute(FRAME_HIDDEN_ATTR);
  if (was !== hidden) frameListeners.forEach((f) => { f(hidden); });
}

/** True while this document is marked hidden (<html data-frame-hidden>): parked by the shell or in a hidden window. */
export function frameHidden(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  try { return doc?.documentElement?.getAttribute?.(FRAME_HIDDEN_ATTR) != null; } catch { return false; }
}

const frameListeners = new Set<(hidden: boolean) => void>();
/** Called when the document is marked hidden or shown again, so a ticking clock can stop while nobody sees it. Returns an unsubscribe function. */
export function onFrameHidden(f: (hidden: boolean) => void): () => void { frameListeners.add(f); return () => frameListeners.delete(f); }

// Apply the stored preference at load, and follow the shell's `{type: "motion", motion, off?}` and
// `{type: "visibility", visible}` messages in app frames.
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  try {
    applyMotion(getMotion());
    // Hidden when the shell says so, or when the whole window is (a background tab, a minimised window).
    let shellHidden = false;
    const mark = () => applyFrameHidden(shellHidden || document.visibilityState === "hidden");
    window.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { type?: string; motion?: unknown; off?: unknown; visible?: unknown } | null;
      if (!d || e.source !== window.parent || window.parent === window) return;
      // "Off" travels as `motion: "reduced"` with `off: true`, so an app built before the level existed still reduces.
      if (d.type === "motion" && isPref(d.motion)) applyMotion(d.off === true ? "off" : d.motion);
      // A frame can start parked: `init` carries the shell's `visible` too (the SDK marks the document from it).
      else if (d.type === "init") {
        if (isPref(d.motion)) applyMotion(d.off === true ? "off" : d.motion);
        if (typeof d.visible === "boolean") { shellHidden = !d.visible; mark(); }
      } else if (d.type === "visibility" && typeof d.visible === "boolean") { shellHidden = !d.visible; mark(); }
    });
    if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", mark);
    mark();
  } catch { /* no usable DOM: the preference is applied when the shell calls setMotion */ }
}
init();
