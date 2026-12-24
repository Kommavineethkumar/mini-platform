// Where you left off in the code (Labs, `labsCodeLeftOff`): what was found, when it is worth a word, and a moment in words. What the
// card and the hand-off to the Agent say is in ./model.ts, which loads with them.
import type { ChangedFile } from "../gitchanges/files";

export interface LeftOff {
  edit?: { path: string; line: number; at: number; /** The part of the file that line is in: in `total`, under `Install`. */ part?: { word: "in" | "near" | "under"; name: string } };
  git?: { branch: string | null; /** Which project, where the folder holds several. */ project?: string; files: ChangedFile[] };
  /** Files with edits that are not saved, kept as drafts. */
  drafts: string[];
  pins: string[];
}

const HOUR = 60 * 60 * 1000;
/** Away for this long is a break; past midnight a shorter one is. */
export const BREAK_MS = 4 * HOUR, NIGHT_MS = HOUR;
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

/** `used`: when the Editor was last used here. Once a day at most, and only after a real break. */
export function due({ used, told }: { used: number; told?: number }, now: number): boolean {
  if (!used || (told !== undefined && sameDay(told, now))) return false;
  const away = now - used;
  return away >= BREAK_MS || (away >= NIGHT_MS && !sameDay(used, now));
}

/** Pins alone are in the sidebar anyway. */
export const worthSaying = (l: LeftOff): boolean => !!l.edit || l.drafts.length > 0 || !!l.git?.files.length;

/** "today 18:40", "yesterday 18:40", "Monday 18:40", "3 Dec 18:40", in the person's own clock. */
export function whenWords(at: number, now: number): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0), days = Math.round((midnight(now) - midnight(at)) / (24 * HOUR)), d = new Date(at);
  const day = days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${day} ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
