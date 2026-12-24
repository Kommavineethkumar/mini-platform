// "Add from this page" (Labs), the live half: the page script is core/pageOffersScript.ts, the rules core/pageOffers.ts, the
// panel ui/PageOffersDialog.tsx, the way in offersOpen.ts. The page is read when the person opens the panel, and again only when they
// ask again. What was read lives in the open panel alone; it leaves the Browser only by the person's press on one row, through the
// standard intents, and the app that gets it shows its own form before it saves anything.
import type { IntentRequest } from "@mini/sdk";
import { localDay } from "@mini/sdk/days";
import { taskLink } from "@mini/sdk/taskLink";
import { readOffers, sendOf, type Offer, type OfferKind, type OfferPage } from "./core/pageOffers";
import { pageOffersScript } from "./core/pageOffersScript";
import { pickColumns } from "./core/tableExport";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "./integrations";
import { mini } from "./mini";
import { handedTable } from "./openInTables";
import { offersOn } from "./offersOpen";
import { evalIn } from "./pages";
import { readPageTables, sameAddress } from "./pageTables";
import { billOn } from "./shop/core/bill";
import { shopPage, shopScript } from "./shop/core/shopScript";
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
  const [raw, tables, shop] = await Promise.all([
    Promise.race([evalIn<unknown>(tabId, pageOffersScript()).catch(() => null), late]),
    // A page whose tables can't be read may still say when the workshop is.
    readPageTables(tabId).catch(() => null),
    Promise.race([evalIn<unknown>(tabId, shopScript()).catch(() => null), late]),
  ]).finally(() => clearTimeout(timer));
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  if (!isCurrentPageActionSource(source)) return { state: "changed" };
  // The words with the prices. They stay here: only what `billOn` makes of them can be handed on.
  const words = shopPage(shop, source.url), site = (raw as { site?: unknown } | null)?.site;
  const bill = words && sameAddress(String((shop as { url?: unknown }).url), source.url) ? billOn(words, { today: localDay(now), ...(typeof site === "string" ? { site } : {}) }) : null;
  const read = byAgent(tabId) ? null : readOffers(raw, tables?.state === "ready" ? tables.tables : [], now, bill);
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
const KEEPERS: Record<OfferKind | "trip" | "note" | "task", { app: string; since: string }> = {
  event: { app: "dev.mini.schedule", since: "0.20.0" },
  recipe: { app: "dev.mini.cookbook", since: "0.4.0" },
  contact: { app: "dev.mini.people", since: "0.2.0" },
  place: { app: "dev.mini.trips", since: "0.2.0" },
  trip: { app: "dev.mini.trips", since: "0.2.0" },
  bill: { app: "dev.mini.bills", since: "0.32.0" },
  table: { app: "dev.mini.tables", since: "0.4.0" },
  note: { app: "dev.mini.notes", since: "1.0.0" },
  task: { app: "dev.mini.teamboard", since: "1.12.0" },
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
/** What the apps here take, and what each app is called. Nothing when the list can't be read: every row can still be copied. */
export interface Here { takes: ReadonlySet<Keeper>; names: ReadonlyMap<string, string> }
export const NOBODY: Here = { takes: new Set(), names: new Map() };
export async function keepersHere(): Promise<Here> {
  try {
    const list = await mini.request<unknown>("GET", APPS_PATH);
    if (!Array.isArray(list)) return NOBODY;
    const apps = list.filter((a: { id?: unknown; enabled?: unknown } | null) => typeof a?.id === "string" && a.enabled !== false) as { id: string; version?: unknown; name?: unknown }[];
    const here = new Map(apps.map((a) => [a.id, a.version]));
    const takes = new Set((Object.keys(KEEPERS) as Keeper[]).filter((k) => here.has(KEEPERS[k].app) && notOlder(here.get(KEEPERS[k].app), KEEPERS[k].since)));
    return { takes, names: new Map(apps.flatMap((a) => (typeof a.name === "string" && a.name ? [[a.id, a.name.slice(0, 40)] as const] : []))) };
  } catch { return NOBODY; }
}

// ---------------------------------------------------------------- handing on

/** `app` is the one the person gave it to. "opened": it shows its form, and whether it is saved there is not known here. */
export type Handed = { did: "opened" | "waits" | "sent"; app: string } | { did: "cancelled" | "none" | "failed" | "changed" | "big" };
/** What is done with a thing: what its kind is for, a contact's address as a place, or a link to the page on a task. */
export type HandAs = "own" | "place" | "task";

/** The one intent for this press, or null when it can't be sent. */
function requestOf(source: PageActionSource, page: OfferPage, offer: Offer, as: HandAs): IntentRequest | "big" | null {
  if (as === "task") return page.url ? taskLink(offer.title, { view: "main", params: { url: page.url } }) : null;
  if (offer.kind === "table") {
    const pick = pickColumns(offer.table, offer.table.columns.map(() => true)), data = handedTable(offer.table, pick, { url: source.url, title: page.title }, Date.now());
    return data ? { intent: "open.table", data: { ...data } } : "big";
  }
  const send = sendOf(offer, page, Date.now(), as);
  // For shared text the person is always asked: "Always use this" may name an app for any text at all, and a recipe must not land
  // in Notes without a word because of it. The other intents have one kind of keeper, so a remembered choice is what they want.
  return send && (send.intent === "share.text" ? { ...send, choose: true } : send);
}

/** Hand one thing on, through the standard intents. */
export async function handOn(source: PageActionSource, page: OfferPage, offer: Offer, as: HandAs = "own"): Promise<Handed> {
  if (source.private || byAgent(source.tabId) || !offersOn.peek()) return { did: "failed" };
  if (!isCurrentPageActionSource(source)) return { did: "changed" };
  const req = requestOf(source, page, offer, as);
  if (!req || req === "big") return { did: req ?? "failed" };
  try {
    const r = await mini.intents.send(req), app = r.handler?.split("/")[0] ?? "";
    // "pending": the app waits for the person's yes in Requests, and Mini says so.
    if (r.status === "pending") return { did: "waits", app };
    if (r.ok) return { did: r.status === "opened" ? "opened" : "sent", app };
    return { did: r.status === "cancelled" || r.status === "none" ? r.status : "failed" };
  } catch { return { did: "failed" }; }
}
