// Pure model of the top-bar status items (CONTRACT § 5, "Top-bar status items"); state/status.ts wires it to host events.
import type { StatusItem } from "@mini/types";

export const MAX_VISIBLE = 4;
export type ShownStatus = StatusItem & { appId: string; at: number };

const TINTS = ["accent", "agent", "ok", "warn", "danger"];
const ICON = /^[a-z0-9-]{1,40}$/;

/** Validate an item from the event (the host already checked it; this keeps a bad event from breaking the band). */
export function readItem(v: unknown): StatusItem | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const icon = typeof o.icon === "string" && (ICON.test(o.icon) || /^data:image\/(svg\+xml|png|webp)[;,]/.test(o.icon)) ? o.icon : null;
  if (!icon) return null;
  const s = (x: unknown, n: number) => (typeof x === "string" && x ? x.slice(0, n) : undefined);
  const progress = typeof o.progress === "number" && o.progress >= 0 && o.progress <= 1 ? o.progress : undefined;
  const menu = Array.isArray(o.menu) ? o.menu.flatMap((m) => (m && typeof m === "object" && typeof (m as any).id === "string" && typeof (m as any).label === "string" ? [{ id: (m as any).id as string, label: (m as any).label as string }] : [])).slice(0, 12) : undefined;
  return { icon, text: s(o.text, 40), tooltip: s(o.tooltip, 200), progress, tint: TINTS.includes(o.tint as string) ? (o.tint as StatusItem["tint"]) : undefined, menu: menu?.length ? menu : undefined };
}

/** Apply one `status` event. Pure. */
export function applyStatus(cur: Record<string, ShownStatus>, ev: { appId?: unknown; item?: unknown; at?: unknown }, now = Date.now()): Record<string, ShownStatus> {
  if (typeof ev.appId !== "string" || !ev.appId) return cur;
  const item = readItem(ev.item);
  const next = { ...cur };
  if (!item) { if (!(ev.appId in next)) return cur; delete next[ev.appId]; return next; }
  // An update keeps its place; a new item goes to the front.
  const at = cur[ev.appId]?.at ?? (typeof (ev.item as any)?.at === "number" ? (ev.item as any).at : typeof ev.at === "number" ? ev.at : now);
  next[ev.appId] = { ...item, appId: ev.appId, at };
  return next;
}

/** Visible items (most recent first) and the overflow. Pure. */
export function splitStatus(items: Record<string, ShownStatus>, enabled: (appId: string) => boolean, max = MAX_VISIBLE): { shown: ShownStatus[]; more: ShownStatus[] } {
  const all = Object.values(items).filter((i) => enabled(i.appId)).sort((a, b) => b.at - a.at || a.appId.localeCompare(b.appId));
  return { shown: all.slice(0, max), more: all.slice(max) };
}
