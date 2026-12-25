// "Add from this page…", the live half: read the page once for everything this Mini can take from it, and go straight to the form
// when it holds one thing. With several, the panel lists them (ui/PageOffersDialog.tsx). What counts as one thing is core/pageAdd.ts.
// Each kind keeps its own reader and its own way out: pageDates.ts, pageBooking.ts and, with the Labs switch, pageOffers.ts.
import { localDay } from "@mini/sdk/days";
import { heldOn, type Held } from "./core/pageAdd";
import type { Offer, OfferPage } from "./core/pageOffers";
import { shareData } from "./core/share";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "./integrations";
import { quietToast } from "./live";
import { handed, offersOn, offersTab } from "./offersOpen";
import { readBooking, sendBooking } from "./pageBooking";
import { CANT_READ, PRIVATE, STILL_LOADING, canTakeBooking, canTakeDates, readDates, sendDates, type Read } from "./pageDates";
import { handOn, keepersHere, readPageOffers } from "./pageOffers";
import { engineInfoOfTab, pages } from "./pages";
import { tabs } from "./state";

export type PageRead =
  | ({ state: "ready"; source: PageActionSource; page: OfferPage; offers: Offer[]; more: number } & Held)
  | { state: "loading" | "failed" | "changed" | "gone" };

const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
const canRead = (tabId: string) => { const a = [tabOf(tabId), pages.peek()[tabId], engineInfoOfTab(tabId)] as const; return { dates: canTakeDates(...a), booking: canTakeBooking(...a), offers: offersOn.peek() }; };
const foundIn = <T>(r: Read<T> | null): T | null => (r?.state === "ready" ? r.found : null);

/** Read the tab's page for whatever can be taken from it here. The scripts only read, and nothing leaves the Browser by it. */
export async function readPage(tabId: string, now = Date.now()): Promise<PageRead> {
  const source = capturePageActionSource(tabId);
  if (!source) return { state: "gone" };
  if (tabOf(tabId)?.agent) return { state: "failed" };
  if (source.loading) return { state: "loading" };
  const can = canRead(tabId);
  const [dates, booking, rest] = await Promise.all([can.dates ? readDates(source) : null, can.booking ? readBooking(source) : null, can.offers ? readPageOffers(tabId, now) : null]);
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  const all = [dates, booking, rest].filter((r) => r !== null);
  if (!isCurrentPageActionSource(source) || all.some((r) => r.state === "changed")) return { state: "changed" };
  if (tabOf(tabId)?.agent || !all.some((r) => r.state === "ready")) return { state: "failed" };
  const offers = rest?.state === "ready" ? rest : null, tab = tabOf(tabId), page = offers?.page ?? { url: source.url, title: tab?.title ?? "" };
  const held = heldOn({ dates: foundIn(dates), booking: foundIn(booking), offers: offers?.offers ?? [], today: localDay(now), dayOf: localDay });
  return { state: "ready", source, page, offers: offers?.offers ?? [], more: offers?.more ?? 0, ...held };
}

/** What Mini looks for on this page, in words: only what it can take here. */
export function looksFor(tabId: string): string {
  const can = canRead(tabId), kinds = [can.dates && "dates", can.booking && "bookings", ...(can.offers ? ["events", "recipes", "people and businesses", "addresses", "subscriptions", "bills", "tables"] : [])].filter((k) => typeof k === "string");
  return `Mini looks for ${kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}` : kinds[0] ?? "dates and bookings"}.`;
}

/** Hand on the page's dates or its booking. False when the page has moved on or no app opened. */
export async function handHeld(source: PageActionSource, what: { dates: NonNullable<Held["dates"]> } | { booking: NonNullable<Held["booking"]> }): Promise<"sent" | "changed" | "failed"> {
  const tab = tabOf(source.tabId), page = tab && !tab.private && !tab.agent ? shareData(tab) : null;
  if (!isCurrentPageActionSource(source)) return "changed";
  if (!page) return "failed";
  const from = { url: page.url, title: page.title ?? "" };
  return (await ("dates" in what ? sendDates(from, what.dates) : sendBooking(from, what.booking))) ? "sent" : "failed";
}

/** One thing whose app is here, and that has one place to go. A table has several, and what is over or called off is only copied. */
async function goesStraight(o: Offer): Promise<boolean> {
  if (o.kind === "table" || (o.kind === "event" && (!!o.past || o.status === "cancelled"))) return false;
  return (await keepersHere()).takes.has(o.kind);
}

/** After this long without an answer, say that Mini is at it. */
const SLOW_MS = 1200;
let reading = false;
export async function addFromPage(tabId: string): Promise<void> {
  const tab = tabOf(tabId);
  if (!tab || tab.agent || reading) return;
  const list = async (read?: PageRead & { state: "ready" }) => {
    const here = read && await keepersHere();
    if (offersTab.peek() !== tabId) handed.list = read && here && { read, here };
    offersTab.value = tabId;
  };
  // In a private tab the panel copies, and hands nothing on: it says so itself.
  if (tab.private) { if (offersOn.peek()) await list(); else quietToast(PRIVATE); return; }
  reading = true;
  const slow = setTimeout(() => quietToast("Reading this page…"), SLOW_MS);
  try {
    const r = await readPage(tabId);
    if (r.state !== "ready") { if (r.state !== "gone") quietToast(r.state === "loading" ? STILL_LOADING : r.state === "changed" ? pageActionChanged : CANT_READ); return; }
    const [one] = r.offers, things = r.offers.length + (r.dates ? 1 : 0) + (r.booking ? 1 : 0);
    if (!things) { quietToast(`Nothing to add was found on this page. ${looksFor(tabId)}`); return; }
    if (things > 1) { await list(r); return; }
    if (r.dates) await handHeld(r.source, { dates: r.dates });
    else if (r.booking) await handHeld(r.source, { booking: r.booking });
    else if (one && await goesStraight(one)) {
      const did = (await handOn(r.source, r.page, one)).did;
      // No app took it, or it could not be opened: the list still has it, to try again or to copy.
      if (did === "none" || did === "failed") await list(r);
      else if (did === "changed") quietToast(pageActionChanged);
    } else await list(r);
  } finally { clearTimeout(slow); reading = false; }
}
