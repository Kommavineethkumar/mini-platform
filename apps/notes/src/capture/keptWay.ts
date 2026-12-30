// The way back a new note keeps when another app makes it with `notes.create.v1` (Canvas, "Write up as a note"): the worker's half of
// wayBack.ts, which the capture sheet uses. It is kept beside the note on this device, so the note shows "From Canvas: Harbours" and one
// press opens that board; the note's text only says it in words. Pure: worker.ts writes what this answers.
//
// The app is the caller the host vouched for, never a name in the data, and the way is kept only for an app: an agent's run or the
// person has no view to go back to. Untrusted otherwise: a view's name and params of at most 4 KB, or it is as if none was given.
import { APP_ID } from "../core";
import { appLabel, type Capture } from "./capture";

const MOST_BYTES = 4096;
const words = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** What `wayKey` holds for a new note, as wayBack.ts reads it; null when there is no way back to keep. `title`: the note's own, for an
 *  app that gives the thing no name beside it (Files sends a file's name as the note's words). */
export function wayOfCreate(input: { back?: unknown; app?: unknown; sourceTitle?: unknown } | null | undefined, actor: unknown, title = ""): { v: 1; list: unknown[] } | null {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined, back = input?.back as { view?: unknown; params?: unknown } | null | undefined;
  if (a?.kind !== "app" || typeof a.appId !== "string" || a.appId === APP_ID || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(a.appId)) return null;
  if (!back || typeof back !== "object" || typeof back.view !== "string" || !back.view.trim() || back.view.length > 64) return null;
  if (!back.params || typeof back.params !== "object" || Array.isArray(back.params)) return null;
  const params = JSON.stringify(back.params);
  if (params.length > MOST_BYTES) return null;
  const name = appLabel({ fromApp: a.appId } as Capture) || words(input?.app, 40);
  return name ? { v: 1, list: [{ app: a.appId, name, title: words(input?.sourceTitle, 160) || words(title, 160), view: back.view, params: JSON.parse(params) }] } : null;
}
