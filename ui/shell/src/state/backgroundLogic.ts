// Background Mini (AK20, D27): the words and the small decisions behind Settings > General > Background, kept pure so they are
// tested without a window. The host owns the truth: `GET /api/v1/background` says what is in force (`keepRunning`,
// `startAtLogin`, `allowed` = the organization's `background.allow`) and what this computer can do (`platform`, reported by the
// desktop: is there a tray, what is the login item's status). The two toggles are core settings written with `PUT /api/v1/settings`.

export const KEEP_KEY = "background.keepRunning";
export const LOGIN_KEY = "background.startAtLogin";
/** The notch island (macOS). Not a background setting: the organization's `background.allow` does not lock it. */
export const ISLAND_KEY = "island.notch";
export type BackgroundKey = typeof KEEP_KEY | typeof LOGIN_KEY | typeof ISLAND_KEY;

export type LoginState = "off" | "on" | "needs-approval" | "unavailable";

export interface BackgroundInfo {
  /** The desktop app (a Mini that runs without a window cannot do this). */
  supported: boolean;
  keepRunning: boolean;
  startAtLogin: boolean;
  /** `island.notch`: show the island at the notch. */
  island: boolean;
  /** `background.allow`: false means both toggles are locked off. */
  allowed: boolean;
  /** Unix ms until which background work is paused, or null. */
  pausedUntil: number | null;
  tray: { available: boolean; name: string; reason?: string } | null;
  login: { supported: boolean; status: LoginState; backend?: string; note?: string } | null;
  /** macOS: the Dock icon hides while no window is open. */
  dock: boolean;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Read the body of `GET /api/v1/background`. A host that does not know it reads as "not supported". */
export function backgroundOf(body: unknown): BackgroundInfo {
  const b = obj(body);
  const p = obj(b.platform);
  const t = obj(p.tray);
  const l = obj(p.login);
  const status = ["off", "on", "needs-approval", "unavailable"].includes(l.status as string) ? (l.status as LoginState) : "unavailable";
  return {
    supported: b.supported === true,
    keepRunning: b.keepRunning === true,
    startAtLogin: b.startAtLogin === true,
    island: b.island === true,
    allowed: b.allowed !== false,
    pausedUntil: typeof b.pausedUntil === "number" ? b.pausedUntil : null,
    tray: typeof t.available === "boolean" ? { available: t.available, name: typeof t.name === "string" ? t.name : "system tray", ...(typeof t.reason === "string" ? { reason: t.reason } : {}) } : null,
    login: "status" in l ? { supported: l.supported !== false, status, ...(typeof l.backend === "string" ? { backend: l.backend } : {}), ...(typeof l.note === "string" ? { note: l.note } : {}) } : null,
    dock: p.dock === true,
  };
}

export const LOCKED_MESSAGE = "Your organization has turned off background Mini, so Mini quits with its last window and does not start at login.";
export const NOT_DESKTOP_MESSAGE = "Background Mini belongs to the Mini desktop app. This Mini runs without a window.";
export const DOCK_HELP = "On a Mac, the Dock icon hides while no window is open and comes back with the next one. Click the menu-bar icon or open Mini again to bring a window back.";
export const WHAT_KEEPS_RUNNING = "Routines, background services, widget data and activities keep running, and notifications still reach your computer. The icon menu shows counts only, never the content of anything, and shows even less while Mini is locked.";

export interface ToggleView {
  on: boolean;
  /** Cannot be turned on (it can still be turned off when it is on). */
  disabled: boolean;
  /** Set by the organization. */
  locked: boolean;
  /** The sentence under the toggle. */
  sub: string;
}

/** Why neither toggle can be turned on, or undefined. */
export function blocker(info: BackgroundInfo): { text: string; locked: boolean } | undefined {
  if (!info.allowed) return { text: LOCKED_MESSAGE, locked: true };
  if (!info.supported) return { text: NOT_DESKTOP_MESSAGE, locked: false };
  return undefined;
}

export function keepView(info: BackgroundInfo): ToggleView {
  const b = blocker(info);
  if (b) return { on: false, disabled: true, locked: b.locked, sub: b.text };
  if (info.tray && !info.tray.available) {
    // Turning it off must stay possible; turning it on is not.
    return { on: info.keepRunning, disabled: !info.keepRunning, locked: false, sub: info.tray.reason ?? "This desktop shows no tray icon, so Mini cannot keep running without a window here." };
  }
  const area = info.tray?.name ?? "system tray";
  return {
    on: info.keepRunning,
    disabled: false,
    locked: false,
    sub: info.keepRunning
      ? `On. Closing the last window keeps Mini running; its icon stays in the ${area} and cannot be hidden while this is on. Quit Mini from the icon menu to end everything.`
      : `Off. Closing the last window quits Mini. Turn this on to keep Mini running with an icon in the ${area}.`,
  };
}

export function loginView(info: BackgroundInfo): ToggleView {
  const b = blocker(info);
  if (b) return { on: false, disabled: true, locked: b.locked, sub: b.text };
  const l = info.login;
  if (l && !l.supported) return { on: info.startAtLogin, disabled: !info.startAtLogin, locked: false, sub: l.note ?? "Mini could not find a way to start at login on this computer." };
  let sub = info.startAtLogin ? "On. Mini starts when you sign in" + (info.keepRunning ? ", without a window." : ", with its window.") : "Off. Mini starts only when you open it.";
  if (info.startAtLogin && l?.status === "needs-approval") sub = l.note ?? "Allow Mini in System Settings > General > Login Items & Extensions.";
  return { on: info.startAtLogin, disabled: false, locked: false, sub };
}

/** The island switch, or undefined where there is no island to show (anything but the Mac desktop app). */
export function islandView(info: BackgroundInfo): ToggleView | undefined {
  if (!info.supported || !info.dock) return undefined;
  const sub = info.island
    ? "On. Live activities and requests waiting for you show at the notch, or under the menu bar on a display without one. It hides when there is nothing to show."
    : "Off. Live activities and requests stay in the menu bar and in Mini.";
  return { on: info.island, disabled: false, locked: false, sub };
}

/** "Paused until 14:30" under the pause control, or undefined when background work is running. */
export function pauseLine(info: BackgroundInfo, now = Date.now(), fmt: (ms: number) => string = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })): string | undefined {
  if (info.pausedUntil === null || info.pausedUntil <= now) return undefined;
  return `Background work is paused until ${fmt(info.pausedUntil)}. Routines skip their turns and background services are stopped.`;
}

/** The settings object to save for a toggle: only that key. */
export const patchFor = (key: BackgroundKey, on: boolean): Record<string, boolean> => ({ [key]: on });
