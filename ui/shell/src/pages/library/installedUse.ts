// Library › Installed, how much each app is used (Portal flow LIB-11): "Opened 31× in the last 7 days" with a bar, and a quiet
// "Remove it?" for an app with screens that was not opened once in that time. Read from Mini's own local counters
// (`GET /api/v1/usage`: counts of opens per app, kept on this computer); nothing is recorded or sent here. With counting off,
// or an app installed more recently than the counters' window, nothing is said.
import type { UsageInfo } from "../../api/client";

export interface InstalledUse { opens: number; /** 0..1 against the most-opened app. */ share: number; text: string; nudge: boolean }

const DAY = 86_400_000;

export function installedUse(app: { id: string; installedAt?: number; required?: boolean; manifest: { views?: readonly unknown[] } }, usage: UsageInfo | null | undefined, now = Date.now()): InstalledUse | null {
  if (!usage || !usage.enabled || !(app.manifest.views?.length)) return null;
  const days = usage.windowDays > 0 ? usage.windowDays : 7;
  const opens = usage.apps.find((a) => a.app === app.id)?.opens ?? 0;
  const max = Math.max(1, ...usage.apps.map((a) => a.opens));
  const settled = typeof app.installedAt === "number" && app.installedAt > 0 && now - app.installedAt >= days * DAY;
  if (!opens && !settled) return null; // too new to say "not opened"
  const text = opens ? `Opened ${opens}× in the last ${days === 1 ? "day" : `${days} days`}` : `Not opened in the last ${days === 1 ? "day" : `${days} days`}`;
  return { opens, share: Math.min(1, opens / max), text, nudge: !opens && settled && !app.required };
}
