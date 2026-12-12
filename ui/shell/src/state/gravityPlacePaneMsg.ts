// Gravity, with Pins as places (lab `labs.gravity`; design hub sidebar.html#places: "A pin opens in the focused pane, or in the
// pane that already shows its page"): the `gravity.place` message Notes, the Editor, the Reader and the Agent post for the pinned
// item open in their pane (apps/notes/src/placePane.ts, apps/editor/src/placePane.ts, apps/reader/src/placePane.ts,
// apps/agent/src/core/placePane.ts), checked here before
// anything reads it (state/bridgeMsg.ts). Pure, no imports: what it keeps is the item's sidebar row id (`row`), or null when the pane
// shows nothing pinned. Read only from those apps while the lab is on (frame/gravityBrowser.ts).

/** The message the apps post. */
export const GRAVITY_PLACE = "gravity.place";

/**
 * The apps the shell listens to for it: Notes (a pinned note), the Editor (a pinned file), the Reader (a pinned PDF) and the
 * Agent (a pinned chat).
 */
export const PLACE_PANE_APPS: readonly string[] = ["dev.mini.notes", "dev.mini.editor", "dev.mini.reader", "dev.mini.agent"];

/** `row`, not `id`: the bridge reads a message's `id` as a request id (state/bridgeMsg.ts). */
export interface GravityPlaceMessage { type: "gravity.place"; row: string | null }

/** The host's limit on a sidebar row id (crates/mini-host/src/sidebar.rs), in bytes. */
const MAX_ID_BYTES = 200;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Check a `gravity.place` message from a frame; null when it is not one. */
export function parseGravityPlace(d: Record<string, unknown>): GravityPlaceMessage | null {
  if (d.row === null) return { type: GRAVITY_PLACE, row: null };
  const id = d.row;
  if (typeof id !== "string" || !id || id.trim() !== id || CONTROL.test(id)) return null;
  if (new TextEncoder().encode(id).length > MAX_ID_BYTES) return null;
  return { type: GRAVITY_PLACE, row: id };
}
