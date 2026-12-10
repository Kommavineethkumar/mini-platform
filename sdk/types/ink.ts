// Circle it (the shell's lab `labs.circleit`, docs/design/mini-vision/mobile.html#ink-commands; CONTRACT § 5 "Ink"): with a
// pen, a stroke over a pane is read as a command on what is under it, not as drawing. A frame never sees the shell and the
// shell never sees a pen inside a frame, so while the lab is on the shell tells every frame `ink.watch {on: true}`, and the
// SDK in the frame forwards a pen stroke as points only: frame → shell `ink.stroke {phase, pts}`, in the frame's own
// viewport (CSS pixels). Never what is under the pen, never the key or the pressure. Mouse and touch are left alone, a
// press on a control (a button, a link, a field's own control) is the app's, and with the lab off nothing listens.
//
// The shell reads the stroke against the panes on screen (which pane it starts and ends in, whether it crosses a seam)
// before its shape, and asks the app what is under a point with the command `ink.at`. Nothing acts until the person
// confirms what Mini read.

export type InkPhase = "start" | "move" | "end" | "cancel";

/** Frame → shell: part of one pen stroke. `start` carries the first point, `move` the points since the last message, `end` the last ones. */
export interface InkStrokeMessage { type: "ink.stroke"; phase: InkPhase; pts: [number, number][] }

/** Shell → frame: start (`on: true`) or stop forwarding pen strokes. */
export interface InkWatchMessage { type: "ink.watch"; on: boolean }

/** At most this many points in one message; a longer batch is sent in several. */
export const INK_MAX_PTS = 128;
/** Points further than this from the frame's corner (a captured pen far outside it) are dropped as nonsense. */
export const INK_MAX_COORD = 100_000;

const PHASES: readonly InkPhase[] = ["start", "move", "end", "cancel"];

/** Check an `ink.stroke` message's fields. Null (the message is dropped) when the phase or any point is malformed. */
export function parseInkStroke(d: Record<string, unknown>): InkStrokeMessage | null {
  if (typeof d.phase !== "string" || !PHASES.includes(d.phase as InkPhase)) return null;
  if (!Array.isArray(d.pts) || d.pts.length > INK_MAX_PTS) return null;
  const pts: [number, number][] = [];
  for (const p of d.pts) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [x, y] = p as unknown[];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.abs(x) > INK_MAX_COORD || Math.abs(y) > INK_MAX_COORD) return null;
    pts.push([x, y]);
  }
  if (d.phase === "start" && pts.length === 0) return null;
  return { type: "ink.stroke", phase: d.phase as InkPhase, pts };
}

/**
 * A pen press here belongs to the app, not to ink: a control the pen should press or drag as it always did. Text fields
 * are not on the list (a stroke over a note is the point); a field's own text is still reached with a tap (see the SDK).
 */
export const INK_CONTROLS = "button, a[href], select, summary, label, input:not([type]), input[type=text], input[type=checkbox], input[type=radio], input[type=range], input[type=button], input[type=submit], input[type=search], input[type=url], input[type=email], input[type=number], input[type=password], input[type=color], input[type=file], [role=button], [role=link], [role=checkbox], [role=switch], [role=slider], [role=tab], [role=menuitem], [role=option], [role=separator], [draggable=true], [data-ink=off]";

/** Whether a pen press on `el` is left to the app. */
export function inkLeavesAlone(el: Element | null): boolean {
  return !!el && typeof el.closest === "function" && !!el.closest(INK_CONTROLS);
}
