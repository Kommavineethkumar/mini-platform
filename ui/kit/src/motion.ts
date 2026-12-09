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
 * Mark this document as hidden (<html data-frame="hidden">) or shown, so tokens.css can stop loops nobody can see.
 * A frame the shell keeps alive off screen still reports itself visible, so the shell's word is needed too.
 *
 * The shell's own document uses the same attribute for the frame a theme pack draws it in (data-frame="island"). That
 * value is not this function's to change: hiding the window used to replace it and showing it again removed it, which
 * left the window without its frame. There the hidden state is only remembered, and `frameHidden` still reports it.
 */
export function applyFrameHidden(hidden: boolean, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  if (!doc || !el || typeof el.setAttribute !== "function") return;
  const was = frameHidden(doc);
  const mark = typeof el.getAttribute === "function" ? el.getAttribute("data-frame") : null;
  const named = mark !== null && mark !== undefined && mark !== "hidden";
  if (hidden) hiddenDocs.add(doc); else hiddenDocs.delete(doc);
  if (!named) { if (hidden) el.setAttribute("data-frame", "hidden"); else el.removeAttribute("data-frame"); }
  if (was !== hidden) frameListeners.forEach((f) => { f(hidden); });
}

/** Documents marked hidden whose `data-frame` holds a frame's name and so cannot say it. */
const hiddenDocs = new WeakSet<Document>();

/** True while this document is marked hidden (<html data-frame="hidden">): parked by the shell or in a hidden window. */
export function frameHidden(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  try { return !!doc && (hiddenDocs.has(doc) || doc.documentElement?.getAttribute?.("data-frame") === "hidden"); } catch { return false; }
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
      else if ((d.type === "visibility" || d.type === "init") && typeof d.visible === "boolean") { shellHidden = !d.visible; mark(); }
    });
    if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", mark);
    mark();
  } catch { /* no usable DOM: the preference is applied when the shell calls setMotion */ }
}
init();
