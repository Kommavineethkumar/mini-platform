import { cardWish, openTabOfSite } from "./core/cardWish";
import { cardEditAsked, siteCardsOn } from "./siteCards";
import { owners, pages, takePageCommitted } from "./pages";
import { activate, isClosing, openTab, openToolTab, reopenClosedTab, switchableTabs } from "./tabActions";
import { recentTabs } from "./core/recentTabs";
import { dispatch, refreshTabs, tabs } from "./state";
import { isWebUrl } from "./core/url";
import { STORE_PREFIX, profileField, validKey, type Identity } from "./core/identity";
import { ownerOf } from "./core/ownership";
import { outsideTabOf } from "./core/outsideTab";
import { mini, openBrowserView, viewInstance, viewSlot } from "./mini";
import { frontBefore } from "./paneFront";
import { beginTransition, hostKv, storedOwners, type AtomicKv } from "./handoffClaim";
import { pieceMoving, pieces } from "./pieces/piecesLab";
import { elementView, validSelector } from "./elementView";
import { rowOrder, tabIndexOf, tabPinnedOf } from "./core/tabPlace";
import { openedByOfParams, type OpenedBy } from "./core/kinOpened";
import { isPageOf, openPageOf } from "./core/sameTab";
import { arriveAt } from "./sameTab";
import { newTabIdentity } from "./profileState";
import type { Tab } from "./core/types";
import { APP_ID } from "./widgets";
import { goToMoment } from "./videoNotesGate";
import { mayShowPage, passageQuote, tabShowing } from "./core/openQuote";
import { isUpdateId } from "./core/pageUpdates";

/**
 * Which delivery this is (the SDK's `ViewHandoff`). `id`: a pop-out window's id for the hand-off; it can arrive again
 * (a document that went away before answering, a shell that could not save the answer, a failed attempt). A move with
 * an id runs as a transaction on the tab's owner record (handoffClaim.ts: atomic, fenced, records applied ids); other
 * hand-offs with an id are skipped when this view's ledger (`appliedHandoffs`) has it.
 * `resume`: an earlier document of this view already applied these params.
 */
/**
 * `say`: how the Browser tells the person why a hand-off was not applied, or that it showed a tab they had open already (main.tsx
 * passes the shell's toast, linkNotice.ts). `sameTab`: Labs, A link goes to the page you already have open, is on (sameTab.ts).
 */
export interface HandoffMeta { sameTab?: boolean; resume?: boolean; id?: string; redelivered?: boolean; say?: (text: string, action?: { label: string; run: () => void }) => void }

/**
 * Initial and warm deliveries use the same path, including adoption of live pages. The promise settles once the
 * hand-off is applied, which for a move means the page committed in this view (`takePageCommitted`), and rejects when
 * it was not (the SDK reports `applied: false`; the shell does not count it done and gives it to the next document).
 * The SDK answers the shell only then (explicit completion), so a pop-out that loses this document mid-move redelivers
 * the hand-off instead of counting it done.
 *
 * `resume`: the shell started a new document of this view from params an earlier document already *completed*. Their
 * one-time effects (`moveTab`, `adoptFrom`, the `routedTo` take, opening a URL) ran then. Running them again could take
 * back a tab that has moved on since, so a resume only re-shows a tab this view owns or nobody owns.
 */
export function handleViewParams(params: Record<string, unknown>, opts: HandoffMeta = {}): Promise<void> {
  // One at a time, in arrival order: each reads tabs and owners, then may move a tab. Two overlapping (the init params and
  // a hand-off right behind them, or two quick moves) could each decide on the same stale snapshot, and a later move
  // could finish before an earlier one. A failed hand-off does not stop the ones behind it.
  const run = queue.then(async () => { if (!(await backInPane(opts))) await applyOnce(params, opts); });
  queue = run.catch(() => {});
  return run;
}
let queue: Promise<void> = Promise.resolve();

/**
 * A pane that starts again (Mini was closed, the Browser was updated) comes back on the tab it showed, not on what it was once
 * opened with: that page may be closed since, or the person went on from it. A window finds its tab by its own record.
 */
async function backInPane(opts: HandoffMeta): Promise<boolean> {
  if (!opts.resume || opts.id) return false;
  const id = await frontBefore();
  if (!id || viewSlot() === "window") return false;
  await refreshTabs();
  const tab = tabs.value.tabs.find((t) => t.id === id && !t.snoozedUntil);
  // Its tab is gone: whatever is in front stays there.
  if (tab && tabs.value.activeId !== id) await showTab(tab, {}, { resume: true }, {});
  return true;
}

// ---------------------------------------------------------------- applied hand-offs (idempotency)

/** How many applied hand-off ids a view remembers (the shell keeps at most 64 unsettled). */
const READ_LATER = "mini://readlater";
const LEDGER_MAX = 128;
const ledgerKey = () => `browser.handoffs.${typeof viewInstance === "function" ? viewInstance() : "main"}`;

/** Ids of hand-offs this view applied, newest last (app KV: it outlives the document and the window's shell). */
async function appliedHandoffs(): Promise<string[]> {
  try {
    const v = await mini.kv.get<unknown>(ledgerKey());
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; } // unreadable: a move still runs through the tab's hand-off record (handoffClaim.ts), which fails closed
}
async function recordHandoff(id: string) {
  try {
    const ids = (await appliedHandoffs()).filter((x) => x !== id);
    ids.push(id);
    await mini.kv.set(ledgerKey(), ids.slice(-LEDGER_MAX));
  } catch (e) { console.warn("[browser] could not record an applied hand-off in this view; a redelivered move is still checked against the tab's hand-off record", e); }
}

/** Test seam: the KV the move transaction runs on. */
let atomicKv: AtomicKv = hostKv;
export function setHandoffKvForTests(kv: AtomicKv) { atomicKv = kv; }

async function applyOnce(params: Record<string, unknown>, opts: HandoffMeta) {
  if (!opts.id) return applyViewParams(params, opts);
  // Applied by an earlier document of this view: only re-show it, exactly like a resume.
  if ((await appliedHandoffs()).includes(opts.id)) return applyViewParams(params, { ...opts, resume: true });
  await applyViewParams(params, opts);
  await recordHandoff(opts.id);
}

/**
 * A window opened to show one element of a page (elementPop.ts). It always gets a tab of its own, even though the tab
 * it was picked from has the same address. A later document of the view finds that tab again by owner and address.
 *
 * The element code loads only here, before a tab is opened, so a load that fails opens nothing and a redelivery
 * starts clean. From the moment there is an element to show, the bars are hidden (only a pop-out sends these
 * params, so showing them would just flash); if it cannot be shown, they come back rather than leaving a bare window.
 */
async function applyElementPop(url: string, selector: string, opts: HandoffMeta) {
  let tabId: string | undefined;
  if (opts.resume) {
    const me = typeof viewInstance === "function" ? viewInstance() : undefined;
    tabId = tabs.value.tabs.find((t) => t.url === url && !t.private && !t.agent && ownerOf(owners.value, t.id, Date.now()) === me)?.id;
    if (!tabId) return;
  }
  const wasElementView = elementView.peek();
  elementView.value = true;
  try {
    const { showElementOnly } = await import("./elementPop");
    if (tabId) await activate(tabId); else tabId = await openTab(url);
    showElementOnly(tabId, selector);
  } catch (e) {
    if (!wasElementView) elementView.value = false;
    throw e;
  }
}

/**
 * `fresh: true` with a `url` (and no `tabId`): this view shows its own copy of that address in a new tab, even when a tab
 * elsewhere already has it, so that tab is never taken, focused or routed to. The shell's Fork the moment (labs.fork)
 * sends it when it reopens a page of an earlier desk. A later document of this view finds its tab again by owner and
 * address, without waking snoozed tabs early or opening another copy.
 */
async function applyFresh(url: string, opts: HandoffMeta) {
  if (!opts.resume) { await openTab(url); return; }
  const me = typeof viewInstance === "function" ? viewInstance() : undefined;
  const mine = tabs.value.tabs.find((t) => t.url === url && !t.snoozedUntil && !t.private && !t.agent && ownerOf(owners.value, t.id, Date.now()) === me);
  if (!mine) return;
  await activate(mine.id);
  if (!pages.value[mine.id]?.wvId) await takePageCommitted(mine.id);
}

/** `open.url` with `again`: the person's own tab that shows this page already, brought to the front at `quote`. False when none does. */
export async function tabAgain(url: string, quote?: string): Promise<boolean> {
  await refreshTabs();
  const tab = tabShowing(url, tabs.value.tabs, null);
  if (!tab) return false;
  await handleViewParams({ tabId: tab.id, ...(quote ? { quote } : {}) });
  return true;
}

/** Open a page at a passage: once the tab is up, its page is brought to the words. Not waited on: a page can take a while. */
async function goToQuote(tabId: string | undefined, quote: string) {
  if (!tabId || !quote) return;
  // The page is up already: failing to look for the words must not hand the page over a second time.
  try { void (await import("./passageOpen")).showPassage(tabId, quote); } catch { /* the page is shown without them */ }
}

/**
 * Labs, A link goes to the page you already have open: the tab a link from another app should go to. `profile`: the one the link
 * would open in. Read after `refreshTabs`, in the hand-offs' own queue.
 */
const openPageFor = (link: string, profile: string | null, openedBy?: OpenedBy): Tab | undefined =>
  openPageOf(link, tabs.value.tabs.filter((t) => !isClosing(t.id)), { profile, activeId: tabs.value.activeId, ...(openedBy ? { openedBy } : {}) });

/** The same for an `open.url` intent: shows the open tab and answers true, or false when no tab in that profile shows the page. */
export function goToOpenPage(link: string, id: Identity, openedBy: OpenedBy | undefined, say: HandoffMeta["say"]): Promise<boolean> {
  if (id.kind !== "personal" && id.kind !== "project") return Promise.resolve(false);
  const run = queue.then(async () => {
    await refreshTabs();
    const tab = openPageFor(link, profileField(id) ?? null, openedBy);
    if (tab) await showTab(tab, {}, { say }, { link, openedBy });
    return !!tab;
  });
  queue = run.then(() => {}, () => {});
  return run;
}

/** `asBefore`: match the address letter by letter, whatever the switch says. */
async function applyViewParams(given: Record<string, unknown>, opts: HandoffMeta, asBefore = false) {
  await refreshTabs();
  let params = given;
  // A link from outside Mini names one tab (`tab`, core/outsideTab.ts). A refusal is an answer, not a failure: it is said once and
  // the hand-off counts as done, so the shell does not hand the same link over again. Otherwise the plain `{ tabId }` below.
  const link = outsideTabOf(given, tabs.value.tabs);
  if (link) {
    if (!link.ok) {
      if (!opts.resume) {
        // The one next step: the tab the person was in before this one (never the one this link named, it is gone, nor the one
        // already in front: recentTabs lists that first).
        const back = link.next === "recent" ? recentTabs(switchableTabs(), tabs.value.activeId).find((t) => t.id !== tabs.value.activeId) : undefined;
        opts.say?.(link.note, back && { label: "Go to my last tab", run: () => void activate(back.id) });
      }
      return;
    }
    params = link.params;
  }
  // Live cards (Labs): Builder opens a website to make a card for it. Its page opens as any other would, then the card's dialog.
  const wish = cardWish(params);
  if (wish !== null && siteCardsOn.peek() && !opts.resume) {
    const { liveCard: _asked, ...page } = params, there = openTabOfSite(String(params.url), tabs.value.tabs);
    // The dialog opens on the tab in front, so the page has to come up in this pane: not the open tab another pane may hold.
    await applyViewParams(there ? { tabId: there } : page, opts, true);
    const id = tabs.value.activeId;
    if (id) cardEditAsked.value = { tabId: id, ...(wish ? { want: wish } : {}) };
    return;
  }
  if (typeof params.tabId !== "string" && typeof params.url === "string" && isWebUrl(params.url) && validSelector(params.popElement)) {
    return applyElementPop(params.url, params.popElement, opts);
  }
  // Live pieces (Labs): Move… on a piece in the sidebar. Its question needs the room of this view (ui/PieceDialog.tsx).
  if (typeof params.movePiece === "string") { if (!opts.resume) pieceMoving.value = pieces.peek().find((p) => p.id === params.movePiece) ?? null; return; }
  // The Open tabs widget's last line: open the Browser on the tab that was closed last, as Shift+Cmd+T does.
  if (params.reopen === "last" && params.tabId === undefined && params.url === undefined) {
    if (!opts.resume && !(await reopenClosedTab())) opts.say?.("There is no closed tab to bring back.");
    return;
  }
  if ((params.open === "apis" || typeof params.api === "string") && params.tabId === undefined && params.url === undefined) {
    if (!opts.resume) await (await import("./websiteApi")).openApis(typeof params.api === "string" ? params.api : undefined);
    return;
  }
  // Website data: a widget, the top bar's entry or an app leads to the list, or to one of them.
  if ((params.open === "data" || typeof params.data === "string") && params.tabId === undefined && params.url === undefined) {
    if (!opts.resume) await (await import("./websiteData")).openData(typeof params.data === "string" ? params.data : undefined);
    return;
  }
  // The summary of watched pages (watch/updates.ts): all of them, on the page that lists them.
  if (params.updates === true && params.tabId === undefined && params.url === undefined) {
    if (opts.resume) return;
    const open = tabs.value.tabs.find((t) => t.url === "mini://updates" && !t.private && !t.snoozedUntil);
    await (open ? activate(open.id) : openTab("mini://updates"));
    return;
  }
  // Move in from another browser, once its bookmarks are here: the page they are on.
  if (params.open === "bookmarks" && params.tabId === undefined && params.url === undefined) {
    if (opts.resume) return;
    const has = tabs.value.tabs.find((t) => t.url === "mini://bookmarks" && !t.private && !t.snoozedUntil);
    await (has ? activate(has.id) : openTab("mini://bookmarks"));
    return;
  }
  // The Team pages widget: the team's side of Read later. The notice that a few saved pages are ready (laterReadyRun.ts): the person's own.
  if ((params.team === "pages" || params.readLater === true) && params.tabId === undefined && params.url === undefined) {
    if (opts.resume) return;
    (await import("./teamPages")).laterSide.value = params.readLater === true ? "mine" : "team";
    const has = tabs.value.tabs.find((t) => t.url === READ_LATER && !t.private && !t.snoozedUntil);
    if (has && params.readLater === true) (await import("./readLater")).setLaterReading(has.id, null);
    if (has) await activate(has.id); else await openToolTab(READ_LATER);
    return;
  }
  // A page update, from the Dashboard's widget or the sidebar's row: the page it is about, at what changed.
  if (isUpdateId(params.update) && params.tabId === undefined && params.url === undefined) {
    if (opts.resume) return;
    const target = await (await import("./updatesView")).updateTarget(params.update);
    if (!target) { opts.say?.("That page is no longer being watched."); return; }
    return applyViewParams(target, opts);
  }
  // Open beside requests an independent start page even when another pane owns the active tab.
  if (params.fresh === true && params.tabId === undefined && params.url === undefined) {
    if (!opts.resume) await openTab("mini://newtab");
    return;
  }
  if (params.fresh === true && typeof params.tabId !== "string" && typeof params.url === "string" && isWebUrl(params.url)) {
    return applyFresh(params.url, opts);
  }
  // Recent pages names the visit's browser profile; do not focus a different account at the same address.
  const profile = params.historyProfile;
  if (profile !== undefined && profile !== null
    && !(typeof profile === "string" && profile.startsWith(STORE_PREFIX) && validKey(profile.slice(STORE_PREFIX.length)))) return;
  // Notes on a video (Labs): a link to a moment goes there in the tab that has the video open already.
  if (!opts.resume && profile === undefined && params.tabId === undefined && typeof params.url === "string" && await goToMoment(params.url)) return;
  // The words another app wants shown (`quote`, core/openQuote.ts). A later document of this view does not look for them again.
  const quote = opts.resume ? "" : passageQuote(params);
  // Labs, A link goes to the page you already have open. Not for the Browser's own links (`inside`; a visit from its history names its
  // profile) nor for a move.
  const pressed = !asBefore && opts.sameTab && typeof params.tabId !== "string" && typeof params.url === "string" && isWebUrl(params.url)
    && profile === undefined && params.inside !== true && !params.moveTab && !params.adoptFrom ? params.url : undefined;
  const from = pressed ? openedByOfParams(params, APP_ID) : undefined;
  const own = profileField(newTabIdentity.peek()) ?? null; // where `openTab` below puts it
  const tab = pressed ? openPageFor(pressed, own, from) ?? (quote ? tabShowing(pressed, tabs.value.tabs, own) : undefined)
    : typeof params.tabId === "string"
    ? tabs.value.tabs.find((t) => t.id === params.tabId)
    : tabs.value.tabs.find((t) => t.url === params.url && !t.snoozedUntil && !t.private && !t.agent
      && (profile === undefined || (t.profile ?? null) === profile))
      ?? (quote ? tabShowing(params.url, tabs.value.tabs, profile) : undefined);
  if (!tab) {
    if (!opts.resume && params.moveTab === true && params.reportMissingMove === true && typeof params.tabId === "string" && params.tabId) {
      throw new Error("That tab is no longer available to move.");
    }
    if (!opts.resume && typeof params.tabId !== "string" && typeof params.url === "string" && isWebUrl(params.url)) {
      // Kin (round two hundred and twenty-five): the row the params name as stamped by Mini (`kinFrom: { id, appId }`), such
      // as the Agent chat a cited page was found by, is kept on the new tab, so the tab joins that row's thread. Ids only.
      const openedBy = openedByOfParams(params, APP_ID);
      const id = profile === undefined ? await (openedBy ? openTab(params.url, { openedBy }) : openTab(params.url))
        : await openTab(params.url, { profile, ...(openedBy ? { openedBy } : {}) });
      await goToQuote(id, quote);
    }
    return;
  }
  // Another pane was handed the link and found that this one shows the tab (`pageLink`, `routeToOwner` below).
  const sent = opts.sameTab && typeof params.pageLink === "string" && isWebUrl(params.pageLink)
    && mayShowPage(tab) && isPageOf(params.pageLink, tab.url) ? params.pageLink : undefined;
  await showTab(tab, params, opts, { quote, profile, link: pressed ?? sent, openedBy: from });
}

/** Bring one open tab forward: in this view, or in the view that shows it. `link`: the link from another app it answers (sameTab.ts). */
async function showTab(tab: Tab, params: Record<string, unknown>, opts: HandoffMeta, what: { quote?: string; profile?: unknown; link?: string; openedBy?: OpenedBy }) {
  const { quote = "", profile, link, openedBy } = what;
  const owner = ownerOf(owners.value, tab.id, Date.now());
  const inFront = tabs.value.activeId === tab.id, slept = !!tab.sleeping && !owner && !pages.value[tab.id]?.wvId;
  const me = typeof viewInstance === "function" ? viewInstance() : undefined;
  if (opts.resume) {
    if (owner && owner !== me) return;
    await activate(tab.id);
    if (!pages.value[tab.id]?.wvId) await takePageCommitted(tab.id);
    return;
  }
  const move = !!(params.moveTab || params.adoptFrom);
  if (move && opts.id && me) {
    // A move with a hand-off id may be a replay (an earlier document applied it and the answer was lost) or one the tab
    // has moved on from. As a transaction on the tab's owner record: take the tab only from the view it was moved from,
    // from nobody, from ourselves, or from a holder that is not running now (fenced: if it runs again it lets the tab
    // go). The record's commit makes this view the holder and records the id in one exchange; a commit that finds the
    // record changed (another view preempted this move while it ran) fails, and the page is given back.
    const claim = await beginTransition(atomicKv, tab.id, me, {
      op: opts.id,
      check: async (rec) => {
        const live = ownerOf(await storedOwners(atomicKv), tab.id, Date.now());
        const fine = (who: string | null | undefined) => !who || who === me || who === params.adoptFrom;
        return fine(live) && (fine(rec?.holder) || rec?.holder !== live);
      },
    });
    if (claim.kind === "superseded") return;
    if (claim.kind === "replay") return applyViewParams(params, { ...opts, resume: true, id: undefined });
    try {
      await activate(tab.id);
      await takePageCommitted(tab.id, { txn: claim });
    } finally {
      await claim.abort(); // a no-op once committed
    }
    await placeInRow(tab.id, params, me);
    return;
  }
  const routeToOwner = () => {
    if (!owner || owner === me || pages.value[tab.id]?.wvId || params.routedTo === owner) return false;
    openBrowserView({ view: "main", params: { tabId: tab.id, routedTo: owner, ...(quote ? { quote } : {}), ...(link ? { pageLink: link } : {}) }, instance: owner });
    return true;
  };
  // Recent Pages forwards a URL and explicit visit profile. Do not select that other pane's tab here first.
  const recentPage = profile !== undefined && typeof params.url === "string" && isWebUrl(params.url)
    && params.tabId === undefined && params.kinFrom === undefined && !move
    && params.routedTo === undefined && params.routedFallback === undefined;
  // Nor for a link from another app: the pane it reached first keeps what it shows.
  if ((recentPage || link) && routeToOwner()) return;

  await activate(tab.id);
  const fallback = params.routedFallback === true;
  if (move || (owner && params.routedTo === owner && (owner === me || fallback)) || (!pages.value[tab.id]?.wvId && !owner)) {
    await takePageCommitted(tab.id);
    if (move) await placeInRow(tab.id, params, me);
  } else if (routeToOwner()) return; // the pane that shows the tab gets the words too
  await goToQuote(tab.id, quote);
  // Not waited on, as for the words: the tab is up, and asking the page about its forms can take a moment.
  if (link) void arriveAt(tab, { link, inFront, slept, toWords: !!quote, openedBy }, opts.say);
}

/**
 * Kin round one hundred and twenty-nine (shell LABS-BUILT): a move that says where the tab goes in this view's row of tabs
 * (`tabIndex`, 0 first) puts it there once it is taken, clamped to the row this view holds now; it changes only the tab's
 * place in the list (its group, pin and front stay). Without a `tabIndex`, or one that is not a place, the tab stays where a
 * taken tab stays, as before. Round one hundred and thirty-two: `tabPinned: true` beside it says the tab was pinned in this
 * row; a tab no longer pinned is pinned again (not one the person put in a group meanwhile, which would leave it), and it goes
 * among the row's pinned tabs at that place.
 */
async function placeInRow(tabId: string, params: Record<string, unknown>, me: string | undefined) {
  const index = tabIndexOf(params.tabIndex);
  if (index === null || !me) return;
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (tab && tabPinnedOf(params.tabPinned) && !tab.pinned && !tab.group && !tab.private && !tab.agent) {
    await dispatch({ type: "pin", id: tabId, pinned: true });
  }
  const now = Date.now();
  const order = rowOrder(tabs.value.tabs, tabId, index, (id) => ownerOf(owners.value, id, now) === me);
  if (order !== null) await dispatch({ type: "moveTo", id: tabId, order });
}
