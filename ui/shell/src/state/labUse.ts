// Which labs the person actually uses, kept on this device (I63). A lab is "used" when the person runs one of its palette commands
// while it is on. Only labs that have such a command report, so only those can be called quiet; every other lab is simply not
// measured. Nothing here turns a lab off or hides it: Settings › Labs says "not used in N days" on the row and the switch stays
// where it was. Day numbers only, no titles or content, and nothing leaves the device.
import { effect, type Signal } from "@preact/signals";
import { labCairn, labChromeOnDemand, labCommons, labFocusDim, labIntentTile, labIslandControls, labMise, labPoint, labPointerTail, labQuiet, labReceipt, labRecdo, labRehearse, labSayIt, labSeasons, labsKnown, labTape, labWipe, labZoomOut } from "./labSignals";
import type { LabId } from "./labs";
import { usageInfo } from "./usage";

const KEY = "mini.labuse.v1";
const DAY_MS = 86_400_000;

/** A lab counts as quiet after this many days with no use. */
export const QUIET_AFTER_DAYS = 60;

/**
 * The labs that report use: how to tell one of their palette commands by name, and the switch that says whether they are on.
 * `prefix` matches every command of the lab; `only` lists exact names where the lab also has commands that are not use
 * (Tape's "forget" ones). A lab whose commands are named per item (Lanes, Glance, Rim) is not listed: it is not measured.
 */
const REPORTING: { id: LabId; prefix?: string; only?: readonly string[]; on: Signal<boolean> }[] = [
  { id: "point", prefix: "point.", on: labPoint },
  { id: "receipt", prefix: "receipt.", on: labReceipt },
  { id: "quiet", prefix: "quiet.", on: labQuiet },
  { id: "cairn", prefix: "cairn.", on: labCairn },
  { id: "focusdim", prefix: "focusdim.", on: labFocusDim },
  { id: "recdo", prefix: "recdo.", on: labRecdo },
  { id: "commons", prefix: "commons.", on: labCommons },
  { id: "zoomout", prefix: "zoomout.", on: labZoomOut },
  { id: "seasons", prefix: "season.", on: labSeasons },
  { id: "pointertail", prefix: "pointertail.", on: labPointerTail },
  { id: "intenttile", prefix: "intenttile.", on: labIntentTile },
  { id: "wipe", only: ["theme.wipe"], on: labWipe },
  { id: "sayit", prefix: "sayit.", on: labSayIt },
  { id: "islandcc", prefix: "islandcc.", on: labIslandControls },
  { id: "mise", prefix: "mise.", on: labMise },
  { id: "tape", only: ["tape.rewind", "tape.open"], on: labTape },
  { id: "chromeond", prefix: "chromeond.", on: labChromeOnDemand },
  { id: "rehearse", prefix: "rehearse.", on: labRehearse },
];

const commandOf = (name: string) => REPORTING.find((r) => (r.prefix ? name.startsWith(r.prefix) : r.only?.includes(name)));

/** `since`: the day this lab's quiet clock started (switched on, or counting resumed). `last`: the last day one of its commands ran. */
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

const counting = (): boolean => usageInfo.value?.enabled !== false;

/** Whether this lab reports use at all. */
export const labReportsUse = (id: LabId): boolean => REPORTING.some((r) => r.id === id);

/** A palette command ran: if it belongs to a reporting lab that is on, that lab was used today. Ignored while usage counting is off. */
export function recordLabCommand(name: string, now = Date.now()): void {
  if (usageInfo.peek()?.enabled === false) return;
  const lab = commandOf(name);
  if (!lab?.on.peek()) return;
  const marks = read();
  const d = day(now);
  write({ ...marks, [lab.id]: { since: marks[lab.id]?.since ?? d, last: d } });
}

/**
 * Whole days a lab has been quiet, or null when it is not quiet (not measured, off, counting off, not yet `after` days). Pure: it
 * never writes. A lab with no mark yet is not quiet; `watchLabUse` starts the clock when the switch is seen on.
 */
export function quietDays(id: LabId, isOn: boolean, now = Date.now(), after = QUIET_AFTER_DAYS): number | null {
  if (!labReportsUse(id) || !isOn || !counting()) return null;
  const mark = read()[id];
  if (!mark) return null;
  const idle = day(now) - Math.max(mark.last ?? mark.since, mark.since);
  return idle >= after ? idle : null;
}

/**
 * Keep the quiet clocks honest as the switches move, so a lab is never called quiet before it has had the whole window:
 * a lab seen off loses its record; one seen on with no record starts at today; and when usage counting comes back on after
 * being off, every on lab restarts, because nothing was counted meanwhile. Waits until the host's settings were read.
 * Returns the stop function. Call once per main window.
 */
export function watchLabUse(now: () => number = Date.now): () => void {
  let wasCounting = true;
  return effect(() => {
    const known = labsKnown.value;
    const isCounting = counting();
    const ons = REPORTING.map((r) => [r.id, r.on.value] as const);
    const resumed = isCounting && !wasCounting;
    wasCounting = isCounting;
    if (!known) return;
    const marks = read();
    const d = day(now());
    let changed = false;
    for (const [id, on] of ons) {
      if (!on) { if (marks[id]) { delete marks[id]; changed = true; } continue; }
      if (!marks[id]) { marks[id] = { since: d }; changed = true; }
      else if (resumed) { marks[id] = { ...marks[id], since: d }; changed = true; }
    }
    if (changed) write(marks);
  });
}

/** Forget every record (a test, or the person clearing usage). */
export function clearLabUse(): void {
  try { store?.removeItem(KEY); } catch { /* nothing to forget */ }
}
