// "Use what's on this page" (Labs), the live half: the page script is core/pageOffersScript.ts, the rules core/pageOffers.ts, the
// panel ui/PageOffersDialog.tsx, the way in offersOpen.ts. The page is read when the person opens the panel, and again only when they
// ask again. What was read lives in the open panel alone; it leaves the Browser only by the person's press on one row, through the
// standard intents, and the app that gets it shows its own form before it saves anything.
import { readOffers, sendOf, type Offer, type OfferKind, type OfferPage } from "./core/pageOffers";
import { pageOffersScript } from "./core/pageOffersScript";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "./integrations";
import { mini } from "./mini";
import { offersOn } from "./offersOpen";
import { evalIn } from "./pages";
import { readPageTables, sameAddress } from "./pageTables";
import { tabs } from "./state";

export type OffersRead =
  | { state: "ready"; source: PageActionSource; page: OfferPage; offers: Offer[]; more: number }
  | { state: "loading" | "failed" | "changed" | "gone" };

/** A page that takes longer than this to answer will not. */
const ANSWER_MS = 15_000;
/** Not the person's page to hand on or to copy from. Asked again before anything is read or sent: an agent can take a tab over. */
const byAgent = (tabId: string): boolean => tabs.peek().tabs.some((t) => t.id === tabId && t.agent);

/** Read what the tab's page offers. The answer counts only for the very page that was asked: one that moved on meanwhile is "changed". */
export async function readPageOffers(tabId: string, now = Date.now()): Promise<OffersRead> {
  const source = capturePageActionSource(tabId);
  if (!source) return { state: "gone" };
  if (!offersOn.peek() || byAgent(tabId)) return { state: "failed" };
  if (source.loading) return { state: "loading" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
  const [raw, tables] = await Promise.all([
    Promise.race([evalIn<unknown>(tabId, pageOffersScript()).catch(() => null), late]).finally(() => clearTimeout(timer)),
    // A page whose tables can't be read may still say when the workshop is.
    readPageTables(tabId).catch(() => null),
  ]);
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  if (!isCurrentPageActionSource(source)) return { state: "changed" };
  const read = byAgent(tabId) ? null : readOffers(raw, tables?.state === "ready" ? tables.tables : [], now);
  if (!read) return { state: "failed" };
  if (!sameAddress(read.url, source.url)) return { state: "changed" };
  return { state: "ready", source, page: read.page, offers: read.offers, more: read.more };
}

// ---------------------------------------------------------------- which app takes what

/**
 * The app that keeps each kind of thing, and since which version it takes it. Mini tells an app which others are installed, but not
 * which intents they handle (HOST_API, `GET /apps`: id and version), so this is written down here. Only used to decide whether a row
 * has a button: the thing itself always goes through the standard intent, where the person picks who gets it.
 */
const KEEPERS: Record<OfferKind | "trip", { app: string; since: string }> = {
  event: { app: "dev.mini.schedule", since: "0.19.0" }, // the first Schedule that may take create.event; 0.18.0 does not
  recipe: { app: "dev.mini.cookbook", since: "0.4.0" },
  contact: { app: "dev.mini.people", since: "0.2.0" },
  place: { app: "dev.mini.trips", since: "0.2.0" },
  trip: { app: "dev.mini.trips", since: "0.2.0" },
  table: { app: "dev.mini.notes", since: "1.0.0" },
};
export type Keeper = keyof typeof KEEPERS;
const APPS_PATH = "/api/v1/apps?context=current";

/** Whether version `a` is `b` or later. A version that is not three numbers counts as older. */
export function notOlder(a: unknown, b: string): boolean {
  const read = (v: unknown) => /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})/.exec(typeof v === "string" ? v : "")?.slice(1).map(Number), x = read(a), y = read(b) ?? [];
  if (!x) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return true;
}
/** What the apps here take. Nothing when the list can't be read: every row can still be copied. */
export async function keepersHere(): Promise<ReadonlySet<Keeper>> {
  try {
    const list = await mini.request<unknown>("GET", APPS_PATH);
    if (!Array.isArray(list)) return new Set();
    const here = new Map(list.flatMap((a: { id?: unknown; version?: unknown; enabled?: unknown } | null) => (typeof a?.id === "string" && a.enabled !== false ? [[a.id, a.version] as const] : [])));
    return new Set((Object.keys(KEEPERS) as Keeper[]).filter((k) => here.has(KEEPERS[k].app) && notOlder(here.get(KEEPERS[k].app), KEEPERS[k].since)));
  } catch { return new Set(); }
}

// ---------------------------------------------------------------- handing on

export type Handed = "sent" | "cancelled" | "none" | "failed" | "changed";
/**
 * Hand one thing on. `choose` for shared text: "Always use this" may name an app for any text at all, and a recipe must not land in
 * Notes without a word because of it. An event has one kind of keeper, so a remembered choice for it is what the person wants.
 */
export async function handOn(source: PageActionSource, page: OfferPage, offer: Offer, as: "own" | "place" = "own"): Promise<Handed> {
  if (source.private || byAgent(source.tabId) || !offersOn.peek()) return "failed";
  if (!isCurrentPageActionSource(source)) return "changed";
  const send = sendOf(offer, page, Date.now(), as);
  if (!send) return "failed";
  try {
    const r = await (send.intent === "share.text" ? mini.intents.send({ ...send, choose: true }) : mini.intents.send(send));
    // "pending": the app waits for the person's yes in Requests, and Mini says so.
    return r.ok || r.status === "pending" ? "sent" : r.status === "cancelled" ? "cancelled" : r.status === "none" ? "none" : "failed";
  } catch { return "failed"; }
}
