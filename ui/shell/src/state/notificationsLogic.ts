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

export const NOT_DESKTOP = "Works only in the Mini app. This Mini is open in a browser.";
/** What a notification can hold, one plain sentence per line: the list behind "What a notification can say". */
export const WHAT_IS_SENT: readonly string[] = [
  "A notification says which app it is from and a short line, such as \"1 approval waiting\".",
  "It never carries the content of a chat, the terminal or the vault.",
  "While Mini is locked or Presenting is on, it says only \"Something needs you\".",
  "Nothing is shown while a Mini window has your attention.",
];
export const ORG_DETAILS_LOCKED = "Your organisation allows only the short line in notifications.";

/** What the example in Settings says: the host's short line, or the request itself when details are shown. */
export const exampleBody = (details: boolean): string => (details ? "Delete the note “Packing list”" : "1 approval waiting");

export interface Line {
  text: string;
  tone: "ok" | "warn" | "muted";
  /** The computer's own words, for "Technical details": never the sentence a person reads first. */
  detail?: string;
}

/** The sentence about what the operating system allows, or undefined when there is nothing to say. */
export function platformLine(info: NotificationsInfo): Line | undefined {
  const p = info.platform;
  if (!p) return undefined;
  const where = p.hint ? ` ${p.hint}` : "";
  switch (p.state) {
    case "authorized": return { text: "Your computer allows notifications from Mini.", tone: "ok" };
    case "unknown": return info.enabled ? { text: `Waiting for your computer to say if Mini may show notifications.${where}`, tone: "muted" } : undefined;
    case "denied": return { text: `Notifications are turned off for Mini on this computer. Turn them on in: ${p.hint || "your system settings"}`, tone: "warn" };
    case "unavailable": return { text: `This computer cannot show notifications from Mini right now.${where}`, tone: "warn", ...(p.reason ? { detail: p.reason } : {}) };
  }
}

export interface AppRow { appId: string; name: string; category?: string; enabled: boolean; details: boolean; firstParty: boolean }

/**
 * What a row says it does now. With notifications off for this computer nothing shows whatever the row's own choice is, so the
 * row says what it will do instead of what it does.
 */
export function appRowLine(r: Pick<AppRow, "enabled" | "details">, on: boolean): string {
  if (!r.enabled) return "Off";
  if (!on) return r.details ? "Will show, with details, once notifications are on" : "Will show once notifications are on";
  return r.details ? "Shows notifications, with details" : "Shows notifications, short line only";
}

const firstParty = (id: string) => id.startsWith("dev.mini.");

/** One row per installed app: on by default for Mini's own apps, off until allowed for any other (the host's rule, `Prefs::app_enabled`). */
export function appRows(apps: { id: string; name: string; category?: string }[], info: NotificationsInfo): AppRow[] {
  return apps
    .map((a) => {
      const c = info.apps[a.id] ?? {};
      return { appId: a.id, name: a.name, category: a.category, enabled: c.enabled ?? firstParty(a.id), details: !info.detailsLocked && (c.details ?? info.details), firstParty: firstParty(a.id) };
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
