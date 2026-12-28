// What other apps hand to "Add to a task": the `task.link` intent (CONTRACT § 3.8; `@mini/sdk/taskLink` builds one), and what came
// with `share.url` or `share.text` (arrive.ts) when the person wants it on a task that is there. Which app a thing belongs to is
// only what Mini says (`from`): a name or an id in the data is not read.
// Nothing is kept from here; AddWork.tsx asks which task first.
import { parseIntentBack } from "@mini/sdk";
import { sourceUrl } from "@mini/sdk/source";
import { TASK_LINK_INTENT, taskLinkTitle } from "@mini/sdk/taskLink";
import { WORK_APPS, readBack, rec, siteOf } from "./linkedWork";
import type { Work, WorkApp } from "./linkedWork";
import type { Arrival } from "./arrive";
import { mayLink, readPrivateBack, recordOf } from "./privateWork";
import type { AnyWork, PrivateWork } from "./privateWork";

/** Not Schedule: what it sends this way may be an Only me event, and nothing here can tell. It is shared by its own "Add to a task…" (linkedWork.ts). */
const SHARED = new Map<string, WorkApp>(Object.entries(WORK_APPS).flatMap(([key, app]) => (key === "schedule" ? [] : [[app.id, key as WorkApp]])));

/**
 * The thing `back` opens in `app`: shared for the four apps whose things a team can open and for a shared record of a made app, private for any other. Null when the app
 * or the way back cannot be used. A page's address is first rid of a session, a password and trackers.
 */
export function thingIn(app: unknown, back: unknown): Pick<Work, "from" | "back"> | Pick<PrivateWork, "app" | "back"> | null {
  const way = parseIntentBack(back);
  if (!way || !mayLink(app)) return null;
  const from = SHARED.get(app);
  if (!from) {
    const mine = readPrivateBack(app, way), record = mine && recordOf({ app, title: "", back: mine });
    // A record its app shares with the whole workspace is everyone's here too.
    return record ? { from: "made", back: record } : mine && { app, back: mine };
  }
  const params = from === "browser" && typeof way.params.url === "string" ? { ...way.params, url: sourceUrl(way.params.url) } : way.params;
  const read = way.view === "main" ? readBack(from, params) : null;
  return read && { from, back: read };
}

export type TaskLinkRead = { ok: true; work: AnyWork } | { ok: false; message: string };
export const UNREADABLE = "Board could not read what was sent, so nothing was added. Try again from the app you came from.";

/** View params that carry the intent, or null for any others. */
export function taskLinkParams(params: unknown): Record<string, unknown> | null {
  const p = rec(params);
  return p?.intent === TASK_LINK_INTENT ? p : null;
}

export function readTaskLink(params: Record<string, unknown>): TaskLinkRead {
  const data = rec(params.data);
  const title = taskLinkTitle(data?.title), thing = thingIn(params.from, data?.back);
  if (!title || !thing) return { ok: false, message: UNREADABLE };
  return { ok: true, work: { ...thing, title } as AnyWork };
}

/** What was sent as a new task, as a link instead: the web page, else the thing its app can open again. Null when it is neither. */
export function thingSent(a: Pick<Arrival, "from" | "title" | "page">): AnyWork | null {
  if (a.page !== undefined) {
    const url = sourceUrl(a.page);
    return url ? { from: "browser", title: taskLinkTitle(a.title) || pageTitle(url), back: { url } } : null;
  }
  const thing = a.from.back && thingIn(a.from.app, a.from.back), title = taskLinkTitle(a.from.title) || taskLinkTitle(a.title);
  return thing && title ? { ...thing, title } as AnyWork : null;
}

/** A page without a title is called by where it is. */
export const pageTitle = (url: string): string => taskLinkTitle(`${siteOf(url)}${new URL(url).pathname.replace(/\/$/, "")}`);
