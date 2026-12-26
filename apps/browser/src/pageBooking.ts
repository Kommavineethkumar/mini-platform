// A booking on a page, for "Add from this page…" (pageAdd.ts): the live half (the page script is core/pageBookingScript.ts, the rules
// core/pageBooking.ts). The page in front is read once, on this computer, when the person asks, and what it says of a flight, a train,
// a stay or a ticket goes to the app that takes `pick.booking` (docs/CONTRACT.md § 3.8). There they check it in a form. Nothing is
// stored here, no model is asked, and nothing is added by sending it.
//
// It follows the rule of every exit of the Browser (docs/design/cross-app-flow.md), as pageDates.ts does: a private tab is refused
// before anything of it is read, and a page that changed while it was being read is not handed over.
import { hasBooking, needsLines, readPageBookings, type PageBookings } from "./core/pageBooking";
import { pageBookingScript } from "./core/pageBookingScript";
import { urlLooksSecret } from "./core/share";
import type { PageActionSource } from "./integrations";
import { addOne, handTo, readOnce, type Read } from "./pageDates";

const bare = (url: string): string => url.replace(/#.*$/, "");

/** What goes to Trips: exactly these fields. An address that looks like it carries a sign-in goes without its query, and says so: Trips then does not offer to watch it. */
export function bookingToSend(page: { url: string; title: string }, b: PageBookings) {
  const cut = urlLooksSecret(page.url), url = cut ? page.url.replace(/[?#].*$/, "") : bare(page.url);
  return {
    title: page.title.slice(0, 200), url, ...(cut ? { cut: true as const } : {}), bookings: b.bookings, ...(needsLines(b) ? { lines: b.lines } : {}), ...(b.lang ? { lang: b.lang } : {}),
    back: { view: "main", params: { url } },
  };
}

export const readBooking = (source: PageActionSource): Promise<Read<PageBookings>> => readOnce(source, pageBookingScript(), readPageBookings);
export const sendBooking = (page: { url: string; title: string }, found: PageBookings): Promise<boolean> =>
  handTo({ intent: "pick.booking", data: bookingToSend(page, found) }, { none: "Update Trips in the Library to add bookings from a page.", failed: "Mini couldn’t open Trips. Try again." });

export const addPageBooking = (tabId: string): Promise<void> => addOne(tabId, { read: readBooking, has: hasBooking, none: "No booking was found on this page.", send: sendBooking });
