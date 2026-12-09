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
