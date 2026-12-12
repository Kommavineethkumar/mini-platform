// A real Copy (Passing paper, labs; CONTRACT § 5, "Duplicating what a pane shows"). When the person presses Copy to pass a pane to
// another Room or window, the shell asks the app behind the pane for a duplicate of what the pane shows: shell → app
// `command view.duplicate {params}` (the pane's view params as the shell has them; the app may go by what it shows instead). An app
// that can duplicate makes the new item and answers `commandResult {output: {params, title}}`: the view params that open the copy,
// and what to call it. `output: null` says there is nothing to duplicate here. The Copy pane then opens the copy.
//
// Optional both ways: an app with no handler (an older SDK, or one that never registered) answers `not_found`, or nothing, and the
// Copy pane opens the same item, as before. The shell sends it only on the person's press of Copy, never by itself.
//
// Undo of such a Copy takes the pane away and then offers, on a second press, to delete the new item: shell → app
// `command view.duplicate.discard {params}` with the params the app answered. The app deletes only an item it made by
// `view.duplicate` and only while it is unchanged (Notes moves it to Trash), and answers `{deleted, reason?}`.
// Duplicating never deletes or sends anything. Shared by the SDK (which checks every answer before it leaves) and the shell
// (which checks it again on arrival).

/** Shell → app: duplicate what the pane shows. */
export const VIEW_DUPLICATE = "view.duplicate";
/** Shell → app, only on the person's second press after Undo: delete the copy that `view.duplicate` made, if it is unchanged. */
export const VIEW_DUPLICATE_DISCARD = "view.duplicate.discard";

export const DUPLICATE_LIMITS = { title: 120, reason: 200, paramsBytes: 8 * 1024 } as const;

/** The args of both commands: the pane's view params (`view.duplicate`), or the copy's params as the app answered them (`discard`). */
export interface DuplicateRequest { params: Record<string, unknown> | null }

/** App → shell, the answer to `view.duplicate`: the params that open the copy, and its name ("Copy of Queue notes"). */
export interface DuplicateAnswer { params: Record<string, unknown>; title: string }

/** App → shell, the answer to `view.duplicate.discard`. `reason`: why it was not deleted, in the app's plain words. */
export interface DiscardAnswer { deleted: boolean; reason?: string }

const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A plain line of text, trimmed, 1 to `max` characters, with no control, format or direction characters. Null otherwise. */
export function cleanDuplicateText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s && s.length <= max && !HIDDEN.test(s) ? s : null;
}

/** View params as plain JSON: an object, not empty, at most `DUPLICATE_LIMITS.paramsBytes` as JSON. A fresh copy, or null. */
export function cleanDuplicateParams(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  let text: string;
  try { text = JSON.stringify(v); } catch { return null; }
  if (typeof text !== "string" || text.length > DUPLICATE_LIMITS.paramsBytes) return null;
  const back = JSON.parse(text) as unknown;
  return isObj(back) && Object.keys(back).length > 0 ? back : null;
}

/**
 * Check an answer to `view.duplicate`. Null when there is no duplicate: `null` (nothing to duplicate here) or anything malformed
 * (no params, params that are not a small plain object, an empty or long title). Extra fields are dropped.
 */
export function parseDuplicateAnswer(v: unknown): DuplicateAnswer | null {
  if (!isObj(v)) return null;
  const params = cleanDuplicateParams(v.params);
  const title = cleanDuplicateText(v.title, DUPLICATE_LIMITS.title);
  return params && title ? { params, title } : null;
}

/** Check an answer to `view.duplicate.discard`. Anything but `deleted: true` reads as not deleted; a bad reason is dropped. */
export function parseDiscardAnswer(v: unknown): DiscardAnswer {
  if (!isObj(v) || v.deleted !== true) {
    const reason = isObj(v) ? cleanDuplicateText(v.reason, DUPLICATE_LIMITS.reason) : null;
    return reason ? { deleted: false, reason } : { deleted: false };
  }
  return { deleted: true };
}

/** The args the app receives with either command: `{params}`, the params checked (null when they are not small plain JSON). */
export function parseDuplicateRequest(v: unknown): DuplicateRequest {
  return { params: isObj(v) ? cleanDuplicateParams(v.params) : null };
}
