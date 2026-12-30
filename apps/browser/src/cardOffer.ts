// Mini suggests a live card by itself (Labs, `labs.sitecards`; the rules are core/cardOffer.ts; docs/design/live-cards.md, "Cards Mini
// suggests"). The sidebar says when the person left a tab and after how long. A page they keep looking at for a moment gets a card made
// up for it, from the parts that changed between their looks or that stand out, and the sidebar shows it filled in. Only their Keep
// keeps it.
//
// All of it happens on this device, and the agent has no part in it unless the person switched on that it picks the parts: then, once a
// day at most and only for a page that is about to be suggested, it is told the words of the likeliest parts and answers with numbers
// (`agentPicks`). Without an answer it can use, the device's own pick stands. The looks and what was seen to change are in memory only and go with
// the switch and with cleared history; what the page says is never part of them. Never a private or an agent's tab, a site on the list of banks,
// health, mail and sign-in pages (core/lookAgain.ts) or of the person's own, a page that asks to sign in, or one that has a card.
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { MAX_LABEL, SITE_CARD_SCHEMA, answerFor, cardHost, cardOf, exactPath, line, ownCardFor, readyKindFor, type SiteCard } from "./core/siteCards";
import {
  EVERY, NO_OFFERS, OFFER_ACTION, OFFER_CHANGE, OFFER_KEEP, OFFER_NO, OFFER_OFF, WATCH_FROM, asked, bestPicks, chooseAsk, chosenPaths, daysOf, mayAsk, mayAskAgent, offerName, parseOffers, saidNo, saidYes,
  skipped, whyOffer, whyWords, withAgent, withLook, withOffersOn, withPicks, type Looks, type OfferAnswer, type OfferState, type Watched,
} from "./core/cardOffer";
import { cardPicksScript, parsePicks } from "./core/cardPicksScript";
import { historyUrlKey } from "./core/history";
import { onNeverList, snapshotKey } from "./core/lookAgain";
import { ownerOf } from "./core/ownership";
import { KV, type Tab } from "./core/types";
import { mini, viewInstance } from "./mini";
import { loadNeverList } from "./lookAgain";
import { evalIn, owners, pages } from "./pages";
import { cardEditAsked, cardShown, copyPage, loadSiteCards, mayHaveCard, readPage, saveSiteCard, siteCards, siteCardsOn } from "./siteCards";
import { partsAt } from "./siteCardEdit";
import { history, tabs, uid } from "./state";

/** When Mini last asked and what the person said, for this workspace. */
export const offers = signal<OfferState>(NO_OFFERS);
const workspaceNow = (): string | undefined => mini.context?.workspace;
export async function loadOffers(): Promise<OfferState> {
  const workspace = workspaceNow();
  // Not readable is not "never asked": nothing is suggested then.
  let next: OfferState = { ...NO_OFFERS, off: true };
  try { next = parseOffers(await mini.kv.get<unknown>(KV.cardOffers)); } catch { /* as off */ }
  if (workspace === workspaceNow()) offers.value = next;
  return next;
}
let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another Browser view may have kept since. */
function change(fn: (s: OfferState) => OfferState): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let i = 0; i < 3; i++) {
        const raw = await mini.kv.get<unknown>(KV.cardOffers), next = fn(parseOffers(raw));
        if (workspace !== workspaceNow()) return false;
        const swapped = await mini.kv.compareExchange?.(KV.cardOffers, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.cardOffers, next);
        if (workspace === workspaceNow()) offers.value = next;
        return true;
      }
    } catch { /* not kept */ }
    return false;
  });
  writes = run;
  return run;
}
export const setOffersOn = (on: boolean): Promise<boolean> => change((s) => withOffersOn(s, on));

/** The person's switch in the card dialog, and nothing else, lets the agent pick: no action, no card in a file and no word of the sidebar's reaches it. */
export const setAgentPicks = (on: boolean): Promise<boolean> => change((s) => withAgent(s, on));

// ---------------------------------------------------------------- what was noticed: memory only

const MAX_PAGES = 100;
interface Page { looks: Looks; seen?: Watched }
let noticed = new Map<string, Page>();
/** The workspace and the oldest visit History had when the notes were made: another workspace, or a cleared history, starts them over. */
let notedFor: { workspace: string | undefined; visits: number } = { workspace: undefined, visits: 0 };
interface Ready { card: SiteCard; url: string; mark: string }
/** The card on offer for a tab, until it is answered or its tab moves on. */
const ready = new Map<string, Ready>();
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
export function forgetNoticed(): void { noticed = new Map(); ready.clear(); }

function note(key: string, ms: number, now: number): Page {
  const visits = history.peek().length, workspace = workspaceNow();
  // Rows only leave History by the person's own clearing, or one by one at its very end.
  if (notedFor.workspace !== workspace || visits < notedFor.visits - 1) forgetNoticed();
  notedFor = { workspace, visits };
  const page: Page = { ...noticed.get(key), looks: withLook(noticed.get(key)?.looks, ms, now) };
  noticed.delete(key);
  noticed.set(key, page);
  if (noticed.size > MAX_PAGES) noticed.delete(noticed.keys().next().value as string);
  return page;
}

/** How long the agent gets. The sidebar waits a little longer (frame/sidebar/cardOffers.ts in the shell). */
export const AGENT_MS = 40_000;
let choosing = false;
/** The parts the agent picks for this page, or null: it is not there, took too long, chose none or answered something else. */
async function agentPicks(tabId: string, host: string, title: string, seen: Watched, now: number): Promise<string[] | null> {
  if (choosing) return null;
  choosing = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const picks = parsePicks(await evalIn<unknown>(tabId, cardPicksScript(true)));
    // Noted before it is asked, so that a day never holds two asks, whatever comes of this one.
    if (!picks?.length || !(await change((s) => ({ ...s, askedAgent: now }))) || !offers.peek().agent) return null;
    // Reading only, nothing written, no steps with tools beyond the least it can be given: the way Builder asks it too.
    const said = await Promise.race([
      mini.call<{ text?: unknown } | null>("agent.ask.v1", { prompt: chooseAsk(host, title, picks, seen), mode: "read", dryRun: true, maxSteps: 1 }, { timeoutMs: AGENT_MS }),
      new Promise<null>((done) => { timer = setTimeout(() => done(null), AGENT_MS); }),
    ]);
    return chosenPaths(said?.text, picks);
  } catch { return null; } finally { clearTimeout(timer); choosing = false; }
}

/** The person left this tab after `ms`. Counts the look, and answers a card to offer, or null: nearly always null. `may`: the sidebar has room to show one now. */
async function left(tabId: string, ms: number, may: boolean, now: number): Promise<OfferAnswer | null> {
  const tab = tabOf(tabId), page = pages.peek()[tabId];
  if (!tab || !mayHaveCard(tab)) return null;
  const owner = ownerOf(owners.peek(), tabId, now);
  if (!page?.wvId && owner && owner !== viewInstance()) throw new MiniApiError("not_found", "Another view shows this page.");
  const url = tab.url, host = cardHost(url), path = exactPath(url);
  if (!host || path === null || !page?.wvId || page.loading || page.failed || tab.sleeping) return null;
  if (onNeverList(url, await loadNeverList().catch(() => []))) return null;
  const mark = snapshotKey(`${host}${path}`, tab.profile), was = note(mark, ms, now);
  if (was.looks.at.length < WATCH_FROM) return null;
  const state = await loadOffers();
  if (!mayAsk(state, now) || skipped(state, mark, now)) return null;
  // One offer a day, whatever it is about: an offer to watch a page (watchOffer.ts) has used it up.
  if (now - parseOffers(await mini.kv.get<unknown>(KV.watchOffers).catch(() => null)).last < EVERY) return null;
  await loadSiteCards();
  if (ownCardFor(siteCards.peek().cards, url)) return null;
  const still = () => siteCardsOn.peek() && tabOf(tabId)?.url === url;
  const picks = parsePicks(await evalIn<unknown>(tabId, cardPicksScript()).catch(() => null));
  if (!picks || !still()) return null;
  const seen = withPicks(was.seen, picks);
  noticed.set(mark, { ...was, seen });
  const visits = history.peek().filter((h) => h.by === "you" && historyUrlKey(h.url) === historyUrlKey(url)).map((h) => h.visitedAt);
  const why = whyOffer(was.looks, daysOf(visits, now));
  if (!may || !why || choosing) return null;
  const best = bestPicks(picks, seen), ask = mayAskAgent(state, now);
  if (!ask && !best.paths.length) return null;
  // A page that has a ready-made card is served already; one the person turned off is not brought back another way.
  const plain = await readPage(tabId, []);
  if (!plain || plain.signIn || readyKindFor(url, plain, [])) return null;
  const chosen = ask ? await agentPicks(tabId, host, plain.title, seen, now) : null;
  if (!still()) return null;
  let parts = chosen ? await partsAt(tabId, chosen) : [];
  const byAgent = parts.length > 0;
  if (!byAgent) parts = await partsAt(tabId, best.paths);
  if (!parts.length || !still()) return null;
  const card = cardOf({
    schema: SITE_CARD_SCHEMA, id: uid("card"), name: offerName(plain.title, host), match: { host, path }, at: now, look: "page",
    parts: parts.map((p) => ({ ...p, label: line(p.label, MAX_LABEL) })),
  });
  if (!card) return null;
  const [read, copies] = await Promise.all([readPage(tabId, card.parts), copyPage(tabId, card.parts)]);
  const said = read && answerFor(url, siteCards.peek(), read, card, now);
  // Only a card that already shows something is worth showing to somebody.
  if (!still() || said?.state !== "live" || !copies.length) return null;
  if (!(await change((s) => asked(s, mark, now)))) return null;
  ready.set(tabId, { card, url, mark });
  return { name: card.name, host, why: whyWords(why, best.changed, byAgent), at: now, data: said.data, copies };
}

/** One word of the sidebar's about a tab (core/cardOffer.ts). `done`: whether the answer could be taken. */
export async function offerWord(action: string, tabId: string, ms = 0, may = true, now = Date.now()): Promise<{ offer?: OfferAnswer | null; done?: boolean }> {
  if (action === OFFER_ACTION) return { offer: await left(tabId, ms, may, now) };
  if (action === OFFER_OFF) return { done: await setOffersOn(false) };
  const r = ready.get(tabId);
  // Another view of the Browser made this offer: the sidebar asks that one next.
  if (!r) throw new MiniApiError("not_found", "This view has no card on offer for that tab.");
  if (action === OFFER_NO) { ready.delete(tabId); return { done: await change((s) => saidNo(s, r.mark, now)) }; }
  if (tabOf(tabId)?.url !== r.url) { ready.delete(tabId); return { done: false }; }
  if (action === OFFER_KEEP) {
    if (!(await saveSiteCard({ ...r.card, at: now }))) return { done: false };
    ready.delete(tabId);
    await change(saidYes);
    return { done: true };
  }
  if (action === OFFER_CHANGE) {
    ready.delete(tabId);
    await change(saidYes);
    cardShown.value = true;
    cardEditAsked.value = { tabId, offer: r.card };
    return { done: true };
  }
  return { done: false };
}
