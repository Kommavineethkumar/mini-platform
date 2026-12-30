// Live cards for websites, the live half (Labs, core setting `labs.sitecards`, off by default; docs/design/live-cards.md). The
// rules are core/siteCards.ts and the page scripts core/siteCardScript.ts; making a card is siteCardEdit.ts.
//
// The switch is a core setting the Browser cannot read, so the shell tells every Browser frame (`labs.sitecards {on}`,
// ui/shell/src/frame/siteCardsBrowser.ts). While it is on, the sidebar asks about the tab the pointer rests on
// (`sidebar.action {id, action: "site:card"}`), and the Browser reads that tab's page once and answers with plain facts. It is
// not an action of the app: agents and other apps cannot ask. Nothing is read from a private tab, an agent's tab or a page that
// is not on the web, and no page is opened, woken or loaded again for a card.
//
// What was read last stays in memory for as long as its tab shows that page, so a tab that fell asleep still has something to
// show, with its age. It is never stored. The cards themselves are kept in storage.kv (`KV.siteCards`), per workspace.
import { effect, signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import {
  MAX_PARTS, NO_CARDS, SAY, answerFor, ownCardFor, parseRead, parseSiteCards, readyKindByUrl, READY_WORDS, withAwake, withCard, withReady, withoutCard,
  type CardAnswer, type CardFacts, type CardPart, type PageRead, type ReadyKind, type SiteCard, type SiteCards,
} from "./core/siteCards";
import { cardTabShown, lookAtAsleep, stopCardRefresh } from "./cardRefresh";
import { copyShows, readPageCopy, type PageCopy } from "@mini/types/pageCopy";
import { readCardScript } from "./core/siteCardScript";
import { copyPartsScript } from "./core/siteCopyScript";
import { ownerOf } from "./core/ownership";
import { KV, type Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini, viewInstance } from "./mini";
import { evalIn, owners, pages } from "./pages";
import { tabs } from "./state";

/** The command the shell sends (the same name as `SITE_CARDS_COMMAND` in ui/shell/src/frame/siteCardsBrowser.ts). */
export const SITE_CARDS_COMMAND = "labs.sitecards";
/** How long a page gets to answer. The shell waits a little longer (`sidebarQuery`). */
export const READ_MS = 1200;

/** Whether the shell said live cards are on. */
export const siteCardsOn = signal(false);
/** The person's cards and the ready-made ones they turned off, for the workspace they were read in. */
export const siteCards = signal<SiteCards>(NO_CARDS);

/** The card dialog has been asked for once, so its code is wanted (ui/Main.tsx). */
export const cardShown = signal(false);
/** Parts of a page are being picked for a card, or were once: the bar's code is wanted (ui/CardPartsBar.tsx). */
export const cardPartsAsked = signal(false);

/** "Live card…" was picked for a tab, in the sidebar's menu (sidebar.ts): the view that shows the tab opens the dialog (ui/Main.tsx). */
export const cardEditAsked = signal<{ tabId: string; /** What the person said they want on it (core/cardWish.ts). */ want?: string; /** A card Mini suggested, to change before it is kept (cardOffer.ts). */ offer?: SiteCard } | null>(null);

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchSiteCards(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== SITE_CARDS_COMMAND) return;
    siteCardsOn.value = (cmd.args as { on?: unknown } | undefined)?.on === true;
  });
}

// ---------------------------------------------------------------- the kept cards

let loadedFor: { workspace: string | undefined } | null = null;
let loading: Promise<void> | null = null;
const workspaceNow = (): string | undefined => mini.context?.workspace;

/** Read the kept cards once for each workspace. Never throws: with nothing readable there are no cards of the person's own. */
export async function loadSiteCards(again = false): Promise<void> {
  const workspace = workspaceNow();
  if (!again && loadedFor && loadedFor.workspace === workspace) return;
  if (loading && !again) { await loading; if (loadedFor?.workspace === workspaceNow()) return; }
  const run = (async () => {
    let next = NO_CARDS, ok = true;
    try { next = parseSiteCards(await mini.kv.get<unknown>(KV.siteCards)); } catch { ok = false; }
    if (workspace !== workspaceNow()) return;
    // Read once already: what can't be read again now changes nothing.
    if (!ok && loadedFor && loadedFor.workspace === workspace) return;
    siteCards.value = next;
    loadedFor = ok ? { workspace } : null;
  })();
  loading = run;
  await run;
  if (loading === run) loading = null;
}

let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another Browser view may have kept since. False when it could not be saved: nothing changed then. */
function change(fn: (s: SiteCards) => SiteCards): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await mini.kv.get<unknown>(KV.siteCards);
        if (workspace !== workspaceNow()) return false;
        const next = fn(parseSiteCards(raw));
        const swapped = await mini.kv.compareExchange?.(KV.siteCards, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.siteCards, next);
        if (workspace === workspaceNow()) { siteCards.value = next; loadedFor = { workspace }; }
        return true;
      }
    } catch { /* said by the caller */ }
    return false;
  });
  writes = run;
  return run;
}
export const saveSiteCard = (card: SiteCard): Promise<boolean> => change((s) => withCard(s, card));
export const removeSiteCard = (id: string): Promise<boolean> => change((s) => withoutCard(s, id));
/** Allow, or no longer allow, a site to be opened in the background for its card while the tab is asleep. Only the dialog calls this. */
export const setAwakeSite = (host: string, on: boolean): Promise<boolean> => change((s) => withAwake(s, host, on));
export const setReadyCard = (kind: ReadyKind, on: boolean): Promise<boolean> => change((s) => withReady(s, kind, on));

// ---------------------------------------------------------------- reading a page

/** A tab that may have a live card: an ordinary tab on a web page. */
export const mayHaveCard = (t: Pick<Tab, "private" | "agent" | "url"> | undefined): boolean => !!t && !t.private && !t.agent && isWebUrl(t.url);
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms);
  p.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(null); });
});

/** Run a reading script in the tab's open page. Null when it did not answer in time, or the page moved on meanwhile. */
export async function askPage<T>(tabId: string, script: string, read: (raw: unknown) => T | null): Promise<T | null> {
  const url = tabOf(tabId)?.url, page = pages.peek()[tabId];
  const got = read(await within(evalIn<unknown>(tabId, script), READ_MS));
  const after = pages.peek()[tabId];
  // An answer from a page that has since gone is not this page's.
  return tabOf(tabId)?.url === url && after?.wvId === page?.wvId && after?.loadStart === page?.loadStart ? got : null;
}
/** The parts as the page draws them now, the ones that are there and show something. */
export const copyPage = async (tabId: string, parts: readonly CardPart[]): Promise<PageCopy[]> =>
  (await askPage(tabId, copyPartsScript(parts.slice(0, MAX_PARTS)), (raw) => (Array.isArray(raw) ? raw.slice(0, MAX_PARTS).flatMap((c: unknown) => { const ok = readPageCopy(c); return ok && copyShows(ok.root) ? [ok] : []; }) : null))) ?? [];

/** Read `parts` (or, with none, what ready-made cards go by) from the tab's open page. Null when it did not answer in time, or moved on. */
export const readPage = (tabId: string, parts: readonly CardPart[]): Promise<PageRead | null> =>
  askPage(tabId, readCardScript(parts.slice(0, MAX_PARTS)), (raw) => parseRead(raw, parts.length));

/** What each tab's card said last. Memory only; it goes with the tab, its address, its card or the switch. */
interface Kept { url: string; card: string; answer: CardFacts }
const kept = new Map<string, Kept>();
const READY = "ready:";

function keptFor(tabId: string, url: string, own: SiteCard | null, saved: SiteCards): Kept | undefined {
  const k = kept.get(tabId);
  if (!k || k.url !== url) return undefined;
  if (own) return k.card === `${own.id}@${own.at}` ? k : undefined;
  return k.card.startsWith(READY) && !saved.off.some((o) => READY_WORDS[o].name === k.answer.name) ? k : undefined;
}

/**
 * The card for a tab, or null when it has none. Reads the page only when it is open in this view; a page another view holds is
 * that view's to answer for, so this throws `not_found` and the shell asks the next one.
 */
export async function siteCardAnswer(tabId: string): Promise<CardAnswer | null> {
  if (!siteCardsOn.peek()) return null;
  const tab = tabOf(tabId);
  if (!tab || !mayHaveCard(tab)) return null;
  const owner = ownerOf(owners.peek(), tabId, Date.now());
  const page = pages.peek()[tabId];
  if (!page?.wvId && owner && owner !== viewInstance()) throw new MiniApiError("not_found", "Another view shows this page.");
  await loadSiteCards();
  const saved = siteCards.peek(), url = tab.url, own = ownCardFor(saved.cards, url);
  const before = keptFor(tabId, url, own, saved);
  const older = (note?: string): CardAnswer | null => {
    if (before) return { ...before.answer, state: "kept", ...(note ? { note } : {}) };
    const name = own?.name ?? (() => { const k = readyKindByUrl(url, saved.off); return k && READY_WORDS[k].name; })();
    return name ? { state: "say", name, note: note === SAY.loading || note === SAY.refreshing ? SAY.loading : SAY.open } : null;
  };
  const open = !!page && !page.failed && (!!page.wvId || !page.elsewhere);
  if (!open || tab.sleeping) {
    const was = older(SAY.asleep);
    // A site the person allowed is opened in the background for the look; what it said last stays on the card until it has loaded.
    return was && !page?.elsewhere && !page?.failed && lookAtAsleep(tabId, saved.awake ?? []) ? older(SAY.refreshing) : was;
  }
  // Open only for this card: this look keeps it open a little longer.
  lookAtAsleep(tabId, []);
  if (page.loading) return older(SAY.loading);
  const [read, copies] = await Promise.all([readPage(tabId, own?.parts ?? []), own?.look === "page" ? copyPage(tabId, own.parts) : []]);
  if (!siteCardsOn.peek()) return null;
  if (!read) return older();
  const said = answerFor(url, saved, read, own, Date.now());
  // A part with no words, like a picture, is no fact, but the page's own look can still show it.
  const answer: CardAnswer | null = !copies.length || !own ? said
    : said?.state === "live" ? { ...said, copies, ...(copies.length < own.parts.length ? { note: SAY.partGone } : {}) }
    : { state: "live", name: own.name, at: Date.now(), data: { kind: "list", items: [{ title: own.parts.map((p) => p.label).filter(Boolean).join(", ") || own.name }] }, copies };
  if (answer?.state === "live") kept.set(tabId, { url, card: own ? `${own.id}@${own.at}` : READY, answer });
  else kept.delete(tabId);
  return answer;
}

/**
 * While the switch is on: read the kept cards, read a tab's card once as the person leaves the tab (so a tab that falls asleep
 * later has something to show), and forget what closed tabs said. Off: forget all of it.
 */
export function startSiteCards(): () => void {
  let front: string | null = null;
  const stops = [
    effect(() => { if (siteCardsOn.value) void loadSiteCards(true); else { kept.clear(); front = null; void stopCardRefresh(); } }),
    effect(() => {
      const { tabs: list, activeId } = tabs.value;
      if (!siteCardsOn.value) return;
      const ids = new Set(list.map((t) => t.id));
      for (const id of [...kept.keys()]) if (!ids.has(id)) kept.delete(id);
      const left = front;
      front = activeId;
      if (activeId) cardTabShown(activeId);
      if (left && left !== activeId && ids.has(left)) void siteCardAnswer(left).catch(() => {});
    }),
    // A card made, changed or removed in another window counts for the tabs of this one.
    mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string } | undefined) => { if (siteCardsOn.peek() && e?.appId === mini.app?.id && e?.workspace === workspaceNow() && e?.key === KV.siteCards) void loadSiteCards(true); }),
    mini.on("context", () => { if (siteCardsOn.peek() && loadedFor?.workspace !== workspaceNow()) { kept.clear(); siteCards.value = NO_CARDS; void loadSiteCards(true); } }),
  ];
  return () => { for (const s of stops) s(); };
}

/** Tests: start over. */
export function resetSiteCardsForTests(): void { kept.clear(); loadedFor = null; loading = null; writes = Promise.resolve(); siteCards.value = NO_CARDS; siteCardsOn.value = false; }
