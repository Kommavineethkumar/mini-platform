// The links in an event's notes, opened together with the way back to the event (Labs, Open links together; docs/design/open-links.md).
// While the shell says the lab is on, the event dialog's "Open 3 links in a new group" hands them to the Browser as `open.links`, so the
// tab group knows which event it is from and the same event opens the same group again. With the lab off, for a new event not saved
// yet, and for a single link, the dialog opens them as it always has (openLinks.ts).
import { openLinksLab } from "@mini/kit";
import { openLinks, type MiniIntents } from "@mini/sdk";
import type { OpenedLinks } from "./openLinks";

type Open = (urls: string[], name: string, current: () => boolean) => Promise<OpenedLinks>;

/** `usual`, or, while the lab is on, the hand-off that names the event on the day it was opened for (openAt.ts reads it back). */
export function withWayBack(usual: Open, event: { eventId: string; day: string }, m: { intents: Pick<MiniIntents, "send"> }): Open {
  return async (urls, name, current) => {
    if (!openLinksLab.on || urls.length < 2) return usual(urls, name, current);
    await openLinks(m, { title: name, links: urls.map((url) => ({ url })), back: { view: "main", params: { eventId: event.eventId, day: event.day } } });
    // The Browser says what it opened, and Mini says why it could not: the dialog has nothing to add.
    return { opened: 0, failed: 0, grouped: 0, stale: true };
  };
}
