// Runtimes (docs/design/magnetic-layout-and-runtimes.md § 2.1): one window's set of open views plus a small amount of
// shared state. Every app window is exactly one runtime. Pure: no DOM, no signals, no store.
//
// "Shared runtime" does not mean a shared origin, token or storage: apps in one runtime share the window, the workspace
// context and the `handoff` map, which only the shell reads and writes.

export type RuntimeId = string; // "rt_" + 10 base36 chars
export interface RuntimeSession {
  id: RuntimeId;
  /** "main", "win_3", or "browser:<tabId>" in `mini serve`. */
  windowId: string;
  /** The active workspace when the runtime was created (for display). */
  workspace: string;
  createdAt: number;
  /** Small values the views of one runtime hand each other. Never persisted, never sent to another runtime whole. */
  handoff: Record<string, unknown>;
}

/** What crosses a window boundary when a view moves. Nothing else does. */
export interface ViewTransfer { appId: string; viewId: string; params?: unknown; size?: number; handoff?: { title?: string; subtitle?: string } }
/** Where transferred views land: a column edge, the dock, `side` (the sidebar panel) or `top` (the strip under the top bar); the last two exist in the main window only. */
export type AbsorbEdge = "left" | "right" | "dock" | "side" | "top" | "auto";

/** Per view, like MAX_PARAMS_JSON. The desktop enforces the same limits. */
export const MAX_TRANSFER_JSON = 8000;
/** 3 columns + dock. */
export const MAX_TRANSFER_VIEWS = 4;

const RT = /^rt_[a-z0-9]{10}$/;
export const isRuntimeId = (v: unknown): v is RuntimeId => typeof v === "string" && RT.test(v);
export function newRuntimeId(rand: () => number = Math.random): RuntimeId {
  let s = "";
  while (s.length < 10) s += Math.floor(rand() * 36 ** 5).toString(36);
  return `rt_${s.slice(0, 10)}`;
}

/** A new, empty runtime: nothing is inherited (a torn-off view starts clean). */
export function createRuntime(windowId: string, workspace: string, o: { id?: unknown; now?: number } = {}): RuntimeSession {
  return { id: isRuntimeId(o.id) ? o.id : newRuntimeId(), windowId, workspace, createdAt: o.now ?? Date.now(), handoff: {} };
}

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.slice(0, 200) : undefined);
export const handoffKey = (v: { appId: string; viewId: string }) => `${v.appId}/${v.viewId}`;

/** Build a transfer from a view: everything but the five fields is dropped (ids, slots and frame state stay behind). */
export function toTransfer(item: { appId: string; viewId: string; params?: unknown; size?: number }, live?: { title?: string; subtitle?: string }): ViewTransfer {
  const title = text(live?.title), subtitle = text(live?.subtitle);
  return {
    appId: item.appId, viewId: item.viewId,
    ...(item.params !== undefined && item.params !== null ? { params: item.params } : {}),
    ...(typeof item.size === "number" && Number.isFinite(item.size) && item.size > 0 ? { size: item.size } : {}),
    ...(title || subtitle ? { handoff: { ...(title ? { title } : {}), ...(subtitle ? { subtitle } : {}) } } : {}),
  };
}

/** Does one transfer fit the wire limit? */
export function transferFits(t: ViewTransfer): boolean {
  try { return (JSON.stringify(t) ?? "").length <= MAX_TRANSFER_JSON; } catch { return false; }
}

/** Validate one transfer from another window (rebuilt field by field, so nothing extra gets in). */
export function parseTransfer(raw: unknown): ViewTransfer | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!id(r.appId) || !id(r.viewId)) return null;
  const h = r.handoff && typeof r.handoff === "object" ? (r.handoff as Record<string, unknown>) : undefined;
  const t = toTransfer({ appId: r.appId, viewId: r.viewId, params: r.params, size: typeof r.size === "number" ? r.size : undefined }, h ? { title: text(h.title), subtitle: text(h.subtitle) } : undefined);
  return transferFits(t) ? t : null;
}

/** Validate a list of transfers: 1 to MAX_TRANSFER_VIEWS, each well-formed and within the size limit; else null. */
export function parseTransfers(raw: unknown): ViewTransfer[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TRANSFER_VIEWS) return null;
  const out: ViewTransfer[] = [];
  for (const r of raw) { const t = parseTransfer(r); if (!t) return null; out.push(t); }
  return out;
}

/** Views joined this runtime: their handoff (title, subtitle) lands in the shared map under `app/view`. */
export function absorbHandoff(s: RuntimeSession, views: readonly ViewTransfer[]): RuntimeSession {
  const add = views.filter((v) => v.handoff && (v.handoff.title || v.handoff.subtitle));
  if (!add.length) return s;
  return { ...s, handoff: { ...s.handoff, ...Object.fromEntries(add.map((v) => [handoffKey(v), { ...v.handoff }])) } };
}

/** Views left this runtime: what they had in the shared map goes with them. */
export function releaseHandoff(s: RuntimeSession, views: readonly { appId: string; viewId: string }[]): RuntimeSession {
  const keys = views.map(handoffKey).filter((k) => k in s.handoff);
  if (!keys.length) return s;
  const handoff = { ...s.handoff };
  for (const k of keys) delete handoff[k];
  return { ...s, handoff };
}
