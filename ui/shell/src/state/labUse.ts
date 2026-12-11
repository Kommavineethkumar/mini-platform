// Which labs the person actually uses, kept on this device (I63). A lab is "used" when the person runs one of its palette commands
// while it is on. Only labs that have such a command report, so only those can be called quiet; every other lab is simply not
// measured. Nothing here turns a lab off or hides it: Settings › Labs says "not used in N days" on the row and the switch stays
// where it was. Day numbers only, no titles or content, and nothing leaves the device.
import type { Signal } from "@preact/signals";
import { labCairn, labFocusDim, labPoint, labQuiet, labReceipt } from "./labSignals";
import type { LabId } from "./labs";
import { usageInfo } from "./usage";

const KEY = "mini.labuse.v1";
const DAY_MS = 86_400_000;

/** A lab counts as quiet after this many days with no use. */
export const QUIET_AFTER_DAYS = 60;

/** The labs that report use: the command-name prefix their palette commands share, and the switch that says whether they are on. */
const REPORTING: { id: LabId; prefix: string; on: Signal<boolean> }[] = [
  { id: "point", prefix: "point.", on: labPoint },
  { id: "receipt", prefix: "receipt.", on: labReceipt },
  { id: "quiet", prefix: "quiet.", on: labQuiet },
  { id: "cairn", prefix: "cairn.", on: labCairn },
  { id: "focusdim", prefix: "focusdim.", on: labFocusDim },
];

/** `since`: the first day this lab was seen on. `last`: the last day one of its commands ran. */
type Mark = { since: number; last?: number };

const day = (now: number) => Math.floor(now / DAY_MS);
const store = typeof localStorage === "undefined" ? undefined : localStorage;

function read(): Record<string, Mark> {
  try {
    const v: unknown = JSON.parse(store?.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Mark>) : {};
  } catch { return {}; }
}
function write(marks: Record<string, Mark>): void {
  try { store?.setItem(KEY, JSON.stringify(marks)); } catch { /* private window: this session only */ }
}

/** Whether this lab reports use at all. */
export const labReportsUse = (id: LabId): boolean => REPORTING.some((r) => r.id === id);

/** A palette command ran: if it belongs to a reporting lab that is on, that lab was used today. Ignored while usage counting is off. */
export function recordLabCommand(name: string, now = Date.now()): void {
  if (usageInfo.peek()?.enabled === false) return;
  const lab = REPORTING.find((r) => name.startsWith(r.prefix));
  if (!lab?.on.peek()) return;
  const marks = read();
  const d = day(now);
  write({ ...marks, [lab.id]: { since: marks[lab.id]?.since ?? d, last: d } });
}

/**
 * Whole days a lab has been quiet, or null when it is not quiet (not measured, off, not yet `after` days). A lab seen on for the
 * first time starts its clock now, so a lab is never called quiet before it has had the whole window to be used.
 */
export function quietDays(id: LabId, isOn: boolean, now = Date.now(), after = QUIET_AFTER_DAYS): number | null {
  if (!labReportsUse(id) || !isOn) return null;
  const marks = read();
  const d = day(now);
  const mark = marks[id];
  if (!mark) { write({ ...marks, [id]: { since: d } }); return null; }
  const idle = d - (mark.last ?? mark.since);
  return idle >= after ? idle : null;
}

/** Forget every record (a test, or the person clearing usage). */
export function clearLabUse(): void {
  try { store?.removeItem(KEY); } catch { /* nothing to forget */ }
}
