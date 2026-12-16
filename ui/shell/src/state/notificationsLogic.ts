// Native notifications (lane P3d; docs/design/app-kinds.md § 9.1a, CONTRACT § 3.11 "Native notifications"): the words and the small
// decisions behind Settings > Notifications, pure so they are tested without a window. The host owns the truth:
// `GET /api/v1/notifications` says what is in force (`enabled`, `details`, `detailsLocked` = the organisation's
// `notifications.details`, `dndMirror`, per-app choices) and what this computer can do (`platform`, reported by the desktop).
// The choices are core settings written with `PUT /api/v1/settings`.

export const ENABLED_KEY = "notifications.enabled";
export const DETAILS_KEY = "notifications.details";
export const DND_MIRROR_KEY = "notifications.dndMirror";
export const APPS_KEY = "notifications.apps";

export type PermissionState = "authorized" | "denied" | "unknown" | "unavailable";

export interface AppChoice { enabled?: boolean; details?: boolean }

export interface NotificationsInfo {
  /** The desktop app (a Mini without a window shows nothing natively). */
  supported: boolean;
  enabled: boolean;
  /** Show details (request summary, toast text) in notifications: the person's choice, false while the organisation forbids it. */
  details: boolean;
  /** The organisation's `notifications.details` is `never`. */
  detailsLocked: boolean;
  dndMirror: boolean;
  /** Mini's own Do Not Disturb is on right now. */
  miniDnd: boolean;
  apps: Record<string, AppChoice>;
  platform: { backend: string; state: PermissionState; reason?: string; hint?: string } | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

/** Read the body of `GET /api/v1/notifications`. A host that does not know it reads as "not supported". */
export function notificationsOf(body: unknown): NotificationsInfo {
  const b = obj(body);
  const p = obj(b.platform);
  const apps: Record<string, AppChoice> = {};
  for (const [id, v] of Object.entries(obj(b.apps))) {
    const o = obj(v);
    apps[id] = { ...(bool(o.enabled) !== undefined ? { enabled: bool(o.enabled) } : {}), ...(bool(o.details) !== undefined ? { details: bool(o.details) } : {}) };
  }
  const state = ["authorized", "denied", "unknown", "unavailable"].includes(p.state as string) ? (p.state as PermissionState) : "unknown";
  return {
    supported: b.supported === true,
    enabled: b.enabled === true,
    details: b.details === true,
    detailsLocked: b.detailsLocked === true,
    dndMirror: b.dndMirror !== false,
    miniDnd: b.miniDnd === true,
    apps,
    platform: typeof p.backend === "string" ? { backend: p.backend, state, ...(typeof p.reason === "string" ? { reason: p.reason } : {}), ...(typeof p.hint === "string" && p.hint ? { hint: p.hint } : {}) } : null,
  };
}

export const NOT_DESKTOP = "Native notifications belong to the Mini desktop app. This Mini runs without a window.";
export const WHAT_IS_SENT = "Notifications say which app and a neutral line, such as \"1 approval waiting\". They never carry the content of a chat, the terminal or the vault. While Mini is locked or Presenting is on they say only \"Something needs you\". Nothing is shown while a Mini window has your attention.";
export const ORG_DETAILS_LOCKED = "Your organization allows only the short line in notifications.";

export interface Line { text: string; tone: "ok" | "warn" | "muted" }

/** The sentence about what the operating system allows, or undefined when there is nothing to say. */
export function platformLine(info: NotificationsInfo): Line | undefined {
  const p = info.platform;
  if (!p) return undefined;
  const where = p.hint ? ` ${p.hint}` : "";
  switch (p.state) {
    case "authorized": return { text: "Your computer allows notifications from Mini.", tone: "ok" };
    case "unknown": return info.enabled ? { text: `Waiting for your computer to say if Mini may show notifications.${where}`, tone: "muted" } : undefined;
    case "denied": return { text: `Notifications are turned off for Mini on this computer. Turn them on in: ${p.hint || "your system settings"}`, tone: "warn" };
    case "unavailable": return { text: `${p.reason ?? "This computer cannot show notifications."}${where}`, tone: "warn" };
  }
}

export interface AppRow { appId: string; name: string; enabled: boolean; details: boolean; firstParty: boolean }

/**
 * One row per installed app: on by default for the apps that came with Mini, off until allowed for any other (the host's
 * rule, `Prefs::app_enabled`). `firstParty` is the host's word about the app (its app list), never read from the id.
 */
export function appRows(apps: { id: string; name: string; firstParty?: boolean }[], info: NotificationsInfo): AppRow[] {
  return apps
    .map((a) => {
      const c = info.apps[a.id] ?? {};
      const firstParty = a.firstParty === true;
      return { appId: a.id, name: a.name, enabled: c.enabled ?? firstParty, details: !info.detailsLocked && (c.details ?? info.details), firstParty };
    })
    .sort((x, y) => Number(y.firstParty) - Number(x.firstParty) || x.name.localeCompare(y.name));
}

/** The `notifications.apps` object to save after the person changed one app: only choices that differ from the default are kept. */
export function appsPatch(current: Record<string, AppChoice>, appId: string, change: AppChoice): Record<string, AppChoice> {
  const next = { ...current, [appId]: { ...(current[appId] ?? {}), ...change } };
  const kept = next[appId];
  if (kept.enabled === undefined && kept.details === undefined) delete next[appId];
  return next;
}

export const patchFor = (key: typeof ENABLED_KEY | typeof DETAILS_KEY | typeof DND_MIRROR_KEY, on: boolean): Record<string, boolean> => ({ [key]: on });
