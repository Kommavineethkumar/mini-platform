// Living seams (CONTRACT § 5, "Seam crossings"): an app frame tells the shell that something arrived in it from outside,
// pasted or dropped, so the shell can draw the seam between the pane it came from and this one. Only the kind of thing
// and how it came: never the text, the address, the file name or the picture. Shared by `@mini/sdk` (`mini.seam.crossed`)
// and the shell, which checks every message with `parseSeamCrossed`.

/** What kind of thing arrived. */
export type SeamCrossedKind = "text" | "link" | "file" | "image";
/** How it arrived. */
export type SeamCrossedVia = "paste" | "drop";

/** App → shell `seam.crossed`: `via` defaults to `"paste"`. */
export interface SeamCrossed { kind: SeamCrossedKind; via?: SeamCrossedVia }

export const SEAM_CROSSED_KINDS: readonly SeamCrossedKind[] = ["text", "link", "file", "image"];
export const SEAM_CROSSED_VIAS: readonly SeamCrossedVia[] = ["paste", "drop"];

/**
 * The message's fields, or null when `kind` is not one of the four or `via` is present and not one of the two. Any other
 * field is dropped, so content sent by mistake never goes further.
 */
export function parseSeamCrossed(raw: unknown): { kind: SeamCrossedKind; via: SeamCrossedVia } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = SEAM_CROSSED_KINDS.find((k) => k === r.kind);
  if (!kind) return null;
  if (r.via === undefined) return { kind, via: "paste" };
  const via = SEAM_CROSSED_VIAS.find((v) => v === r.via);
  return via ? { kind, via } : null;
}

// ---------------------------------------------------------------- where it came from

/**
 * App → shell `seam.lifted`: this frame put something on the clipboard (`copy`, a copy or cut with something selected, or a
 * Clipboard API write) or started a drag (`drag`), or a drag it started has ended (`drag` with `ended: true`). Nothing about
 * what: no kind, no content. The SDK sends it by itself from every app frame. The shell keeps only the latest of each, for
 * the pane, and uses it to tell a paste or drop from another Mini pane from one that came from outside Mini.
 */
export type SeamLiftedVia = "copy" | "drag";
export interface SeamLifted { via: SeamLiftedVia; ended?: true }

export const SEAM_LIFTED_VIAS: readonly SeamLiftedVia[] = ["copy", "drag"];

/** The message's fields, or null when `via` is not one of the two. `ended` counts only as `true` on a drag; any other field is dropped. */
export function parseSeamLifted(raw: unknown): { via: SeamLiftedVia; ended: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const via = SEAM_LIFTED_VIAS.find((v) => v === r.via);
  if (!via) return null;
  return { via, ended: via === "drag" && r.ended === true };
}
