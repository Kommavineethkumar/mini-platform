// What a reminder is about: a note, a file, a chat or a page that its notice and its row can open again. Read the same way by the app
// that keeps it, by the window that opens it and by a paired phone that puts it back.

export interface ReminderAbout {
  /** The app that shows it. */
  app: string;
  view?: string;
  /** The view params that show exactly it. */
  params?: Record<string, unknown>;
  /** A web page: opened by its address, since its tab may be closed by then. */
  url?: string;
  /** Where it is kept, for a window that has another workspace in front. */
  workspace?: string;
}
const APP = /^[a-z0-9][a-z0-9._-]{0,99}$/i, SHORT = /^[^\s]{1,128}$/;
const PARAMS_MAX = 4_000, URL_MAX = 2_000;

/** Only what is known of it, or undefined when it is nothing that can be opened. */
export function readAbout(v: unknown): ReminderAbout | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const a = v as Record<string, unknown>;
  if (typeof a.app !== "string" || !APP.test(a.app)) return undefined;
  const url = typeof a.url === "string" && a.url.length <= URL_MAX && /^https?:\/\/[^\s]+$/i.test(a.url) ? a.url : undefined;
  const params = a.params && typeof a.params === "object" && !Array.isArray(a.params) && JSON.stringify(a.params).length <= PARAMS_MAX ? (a.params as Record<string, unknown>) : undefined;
  if (!url && !params) return undefined;
  return {
    app: a.app, ...(typeof a.view === "string" && SHORT.test(a.view) ? { view: a.view } : {}), ...(url ? { url } : { params }),
    ...(typeof a.workspace === "string" && SHORT.test(a.workspace) ? { workspace: a.workspace } : {}),
  };
}
