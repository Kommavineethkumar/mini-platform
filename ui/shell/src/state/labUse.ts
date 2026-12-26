// Which labs the person actually uses, kept on this device (I63). A lab is "used" when the person runs one of its palette commands
// while it is on. Only labs that have such a command report, so only those can be called quiet; every other lab is simply not
// measured. Nothing here turns a lab off or hides it: Settings › Labs says "not used in N days" on the row and the switch stays
// where it was. Day numbers only, no titles or content, and nothing leaves the device.
import { effect, type Signal } from "@preact/signals";
import { labA11yPreview, labBar, labCairn, labChromeOnDemand, labCommons, labFocusDim, labGlance, labGravity, labIntentTile, labIslandControls, labKin, labLanes, labMise, labPoint, labPointerTail, labQuiet, labReceipt, labRecdo, labRehearse, labRim, labSayIt, labSeasons, labsKnown, labTape, labTide, labKeepWidget, labWidgetGlance, labWipe, labZoomOut } from "./labSignals";
import type { LabId } from "./labs";
import { usageInfo } from "./usage";

const KEY = "mini.labuse.v1";
const DAY_MS = 86_400_000;

/** A lab counts as quiet after this many days with no use. */
export const QUIET_AFTER_DAYS = 60;

/**
 * The labs that report use: how to tell one of their palette commands by name, and the switch that says whether they are on.
 * `prefix` matches every command of the lab; `only` lists exact names where the lab also has commands that are not use
 * (Tape's "forget" ones). A lab with neither (Kin, Bar, Tide, Gravity, Accessibility that previews) is used somewhere other than
 * the palette; its use point calls `recordLabUse(id)` itself. Labs whose use happens inside an app's own webview (What it can
 * touch, Pre-mended) have no message back to the shell, so they are not measured.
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
  { id: "keepwidget", prefix: "keepwidget.", on: labKeepWidget },
  { id: "widgetglance", prefix: "widgetglance.", on: labWidgetGlance },
  { id: "mise", prefix: "mise.", on: labMise },
  { id: "tape", only: ["tape.rewind", "tape.open"], on: labTape },
  { id: "chromeond", prefix: "chromeond.", on: labChromeOnDemand },
  { id: "rehearse", prefix: "rehearse.", on: labRehearse },
  { id: "lanes", prefix: "lanes:", on: labLanes },
  { id: "glance", prefix: "glance.", on: labGlance },
  { id: "rim", prefix: "rim.", on: labRim },
  // Used outside the palette: each calls recordLabUse at its use point.
  { id: "kin", on: labKin },
  { id: "bar", on: labBar },
  { id: "tide", on: labTide },
  { id: "gravity", on: labGravity },
  { id: "a11ypreview", on: labA11yPreview },
];

const commandOf = (name: string) => REPORTING.find((r) => (r.prefix ? name.startsWith(r.prefix) : r.only?.includes(name)));

/** `since`: the day this lab's quiet clock started (switched on, or counting resumed). `last`: the last day one of its commands ran. */
type Mark = { since: number; last?: number };

const day = (now: number) => Math.floor(now / DAY_MS);
const store = typeof localStorage === "undefined" ? undefined : localStorage;

let cachedRaw: string | null | undefined;
let cachedMarks: Record<string, Mark> = {};

function read(): Record<string, Mark> {
  try {
    const raw = store?.getItem(KEY) ?? null;
    if (raw === cachedRaw) return cachedMarks;
    const v: unknown = JSON.parse(raw ?? "{}");
    cachedRaw = raw;
    cachedMarks = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Mark>) : {};
    return cachedMarks;
  } catch {
    cachedRaw = undefined;
    return {};
  }
}
function write(marks: Record<string, Mark>): void {
  try {
    const raw = JSON.stringify(marks);
    store?.setItem(KEY, raw);
    cachedRaw = raw;
    cachedMarks = marks;
  } catch { /* private window: this session only */ }
}

const counting = (): boolean => usageInfo.value?.enabled !== false;

/** Whether this lab reports use at all. */
export const labReportsUse = (id: LabId): boolean => REPORTING.some((r) => r.id === id);

/** A palette command ran: if it belongs to a reporting lab that is on, that lab was used today. Ignored while usage counting is off. */
export function recordLabCommand(name: string, now = Date.now()): void {
  if (usageInfo.peek()?.enabled === false) return;
  const lab = commandOf(name);
  if (lab) recordLabUse(lab.id, now);
}

/** A lab was used somewhere other than the palette (its own use point): if it reports and is on, it was used today. Ignored while counting is off. */
export function recordLabUse(id: LabId, now = Date.now()): void {
  if (usageInfo.peek()?.enabled === false) return;
  const lab = REPORTING.find((r) => r.id === id);
  if (!lab?.on.peek()) return;
  const marks = read();
  const d = day(now);
  write({ ...marks, [id]: { since: marks[id]?.since ?? d, last: d } });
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
  cachedRaw = undefined;
  cachedMarks = {};
  try { store?.removeItem(KEY); } catch { /* nothing to forget */ }
}
