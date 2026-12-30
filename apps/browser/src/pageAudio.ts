import { signal, type ReadonlySignal } from "@preact/signals";
import { audibleScript } from "./core/scripts";
import type { Tab } from "./core/types";
import { CEF_ENGINE } from "./engines/model";
import { quietToast } from "./live";
import type { PageInfo } from "./pages";
import { quiet, unseen } from "./unseen";
import { wv, type MuteResult } from "./webview";

export const audible = signal<ReadonlySet<string>>(new Set());
/** Native events (including WebAudio) take precedence over the legacy media-element probe. */
export const authoritativeAudio = new Set<string>();

/**
 * Where a tab's last mute request stands, by tab id, when it is not settled: `pending` while the host has not confirmed
 * it (in flight, or answered `pending` and awaiting `muteState`); `failed` when it refused, with a way to try again.
 * A confirmed request leaves no entry, so the tab strip shows the persisted `tab.muted` as is.
 */
export interface MuteStatus { muted: boolean; state: "pending" | "failed"; error?: string }
export const muteStatus = signal<Readonly<Record<string, MuteStatus>>>({});

/**
 * How long a `pending` answer may wait for its `muteState` before the tab says the mute was not confirmed (with a way to
 * try again). The host may still report later (it waits up to 31 min per document); a late `confirmed` then settles it.
 */
export const MUTE_CONFIRM_TIMEOUT = 15_000;
/** No trailing period: the tab strip quotes it inside its own sentence. */
export const UNCONFIRMED = "The page hasn't confirmed it";

/**
 * The latest mute request per page (webview id). An answer or event for an older request is ignored.
 *
 * Each request carries a `requestId`, which a current host echoes in its answer and its `muteState` event: an event
 * settles the request whose id it names, and no other. An older host's event carries no id (`{muted, state, error?}`),
 * so it is matched by its `muted` value and by order: once a request is answered, the host has superseded every
 * earlier one and drops their events. Before that, an event with the same value may be the outcome of the earlier
 * request this one replaced (a retry, or a toggle back and forth); `ambiguous` marks that window, and such an event is
 * not taken as this request's outcome.
 */
interface MuteOp {
  seq: number; tabId: string; muted: boolean;
  requestId: string;
  /** The tab's `muteAsk` this request answers (a retry asked from any view bumps it; see `syncPageAudio`). */
  ask: number;
  /** The host answered `pending`: the outcome comes with `muteState`. */
  awaitingEvent: boolean;
  /** An unrelated response can only be settled by an event naming this request. */
  requiresId?: boolean;
  /** A same-value request it replaced may still report (without an id) before this one is answered. */
  ambiguous: boolean;
  /** Not yet answered by the host. */
  inFlight: boolean;
  confirmed?: boolean;
  early?: MuteStateEvent;
  timer?: ReturnType<typeof setTimeout>;
}
interface MuteStateEvent { muted?: boolean; state?: string; error?: string; requestId?: string }
const ops = new Map<string, MuteOp>();
let opSeq = 0;
/** Request ids are unique per Browser view load: the host echoes them, it does not interpret them. */
const REQUEST_PREFIX = `m${Math.random().toString(36).slice(2, 8)}`;

/**
 * Mute status is kept per page (webview id), and a tab shows the status of the page that asked for it last. A tab's
 * page can be replaced (a move, an engine switch, a reload into a new view) while the old one's request is unsettled
 * or failed: the replacement's request takes over what the tab shows, the old page's late outcome is still recorded
 * (for the old page) without overwriting it, and when the replacement goes away (a deferred engine switch rolled back)
 * the tab shows the old page's own status again, a failure included, instead of nothing.
 */
const pageStatus = new Map<string, { tabId: string; status?: MuteStatus }>();
/** Per tab: the live pages that asked for it, the latest last. */
const tabPages = new Map<string, string[]>();

/** Show `tabId` the status of the latest page that asked for it (none: settled as far as the Browser knows). */
function showStatus(tabId: string) {
  const page = tabPages.get(tabId)?.at(-1);
  const status = page === undefined ? undefined : pageStatus.get(page)?.status;
  const cur = muteStatus.value[tabId];
  if (!status && !cur) return;
  if (status && cur && cur.state === status.state && cur.muted === status.muted && cur.error === status.error) return;
  const next = { ...muteStatus.value };
  if (status) next[tabId] = status; else delete next[tabId];
  muteStatus.value = next;
}
function dropTabPage(tabId: string, page: string) {
  const left = (tabPages.get(tabId) ?? []).filter((p) => p !== page);
  if (left.length) tabPages.set(tabId, left); else tabPages.delete(tabId);
}

/**
 * Record `page`'s status for its request about `tabId`. A new request (`takeOver`) makes `page` the one the tab shows;
 * an outcome for a page that made no request for the tab (it went away meanwhile) is dropped.
 */
function setStatus(page: string, tabId: string, status: MuteStatus | undefined, takeOver = false) {
  const had = pageStatus.get(page);
  if (!takeOver && had?.tabId !== tabId) return;
  if (had && had.tabId !== tabId) { dropTabPage(had.tabId, page); showStatus(had.tabId); }
  pageStatus.set(page, { tabId, status });
  if (takeOver) { dropTabPage(tabId, page); tabPages.set(tabId, [...(tabPages.get(tabId) ?? []), page]); }
  showStatus(tabId);
}
function setAudible(tabId: string, hears: boolean) {
  const mark = hears ? mediaMarks.get(tabId) : undefined;
  if (mark) {
    // Sound a poll already in flight reports just after a pause is not the page playing again; later sound is.
    if (Date.now() - mark.at <= MEDIA_SETTLE_MS) return;
    clearMediaPaused(tabId);
  }
  // A new set publishes every live tab's owner, so only notify on a transition.
  if (audible.value.has(tabId) === hears) return;
  const next = new Set(audible.value);
  if (hears) next.add(tabId); else next.delete(tabId);
  audible.value = next;
}
/** What a script saw in a page of an engine that sends no `audible` events: it plays sound, or not. */
export function noteSound(tabId: string, playing: boolean, tabMuted: boolean | undefined) {
  setAudible(tabId, playing && !(tabMuted && muteSettled(tabId)));
}
const current = (id: string, op: MuteOp) => ops.get(id)?.seq === op.seq;
/** Update the page's op (same request) and stop its confirmation timer. */
function settle(id: string, op: MuteOp, patch: Partial<MuteOp>) {
  clearTimeout(op.timer);
  ops.set(id, { ...op, ...patch, timer: undefined });
}

/** Whether the tab's mute is applied as far as the Browser knows (no request awaiting confirmation or failed). */
export const muteSettled = (tabId: string) => !muteStatus.value[tabId];

/**
 * The page `id` went away (closed, replaced, moved to another view): drop its request and its own status. Its tab then
 * shows the status of the page that asked before it, if that one is still there (a rolled-back replacement).
 */
export function forgetPageAudio(id: string) {
  authoritativeAudio.delete(id);
  const op = ops.get(id);
  ops.delete(id);
  if (op) clearTimeout(op.timer);
  const had = pageStatus.get(id);
  pageStatus.delete(id);
  for (const [tabId, mark] of mediaMarks) if (mark.wvId === id) clearMediaPaused(tabId);
  if (had) {
    const wasCurrent = tabPages.get(had.tabId)?.at(-1) === id;
    dropTabPage(had.tabId, id);
    showStatus(had.tabId);
    const restored = tabPages.get(had.tabId)?.at(-1);
    const applied = restored === undefined ? undefined : ops.get(restored);
    if (wasCurrent && applied?.confirmed && applied.muted) setAudible(had.tabId, false);
  }
}

/**
 * Bring each page this view runs to its tab's persisted mute state: a new state, or a new `muteAsk` (a retry asked by
 * any view, including one that does not run the page), sends a request; the same state and ask send nothing again.
 */
export function syncPageAudio(pages: Record<string, PageInfo>, tabs: Tab[]) {
  pruneMediaPaused(pages, tabs);
  for (const t of tabs) {
    const id = pages[t.id]?.wvId;
    // Without a page there is nothing to hear; with one, audibility drops when its mute is confirmed, not before.
    if (t.muted && !id) setAudible(t.id, false);
    // A page nobody has looked at yet (unseen.ts) is silent, whatever the tab says, and sounds as the tab says from then on.
    const hush = unseen.peek().has(t.id) || quiet.peek().has(t.id);
    if (id && (hush || t.muted !== undefined || ops.get(id)?.muted)) void mutePage(id, hush || !!t.muted, t.id, { ask: t.muteAsk ?? 0, ifChanged: true });
  }
}

function confirm(id: string, op: MuteOp) {
  settle(id, op, { awaitingEvent: false, inFlight: false, early: undefined, confirmed: true });
  setStatus(id, op.tabId, undefined);
  if (op.muted && tabPages.get(op.tabId)?.at(-1) === id) setAudible(op.tabId, false);
}

function fail(id: string, op: MuteOp, error: string) {
  settle(id, op, { awaitingEvent: false, inFlight: false, early: undefined });
  showFailure(id, op, error, op.muted ? "This tab couldn't be muted." : "This tab couldn't be unmuted.");
}

function showFailure(id: string, op: MuteOp, error: string, toast: string) {
  const failure: MuteStatus = { muted: op.muted, state: "failed", error };
  setStatus(id, op.tabId, failure);
  // Keep the failure for a rollback, but do not announce it as the replacement page's failure.
  if (tabPages.get(op.tabId)?.at(-1) !== id) return;
  quietToast(toast, { label: "Try again", run: () => {
    if (!current(id, op) || pageStatus.get(id)?.status !== failure || tabPages.get(op.tabId)?.at(-1) !== id) return;
    void mutePage(id, op.muted, op.tabId, { ask: op.ask });
  } }, 8000);
}

/**
 * No `muteState` arrived in time. Not confirmed is not applied: show it as failed with a retry, but keep listening, so
 * a late `confirmed` (or `failed`) from the host still settles the request.
 */
function unconfirmed(id: string, op: MuteOp) {
  const now = ops.get(id);
  if (!now || now.seq !== op.seq || !now.awaitingEvent) return;
  settle(id, now, {});
  showFailure(id, now, UNCONFIRMED, now.muted ? "This tab's mute wasn't confirmed." : "This tab's unmute wasn't confirmed.");
}

const errorText = (e: unknown) => String((e as Error)?.message ?? e ?? "") || "The page did not apply it.";

/**
 * Whether a `setMuted` rejection says the host has no such operation at all: an older desktop (`not_found` naming the
 * missing operation), or a host that is not a desktop or whose engine cannot mute (`unsupported_role`). Only then may
 * the media-element probe stand in. A timeout, a refused grant, a lost connection or a missing page is not that: the
 * host may have muted some documents or none, so the request reads as failed (with a retry), never as applied.
 */
function unsupportedOp(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code;
  if (code === "unsupported_role") return true;
  return code === "not_found" && /no operation|unknown op/i.test(String((e as Error)?.message ?? ""));
}

/**
 * The host refused because another view instance now holds the page (a tab moved to a pane or window that adopted it
 * while this view's page record was still around). The holder applies the persisted mute itself, so this is not a
 * failure of this view's request: nothing is shown, and nothing is sent again for the same state.
 */
function heldElsewhere(e: unknown): boolean {
  return (e as { code?: unknown })?.code === "forbidden" && /belongs to another view instance/i.test(String((e as Error)?.message ?? ""));
}

export interface MuteOptions {
  /** The tab's `muteAsk` this request answers. */
  ask?: number;
  /** Send nothing when the page's latest request is for the same state and ask (settled or not). */
  ifChanged?: boolean;
}

/** Ask the host to (un)mute a page. Resolves when the host has answered; a `pending` answer settles with `muteState`. */
export async function mutePage(id: string, muted: boolean, tabId: string, opts: MuteOptions = {}) {
  const prev = ops.get(id);
  const ask = opts.ask ?? prev?.ask ?? 0;
  if (opts.ifChanged && prev && prev.muted === muted && prev.ask === ask && prev.tabId === tabId) return;
  if (prev) clearTimeout(prev.timer);
  // The replaced request may still report with `muteState` until this one is answered: if it was awaiting one, or not
  // answered yet (it may answer `pending`), and asked for the same state, an older host's event (no id) for it is
  // indistinguishable from ours.
  const ambiguous = !!prev && prev.muted === muted && (prev.awaitingEvent || prev.inFlight);
  const seq = ++opSeq;
  const op: MuteOp = { seq, tabId, muted, requestId: `${REQUEST_PREFIX}-${seq}`, ask, awaitingEvent: false, ambiguous, inFlight: true };
  ops.set(id, op);
  setStatus(id, tabId, { muted, state: "pending" }, true);
  let result: MuteResult | undefined;
  try {
    result = await wv.setMuted(id, muted, op.requestId);
  } catch (e) {
    if (!current(id, op)) return; // superseded or the page went away while the host answered
    // Older hosts only expose eval. Any other rejection (the documents refused, a timeout, a lost connection, a refused
    // grant) leaves the outcome unknown or failed: the top-level media-element probe would only hide that.
    if (heldElsewhere(e)) { settle(id, op, { awaitingEvent: false, inFlight: false, early: undefined }); setStatus(id, op.tabId, undefined); }
    else if (unsupportedOp(e)) await evalFallback(id, op);
    else fail(id, op, errorText(e));
    return;
  }
  if (!current(id, op)) return;
  // An answer naming another request is not this one's (never expected; a host must echo the id it was given).
  const unrelated = result?.requestId !== undefined && result.requestId !== op.requestId;
  const state = unrelated ? "pending" : result?.state;
  if (state === "confirmed") { confirm(id, op); return; }
  if (state === "pending") {
    const early = ops.get(id)?.early;
    const waiting: MuteOp = { ...op, awaitingEvent: true, requiresId: unrelated, ambiguous: false, inFlight: false, early: undefined };
    waiting.timer = setTimeout(() => unconfirmed(id, waiting), MUTE_CONFIRM_TIMEOUT);
    ops.set(id, waiting);
    if (early) handleMuteState(id, early); // the event outran the answer
    return;
  }
  if (state === "failed") { fail(id, op, result?.error || "The page did not apply it."); return; }
  // The host says a later request took over before this one reached every frame. This view sent no later one, so the
  // state is not known: never shown as applied.
  if (state === "superseded") { settle(id, op, { awaitingEvent: false, inFlight: false, early: undefined }); showFailure(id, op, UNCONFIRMED, muted ? "This tab's mute wasn't confirmed." : "This tab's unmute wasn't confirmed."); return; }
  // An older host answers without `state`: `ok`, or echoing the requested state, means it is applied.
  if (state === undefined && (result?.ok || result?.muted === muted)) { confirm(id, op); return; }
  // It knows the operation and did not say it applied it: not confirmed (an eval would only reach the top document).
  settle(id, op, { awaitingEvent: false, inFlight: false, early: undefined });
  showFailure(id, op, UNCONFIRMED, muted ? "This tab's mute wasn't confirmed." : "This tab's unmute wasn't confirmed.");
}

/** A host without `setMuted`: mute the top document's media elements (all such a host can reach). */
async function evalFallback(id: string, op: MuteOp) {
  try {
    await wv.eval(id, `document.querySelectorAll("audio,video").forEach(el => { el.muted = ${op.muted}; })`);
    if (current(id, op)) confirm(id, op);
  } catch (e) {
    if (current(id, op)) fail(id, op, errorText(e)); // page inaccessible: say so rather than show a mute that did not happen
  }
}

/**
 * A host `muteState` page event: the outcome of a `setMuted` answered `pending`. An event with a `requestId` settles
 * only the request it names; one without (an older host) is matched by value and order. Others are ignored.
 */
export function handleMuteState(id: string, e: MuteStateEvent) {
  const op = ops.get(id);
  if (!op) return;
  const correlated = typeof e.requestId === "string";
  if (correlated ? e.requestId !== op.requestId : op.requiresId || (typeof e.muted === "boolean" && e.muted !== op.muted)) return;
  if (!op.awaitingEvent) {
    // Settled already (confirmed, or failed by the host): a stray event changes nothing.
    if (!op.inFlight) return;
    // In flight: an uncorrelated event that may belong to the request this one replaced is not its outcome. This one
    // then settles by its own answer, or by its own event, or reads as unconfirmed; never as a confirmation it did not
    // get. An event naming this request is its outcome, whatever came before.
    if (!correlated && op.ambiguous) return;
    // Keep the outcome until the `pending` answer arrives (or drop it if the answer confirms).
    ops.set(id, { ...op, early: e });
    return;
  }
  if (e.state === "confirmed") confirm(id, op);
  else if (e.state === "failed") fail(id, op, e.error || "The page did not apply it.");
}

/** A native `audible` event. A host that sends `muted` with it reports what the documents hear with their mute applied. */
export function handleAudible(id: string, tabId: string, e: { audible?: boolean; muted?: boolean }, tabMuted: boolean | undefined) {
  authoritativeAudio.add(id);
  const hears = typeof e.muted === "boolean" ? !!e.audible : !!e.audible && !(tabMuted && muteSettled(tabId));
  setAudible(tabId, hears);
}

/** What the poll learns from outside the page record: the engine list and the Browser's page layer. */
export interface AudioPollView {
  /** Whether a script run in this tab's page comes back with its value. When it does not, asking only costs a round trip. */
  answersScripts(tabId: string): boolean;
  /** Whether the page with this view id is on screen right now. */
  shown(wvId: string): boolean;
}

/** The view used when the caller gives none: every page answers and counts as on screen, so every page is asked. */
const ASK_EVERY_PAGE: AudioPollView = { answersScripts: () => true, shown: () => true };

/**
 * Ask pages whether they play sound. Pages that report sound with native events are not asked (see `authoritativeAudio`).
 * Two more kinds are left alone: a page whose engine cannot return what a script computes (it would always read as
 * silent, which is no answer), and a hidden page of the host's own Chromium engine. The Chromium rule stays after
 * that engine can return script values, until it reports sound with native events of its own.
 */
export async function pollPageAudio(getPages: () => Record<string, PageInfo>, getTabs: () => Tab[], evaluate: <T>(id: string, script: string) => Promise<T>, view: AudioPollView = ASK_EVERY_PAGE) {
  for (const [id, info] of Object.entries(getPages())) {
    if (info.loading || !info.wvId || info.adapter === "offscreen" || authoritativeAudio.has(info.wvId)) continue;
    if (!view.answersScripts(id) || (info.engine === CEF_ENGINE && !view.shown(info.wvId))) continue;
    try {
      const playing = await evaluate<boolean>(id, audibleScript);
      // Native events take precedence. Navigation may replace the document without replacing its WebView.
      const currentPage = getPages()[id];
      if (authoritativeAudio.has(info.wvId) || currentPage?.wvId !== info.wvId || currentPage.loading
        || currentPage.loadStart !== info.loadStart || currentPage.loadCompletion !== info.loadCompletion) continue;
      noteSound(id, !!playing, getTabs().find((t) => t.id === id)?.muted);
    } catch { /* keep the last known state */ }
  }
}

// ---------------------------------------------------------------- pages Mini paused

/** How long after a pause sound reported by the page is ignored: a poll already in flight must not undo the pause. */
export const MEDIA_SETTLE_MS = 2000;

/** Tabs whose page Mini paused with the sidebar's Pause row, and the page and load the pause was made on. */
const mediaMarks = new Map<string, { wvId: string; loadStart: number | undefined; at: number }>();
const mediaPausedSignal = signal<ReadonlySet<string>>(new Set());
/** Tab ids Mini paused. A paused page is not audible, so this is what lets its menu offer Play. */
export const mediaPaused: ReadonlySignal<ReadonlySet<string>> = mediaPausedSignal;
const publishMediaPaused = () => { mediaPausedSignal.value = new Set(mediaMarks.keys()); };

/** Remember that Mini paused this tab's page, and drop the tab from the audible set so its row changes at once. */
export function markMediaPaused(tabId: string, wvId: string, loadStart: number | undefined, now: number) {
  mediaMarks.set(tabId, { wvId, loadStart, at: now });
  publishMediaPaused();
  setAudible(tabId, false);
}

export function clearMediaPaused(tabId: string) {
  if (mediaMarks.delete(tabId)) publishMediaPaused();
}

/** Forget the pauses of tabs that are gone, asleep, without a page, or whose page or load is not the one paused. */
function pruneMediaPaused(pages: Record<string, PageInfo>, tabs: Tab[]) {
  if (!mediaMarks.size) return;
  for (const [tabId, mark] of [...mediaMarks]) {
    const tab = tabs.find((t) => t.id === tabId);
    const page = pages[tabId];
    if (!tab || tab.sleeping || !page || page.wvId !== mark.wvId || page.loadStart !== mark.loadStart) mediaMarks.delete(tabId);
  }
  if (mediaMarks.size !== mediaPausedSignal.value.size) publishMediaPaused();
}
