// "Add a booking to Trips": the live half (the page script is core/pageBookingScript.ts, the rules core/pageBooking.ts). The page in
// front is read once, on this computer, when the person asks, and what it says of a flight, a train, a stay or a ticket goes to the app
// that takes `pick.booking` (docs/CONTRACT.md § 3.8). There they check it in a form. Nothing is stored here, no model is asked, and
// nothing is added by sending it.
//
// It follows the rule of every exit of the Browser (docs/design/cross-app-flow.md), as pageDates.ts does: a private tab is refused
// before anything of it is read, and a page that changed while it was being read is not handed over.
import { hasBooking, needsLines, readPageBookings, type PageBookings } from "./core/pageBooking";
import { pageBookingScript } from "./core/pageBookingScript";
import { shareData, urlLooksSecret } from "./core/share";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "./integrations";
import { quietToast } from "./live";
import { mini } from "./mini";
import { evalIn } from "./pages";
import { tabs } from "./state";

const PRIVATE = "Private pages are not shared with other apps.";
/** A page that takes longer than this to answer will not. */
const ANSWER_MS = 15_000;
const bare = (url: string): string => url.replace(/#.*$/, "");

/** What goes to Trips: exactly these fields. An address that looks like it carries a sign-in goes without its query, and says so: Trips then does not offer to watch it. */
export function bookingToSend(page: { url: string; title: string }, b: PageBookings) {
  const cut = urlLooksSecret(page.url), url = cut ? page.url.replace(/[?#].*$/, "") : bare(page.url);
  return {
    title: page.title.slice(0, 200), url, ...(cut ? { cut: true as const } : {}), bookings: b.bookings, ...(needsLines(b) ? { lines: b.lines } : {}), ...(b.lang ? { lang: b.lang } : {}),
    back: { view: "main", params: { url } },
  };
}

let reading = false;
export async function addPageBooking(tabId: string): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.agent || reading) return;
  if (tab.private) { quietToast(PRIVATE); return; }
  const source = capturePageActionSource(tabId), page = shareData(tab);
  if (!source || !page) return;
  if (source.loading) { quietToast("Wait for this page to finish loading, then try again."); return; }
  reading = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const slow = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
    const raw = await Promise.race([evalIn<unknown>(tabId, pageBookingScript()).catch(() => null), slow]);
    if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
    const found = readPageBookings(raw);
    if (!found) { quietToast("Mini couldn’t read this page. Try again in a moment."); return; }
    if (bare(found.url) !== bare(source.url)) { quietToast(pageActionChanged); return; }
    if (!hasBooking(found)) { quietToast("No booking was found on this page."); return; }
    const sent = await mini.intents.send({ intent: "pick.booking", data: bookingToSend({ url: page.url, title: page.title ?? "" }, found) });
    if (sent.ok || sent.status === "cancelled") return;
    quietToast(sent.status === "none" ? "Update Trips in the Library to add bookings from a page." : "Mini couldn’t open Trips. Try again.");
  } catch { quietToast("Mini couldn’t open Trips. Try again."); }
  finally { clearTimeout(timer); reading = false; }
}
