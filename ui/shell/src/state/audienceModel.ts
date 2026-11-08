// Who is looking at the widgets (docs/design/app-kinds.md § 7.4, AK9): the person's two settings, read from the core settings.
// Pure; state/audience.ts wires it to signals, the host and the app frames.
import type { WidgetsWhenLocked } from "@mini/types";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A core setting by its dotted key, flat (`"privacy.presenting"`) or nested (`{privacy: {presenting}}`). */
function read(s: unknown, key: string): unknown {
  if (!isObj(s)) return undefined;
  if (key in s) return s[key];
  let cur: unknown = s;
  for (const p of key.split(".")) { if (!isObj(cur) || !(p in cur)) return undefined; cur = cur[p]; }
  return cur;
}

export const PRESENTING_KEY = "privacy.presenting";
export const WHEN_LOCKED_KEY = "privacy.widgetsWhenLocked";
export const WHEN_LOCKED_CHOICES: readonly WidgetsWhenLocked[] = ["redact", "hide", "show"];

/** `privacy.presenting` (false unless it is a real `true`) and `privacy.widgetsWhenLocked` (`redact` unless it is one of the three words). */
export function audienceSettings(s: unknown): { presenting: boolean; widgetsWhenLocked: WidgetsWhenLocked } {
  const w = read(s, WHEN_LOCKED_KEY);
  return { presenting: read(s, PRESENTING_KEY) === true, widgetsWhenLocked: WHEN_LOCKED_CHOICES.includes(w as WidgetsWhenLocked) ? (w as WidgetsWhenLocked) : "redact" };
}

export const WHEN_LOCKED_LABEL: Record<WidgetsWhenLocked, { title: string; sub: string }> = {
  redact: { title: "Hide private details", sub: "Private titles and values become bars; public widgets stay." },
  hide: { title: "Show nothing", sub: "No widgets on the lock screen." },
  show: { title: "Show everything", sub: "Widgets look as they do when unlocked, except those marked secret. Buttons stay off." },
};
