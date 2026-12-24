// "Open it where it lives": another app asks for one thing of yours by its id (CONTRACT § 3.8, the `show.note`, `show.task` and
// `show.event` intents). Your view only shows it, so no permission is asked: the app learns nothing but whether a view opened.
//
//   const id = shownId(mini.view.params, SHOW_NOTE);   // null when the view was opened for something else
//
// Pure: no host calls, so a view, a worker and a test can all use it.

export const SHOW_NOTE = "show.note";
export const SHOW_TASK = "show.task";
export const SHOW_EVENT = "show.event";
export type ShowIntent = typeof SHOW_NOTE | typeof SHOW_TASK | typeof SHOW_EVENT;

/** The longest id an app may ask for, in UTF-16 units. */
export const SHOWN_ID_MAX = 256;

/** The id asked for with `intent` in view params, or null. It came from another app: whether there is such a thing is yours to say. */
export function shownId(params: unknown, intent: ShowIntent): string | null {
  const p = params as { intent?: unknown; data?: { id?: unknown } | null } | null | undefined;
  const id = p?.intent === intent ? p.data?.id : undefined;
  return typeof id === "string" && id.length > 0 && id.length <= SHOWN_ID_MAX && !/\p{Cc}/u.test(id) ? id : null;
}
