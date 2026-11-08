// The `surfaces` block, per-surface needs and `system.read` (docs/design/app-kinds.md § 6.2; AK7, AK7b). Pure functions, no imports.
//
// Mirror of crates/mini-contract/src/surfaces.rs: same rules, same messages. Both are tested against the one shared fixture,
// sdk/js/contract/surfaces.cases.json. Change the Rust side, this file and the fixture together.

export type SurfaceType = "status" | "settings-page" | "widget" | "view" | "activity";
export const SURFACE_TYPES: readonly SurfaceType[] = ["status", "settings-page", "widget", "view", "activity"];
export type StatusPlacement = "sidebar-footer" | "topbar";
export const STATUS_PLACEMENTS: readonly StatusPlacement[] = ["sidebar-footer", "topbar"];
export type SurfacePrivacy = "public" | "private" | "secret";
export const SURFACE_PRIVACY: readonly SurfacePrivacy[] = ["public", "private", "secret"];
/** Core Settings sections an app's settings page may take the place of. */
export const SETTINGS_SECTIONS: readonly string[] = ["diagnostics"];
/** The view slot of a page under Settings. Not a top-level slot: a package with only such views is not an app. */
export const SETTINGS_PAGE_SLOT = "settings-page";
export const SURFACES_MAX = 8;
export const NEEDS_MAX = 16;
/** One line of a status surface. */
export const STATUS_TEXT_MAX = 24;
export const STATUS_MIN_REFRESH_SEC = 2;
export const STATUS_MAX_REFRESH_SEC = 3600;
export const STATUS_DEFAULT_REFRESH_SEC = 5;
/** `system.read` fields (CONTRACT § 3.14). */
export const SYSTEM_READ_FIELDS = ["cpu", "mem", "disk", "net", "procs"] as const;
export type SystemReadField = (typeof SYSTEM_READ_FIELDS)[number];

/** One entry of `surfaces`. */
export interface SurfaceDef {
  /** Unique within the app: lowercase letters, digits and `-`. */
  id: string;
  /** `status`, `settings-page`, `widget`, `view` or `activity`; Mini draws `status` and `settings-page` today. */
  type: SurfaceType;
  /** Shown in the person's picker. */
  title: string;
  /** One line in the picker. */
  description?: string;
  /** settings-page: the view drawn as the page (it must list the `settings-page` slot). status: the view a click opens. view: the view. */
  view?: string;
  /** status: one of the app's own actions (side effect `none`, worker) that answers with `StatusData`. */
  action?: string;
  /** widget: the id of one of the app's widgets. */
  widget?: string;
  /** status: where it may be drawn; the first is the default (absent: `sidebar-footer`). */
  placement?: StatusPlacement[];
  /** Suggested at install; the person can change it at once (absent: off). */
  defaultOn?: boolean;
  /** status: seconds between looks while visible (2 to 3600, default 5). */
  refreshSec?: number;
  /** `public` (default), `private` or `secret`: how a later presentation level treats it. Recorded now. */
  privacy?: SurfacePrivacy;
  /** What the surface may use, each one also declared by the app: `id`, `system.read:cpu,mem` or `host.metrics:manage`. */
  needs?: string[];
  /** settings-page: take the place of a core Settings section. */
  section?: string;
  /** widget: the sizes it supports (lane P2b). */
  sizes?: string[];
  /** widget: when it is relevant (lane P2b). */
  relevance?: Record<string, unknown>;
}

/** What a status action returns (CONTRACT § 3.14). Text is one line of at most 24 characters. */
export interface StatusData {
  text: string;
  icon?: string;
  tooltip?: string;
  /** 0 to 1. */
  progress?: number;
  tint?: "accent" | "ok" | "warn" | "danger";
  /** Items of a small menu; each opens one of the app's views. */
  menu?: { id: string; label: string; view: string }[];
}

/** A surface as `GET /api/v1/surfaces` reports it, with the person's choice applied. */
export interface SurfaceInfo {
  id: string;
  type: SurfaceType;
  title: string;
  description?: string;
  view?: string;
  section?: string;
  privacy: SurfacePrivacy;
  refreshSec: number;
  /** Placements this surface can be drawn at, and the one in force. */
  placements: StatusPlacement[];
  placement: StatusPlacement | null;
  /** The person's switch (or `defaultOn` before they chose). */
  on: boolean;
  defaultOn: boolean;
  /** `true` when the shell draws this type in this version (the picker lists only these). */
  placed: boolean;
  needs: string[];
}
export interface AppSurfaces { appId: string; name: string; surfaces: SurfaceInfo[] }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string");

export interface Need { capability: string; qualifier: string[] }

/** `system.read:cpu,mem` → `{ capability: "system.read", qualifier: ["cpu", "mem"] }`; a string error when it cannot be read. */
export function parseNeed(s: string, capabilities: readonly string[]): Need | string {
  const i = s.indexOf(":");
  const cap = i < 0 ? s : s.slice(0, i);
  const q = i < 0 ? null : s.slice(i + 1);
  if (!capabilities.includes(cap)) return `${JSON.stringify(s)} does not name a capability`;
  const qualifier = q === null ? [] : q.split(",").map((x) => x.trim());
  if (q !== null && (qualifier.length === 0 || qualifier.some((x) => x === ""))) return `${JSON.stringify(s)} has an empty list after the colon`;
  if (qualifier.length > 0 && cap !== "system.read" && cap !== "host.metrics") {
    return `${cap} cannot be narrowed with :${qualifier.join(",")} yet (only system.read fields and host.metrics manage): list ${cap} whole`;
  }
  return { capability: cap, qualifier };
}

/** Every capability id Mini knows (the list in `mini-contract`), passed in so this file has no imports. */
export type CapabilityIds = readonly string[];

/** The first install error about `system.read` or `surfaces`, or `null`. Same checks and words as `Manifest::validate_surfaces`. */
export function validateSurfaces(m: Json, capabilities: CapabilityIds): string | null {
  const caps = arr(m.capabilities).filter(isObj);
  const declares = (id: string) => caps.find((c) => c.id === id);
  const sr = declares("system.read");
  if (sr) {
    const listed = Array.isArray(sr.fields) ? sr.fields : null;
    if (!listed || listed.length === 0 || listed.some((x) => typeof x !== "string")) return "system.read needs fields: a list from cpu, mem, disk, net, procs";
    const bad = (listed as string[]).find((x) => !(SYSTEM_READ_FIELDS as readonly string[]).includes(x));
    if (bad) return `system.read has no field ${bad} (cpu, mem, disk, net, procs)`;
  }
  const surfaces = arr(m.surfaces).filter(isObj);
  if (surfaces.length > SURFACES_MAX) return `A package may declare at most ${SURFACES_MAX} surfaces.`;
  const views = arr(m.views).filter(isObj);
  const actions = arr(m.actions).filter(isObj);
  const widgets = arr(m.widgets).filter(isObj);
  const seen = new Set<string>();
  for (const s of surfaces) {
    const id = String(s.id ?? "");
    const type = String(s.type ?? "");
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return `surface id ${JSON.stringify(id)} must be 1-40 characters of a-z, 0-9 and -`;
    if (seen.has(id)) return `duplicate surface ${id}`;
    seen.add(id);
    if (!(SURFACE_TYPES as readonly string[]).includes(type)) return `surface ${id}: unknown type ${type} (status, settings-page, widget, view, activity)`;
    const title = typeof s.title === "string" ? s.title : "";
    if (title.trim() === "" || [...title].length > 40) return `surface ${id} needs a title of at most 40 characters`;
    if (s.privacy !== undefined && !(SURFACE_PRIVACY as readonly unknown[]).includes(s.privacy)) return `surface ${id}: privacy must be public, private or secret`;
    const placement = strs(s.placement);
    if (placement.length > 0) {
      if (type !== "status") return `surface ${id}: placement only applies to a status surface`;
      const bad = placement.find((p) => !(STATUS_PLACEMENTS as readonly string[]).includes(p));
      if (bad) return `surface ${id}: unknown placement ${bad} (sidebar-footer, topbar)`;
    }
    if (s.section !== undefined && (type !== "settings-page" || !SETTINGS_SECTIONS.includes(String(s.section)))) {
      return `surface ${id}: section applies to a settings-page and must be one of: ${SETTINGS_SECTIONS.join(", ")}`;
    }
    if (s.refreshSec !== undefined) {
      const r = s.refreshSec;
      if (type !== "status" || typeof r !== "number" || !Number.isInteger(r) || r < STATUS_MIN_REFRESH_SEC || r > STATUS_MAX_REFRESH_SEC) {
        return `surface ${id}: refreshSec belongs to a status surface and must be between ${STATUS_MIN_REFRESH_SEC} and ${STATUS_MAX_REFRESH_SEC}`;
      }
    }
    if (typeof s.view === "string" && !views.some((v) => v.id === s.view)) return `surface ${id} names the unknown view ${s.view}`;
    if (type === "status") {
      if (typeof s.action !== "string") return `surface ${id}: a status surface needs an action (one of this app's own actions)`;
      const def = actions.find((a) => a.id === s.action);
      if (!def) return `surface ${id} names ${s.action}, which is not one of this app's actions`;
      if (def.sideEffect !== "none" || def.handler !== "worker") return `surface ${id}: action ${s.action} must have side effect none and run in the worker`;
    } else if (type === "settings-page" || type === "view") {
      if (typeof s.view !== "string") return `surface ${id} needs a view`;
      if (type === "settings-page" && !views.some((v) => v.id === s.view && strs(v.slots).includes(SETTINGS_PAGE_SLOT))) {
        return `surface ${id}: view ${s.view} must list the settings-page slot`;
      }
    } else if (type === "widget") {
      if (typeof s.widget !== "string") return `surface ${id} needs a widget`;
      if (!widgets.some((w) => w.id === s.widget)) return `surface ${id} names the unknown widget ${s.widget}`;
    }
    const needs = strs(s.needs);
    if (needs.length > NEEDS_MAX) return `surface ${id}: at most ${NEEDS_MAX} needs`;
    for (const n of needs) {
      const need = parseNeed(n, capabilities);
      if (typeof need === "string") return `surface ${id}: need ${need}`;
      const cap = declares(need.capability);
      if (!cap) return `surface ${id} needs ${need.capability}, but the app does not declare it`;
      if (need.capability === "system.read") {
        const have = strs(cap.fields);
        const unknown = need.qualifier.find((f) => !(SYSTEM_READ_FIELDS as readonly string[]).includes(f));
        if (unknown) return `surface ${id}: system.read has no field ${unknown} (cpu, mem, disk, net, procs)`;
        const extra = need.qualifier.find((f) => !have.includes(f));
        if (extra) return `surface ${id} needs system.read field ${extra}, but the app does not declare it`;
      } else if (need.capability === "host.metrics") {
        if (need.qualifier.some((q) => q !== "manage")) return `surface ${id}: host.metrics can only be narrowed with :manage`;
        if (need.qualifier.length > 0 && cap.manage !== true) return `surface ${id} needs host.metrics manage, but the app does not declare it`;
      }
    }
  }
  return null;
}

export type SurfaceDenied = "surface_not_declared" | "surface_field_not_declared" | "surface_manage_not_declared";

/** May a call made with the token of `surface` use `capability`/`op` with `args`? Narrows only; the app's declaration and grant are checked by the host. */
export function surfaceAllows(surface: SurfaceDef, capability: string, op: string, args: unknown, capabilities: CapabilityIds): "ok" | SurfaceDenied {
  const needs: Need[] = [];
  for (const n of surface.needs ?? []) {
    const p = parseNeed(n, capabilities);
    if (typeof p !== "string" && p.capability === capability) needs.push(p);
  }
  if (needs.length === 0) return "surface_not_declared";
  if (capability === "system.read") {
    if (needs.some((n) => n.qualifier.length === 0)) return "ok";
    const asked = isObj(args) ? strs(args.fields) : [];
    for (const f of asked) if (!needs.some((n) => n.qualifier.includes(f))) return "surface_field_not_declared";
    return "ok";
  }
  if (capability === "host.metrics" && (op === "reveal" || op === "clearCache")) {
    return needs.some((n) => n.qualifier.includes("manage")) ? "ok" : "surface_manage_not_declared";
  }
  return "ok";
}

// ---------------------------------------------------------------- system.read (CONTRACT § 3.14)
// The whole computer, read only. Not the same as host.metrics, which is about Mini itself.
export interface SystemReadCpu { percent: number; cores: number }
export interface SystemReadMem { totalBytes: number; usedBytes: number; availableBytes: number; swapTotalBytes: number; swapUsedBytes: number }
export interface SystemReadDisk { mount: string; fileSystem: string; totalBytes: number; availableBytes: number }
export interface SystemReadNet { receivedBytes: number; transmittedBytes: number; totalReceivedBytes: number; totalTransmittedBytes: number }
export interface SystemReadProc { pid: number; name: string; cpu: number; rssBytes: number; cmd?: string }
export interface SystemReadResult {
  t: number;
  /** `true` when the numbers are the last sample (the host samples at most twice a second). */
  cached: boolean;
  cpu?: SystemReadCpu; mem?: SystemReadMem; disk?: SystemReadDisk[]; net?: SystemReadNet; procs?: SystemReadProc[];
}
