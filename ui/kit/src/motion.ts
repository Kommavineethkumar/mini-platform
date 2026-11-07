// Motion preference: "system" follows prefers-reduced-motion; "full" and "reduced" override it.
// Applied as <html data-motion="full|reduced"> so tokens.css can shorten durations and stop loops.
// Stored in localStorage where there is one (the shell); app frames follow a `motion` message from the shell.

export type MotionPref = "system" | "full" | "reduced";
const KEY = "mini.motion";
const isPref = (v: unknown): v is MotionPref => v === "system" || v === "full" || v === "reduced";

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
  if (p === "system") el.removeAttribute("data-motion"); else el.setAttribute("data-motion", p);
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

const listeners = new Set<(p: MotionPref) => void>();
/** Called whenever a preference is applied. Returns an unsubscribe function. */
export function onMotion(f: (p: MotionPref) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

// Apply the stored preference at load, and follow the shell's `{type: "motion", motion}` message in app frames.
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  try {
    applyMotion(getMotion());
    window.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { type?: string; motion?: unknown } | null;
      if (d && d.type === "motion" && isPref(d.motion) && e.source === window.parent && window.parent !== window) applyMotion(d.motion);
    });
  } catch { /* no usable DOM: the preference is applied when the shell calls setMotion */ }
}
init();
