// BLD-11: the reload log under a linked dev app. It is fed only by reloads Mini already knows about:
//  - a Link or Reload pressed here (the folder is linked again; the time is the host call's round trip), and
//  - the host's own `apps.changed` event with `change: "installed"` for that app, which arrives each time the folder is linked
//    again, for instance by `mini app dev` after a save.
// The host has no file watcher of its own and does not say which file changed, so a line never names one. Nothing leaves the device.
export interface ReloadLine { at: number; text: string }

/** Lines kept, oldest dropped first. */
export const MAX_LINES = 20;
/** A host event this soon after our own Link or Reload is that same reload, not another one. */
export const OWN_ECHO_MS = 2000;

const two = (n: number) => String(n).padStart(2, "0");
/** 14:02:11 in local time. */
export const clock = (at: number): string => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

export function pushLine(lines: readonly ReloadLine[], line: ReloadLine): ReloadLine[] {
  return [...lines, line].slice(-MAX_LINES);
}

/** The line for a Link or Reload pressed here. */
export const pressLine = (name: string, ms: number, first: boolean): string => `${first ? "linked" : "reloaded"} ${name} in ${Math.max(0, Math.round(ms))} ms`;

/** The line for a host event, or null when it is not a reload of this app, or is the echo of our own press. */
export function eventLine(ev: { type?: unknown; appId?: unknown; change?: unknown }, app: { id: string; name: string }, now: number, ownUntil: number): string | null {
  if (ev.type !== "apps.changed" || ev.appId !== app.id || ev.change !== "installed") return null;
  if (now <= ownUntil) return null;
  return `reloaded ${app.name} (linked again from its folder)`;
}

/** The terminal text, one line each: "14:02:11 reloaded Focus timer in 84 ms". */
export const logText = (lines: readonly ReloadLine[]): string[] => lines.map((l) => `${clock(l.at)} ${l.text}`);
