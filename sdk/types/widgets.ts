// Widget placements, previews, sources, detail and the budgets of the lightweight widget runtime
// (docs/design/app-kinds.md §§ 7.0, 7.1, 7.6; AK8, AK19; CONTRACT § 3.7). Pure functions, no imports except types.
//
// Mirror of crates/mini-contract/src/widgets.rs: same constants, same rules, same messages. Change both together.

import type { WidgetData } from "./index";

export type WidgetPlacement = "topbar" | "sidebar" | "dashboard";
export const WIDGET_PLACEMENTS: readonly WidgetPlacement[] = ["topbar", "sidebar", "dashboard"];
/** What a widget with no `placements` supports. */
export const DEFAULT_PLACEMENTS: readonly WidgetPlacement[] = ["dashboard"];
export const PLACEMENT_LABEL: Record<WidgetPlacement, string> = { topbar: "Top bar", sidebar: "Sidebar", dashboard: "Dashboard" };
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
        if (!(WIDGET_PLACEMENTS as readonly unknown[]).includes(x)) p.push(`${at}.placements: unknown placement ${x} (topbar, sidebar, dashboard)`);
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
