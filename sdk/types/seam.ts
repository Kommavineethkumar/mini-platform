// Living seams (CONTRACT § 5, "Seam crossings"): an app frame tells the shell that something arrived in it from outside,
// pasted or dropped, so the shell can draw the seam between the pane it came from and this one. Only the kind of thing
// and how it came: never the text, the address, the file name or the picture. Shared by `@mini/sdk` (`mini.seam.crossed`)
// and the shell, which checks every message with `parseSeamCrossed`.

/** What kind of thing arrived. */
export type SeamCrossedKind = "text" | "link" | "file" | "image";
/** How it arrived. */
export type SeamCrossedVia = "paste" | "drop";

/**
 * App → shell `seam.crossed`: `via` defaults to `"paste"`. `landing` is the app's own name for where it put what arrived
 * (a token, ids only, `SEAM_LANDING`), given only when the app can take it back out: the shell then offers "Undo" on that
 * crossing in the seam's ledger and, only on the person's press, sends that frame the command `seam.undo {landing}`.
 */
export interface SeamCrossed { kind: SeamCrossedKind; via?: SeamCrossedVia; landing?: string }

/** What a landing token may be: 1 to 64 letters, digits, `_`, `-` and `.`, so no words, address or path can ride in it. */
export const SEAM_LANDING = /^[A-Za-z0-9_.-]{1,64}$/;

/** The landing token, or null when it is not one. */
export function parseSeamLanding(raw: unknown): string | null {
  return typeof raw === "string" && SEAM_LANDING.test(raw) ? raw : null;
}

/** Shell → app command name: take back out what arrived at `landing` (`{ landing }`), if it is still there as it landed. */
export const SEAM_UNDO = "seam.undo";

export const SEAM_CROSSED_KINDS: readonly SeamCrossedKind[] = ["text", "link", "file", "image"];
export const SEAM_CROSSED_VIAS: readonly SeamCrossedVia[] = ["paste", "drop"];

/**
 * The message's fields, or null when `kind` is not one of the four or `via` is present and not one of the two. `landing`
 * is kept only when `parseSeamLanding` takes it (a bad one is dropped, not the message). Any other field is dropped, so
 * content sent by mistake never goes further.
 */
export function parseSeamCrossed(raw: unknown): { kind: SeamCrossedKind; via: SeamCrossedVia; landing?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = SEAM_CROSSED_KINDS.find((k) => k === r.kind);
  if (!kind) return null;
  const via = r.via === undefined ? "paste" : SEAM_CROSSED_VIAS.find((v) => v === r.via);
  if (!via) return null;
  const landing = parseSeamLanding(r.landing);
  return landing ? { kind, via, landing } : { kind, via };
}

// ---------------------------------------------------------------- where it came from

/**
 * App → shell `seam.lifted`: this frame put something on the clipboard (`copy`, a copy or cut with something selected, or a
 * Clipboard API write) or started a drag (`drag`), or a drag it started has ended (`drag` with `ended: true`). Nothing about
 * what: no kind, no content. The SDK sends it by itself from every app frame. The shell keeps only the latest of each, for
 * the pane, and uses it to tell a paste or drop from another Mini pane from one that came from outside Mini.
 */
export type SeamLiftedVia = "copy" | "drag";
export interface SeamLifted { via: SeamLiftedVia; ended?: true; place?: SeamPlace }

/**
 * Where in the app a copy or drag came from, so the seam's ledger can ask the app to show that place again: the app's own
 * view params for it (CONTRACT § 5, `view.params`), ids only. At most four fields; a key is a short identifier, a value a
 * number, a boolean or a short token of letters, digits, `_`, `-` and `.` (no spaces, slashes or `@`), so no words, address
 * or file path can ride in it. The shell hands it back only to the pane that lifted, and only on the person's press.
 */
export type SeamPlace = Record<string, string | number | boolean>;

export const SEAM_PLACE_MAX_FIELDS = 4;
export const SEAM_PLACE_VALUE_MAX = 64;
const PLACE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const PLACE_TOKEN = /^[A-Za-z0-9_.-]+$/;

/** A clean copy of a place, or null when it is not one (see `SeamPlace`). Never throws. */
export function parseSeamPlace(raw: unknown): SeamPlace | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (!entries.length || entries.length > SEAM_PLACE_MAX_FIELDS) return null;
  const out: SeamPlace = {};
  for (const [k, v] of entries) {
    if (!PLACE_KEY.test(k)) return null;
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
    else if (typeof v === "string" && v.length > 0 && v.length <= SEAM_PLACE_VALUE_MAX && PLACE_TOKEN.test(v)) out[k] = v;
    else return null;
  }
  return out;
}

export const SEAM_LIFTED_VIAS: readonly SeamLiftedVia[] = ["copy", "drag"];

/**
 * The message's fields, or null when `via` is not one of the two. `ended` counts only as `true` on a drag; `place` is kept
 * only on a copy or a drag that starts, and only when `parseSeamPlace` takes it (a bad place is dropped, not the message);
 * any other field is dropped.
 */
export function parseSeamLifted(raw: unknown): { via: SeamLiftedVia; ended: boolean; place?: SeamPlace } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const via = SEAM_LIFTED_VIAS.find((v) => v === r.via);
  if (!via) return null;
  const ended = via === "drag" && r.ended === true;
  const place = ended ? null : parseSeamPlace(r.place);
  return place ? { via, ended, place } : { via, ended };
}
