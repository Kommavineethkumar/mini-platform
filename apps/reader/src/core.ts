// Types and rules shared by the worker (storage, widgets) and the view (preferences, reading controls).
export type ReadingMode = "auto" | "light" | "dark" | "sepia";
export type ViewMode = "auto" | "page" | "reflow";

export interface Prefs {
  /** `auto` follows Mini's light/dark theme; the others are the reading modes of the viewer (light is the PDF untouched). */
  mode: ReadingMode;
  /** Wide-gamut contrast lift, layered on any mode. */
  hdr: boolean;
  /** `auto` reflows in narrow panes and phones and draws pages when there is room. */
  view: ViewMode;
  /** Reflow text size in CSS pixels. */
  fontPx: number;
  /** Reflow line height multiplier. */
  lineHeight: number;
  /** Zoom factor on top of fit-to-width in page view. */
  zoom: number;
}

export const FONT_MIN = 14, FONT_MAX = 40, FONT_STEP = 2;
export const LINE_STEPS = [1.45, 1.7, 2.0] as const;
export const ZOOM_MIN = 0.5, ZOOM_MAX = 3;
export const DEFAULT_PREFS: Prefs = { mode: "auto", hdr: false, view: "auto", fontPx: 19, lineHeight: 1.7, zoom: 1 };

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

/** Clamp anything stored or sent into a valid `Prefs`; unknown keys are dropped, missing ones take the default. */
export function cleanPrefs(raw: unknown, base: Prefs = DEFAULT_PREFS): Prefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    mode: pick(r.mode, ["auto", "light", "dark", "sepia"] as const, base.mode),
    hdr: typeof r.hdr === "boolean" ? r.hdr : base.hdr,
    view: pick(r.view, ["auto", "page", "reflow"] as const, base.view),
    fontPx: Math.round(num(r.fontPx, FONT_MIN, FONT_MAX, base.fontPx)),
    lineHeight: num(r.lineHeight, 1.2, 2.4, base.lineHeight),
    zoom: Math.round(num(r.zoom, ZOOM_MIN, ZOOM_MAX, base.zoom) * 100) / 100,
  };
}

/** The reading mode actually drawn: `auto` follows Mini. */
export const effectiveMode = (mode: ReadingMode, miniTheme: "light" | "dark"): "light" | "dark" | "sepia" => (mode === "auto" ? miniTheme : mode);
/** `auto` view: reflow below this width (a phone, or a thin Mini pane). */
export const NARROW_PX = 640;
export const effectiveView = (view: ViewMode, width: number): "page" | "reflow" => (view === "auto" ? (width > 0 && width < NARROW_PX ? "reflow" : "page") : view);

/** The next preset above `current`, wrapping to the tightest after the airiest. */
export const nextLineHeight = (current: number): number => LINE_STEPS.find((s) => s > current + 0.02) ?? LINE_STEPS[0];

/** What the library remembers about one document. */
export interface DocRecord {
  path: string;
  title: string;
  page: number;
  pages: number;
  /** 0..1 */
  progress: number;
  updatedAt: number;
}

export const PREFS_KEY = "reader:prefs";
export const DOC_PREFIX = "reader:doc:";
export const RECENT_KEY = "reader:recent";
export const MAX_RECENT = 30;
export const MAX_PDF_BYTES = 10_000_000; // host.fs read limit (CONTRACT § 3.12)
