// Region capture for Lasso (docs/superpowers/specs/2026-11-26-lasso-design.md, part 5; CONTRACT § 5 "Region capture"): the shell asks the
// frame under a dragged area for a picture of it with the command `lasso.capture` `{ rect }`; an app answers with `mini.ui.onCaptureArea`.
// An app with no handler answers `not_found` (the shell then says the app cannot share a picture yet).

/** The area to picture, in this frame's viewport, CSS pixels. */
export interface CaptureRect { x: number; y: number; w: number; h: number }
/** A picture: base64 without a `data:` prefix. The shell refuses other types, malformed base64 and anything over 3 MiB decoded. */
export interface CaptureImage { mediaType: "image/png" | "image/jpeg"; data: string }
export type CaptureAreaHandler = (rect: CaptureRect) => Promise<CaptureImage | null> | CaptureImage | null;

export interface CaptureAreaUi {
  /**
   * Answer "take a picture of this area" (the Lasso area picker, ⌘⇧2). Return `null` when this view cannot (private content, nothing on
   * screen there). Replaces an earlier handler; returns an unsubscribe function.
   */
  onCaptureArea(handler: CaptureAreaHandler): () => void;
}

/** The command the shell sends. */
export const CAPTURE_COMMAND = "lasso.capture";

/** The rect from a command's args, or null when it is not one (an area with no size is not an area). */
export function captureRectOf(args: unknown): CaptureRect | null {
  const r = (args as { rect?: unknown } | null | undefined)?.rect as Partial<CaptureRect> | undefined;
  if (!r || typeof r !== "object") return null;
  const { x, y, w, h } = r;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return (w as number) > 0 && (h as number) > 0 ? { x: x as number, y: y as number, w: w as number, h: h as number } : null;
}

export function makeCaptureArea(handle: (name: string, fn: (input: unknown) => unknown | Promise<unknown>) => () => void): CaptureAreaUi {
  return {
    onCaptureArea: (handler) => handle(CAPTURE_COMMAND, async (input) => {
      const rect = captureRectOf(input);
      return rect ? ((await handler(rect)) ?? null) : null;
    }),
  };
}
