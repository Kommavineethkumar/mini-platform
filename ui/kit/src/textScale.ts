// Text size (NU8): one multiplier, `--text-scale`, scales the kit's type tokens (`--fs-*` in tokens.css). At 1 everything
// renders at its design size; Settings › General › Text size picks 90, 100, 115 or 130 %. The choice is written inline on
// <html> (so it wins over the token's default) and remembered per device in localStorage: a phone and a desktop often
// want different sizes. Until the person picks one, a host may set `--text-scale` itself (the OS text size on phones).
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).

export type TextSize = "small" | "default" | "large" | "larger";

/** The sizes Settings offers, smallest first. */
export const TEXT_SIZES: readonly { readonly id: TextSize; readonly label: string; readonly scale: number }[] = [
  { id: "small", label: "Small", scale: 0.9 },
  { id: "default", label: "Default", scale: 1 },
  { id: "large", label: "Large", scale: 1.15 },
  { id: "larger", label: "Larger", scale: 1.3 },
];

const KEY = "mini.textSize";
const isSize = (v: unknown): v is TextSize => TEXT_SIZES.some((s) => s.id === v);

function store(): Storage | undefined {
  if (typeof window !== "undefined" && window.origin === "null") return undefined;
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}
function stored(): TextSize | null {
  try { const v = JSON.parse(store()?.getItem(KEY) ?? "null"); return isSize(v) ? v : null; } catch { return null; }
}

/**
 * A type size off the token scale that still follows the text size, for inline styles: `fontSize: textPx(12.5)` is
 * "calc(12.5px * var(--text-scale, 1))". Sizes on the scale use the tokens (`"var(--fs-sm)"` for 12 px).
 */
export const textPx = (px: number): string => `calc(${px}px * var(--text-scale, 1))`;

/** The multiplier this page is drawn with now: what the shell, or a host, wrote on the root. 1 when nothing did. */
export function textScaleNow(): number {
  if (typeof document === "undefined") return 1;
  const n = Number.parseFloat(document.documentElement?.style?.getPropertyValue?.("--text-scale") ?? "");
  return n >= 0.5 && n <= 3 ? n : 1;
}

/** The multiplier for a size (1 for anything unknown). */
export function textScaleOf(size: TextSize): number {
  return TEXT_SIZES.find((s) => s.id === size)?.scale ?? 1;
}

/** The stored size ("default" when nothing was picked). */
export function getTextSize(): TextSize {
  return stored() ?? "default";
}

/** Apply a size to this document without storing it: `--text-scale` on <html>, removed again for the default. */
export function applyTextSize(size: TextSize, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  const style = el?.style;
  if (!style || typeof style.setProperty !== "function") return;
  if (size === "default") style.removeProperty("--text-scale");
  else style.setProperty("--text-scale", String(textScaleOf(size)));
  listeners.forEach((f) => f(size));
}

/** Store and apply a size. */
export function setTextSize(size: TextSize): void {
  try { store()?.setItem(KEY, JSON.stringify(size)); } catch { /* private mode */ }
  applyTextSize(size);
}

const listeners = new Set<(size: TextSize) => void>();
/** Called whenever a size is applied. Returns an unsubscribe function. */
export function onTextSize(f: (size: TextSize) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

// Apply the stored size at load (only a stored one: a size the host set stays until the person picks one), and follow
// a choice made in another window of the same profile (the desktop's pop-out windows share its storage).
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  if (window.origin === "null") return;
  try {
    const s = stored();
    if (s) applyTextSize(s);
    window.addEventListener("storage", (e: StorageEvent) => {
      if (e.key !== KEY) return;
      let v: unknown = null;
      try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
      applyTextSize(isSize(v) ? v : "default");
    });
  } catch { /* no usable DOM: the size is applied when the shell calls setTextSize */ }
}
init();
