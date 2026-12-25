// Developer mode (DECISIONS D21): the words and the small decisions, kept pure so they are tested without a window.
// The host owns the truth: `GET /api/v1/engines` says `developerMode` (on for real) and `developerModeAllowed`
// (the organisation's `devices.allowDeveloperMode`); `PUT /api/v1/settings {"developer.mode": true}` turns it on.

export interface DevModeInfo {
  /** On for real: chosen, and not locked by the organisation. */
  enabled: boolean;
  /** `devices.allowDeveloperMode`: false means the toggle is locked off. */
  allowed: boolean;
  /** Pages open in downloaded engines (Chromium) that reload when the engine restarts. */
  reloadPages: number;
}

export type AskResult = { enabled: true } | { enabled: false; reason: "declined" | "locked" | "error"; message?: string };

/** Read the mode from the body of `GET /api/v1/engines`. A host that does not know it reads as "off, allowed". */
export function devModeOf(body: unknown): DevModeInfo {
  const b = (body && typeof body === "object" ? body : {}) as { developerMode?: unknown; developerModeAllowed?: unknown; engines?: unknown };
  let pages = 0;
  if (Array.isArray(b.engines)) {
    for (const e of b.engines as { builtIn?: unknown; running?: unknown }[]) {
      if (e && e.builtIn !== true && Array.isArray(e.running)) for (const r of e.running as { pages?: unknown }[]) pages += typeof r?.pages === "number" ? r.pages : 0;
    }
  }
  return { enabled: b.developerMode === true, allowed: b.developerModeAllowed !== false, reloadPages: pages };
}

export const LOCKED_MESSAGE = "Your organisation has turned developer mode off, so pages cannot be inspected.";

/** What turning it on does, in plain words (Settings shows this too). */
export const TURNS_ON = [
  "Inspect Element on every browser engine: the built-in one and Chromium.",
  "For Chromium, the engine restarts and accepts connections from its own inspector window, and only from that exact address on this computer (never from the web).",
  "Inspect for Mini's own app views, for people who build Mini apps.",
];
export const RISKS =
  "Other programs on this computer can already reach the Chromium engine's debugging port, and developer mode keeps it on this computer only. What it adds is an inspector that can read and change anything on the pages you inspect, including what you are signed in to. Only you can turn it on: agents and apps cannot, and agents cannot open inspectors.";

export function confirmBody(info: Pick<DevModeInfo, "reloadPages">): string {
  const reload = info.reloadPages > 0
    ? ` The ${info.reloadPages === 1 ? "open Chromium page reloads" : `${info.reloadPages} open Chromium pages reload`} once while the engine restarts; your sign-ins are kept (private pages start over).`
    : "";
  return `Developer mode turns on Inspect Element on every browser engine, and Inspect for Mini's own app views. ${RISKS}${reload}`;
}

/** The sentence under the toggle for the current state. */
export function statusLine(info: DevModeInfo): string {
  if (!info.allowed) return LOCKED_MESSAGE;
  return info.enabled ? "On. Inspect Element is available on every engine." : "Off. Choosing Inspect Element will offer to turn it on.";
}
