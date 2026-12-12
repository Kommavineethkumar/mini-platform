// "Change it by pointing" inside an app frame (docs/design/mini-vision/settings.html#point; CONTRACT § 5, "Pointing at an app's
// parts"). While the person points at parts of Mini (the `labs.point` lab), the shell's layer covers the window, so an app frame
// never sees the pointer. The shell asks instead: shell → app `point.at {x, y, seq}` in the frame's viewport, CSS pixels. An app that
// named its parts (`mini.point.parts(map)` in `@mini/sdk`) answers `point.part {seq, part}`: the named part under that point, its
// rect and the section of the app's own settings it maps to, or `part: null` for none. `point.end` says pointing stopped.
//
// Optional both ways: an app that sends nothing (an older SDK, or one that named no parts) stays one part, the pane, as before.
// The answer only names and outlines a part and says where its settings are: the shell opens them only on the person's own press,
// and nothing about the part changes. Shared by the SDK and the shell, which checks every answer with `parsePointPartMessage`.

/** The sections of an app's settings page (Library › the app) a part may map to. */
export const APP_SETTINGS_SECTIONS = ["settings", "widgets", "surfaces", "updates", "granted", "data"] as const;
export type AppSettingsSection = (typeof APP_SETTINGS_SECTIONS)[number];

/** One named part of an app, as the app's part map says it: what to call it and where its settings live. */
export interface PointPartDef {
  /** What the part is, in a few words ("Notes list"). Plain text, at most 60 characters. */
  label: string;
  /** The section of the app's settings page it maps to. `settings` is the app's own settings (manifest `settings`). */
  section: AppSettingsSection;
  /** With `section: "settings"`: the manifest `settings` key of the row that styles this part most, lit when it opens. */
  row?: string;
  /**
   * With `section: "settings"` and `row`: the keys of further rows that also style this part, in the order the panel lists them after
   * `row` (the Terminal's screen: font size, then font, cursor, colours). At most `POINT_PART_ROWS_MAX` rows in all, `row` included;
   * a key that is not a settings key, repeats `row` or another entry, or comes past the limit is dropped. Older shells read only `row`.
   */
  rows?: string[];
}

/** App → shell: the part under the point the shell asked about. `rect` is in the frame's viewport, CSS pixels. */
export interface PointPart extends PointPartDef {
  /** The part's id in the app's map (its `data-mini-region` id). */
  id: string;
  rect: { x: number; y: number; w: number; h: number };
}

export const POINT_PART_LIMITS = { id: 64, label: 60, row: 80, coord: 100_000 } as const;

/** The most settings rows one part may name, `row` included: a part's panel lists a few, never a whole settings page. */
export const POINT_PART_ROWS_MAX = 5;

const ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const ROW = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fin = (n: unknown, lo: number, hi: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;

export const isAppSettingsSection = (v: unknown): v is AppSettingsSection => typeof v === "string" && (APP_SETTINGS_SECTIONS as readonly string[]).includes(v);
export const isPointPartId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** A part's label as the shell shows it: trimmed, 1 to 60 characters, no control or format characters. Null otherwise. */
export function cleanPointLabel(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.length <= POINT_PART_LIMITS.label && !HIDDEN.test(s) ? s : null;
}

const isRow = (r: unknown): r is string => typeof r === "string" && ROW.test(r);

/**
 * A part map entry, checked: null when the label or section is not valid. A row that is not a settings key is dropped, and so is any
 * entry of `rows` that is not one, repeats an earlier row or comes past `POINT_PART_ROWS_MAX`. With `rows` but no valid `row`, the
 * first valid entry of `rows` is the row.
 */
export function parsePointPartDef(v: unknown): PointPartDef | null {
  if (!isObj(v)) return null;
  const label = cleanPointLabel(v.label);
  if (!label || !isAppSettingsSection(v.section)) return null;
  if (v.section !== "settings") return { label, section: v.section };
  const all: string[] = [];
  const extra = Array.isArray(v.rows) ? v.rows.slice(0, POINT_PART_ROWS_MAX * 4) : [];
  for (const r of [v.row, ...extra]) if (isRow(r) && !all.includes(r) && all.length < POINT_PART_ROWS_MAX) all.push(r);
  const [row, ...rows] = all;
  return { label, section: v.section, ...(row ? { row } : {}), ...(rows.length ? { rows } : {}) };
}

/** Every settings row a part names, `row` first, as the panel lists them. Empty for a part with no row. */
export function pointPartRows(def: Pick<PointPartDef, "section" | "row" | "rows">): string[] {
  if (def.section !== "settings" || !def.row) return [];
  return [def.row, ...(def.rows ?? []).filter((r) => r !== def.row)].slice(0, POINT_PART_ROWS_MAX);
}

/** One reported part, checked. Null when anything in it is malformed; extra fields are dropped. */
export function parsePointPart(v: unknown): PointPart | null {
  if (!isObj(v) || !isPointPartId(v.id)) return null;
  const def = parsePointPartDef(v);
  const r = v.rect;
  const c = POINT_PART_LIMITS.coord;
  if (!def || !isObj(r) || !fin(r.x, -c, c) || !fin(r.y, -c, c) || !fin(r.w, 0, c) || !fin(r.h, 0, c)) return null;
  return { id: v.id, ...def, rect: { x: r.x, y: r.y, w: r.w, h: r.h } };
}

/** App → shell `point.part`: `seq` echoes the `point.at` it answers; `part` is null for no named part there. */
export interface PointPartMessage { type: "point.part"; seq: number; part: PointPart | null }

/** Check a `point.part` message's fields. Null (the message is dropped) when `seq` or a non-null `part` is malformed. */
export function parsePointPartMessage(d: unknown): PointPartMessage | null {
  if (!isObj(d) || !(Number.isInteger(d.seq) && fin(d.seq, 0, Number.MAX_SAFE_INTEGER))) return null;
  if (d.part === null) return { type: "point.part", seq: d.seq as number, part: null };
  const part = parsePointPart(d.part);
  return part ? { type: "point.part", seq: d.seq as number, part } : null;
}

/** Shell → app `point.at`: the point to look at, in the frame's viewport. Null when malformed. */
export function parsePointAt(d: unknown): { x: number; y: number; seq: number } | null {
  if (!isObj(d)) return null;
  const c = POINT_PART_LIMITS.coord;
  if (!fin(d.x, -c, c) || !fin(d.y, -c, c) || !(Number.isInteger(d.seq) && fin(d.seq, 0, Number.MAX_SAFE_INTEGER))) return null;
  return { x: d.x, y: d.y, seq: d.seq as number };
}

// Keyboard reach (round fourteen): Tab and the arrow keys step into an app's named parts, so the shell needs them all at once,
// not only the one under a point. Shell → app `point.list {seq}`; app → shell `point.parts {seq, parts}`: every named part on
// screen now, with its rect in the frame's viewport. Optional both ways, like `point.at`: an app that answers nothing is stepped
// over as one part, the pane.

/** The most parts one `point.parts` may list. A longer list is dropped whole. */
export const POINT_PARTS_MAX = 32;

/** App → shell `point.parts`: `seq` echoes the `point.list` it answers; `parts` are the app's named parts on screen. */
export interface PointPartsMessage { type: "point.parts"; seq: number; parts: PointPart[] }

/**
 * Check a `point.parts` message. Null (the message is dropped) when `seq` is malformed, `parts` is not an array, it holds more than
 * `POINT_PARTS_MAX` entries or any entry is malformed. A repeated id keeps its first entry.
 */
export function parsePointPartsMessage(d: unknown): PointPartsMessage | null {
  if (!isObj(d) || !(Number.isInteger(d.seq) && fin(d.seq, 0, Number.MAX_SAFE_INTEGER))) return null;
  if (!Array.isArray(d.parts) || d.parts.length > POINT_PARTS_MAX) return null;
  const parts: PointPart[] = [];
  const seen = new Set<string>();
  for (const raw of d.parts) {
    const p = parsePointPart(raw);
    if (!p) return null;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    parts.push(p);
  }
  return { type: "point.parts", seq: d.seq as number, parts };
}

/** Shell → app `point.list`: list every named part on screen. Null when malformed. */
export function parsePointList(d: unknown): { seq: number } | null {
  if (!isObj(d) || !(Number.isInteger(d.seq) && fin(d.seq, 0, Number.MAX_SAFE_INTEGER))) return null;
  return { seq: d.seq as number };
}

// The gesture over an app (round twenty-three): ⌘, (Ctrl+, off a Mac) over a part opens only that part's panel. Inside an app
// frame the shell sees no pointer moves, so when the frame forwards ⌘, as `shell.key` (./shellKeys) an app that named its parts
// adds `point`: whether the pointer is resting over this frame as a pointer that points (it moved here in the last
// `POINT_HOVER_FRESH_MS` and its last act was not a press), and the named part under it, if any. The position itself never leaves
// the frame, only the part the app already names to `point.at`. An app that named no parts adds nothing, as before.

/** How long a hover counts as pointing after the pointer last moved: the shell's rule, and the SDK's inside a frame. */
export const POINT_HOVER_FRESH_MS = 4000;

/** App → shell, with `shell.key {combo: "Mod+,"}`: is the pointer pointing here, and at which named part (null for none there). */
export interface ShellKeyPoint { here: boolean; part: PointPart | null }

/** Check `shell.key`'s `point`. Null (the shell goes by what it saw itself) when it is missing or malformed. */
export function parseShellKeyPoint(v: unknown): ShellKeyPoint | null {
  if (!isObj(v) || typeof v.here !== "boolean") return null;
  if (!v.here) return { here: false, part: null };
  if (v.part === null || v.part === undefined) return { here: true, part: null };
  const part = parsePointPart(v.part);
  return part ? { here: true, part } : null;
}

// The two-finger hold over an app (round thirty-one): on touch the gesture is the spec's two-finger long press, but touches inside an
// app frame never reach the shell. So the frame's SDK watches for it itself (every app, no opt-in): two fingers resting together for
// `POINT_HOLD_MS` without either drifting more than `POINT_HOLD_SLOP_PX`. It tells the shell app → shell `point.hold {seq, part}`:
// that a hold happened, and the named part between the fingers (exactly as in `point.part`), or `null` for none or an app that named
// no parts. The fingers' position never leaves the frame. With the lab on and nothing open, the shell opens that part's panel (or the
// pane's) and answers shell → app `point.held {seq}`, and only then does the frame keep the lifting fingers' click and context menu
// from its page for `POINT_HOLD_SWALLOW_MS`, so they press nothing under them. With the lab off the shell answers nothing and the
// frame keeps nothing back. A hold only opens a panel that shows; nothing is changed by it.

/** A two-finger long press: how long both fingers rest, and how far either may drift. The shell's own rule too. */
export const POINT_HOLD_MS = 550;
export const POINT_HOLD_SLOP_PX = 10;
/** After the shell opened a panel for a hold: how long the lifting fingers' click and context menu are kept from the page. */
export const POINT_HOLD_SWALLOW_MS = 800;

/** App → shell `point.hold`: two fingers held still over this frame; `part` is the named part between them, or null. */
export interface PointHoldMessage { type: "point.hold"; seq: number; part: PointPart | null }

/** Check a `point.hold` message. Null (the message is dropped) when `seq` or a non-null `part` is malformed. */
export function parsePointHoldMessage(d: unknown): PointHoldMessage | null {
  const m = parsePointPartMessage(d);
  return m ? { type: "point.hold", seq: m.seq, part: m.part } : null;
}

/** Shell → app `point.held`: the shell opened a panel for the hold with this `seq`. Null when malformed. */
export function parsePointHeld(d: unknown): { seq: number } | null {
  return parsePointList(d);
}

// "Change this…" (round forty-four): the hub's palette command for the part the person is working in, by the keyboard, so the panel
// is reachable without a pointer. When the keyboard was in an app frame, the shell asks that frame which named part holds focus:
// shell → app `point.focus {seq}`; an app that named its parts answers app → shell `point.focused {seq, part}` with the named part
// that holds (or contains) the focused element, exactly as in `point.part`, or `null` for none. Nothing about the focused element
// itself leaves the frame, only the part the app already names to `point.at`. Optional both ways: a frame that answers nothing is
// the pane, as before. The answer only decides which panel opens; nothing is changed by it.

/** App → shell `point.focused`: the named part that holds keyboard focus in this frame now, or null. */
export interface PointFocusedMessage { type: "point.focused"; seq: number; part: PointPart | null }

/** Check a `point.focused` message. Null (the message is dropped) when `seq` or a non-null `part` is malformed. */
export function parsePointFocusedMessage(d: unknown): PointFocusedMessage | null {
  const m = parsePointPartMessage(d);
  return m ? { type: "point.focused", seq: m.seq, part: m.part } : null;
}

/** Shell → app `point.focus`: which named part holds focus? Null when malformed. */
export function parsePointFocus(d: unknown): { seq: number } | null {
  return parsePointList(d);
}
