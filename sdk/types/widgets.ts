// Widget placements, previews, sources, detail and the budgets of the lightweight widget runtime
// (docs/design/app-kinds.md §§ 7.0, 7.1, 7.6; AK8, AK19; CONTRACT § 3.7). Pure functions, no imports except types.
//
// Mirror of crates/mini-contract/src/widgets.rs: same constants, same rules, same messages. Change both together.

import type { WidgetData } from "./index";
import { widgetOptionProblems, type WidgetOption } from "./widgetOptions.ts";

export type WidgetPlacement = "topbar" | "sidebar" | "dashboard" | "menubar";
export const WIDGET_PLACEMENTS: readonly WidgetPlacement[] = ["topbar", "sidebar", "dashboard", "menubar"];
/** What a widget with no `placements` supports. */
export const DEFAULT_PLACEMENTS: readonly WidgetPlacement[] = ["dashboard"];
export const PLACEMENT_LABEL: Record<WidgetPlacement, string> = { topbar: "Top bar", sidebar: "Sidebar", dashboard: "Dashboard", menubar: "Menu bar" };

// ---------------------------------------------------------------- widget themes (docs/design/liquid-glass-and-widget-themes.md § 2)

/** `auto` follows the scheme (the browser, or Mini's scheme setting); `light` and `dark` pin one widget and never change another. */
export type WidgetStyleMode = "auto" | "light" | "dark";
export const WIDGET_STYLE_MODES: readonly WidgetStyleMode[] = ["auto", "light", "dark"];
export type WidgetStyleTint = "accent" | "agent" | "ok" | "warn" | "danger";
export const WIDGET_STYLE_TINTS: readonly WidgetStyleTint[] = ["accent", "agent", "ok", "warn", "danger"];

/**
 * The look of one widget instance (a Dashboard tile, a sidebar widget). Absent = `DEFAULT_WIDGET_STYLE`.
 * Stored per instance; the top-bar chip is always `auto`. Whatever reads a stored or imported style passes it through
 * `normalizeWidgetStyle` first.
 */
export interface WidgetStyle {
  /** A registry id (`WIDGET_PRESETS`); an unknown id is read as `glass`. */
  preset: string;
  mode: WidgetStyleMode;
  /** A hue pushed into the glass. */
  tint?: WidgetStyleTint;
  /** The glass + solid split layout at sizes m, l and xl (default true). */
  split?: boolean;
}

/** A preset is data: the `--wg-*` widget tokens for light and for dark (fill, rim, ink, ink-2, accent, solid-pane, radius). */
export interface WidgetPreset { id: string; name: string; tokens: { light: Record<string, string>; dark: Record<string, string> } }

/**
 * The preset registry. Exactly one preset ships now. A later user-made preset is a data entry here, not new code. The ids (and only
 * the ids) are mirrored in Rust (`WIDGET_PRESET_IDS`); the tokens are CSS and live on this side only. `tokens` are filled by the UI.
 */
export const WIDGET_PRESETS: readonly WidgetPreset[] = [
  {
    // Built from the kit's own tokens (ui/kit/src/tokens.css: the materials, --raised, --hair*, --highlight, --ink*). A card pinned to
    // light or dark takes the kit's `mini` or `dark` class, which re-scopes those tokens for that card only, so `var(--mat-thin)` reads
    // the pinned scheme's value. `ui/kit/src/widgets.css` maps these onto `--wg-*`; the materials already turn opaque when transparency
    // is reduced or the engine cannot blur, so the card does too.
    id: "glass", name: "Liquid Glass", tokens: {
      light: {
        "--wg-fill": "var(--mat-thin)", "--wg-fill-solid": "var(--raised)", "--wg-filter": "var(--mat-thin-filter)",
        "--wg-rim": "inset 0 1px 0 var(--highlight), inset 0 0 0 .5px var(--hair2)",
        "--wg-shadow": "0 0 0 .5px rgba(0,0,0,.1), 0 1px 2px rgba(16,20,40,.05), 0 12px 26px -14px rgba(16,20,40,.2), 0 30px 60px -30px rgba(16,20,40,.24)",
        "--wg-specular": "linear-gradient(180deg, rgba(255,255,255,.6) 0%, rgba(255,255,255,0) 38%)",
        "--wg-ink": "var(--ink)", "--wg-ink-2": "var(--ink2)", "--wg-ink-3": "var(--muted)",
        "--wg-accent": "#e4501c", "--wg-on-accent": "#ffffff", "--wg-hair": "var(--hair)",
        "--wg-chip": "var(--ns-glass-pill)", "--wg-pane": "color-mix(in srgb, var(--accent) 5%, rgba(255,255,255,.6))",
        "--wg-pane-rim": "inset 0 1px 0 var(--highlight), inset 0 0 0 .5px var(--hair)",
        "--wg-solid-pane": "var(--raised)", "--wg-solid-ink": "var(--ink)", "--wg-solid-ink-2": "var(--muted)", "--wg-solid-hair": "var(--hair)",
        "--wg-radius": "24px", "--wg-radius-s": "20px", "--wg-radius-pane": "15px",
      },
      dark: {
        "--wg-fill": "var(--mat-thin)", "--wg-fill-solid": "var(--raised)", "--wg-filter": "var(--mat-thin-filter)",
        "--wg-rim": "inset 0 1px 0 rgba(255,255,255,.09), inset 0 0 0 1px var(--hair)",
        "--wg-shadow": "0 0 0 1px rgba(0,0,0,.55), 0 1px 2px rgba(0,0,0,.5), 0 14px 30px -14px rgba(0,0,0,.7), 0 32px 64px -30px rgba(0,0,0,.8)",
        "--wg-specular": "linear-gradient(180deg, rgba(255,255,255,.06) 0%, rgba(255,255,255,0) 40%)",
        "--wg-ink": "var(--ink)", "--wg-ink-2": "var(--ink2)", "--wg-ink-3": "var(--muted)",
        "--wg-accent": "#ff6a33", "--wg-on-accent": "#111216", "--wg-hair": "var(--hair)",
        "--wg-chip": "rgba(255,255,255,.08)", "--wg-pane": "color-mix(in srgb, var(--accent) 7%, rgba(255,255,255,.05))",
        "--wg-pane-rim": "inset 0 1px 0 rgba(255,255,255,.08), inset 0 0 0 1px rgba(255,255,255,.06)",
        "--wg-solid-pane": "#0b0b0d", "--wg-solid-ink": "var(--ink)", "--wg-solid-ink-2": "var(--muted)", "--wg-solid-hair": "var(--hair)",
        "--wg-radius": "24px", "--wg-radius-s": "20px", "--wg-radius-pane": "15px",
      },
    },
  },
];
export const DEFAULT_WIDGET_PRESET = "glass";
export const widgetPresetIds = (): string[] => WIDGET_PRESETS.map((p) => p.id);
/** The preset for an id; an unknown id gives `glass`. */
export const widgetPreset = (id: unknown): WidgetPreset => WIDGET_PRESETS.find((p) => p.id === id) ?? WIDGET_PRESETS[0]!;

/** What a widget with no stored style looks like. */
export const DEFAULT_WIDGET_STYLE: Readonly<WidgetStyle> = Object.freeze({ preset: "glass", mode: "auto", split: true });

/**
 * Read a stored, imported or typed-in style as a valid `WidgetStyle`. Never throws. Anything that is not an object gives the default;
 * an unknown `preset` becomes `glass`, a bad `mode` `auto`, a bad `tint` is dropped, a `split` that is not a boolean is `true`, and any
 * other key is dropped. The result always has `preset`, `mode` and `split`. Mirror of `normalize_widget_style` in Rust; both run
 * `sdk/js/contract/widget-style.cases.json`.
 */
export function normalizeWidgetStyle(x: unknown): WidgetStyle {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ...DEFAULT_WIDGET_STYLE };
  const o = x as Record<string, unknown>;
  const own = (k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const preset = own("preset"), mode = own("mode"), tint = own("tint"), split = own("split");
  const out: WidgetStyle = {
    preset: typeof preset === "string" && WIDGET_PRESETS.some((p) => p.id === preset) ? preset : DEFAULT_WIDGET_PRESET,
    mode: (WIDGET_STYLE_MODES as readonly unknown[]).includes(mode) ? (mode as WidgetStyleMode) : "auto",
    split: typeof split === "boolean" ? split : true,
  };
  if ((WIDGET_STYLE_TINTS as readonly unknown[]).includes(tint)) out.tint = tint as WidgetStyleTint;
  return out;
}

/** The style as a stored value: `undefined` when it is the default (a tile with no style stays small and old documents stay unchanged). */
export function storableWidgetStyle(x: unknown): WidgetStyle | undefined {
  const n = normalizeWidgetStyle(x);
  return n.preset === "glass" && n.mode === "auto" && n.split === true && n.tint === undefined ? undefined : n;
}

/** Merge a patch over a style and normalize: `tint: null` removes the tint; keys the patch leaves out keep their value. */
export function patchWidgetStyle(base: unknown, patch: { preset?: unknown; mode?: unknown; tint?: unknown; split?: unknown }): WidgetStyle {
  const cur = normalizeWidgetStyle(base);
  const next: Record<string, unknown> = { ...cur };
  for (const k of ["preset", "mode", "tint", "split"] as const) {
    if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
    const v = patch[k];
    if (v === undefined || v === null) { if (k === "tint") delete next.tint; else if (k === "split") next.split = true; else delete next[k]; } else next[k] = v;
  }
  return normalizeWidgetStyle(next);
}

/** Largest `preview`, in bytes of JSON. */
export const PREVIEW_MAX_BYTES = 8 * 1024;

/** Budgets of the widget runtime (§ 7.6). The host enforces them; the shell and the docs read the same numbers. */
export const WIDGET_BUDGET = {
  cpuMsPerRefresh: 50,
  renderMs: 20,
  payloadMaxBytes: 50 * 1024,
  heldMaxBytes: 1024 * 1024,
  inFlightMax: 4,
  timeoutMs: 5000,
  appCpuPermille: 20,
  appCpuWindowMs: 60_000,
  appMemBytes: 16 * 1024 * 1024,
  throttledRefreshSec: 300,
  pauseAfterOverruns: 3,
  pushMinIntervalMs: 5000,
  staleAfterPeriods: 2,
  pausedReason: "Paused: used too much",
} as const;

/** Where a widget's data comes from when it is not simply its `action`. Exactly one of `action`, `kv`, `url`. */
export interface WidgetSource { action?: string; app?: string; input?: Record<string, unknown>; kv?: string; url?: string }
export interface WidgetDetail { view: string; params?: unknown }

/** The fields AK8 and AK19 add to a widget declaration (`widgets[]` in the manifest). */
export interface WidgetExt {
  /** Default: `["dashboard"]`. */
  placements?: WidgetPlacement[];
  /** Sample data for the Widget Gallery: static, never fetched. */
  preview?: WidgetData;
  /** A second `none` action returning WidgetData, drawn in a detail sheet. */
  detailAction?: string;
  /** Or a view of the app to open on a click. */
  detail?: WidgetDetail;
  /** Where the data comes from when it is not simply `action`: one of your actions, another app's action, a key of your storage, or a URL on a host you declared. Exactly one of `action` and `source` gives the data. */
  source?: WidgetSource;
  /** Capabilities the widget's runs may use: fewer than the app has, never more. */
  needs?: string[];
  /** What a person may choose about it where they put it ("Choose what it shows…"): at most 4. The answers are the `input` of its runs. */
  options?: WidgetOption[];
}

/** One widget of `CatalogEntry.widgets`: what a person chooses from for an app that is not installed yet. */
export interface CatalogWidget {
  id: string; title: string; description: string;
  sizes: ("s" | "m" | "l" | "xl")[]; defaultSize: "s" | "m" | "l" | "xl"; placements: WidgetPlacement[];
  preview?: WidgetData | null;
}

export type WidgetStatus = "loading" | "ok" | "stale" | "error" | "paused" | "off";
export type WidgetOffReason = "not_installed" | "disabled" | "no_widget";

/** What `POST /api/v1/widgets/read` answers: the state of one widget instance. */
export interface WidgetState {
  key: string; appId: string; widget: string; status: WidgetStatus;
  data: WidgetData | null; updatedAt: number | null;
  refreshSec: number; effectiveRefreshSec: number; throttled: boolean; visible: boolean;
  /** `off`: why; `paused`: the text to show ("Paused: used too much"). */
  reason?: string;
  /** Why the widget was throttled or paused, in words ("used 200 ms of processor time ..."). */
  throttledBecause?: string | null; pausedBecause?: string | null;
  error?: string;
}

/** A row of `GET /api/v1/widgets/usage`. */
export interface WidgetUsageRow extends WidgetState {
  appName: string; title: string; runs: number; errors: number; pushes: number;
  cpuLastMs: number; cpuAvgMs: number; cpuMaxMs: number; heapBytes: number; bytes: number; totalOverruns: number; lastRunAt: number;
}
export interface WidgetUsage {
  widgets: WidgetUsageRow[];
  apps: { appId: string; cpuMsLastMinute: number; cpuPercent: number; limitPercent: number }[];
  limits: { cpuMsPerRefresh: number; payloadBytes: number; inFlight: number; timeoutMs: number; appCpuPercent: number; appMemoryBytes: number; throttledRefreshSec: number; pauseAfterOverruns: number; renderMs: number };
}

export const placementsOf = (w: { placements?: readonly string[] }): WidgetPlacement[] => {
  const p = (w.placements ?? []).filter((x): x is WidgetPlacement => (WIDGET_PLACEMENTS as readonly string[]).includes(x));
  return p.length ? p : [...DEFAULT_PLACEMENTS];
};
export const supportsPlacement = (w: { placements?: readonly string[] }, p: WidgetPlacement): boolean => placementsOf(w).includes(p);

/** "Updated 14 min ago" for the stale state; `now` and `at` in ms. Empty when there is no time. */
export function updatedAgo(at: number | null | undefined, now: number): string {
  if (!at || at <= 0) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "Updated just now";
  const m = Math.round(s / 60);
  if (m < 60) return `Updated ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `Updated ${h} h ago`;
  return `Updated ${Math.round(h / 24)} days ago`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Problems with the AK8/AK19 fields of one `widgets[]` entry (the same rules and words as `validate_widget` in Rust).
 * `m` is the whole manifest. Empty array = fine.
 */
export function widgetProblems(m: any, w: any, at: string): string[] {
  const p: string[] = [];
  if (!isObj(w)) return p;
  const actions = new Map<unknown, any>((Array.isArray(m.actions) ? m.actions : []).map((a: any) => [a?.id, a]));
  const views = new Set<any>((Array.isArray(m.views) ? m.views : []).map((v: any) => v?.id));
  const caps = new Set<any>((Array.isArray(m.capabilities) ? m.capabilities : []).map((c: any) => c?.id));
  if (w.placements !== undefined) {
    if (!Array.isArray(w.placements)) p.push(`${at}.placements must be a list`);
    else {
      const seen = new Set<string>();
      for (const x of w.placements) {
        if (!(WIDGET_PLACEMENTS as readonly unknown[]).includes(x)) p.push(`${at}.placements: unknown placement ${x} (topbar, sidebar, dashboard, menubar)`);
        else if (seen.has(x)) p.push(`${at}.placements: ${x} is listed twice`);
        else seen.add(x);
      }
    }
  }
  if (w.preview !== undefined) {
    if (!isObj(w.preview) || typeof w.preview.kind !== "string") p.push(`${at}.preview must be WidgetData (an object with a kind)`);
    else if (JSON.stringify(w.preview).length > PREVIEW_MAX_BYTES) p.push(`${at}.preview is larger than ${PREVIEW_MAX_BYTES / 1024} KB`);
  }
  if (w.detail !== undefined && w.detailAction !== undefined) p.push(`${at}: give detail or detailAction, not both`);
  if (w.detailAction !== undefined) {
    const a = actions.get(w.detailAction);
    if (!a) p.push(`${at}.detailAction ${w.detailAction} is not one of this app's actions`);
    else if (a.sideEffect !== "none") p.push(`${at}.detailAction ${w.detailAction} must have sideEffect "none"`);
  }
  if (w.detail !== undefined && !(isObj(w.detail) && views.has(w.detail.view))) p.push(`${at}.detail.view ${isObj(w.detail) ? w.detail.view : ""} is not one of this app's views`);
  const s = w.source;
  if (s !== undefined) {
    if (!isObj(s)) p.push(`${at}.source must be an object`);
    else {
      const n = Number(s.action !== undefined) + Number(s.kv !== undefined) + Number(s.url !== undefined);
      if (n !== 1) p.push(`${at}.source needs exactly one of action, kv or url`);
      if (s.app !== undefined && s.action === undefined) p.push(`${at}.source.app only goes with source.action`);
      if (s.action !== undefined && s.app === undefined) {
        const a = actions.get(s.action);
        if (!a) p.push(`${at}.source.action ${s.action} is not one of this app's actions`);
        else if (a.sideEffect !== "none") p.push(`${at}.source.action ${s.action} must have sideEffect "none"`);
      }
      if (s.action !== undefined && s.app !== undefined && !caps.has("actions.invoke")) p.push(`${at}.source: another app's action needs the actions.invoke capability`);
      if (s.kv !== undefined && !caps.has("storage.kv")) p.push(`${at}.source.kv needs the storage.kv capability`);
      if (s.url !== undefined) {
        const host = typeof s.url === "string" && s.url.startsWith("https://") ? s.url.slice(8).split(/[/?#]/)[0].split("@").pop()!.split(":")[0] : "";
        if (!host) p.push(`${at}.source.url must be an https:// address`);
        else {
          const net = (Array.isArray(m.capabilities) ? m.capabilities : []).find((c: any) => c?.id === "net.fetch");
          const hosts: string[] = Array.isArray(net?.hosts) ? net.hosts : [];
          if (!hosts.some((h) => h === host || (h.startsWith("*.") && host.endsWith(h.slice(1))))) p.push(`${at}.source.url names ${host}, which is not one of the hosts declared for net.fetch`);
        }
      }
    }
  }
  if ((w.action === undefined || w.action === "") && s === undefined) p.push(`${at} needs an action or a source`);
  if (w.needs !== undefined) {
    if (!Array.isArray(w.needs)) p.push(`${at}.needs must be a list of capability ids`);
    else for (const n of w.needs) if (!caps.has(n)) p.push(`${at}.needs ${n}: the app does not declare it (a widget can have less than its app, never more)`);
  }
  p.push(...widgetOptionProblems(w.options, m.actions).map((x) => `${at}: ${x}`));
  return p;
}

/** A widget declaration as the Widget Gallery and the sidebar block see it (`GET /api/v1/widgets`, or a catalogue entry's). */
export interface GalleryWidget {
  /** `appId/widgetId` */
  key: string; appId: string; appName: string; id: string; title: string; description: string;
  sizes: ("s" | "m" | "l" | "xl")[]; defaultSize: "s" | "m" | "l" | "xl"; placements: WidgetPlacement[];
  preview: WidgetData | null; installed: boolean; refreshSec?: number; input?: unknown;
  /** From the catalogue: the package to install first. */
  packageId?: string;
}
