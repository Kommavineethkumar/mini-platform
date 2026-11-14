// Page hosting: native webviews placed over a measured container (host.webview), or an <iframe> fallback.
//
// Which one is not guessed from error codes: the host says what it is (`GET /api/v1/status` → `role`). A desktop
// window always gets native pages (a refused `create` is shown as an error, never swapped for an iframe); any other
// host (`mini serve`, a plain browser, headless Chrome) gets the iframe fallback.
import { effect, signal, untracked } from "@preact/signals";
import { audible, authoritativeAudio, forgetPageAudio, mutePage, pollPageAudio, syncPageAudio } from "./pageAudio";
export { audible } from "./pageAudio";
import { findCountScript, clearFindScript } from "./core/scripts";
import { READER_FETCH_SCRIPT, extractFromHtml, type Article } from "./core/reader";
import { canPlace, claim, heartbeat, lostTabs, ownerOf, type Owners } from "./core/ownership";
import { parsePrompt, permissionPhrase, type Prompt } from "./core/prompts";
import { hostOf, isInternal, isWebUrl } from "./core/url";
import { KV, type Tab } from "./core/types";
import { MiniApiError, type Bounds } from "@mini/sdk";
import { dropThumbs, maybeCapture } from "./thumbs";
import { fetchIcon } from "./icons";
import { dropExpiredPrompts, dropTabPrompts, noteDownload, permitFor, queuePrompt, quietToast, rememberedAnswer } from "./live";
import { forgetNotes, noteForAgent } from "./agentNotes";
import * as miniEnv from "./mini";
import { hostRole, iframeRect, isVisible, mini, refreshRect, standalone, viewInstance } from "./mini";
import { occlusionHolders } from "./shell";
import { PageLoads } from "./pageLoads";
import { wv, type InspectOptions, type NavigationResult, type WebviewEvent } from "./webview";
import { activeTab, dispatch, noteTitle, noteVisit, settings, tabs, uid } from "./state";
import { engineFailureText, needsAsk, shortName, siteOf, type AskFor, type EngineKind, type Target } from "./engines/model";
import { acceptedSite, acceptSite, currentEngine, decline, declinedFor, engineById, enginesSettled, forgetTab, targetFor } from "./engines/registry";
import { blockedTabs, downloadVerdict, enforceTab, forgetBlocked, orgPolicy } from "./orgPolicy";
import { closeSurface, openSurface, setCursor, startFrames, surfaceOf } from "./engines/offscreen";

export type Mode = "unknown" | "native" | "iframe";
export interface PageInfo {
  wvId?: string;
  loading: boolean;
  failed?: string;
  /** Another Browser view holds this tab's page; this one shows a card instead of placing it a second time. */
  elsewhere?: boolean;
  /** From `navigated` events when the host sends them (CR B3c); undefined = unknown, the buttons stay enabled. */
  canBack?: boolean;
  canForward?: boolean;
  /** When the current load began (ms) and the host's own progress 0..1 when it reports one. */
  loadStart?: number;
  progress?: number;
  /** The engine this page runs in (`"system"` or a pack id) and how it reaches the screen. Absent: the host's default, a native view. */
  engine?: string;
  adapter?: EngineKind;
  /** A site rule wants this tab in another engine and the person has not answered yet; no page is open. */
  askEngine?: AskFor;
  /** The engine a page is being opened in, while that takes a while (an engine that starts a program, like Chromium). */
  starting?: string;
  /** The engine that could not open this page (`failed` says why): the card then offers Built-in for this tab. */
  failedEngine?: string;
}

export const mode = signal<Mode>(standalone ? "iframe" : "unknown");
export const pages = signal<Record<string, PageInfo>>({});
/** URL each iframe should load (iframe mode). Only changes on explicit navigation. */
export const iframeSrc = signal<Record<string, string>>({});
export const visible = signal(isVisible());
/** True while the app draws over the page area (internal page, reader mode); the native view stays hidden. */
export const cover = signal(false);

let container: HTMLElement | null = null;
let ro: ResizeObserver | null = null;
const wvToTab = new Map<string, string>();
const creating = new Map<string, Promise<void>>();
const closing = new Map<string, Promise<void>>();
const frames = new Map<string, HTMLIFrameElement>();
const loads = new PageLoads();
const pageEpoch = new Map<string, number>();
const earlyEvents = new Map<string, WebviewEvent[]>();
let pendingCreates = 0;
export const inspectedTabs = new Set<string>();
export const owners = signal<Owners>({});
let lastBounds: Bounds = { x: 0, y: 0, w: 800, h: 600 };
/** The page box in the view's own pixels: what an off-screen engine renders into (no window offset). */
let lastLocal: Bounds = { x: 0, y: 0, w: 800, h: 600 };
/** Scroll positions to put back once a reopened page has loaded. */
const scrollRestore = new Map<string, { x: number; y: number }>();
/** The third-party cookie setting as the host spells it (CONTRACT § 3.1.1). */
export const cookiePolicy = (): "allow" | "block" => (settings.value.blockThirdPartyCookies ? "block" : "allow");
const dpr = () => Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
/** What was last sent for each native view, so layout churn does not turn into host calls. */
const sentBounds = new Map<string, string>();
const sentVis = new Map<string, boolean>();

const setPage = (tabId: string, patch: Partial<PageInfo>) => {
  if (patch.loading === true && !pages.value[tabId]?.loading) loads.begin(tabId);
  pages.value = { ...pages.value, [tabId]: { ...pages.value[tabId], loading: pages.value[tabId]?.loading ?? false, ...patch } };
  if (patch.loading === false) loads.finish(tabId, false);
};

export const frameRef = (tabId: string) => (el: HTMLIFrameElement | null) => { if (el) frames.set(tabId, el); else frames.delete(tabId); };
const held = (tabId: string) => !!pages.value[tabId]?.wvId || !!iframeSrc.value[tabId];
const heldTabs = () => [...new Set([...Object.entries(pages.value).filter(([, p]) => p.wvId).map(([id]) => id), ...Object.keys(iframeSrc.value)])];

// ---------------------------------------------------------------- geometry

export function setContainer(el: HTMLElement | null) {
  ro?.disconnect();
  container = el;
  if (el && typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => scheduleBounds());
    ro.observe(el);
  }
  scheduleBounds();
}

let boundsRaf = 0;
export function scheduleBounds() {
  if (boundsRaf) return;
  boundsRaf = requestAnimationFrame(() => { boundsRaf = 0; void applyBounds(); });
}

async function measure(fresh = false): Promise<Bounds | null> {
  if (!container) return null;
  const box = container.getBoundingClientRect();
  if (standalone) return { x: box.left, y: box.top, w: box.width, h: box.height };
  const r = fresh ? await refreshRect() : await iframeRect();
  if (!r) return null;
  return { x: r.x + box.left, y: r.y + box.top, w: box.width, h: box.height };
}

const boundsKey = (b: Bounds, scale?: number) => `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}${scale ? `@${scale}` : ""}`;
async function place(id: string, b: Bounds, scale?: number) {
  const k = boundsKey(b, scale);
  if (sentBounds.get(id) === k) return;
  sentBounds.set(id, k);
  await (scale ? wv.setBounds(id, b, scale) : wv.setBounds(id, b)).catch(() => { sentBounds.delete(id); });
}
const isOff = (info?: PageInfo) => info?.adapter === "offscreen";
const boundsOf = (info: PageInfo) => (isOff(info) ? lastLocal : lastBounds);
const scaleOf = (info: PageInfo) => (isOff(info) ? dpr() : undefined);

function measureBox(): Bounds | null {
  if (!container) return null;
  const box = container.getBoundingClientRect();
  return { x: 0, y: 0, w: box.width, h: box.height };
}

async function applyBounds(fresh = false) {
  const cur = activeTab.value && pages.value[activeTab.value.id];
  if (cur?.wvId && isOff(cur)) {
    // An off-screen engine renders into the box itself: its size is all that matters, not where the window is.
    const box = measureBox();
    if (!box || box.w < 2 || box.h < 2) return;
    lastLocal = box;
    await place(cur.wvId, box, dpr());
    return;
  }
  if (mode.value !== "native") return;
  const b = await measure(fresh);
  if (!b || b.w < 2 || b.h < 2) return;
  lastBounds = b;
  const t = activeTab.value;
  const id = t && pages.value[t.id]?.wvId;
  if (id) await place(id, b);
}

// ---------------------------------------------------------------- role and ownership

const externalBrowser = () => "isDesktopShell" in miniEnv && typeof miniEnv.isDesktopShell === "function" && miniEnv.isDesktopShell() === false;

let resolving: Promise<void> | null = null;
/** Settle `mode` from what the host and enclosing shell window support. Leaves it "unknown" when neither said (the first create decides). */
export function resolveMode(): Promise<void> {
  if (mode.value !== "unknown") return Promise.resolve();
  if (externalBrowser()) { mode.value = "iframe"; return Promise.resolve(); }
  resolving ??= hostRole().then((role) => {
    if (mode.value !== "unknown") return;
    if (role === "desktop" && !externalBrowser()) mode.value = "native";
    else if (role) mode.value = "iframe";
  }).finally(() => { resolving = null; });
  return resolving;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ownerQueue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = ownerQueue.then(fn, fn); ownerQueue = p.catch(() => {}); return p; };
const readOwners = async () => ((await mini.kv.get<Owners>(KV.owners).catch(() => undefined)) ?? {}) as Owners;

/** Claim the right to place `tabId`'s page. False when another live Browser view already holds it. */
function acquire(tabId: string): Promise<boolean> {
  return serial(async () => {
    const me = viewInstance();
    const o = await readOwners();
    if (!canPlace(o, tabId, me, Date.now())) return false;
    await mini.kv.set(KV.owners, claim(o, tabId, me, Date.now())).catch(() => {});
    await sleep(80);
    return ownerOf(await readOwners(), tabId, Date.now()) === me;
  });
}

type CreateOutcome = "committed" | "pending" | "rolled_back" | "failed";
const isLoadFinished = (e: WebviewEvent) =>
  e.event === "loaded" || ((e.event === "navigated" || e.event === "loading") && e.loading === false);

type PendingCommit =
  | {
      kind: "switch";
      destWvId: string;
      replacing: PageInfo;
      nextEngineOpt: string | null | undefined;
      targetInfo: Target["info"];
      timer: ReturnType<typeof setTimeout>;
    }
  | {
      kind: "transfer";
      destWvId: string;
      prevOwner: Owners[string] | undefined;
      nextEngineOpt?: string | null;
      targetInfo?: Target["info"];
      timer: ReturnType<typeof setTimeout>;
    };
const pendingCommits = new Map<string, PendingCommit>();
const pendingTransferOwners = new Map<string, Owners[string] | undefined>();

function commitPending(tabId: string) {
  const p = pendingCommits.get(tabId);
  if (!p) return;
  pendingCommits.delete(tabId);
  clearTimeout(p.timer);
  if (p.kind === "switch") {
    const oldId = p.replacing.wvId;
    if (oldId) {
      wvToTab.delete(oldId); forgetPageAudio(oldId); sentBounds.delete(oldId); sentVis.delete(oldId); closeSurface(oldId);
      void wv.close(oldId).catch(() => {});
      dropTabPrompts(tabId);
      for (const hook of closedHooks) { try { hook(tabId, oldId); } catch { /* cleanup */ } }
    }
  }
  if (p.nextEngineOpt !== undefined) void dispatch({ type: "update", id: tabId, patch: { engine: p.nextEngineOpt } });
  void publishOwner(tabId).catch(() => {});
}

function rollbackPending(tabId: string, reason: string, alreadyClosed = false) {
  const p = pendingCommits.get(tabId);
  if (!p) return;
  pendingCommits.delete(tabId);
  clearTimeout(p.timer);
  const destId = p.destWvId;
  wvToTab.delete(destId); forgetPageAudio(destId); sentBounds.delete(destId); sentVis.delete(destId); closeSurface(destId);
  loads.drop(tabId); scrollRestore.delete(tabId);
  if (!alreadyClosed) void wv.close(destId).catch(() => {});
  if (p.kind === "switch") {
    const oldId = p.replacing.wvId!;
    wvToTab.set(oldId, tabId);
    sentVis.delete(oldId);
    pages.value = { ...pages.value, [tabId]: { ...p.replacing, failed: undefined, failedEngine: undefined, starting: undefined } };
    scheduleSync(); scheduleBounds();
    void publishOwner(tabId).catch(() => {});
    quietToast(engineFailureText(new Error(reason), p.targetInfo), {
      label: "Retry",
      run: () => { void reopenTab(tabId, p.nextEngineOpt !== undefined ? { engine: p.nextEngineOpt } : {}); },
    });
    return;
  }
  const { wvId: _w, ...rest } = pages.value[tabId] ?? { loading: false };
  pages.value = { ...pages.value, [tabId]: { ...rest, loading: false, elsewhere: !!p.prevOwner, failed: reason, starting: undefined } };
  if (p.nextEngineOpt !== undefined) {
    quietToast(engineFailureText(new Error(reason), p.targetInfo), {
      label: "Retry",
      run: () => { void reopenTab(tabId, { engine: p.nextEngineOpt }); },
    });
  }
  void serial(async () => {
    const o = await readOwners();
    if (o[tabId]?.instance === viewInstance()) {
      if (p.prevOwner) o[tabId] = { ...p.prevOwner, at: Date.now() };
      else delete o[tabId];
      owners.value = o;
      await mini.kv.set(KV.owners, o).catch(() => {});
      ownersChannel?.postMessage(null);
    }
  });
}

/** Keep this view's claims fresh, give up pages another view took over, and retry the active tab once its holder is gone. */
export async function ownershipBeat() {
  const me = viewInstance();
  const now = Date.now();
  const o = await readOwners();
  const mine = heldTabs();
  for (const id of lostTabs(o, mine, me, now)) {
    if (o[id]?.transferring) continue; // the source stays usable until replacement succeeds
    if (o[id]?.wvId && o[id].wvId === pages.value[id]?.wvId) detachPage(id);
    else { await closePage(id, { keepClaim: true }); setPage(id, { elsewhere: true }); }
  }
  const still = heldTabs();
  const inFlightTransfer = (id: string) =>
    pendingCommits.get(id)?.kind === "transfer" || (pendingTransferOwners.has(id) && !held(id));
  const next = heartbeat(
    await readOwners(),
    [...new Set([...still, ...taking.keys(), ...pendingCommits.keys(), ...pendingTransferOwners.keys()])],
    me,
    now,
    new Set(tabs.value.tabs.map((t) => t.id)),
  );
  for (const id of still) {
    if (next[id]?.instance === me && !pendingCommits.has(id) && !inFlightTransfer(id)) {
      next[id] = { ...next[id], ...ownerSummary(id) };
    }
  }
  for (const id of new Set([...pendingCommits.keys(), ...pendingTransferOwners.keys()])) {
    if (inFlightTransfer(id) && next[id]?.instance === me) {
      next[id] = { ...next[id], transferring: true, wvId: undefined };
    }
  }
  owners.value = next;
  await mini.kv.set(KV.owners, next).catch(() => {});
  const act = activeTab.value;
  if (act && pages.value[act.id]?.elsewhere && canPlace(next, act.id, me, now)) { setPage(act.id, { elsewhere: false }); void ensurePage(act); }
}

/** The person (or an agent action) wants this tab's page in this view: take it from the view that has it. */
const ownerSummary = (id: string) => ({ transferring: undefined, wvId: pages.value[id]?.wvId, engine: pages.value[id]?.engine, adapter: pages.value[id]?.adapter, loading: pages.value[id]?.loading ?? false, audible: audible.value.has(id) });
async function publishOwner(tabId: string) {
  if (pendingCommits.has(tabId)) return;
  await serial(async () => {
    if (pendingCommits.has(tabId)) return;
    const o = await readOwners();
    if (o[tabId]?.instance !== viewInstance()) return;
    o[tabId] = { ...o[tabId], ...ownerSummary(tabId), at: Date.now() };
    owners.value = o; await mini.kv.set(KV.owners, o); ownersChannel?.postMessage(null);
  });
}

/** Relinquish only this pane's binding. The adopted host page must keep running. */
export function detachPage(tabId: string) {
  pageEpoch.set(tabId, (pageEpoch.get(tabId) ?? 0) + 1);
  const id = pages.value[tabId]?.wvId;
  if (id) { wvToTab.delete(id); forgetPageAudio(id); sentBounds.delete(id); sentVis.delete(id); closeSurface(id); }
  const { [tabId]: _src, ...src } = iframeSrc.value; iframeSrc.value = src;
  loads.drop(tabId); dropTabPrompts(tabId); inspectedTabs.delete(tabId);
  setPage(tabId, { wvId: undefined, loading: false, elsewhere: true, starting: undefined });
}

const taking = new Map<string, Promise<void>>();
export function takePage(tabId: string): Promise<void> {
  const existing = taking.get(tabId);
  if (existing) return existing;
  const task = adoptPage(tabId).finally(() => taking.delete(tabId));
  taking.set(tabId, task);
  return task;
}
async function adoptPage(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || held(tabId) || enforceTab(t)) return;
  // Finish any automatic ownership check before explicitly taking the page.
  await creating.get(tabId);
  if (held(tabId)) return;
  pendingCreates++;
  try {
    if (mode.value === "unknown") await resolveMode();
    const owner = (await readOwners())[tabId];
    const canAdoptHere = mode.value !== "iframe" || owner?.adapter === "offscreen";
    let adopted: Awaited<ReturnType<typeof wv.adopt>> | undefined;
    if (owner?.wvId && canAdoptHere) {
      wv.onEvent(onEvent);
      try { adopted = await wv.adopt(owner.wvId); } catch { /* older/cross-window hosts need a replacement */ }
    }
    const adoptedKind = adopted?.kind === "offscreen" || adopted?.kind === "native" ? adopted.kind : owner?.adapter;
    const samePage = adopted?.adopted === true && !!owner?.wvId && (mode.value !== "iframe" || adoptedKind === "offscreen");
    await serial(async () => {
      const o = claim(await readOwners(), tabId, viewInstance(), Date.now());
      o[tabId] = { ...o[tabId], wvId: samePage ? owner!.wvId : undefined, transferring: !samePage };
      await mini.kv.set(KV.owners, o); owners.value = o; ownersChannel?.postMessage(null);
    });
    if (samePage && owner?.wvId) {
      const id = owner.wvId;
      wvToTab.set(id, tabId);
      const adapter = adoptedKind;
      setPage(tabId, { wvId: id, engine: adopted?.engine ?? owner.engine, adapter, loading: adopted?.loading ?? owner.loading ?? false, elsewhere: false, failed: undefined });
      if (adapter === "offscreen") { openSurface(id, tabId); startFrames(); } else if (!externalBrowser() && mode.value !== "iframe") mode.value = "native";
      const muted = t.muted ?? adopted?.muted ?? false;
      await setTabMuted(tabId, muted);
      for (const event of earlyEvents.get(id) ?? []) onEvent(event);
      earlyEvents.delete(id);
      await applyBounds(); scheduleSync(); await publishOwner(tabId); return;
    }
    pendingTransferOwners.set(tabId, owner);
    setPage(tabId, { elsewhere: false });
    try { await ensurePage(t); } finally {
      pendingTransferOwners.delete(tabId);
      if (pendingCommits.has(tabId)) { /* wait for async initial navigation commit/rollback */ }
      else if (held(tabId)) await publishOwner(tabId);
      else await serial(async () => {
        const o = await readOwners();
        if (o[tabId]?.instance !== viewInstance()) return;
        if (owner) o[tabId] = owner; else delete o[tabId];
        await mini.kv.set(KV.owners, o); owners.value = o; ownersChannel?.postMessage(null);
        setPage(tabId, { elsewhere: !!owner });
      });
    }
  } finally { pendingCreates--; if (!pendingCreates) earlyEvents.clear(); }
}

// ---------------------------------------------------------------- lifecycle

/** Make sure `tab` has a live page (webview or iframe entry). Safe to call repeatedly. */
export function ensurePage(tab: Tab): Promise<void> {
  const close = closing.get(tab.id);
  if (close) return close.then(() => { const fresh = tabs.value.tabs.find((t) => t.id === tab.id); return fresh ? ensurePage(fresh) : undefined; });
  if (isInternal(tab.url) || !isWebUrl(tab.url) || tab.sleeping || tab.snoozedUntil) return Promise.resolve();
  // The organization's policy decides before any page is opened (a new tab, a restored one, a pop-up): a blocked tab gets a card, not a page.
  if (enforceTab(tab)) { if (pages.value[tab.id]?.wvId || iframeSrc.value[tab.id]) void closePage(tab.id); return Promise.resolve(); }
  if (held(tab.id)) return Promise.resolve();
  const inflight = creating.get(tab.id);
  if (inflight) return inflight;
  const p = (async () => {
    if (mode.value === "unknown") await resolveMode();
    await enginesSettled();
    if (held(tab.id)) return;
    if (!(await acquire(tab.id))) { setPage(tab.id, { elsewhere: true }); return; }
    if (pages.value[tab.id]?.elsewhere) setPage(tab.id, { elsewhere: false });
    // A navigation that ran while we waited for ownership has already placed (and maybe loaded) the page.
    if (held(tab.id)) return;
    const target = targetFor(tab);
    const ask = needsAsk(target, siteOf(tab.url), settings.value.askBeforeEngineSwitch && !acceptedSite(tab.id, siteOf(tab.url)), declinedFor(tab.id));
    if (ask) {
      // A site rule sends this tab to another engine: wait for the person before opening anything.
      const had = pages.value[tab.id]?.askEngine;
      if (!had || had.engine !== ask.engine || had.host !== ask.host) setPage(tab.id, { askEngine: ask, loading: false });
      return;
    }
    if (pages.value[tab.id]?.askEngine) setPage(tab.id, { askEngine: undefined });
    if (target.kind === "native" && mode.value === "iframe") {
      iframeSrc.value = { ...iframeSrc.value, [tab.id]: tab.url };
      setPage(tab.id, { loading: true, loadStart: Date.now(), failed: undefined });
      return;
    }
    await createNative(tab, target);
  })().finally(() => creating.delete(tab.id));
  creating.set(tab.id, p);
  return p;
}

const GRANT_HINT = "Mini hasn't allowed the Browser to show web pages. Open Settings, then Apps, then Browser, and allow “Show web pages”.";

async function createNative(tab: Tab, target: Target = targetFor(tab), replacing?: PageInfo, optsEngine?: string | null): Promise<CreateOutcome> {
  const epoch = pageEpoch.get(tab.id) ?? 0;
  const off = target.kind === "offscreen";
  let b = off ? (measureBox() ?? lastLocal) : ((await measure()) ?? lastBounds);
  // A hidden view (agent work with no window open) measures ~0: give the page a normal-sized viewport.
  if (b.w < 200 || b.h < 200) b = { x: 0, y: 0, w: 1000, h: 700 };
  // An engine that is a program Mini has to start can take a while the first time: say so, instead of an empty page.
  if (off) setPage(tab.id, { starting: shortName(engineById(target.id)), failed: undefined, failedEngine: undefined });
  wv.onEvent(onEvent);
  pendingCreates++;
  try {
    const made = await wv.create({ url: tab.url, bounds: b, private: tab.private, agent: tab.agent, engine: target.id, scale: off ? dpr() : undefined, thirdPartyCookies: cookiePolicy() });
    const { id } = made;
    if ((pageEpoch.get(tab.id) ?? 0) !== epoch || !tabs.value.tabs.some((t) => t.id === tab.id && !t.sleeping && !t.snoozedUntil)) {
      await wv.close(id).catch(() => {}); return "failed";
    }
    const owner = (await readOwners())[tab.id];
    if (owner && owner.instance !== viewInstance()) { await wv.close(id).catch(() => {}); if (replacing) detachPage(tab.id); return "failed"; }
    const early = earlyEvents.get(id) ?? [];
    if (replacing?.wvId || owner?.transferring) {
      await Promise.resolve(); // include queued native load errors without timer/fake-timer hazards
      const freshEarly = earlyEvents.get(id) ?? early;
      const failure = freshEarly.find((e) => e.event === "loadError" || e.kind === "loadError" || e.error);
      if (made.navigationError?.trim() || failure) {
        await wv.close(id).catch(() => {});
        throw new Error(made.navigationError || failure?.error || failure?.message || "The destination page could not load.");
      }
    }
    const postMicroEarly = earlyEvents.get(id) ?? [];
    const settledAlready =
      made.loading !== true ||
      postMicroEarly.some(isLoadFinished);
    const deferCommit = !settledAlready && (!!replacing?.wvId || !!owner?.transferring);
    if (replacing?.wvId) {
      if (deferCommit) {
        wvToTab.delete(replacing.wvId);
        sentVis.set(replacing.wvId, false);
        await wv.hide(replacing.wvId).catch(() => {});
        const timer = setTimeout(() => rollbackPending(tab.id, "The destination page timed out while loading."), 30_000);
        (timer as unknown as { unref?: () => void }).unref?.();
        pendingCommits.set(tab.id, { kind: "switch", destWvId: id, replacing, nextEngineOpt: optsEngine, targetInfo: target.info, timer });
      } else {
        wvToTab.delete(replacing.wvId); forgetPageAudio(replacing.wvId); sentBounds.delete(replacing.wvId); sentVis.delete(replacing.wvId); closeSurface(replacing.wvId);
        await wv.close(replacing.wvId).catch(() => {});
        dropTabPrompts(tab.id);
        for (const hook of closedHooks) { try { hook(tab.id, replacing.wvId); } catch { /* cleanup */ } }
      }
    } else if (deferCommit && owner?.transferring) {
      const timer = setTimeout(() => rollbackPending(tab.id, "The destination page timed out while loading."), 30_000);
      (timer as unknown as { unref?: () => void }).unref?.();
      pendingCommits.set(tab.id, {
        kind: "transfer",
        destWvId: id,
        prevOwner: pendingTransferOwners.get(tab.id),
        ...(optsEngine !== undefined ? { nextEngineOpt: optsEngine, targetInfo: target.info } : {}),
        timer,
      });
    }
    if (tab.muted !== undefined) await mutePage(id, tab.muted);
    loads.resetHost(tab.id);
    loads.begin(tab.id);
    const { [tab.id]: _src, ...src } = iframeSrc.value; iframeSrc.value = src;
    // The host may say how it made the page; believe it over our guess.
    const offscreen = made.kind === "offscreen" || made.offscreen === true || (made.kind !== "native" && off);
    if (!offscreen && !externalBrowser() && mode.value !== "iframe") mode.value = "native";
    wvToTab.set(id, tab.id);
    sentBounds.set(id, boundsKey(b, offscreen ? dpr() : undefined));
    setPage(tab.id, { wvId: id, loading: made.loading ?? true, canBack: made.canGoBack, canForward: made.canGoForward, elsewhere: false, askEngine: undefined, loadStart: Date.now(), failed: undefined, failedEngine: undefined, starting: undefined, adapter: offscreen ? "offscreen" : "native", engine: made.engine ?? target.id });
    if (offscreen) { openSurface(id, tab.id); startFrames(); lastLocal = b; } else lastBounds = b;
    loads.accepts(tab.id, made.loadVersion);
    for (const event of earlyEvents.get(id) ?? []) onEvent(event);
    earlyEvents.delete(id);
    if (pages.value[tab.id]?.wvId !== id) return deferCommit ? "rolled_back" : "failed";
    if (made.loading === false && pages.value[tab.id]?.loading === false) restorePageScroll(tab.id);
    if (!deferCommit) void publishOwner(tab.id).catch(() => {});
    if (tab.zoom && tab.zoom !== 1) void wv.zoom(id, tab.zoom).catch(() => {});
    scheduleSync();
    return deferCommit ? "pending" : "committed";
  } catch (e) {
    if (replacing) { setPage(tab.id, { starting: undefined }); throw e; }
    const code = (e as MiniApiError).code;
    // Only a host that is not a desktop switches to the iframe fallback. In the desktop window a refusal is an error to show.
    if (mode.value === "unknown" && code === "unsupported_role") {
      mode.value = "iframe";
      // This tab's own creation is still in flight, so place its frame here; the others go through ensurePage.
      iframeSrc.value = { ...iframeSrc.value, [tab.id]: tab.url };
      setPage(tab.id, { loading: true, loadStart: Date.now(), failed: undefined, starting: undefined });
      for (const t of tabs.value.tabs) if (t.id !== tab.id && !t.sleeping && !t.snoozedUntil && isWebUrl(t.url)) void ensurePage(t);
    } else {
      const grant = code === "capability_not_granted" || code === "capability_not_declared" || code === "forbidden";
      // A page that cannot open says why, in the page area, with a way forward: never an empty page.
      const engineFailed = off && !grant;
      setPage(tab.id, {
        failed: grant ? GRANT_HINT : engineFailed ? engineFailureText(e, engineById(target.id)) : (e as Error).message,
        failedEngine: engineFailed ? target.id : undefined,
        starting: undefined, loading: false,
      });
    }
    return "failed";
  } finally {
    pendingCreates--;
    if (!pendingCreates) earlyEvents.clear();
  }
}

/** The card's "Open in Built-in": this tab only (Settings › Browser engine changes the default for new tabs). */
export async function useBuiltIn(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) return;
  if (held(tabId)) { await reopenTab(tabId, { engine: "system" }); return; }
  setPage(tabId, { failed: undefined, failedEngine: undefined, starting: undefined });
  await dispatch({ type: "update", id: tabId, patch: { engine: "system" } });
  const fresh = tabs.value.tabs.find((x) => x.id === tabId);
  if (fresh) await ensurePage(fresh);
}

/** Try again after a failure (the card's button). */
export function retryPage(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) return Promise.resolve();
  const hadWv = !!pages.value[tabId]?.wvId;
  setPage(tabId, { failed: undefined, failedEngine: undefined });
  if (hadWv) {
    return navigate(tabId, t.url, { record: false }).catch((e) => {
      setPage(tabId, { loading: false, failed: (e as Error)?.message || "The page could not load." });
    });
  }
  if (iframeSrc.value[tabId]) {
    const { [tabId]: _old, ...rest } = iframeSrc.value;
    iframeSrc.value = rest;
  }
  return ensurePage(t);
}

const closedHooks = new Set<(tabId: string, wvId?: string) => void>();
/** Run `fn` whenever a tab's page is closed (to drop what was remembered about it). */
export const onPageClosed = (fn: (tabId: string, wvId?: string) => void) => { closedHooks.add(fn); };

export function closePage(tabId: string, opts: { keepClaim?: boolean } = {}): Promise<void> {
  const existing = closing.get(tabId);
  if (existing) return existing;
  const task = closeOwnedPage(tabId, opts).finally(() => closing.delete(tabId));
  closing.set(tabId, task); return task;
}
async function closeOwnedPage(tabId: string, opts: { keepClaim?: boolean }) {
  pageEpoch.set(tabId, (pageEpoch.get(tabId) ?? 0) + 1);
  inspectedTabs.delete(tabId);
  const pending = pendingCommits.get(tabId);
  if (pending) {
    pendingCommits.delete(tabId);
    clearTimeout(pending.timer);
    if (pending.kind === "switch" && pending.replacing.wvId) {
      const oldId = pending.replacing.wvId;
      wvToTab.delete(oldId); forgetPageAudio(oldId); sentBounds.delete(oldId); sentVis.delete(oldId); closeSurface(oldId);
      await wv.close(oldId).catch(() => {});
    }
  }
  const info = pages.value[tabId];
  if (info?.wvId) {
    const owner = (await readOwners())[tabId];
    if (owner?.wvId === info.wvId && owner.instance !== viewInstance()) { detachPage(tabId); return; }
  }
  for (const f of closedHooks) { try { f(tabId, info?.wvId); } catch { /* a hook must not stop a close */ } }
  if (info?.wvId) { wvToTab.delete(info.wvId); forgetPageAudio(info.wvId); sentBounds.delete(info.wvId); sentVis.delete(info.wvId); closeSurface(info.wvId); await wv.close(info.wvId).catch(() => {}); }
  const { [tabId]: _p, ...rest } = pages.value; pages.value = rest;
  const { [tabId]: _s, ...rest2 } = iframeSrc.value; iframeSrc.value = rest2;
  loads.drop(tabId);
  scrollRestore.delete(tabId);
  forgetTab(tabId);
  forgetNotes(tabId);
  dropTabPrompts(tabId);
  if (audible.value.has(tabId)) { const n = new Set(audible.value); n.delete(tabId); audible.value = n; }
  void opts;
}

export async function sleepTab(tabId: string) {
  await dispatch({ type: "sleep", id: tabId });
  if (tabs.value.tabs.find((t) => t.id === tabId)?.sleeping) await closePage(tabId);
}

// ---------------------------------------------------------------- visibility sync

let syncing = false, syncAgain = false;
export function scheduleSync() { void sync(); }
async function sync() {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    do {
      syncAgain = false;
      const act = activeTab.value;
      // Popups the Browser draws over the page do not hide it: the shell swaps it for a snapshot (see shell.ts `occlude`).
      const showActive = visible.value && !cover.value && !!act && !isInternal(act.url) && !pages.value[act.id]?.failed && !pages.value[act.id]?.askEngine;
      for (const [tabId, info] of Object.entries(pages.value)) {
        if (!info.wvId) continue;
        const want = showActive && tabId === act!.id;
        if (want) {
          await place(info.wvId, boundsOf(info), scaleOf(info));
          if (pages.value[tabId]?.wvId !== info.wvId) continue;
          if (sentVis.get(info.wvId) !== true) { sentVis.set(info.wvId, true); await wv.show(info.wvId).catch(() => { sentVis.delete(info.wvId!); }); }
        } else if (sentVis.get(info.wvId) !== false) { sentVis.set(info.wvId, false); await wv.hide(info.wvId).catch(() => { sentVis.delete(info.wvId!); }); }
      }
    } while (syncAgain);
  } finally { syncing = false; }
}

/** Hide every native page (the view is going away or hidden). Best effort and synchronous in intent. */
export function hideAllPages() {
  for (const info of Object.values(pages.value)) if (info.wvId) { sentVis.set(info.wvId, false); void wv.hide(info.wvId).catch(() => {}); }
}

let ownersChannel: BroadcastChannel | undefined;

/** Wire reactive behaviour: wake/create the active tab's page and keep native views in step with state. */
export function startPageEffects() {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      ownersChannel = new BroadcastChannel("mini.browser.owners");
      ownersChannel.onmessage = () => { void ownershipBeat().catch(() => {}); };
    }
  } catch { /* opaque-origin sandboxes may disallow BroadcastChannel; the ownership timer remains active */ }
  const timers: ReturnType<typeof setInterval>[] = [];
  // Layout safety net: the shell pushes `rect` on layout changes and the container is observed, but a missed message
  // would leave the page misplaced, so re-ask now and then (only costs a call when something changed).
  timers.push(setInterval(() => { if ((mode.value === "native" || isOff((activeTab.value && pages.value[activeTab.value.id]) || undefined)) && visible.value) void applyBounds(true); }, 2000));
  timers.push(setInterval(() => { void ownershipBeat().catch(() => {}); }, 2500));
  timers.push(setInterval(() => { void pollAudible(); }, 5000));
  timers.push(setInterval(() => sweepPrompts(), 5000));
  timers.push(setInterval(() => { const t = activeTab.value; if (t) scheduleThumb(t.id, 0); }, 60_000));
  const onHide = () => hideAllPages();
  if (typeof window !== "undefined") window.addEventListener("pagehide", onHide);
  const timersStop = () => { ownersChannel?.close(); ownersChannel = undefined; timers.forEach(clearInterval); if (typeof window !== "undefined") window.removeEventListener("pagehide", onHide); };
  return [
    timersStop,
    effect(() => { const p = pages.value, t = tabs.value.tabs; untracked(() => syncPageAudio(p, t)); }),
    // The third-party cookie setting reaches the engine's stores when it is read at boot and whenever the person changes it.
    effect(() => { const v = cookiePolicy(); untracked(() => void applyStorePolicy(v)); }),
    effect(() => {
      // Only the active tab (and its url/sleep state) should re-run this; creating pages must not re-trigger it.
      const t = activeTab.value;
      if (!t) return;
      untracked(() => {
        if (!t.sleeping) void ensurePage(t);
        else if (!isInternal(t.url)) void dispatch({ type: "wake", id: t.id });
      });
    }),
    effect(() => { void [activeTab.value?.id, activeTab.value?.url, visible.value, cover.value, pages.value, mode.value]; scheduleSync(); scheduleBounds(); }),
    effect(() => {
      const live = Object.entries(pages.value).filter(([, p]) => p.wvId); void audible.value;
      untracked(() => { for (const [id] of live) void publishOwner(id).catch(() => {}); });
    }),
    effect(() => {
      // Pages of tabs that were closed (here or from the sidebar) or snoozed go away.
      const live = new Set(tabs.value.tabs.filter((t) => !t.snoozedUntil).map((t) => t.id));
      for (const id of Object.keys(pages.value)) if (!live.has(id)) void closePage(id);
      for (const id of Object.keys(iframeSrc.value)) if (!live.has(id)) void closePage(id);
      for (const id of Object.keys(blockedTabs.value)) if (!tabs.value.tabs.some((t) => t.id === id)) forgetBlocked(id);
      dropThumbs(new Set(tabs.value.tabs.map((t) => t.id)));
    }),
    // The organization changed its policy (or the person moved to another org's workspace): open tabs are checked again. A page that is
    // now blocked is closed; a tab that was blocked and no longer is gets its page.
    effect(() => {
      const p = orgPolicy.value;
      untracked(() => {
        for (const t of tabs.value.tabs) {
          if (!isWebUrl(t.url)) continue;
          const was = !!blockedTabs.value[t.id];
          const now = enforceTab(t, p);
          if (now && (pages.value[t.id]?.wvId || iframeSrc.value[t.id])) void closePage(t.id);
          else if (!now && was && t.id === activeTab.value?.id) void ensurePage(t);
        }
      });
    }),
  ];
}

// ---------------------------------------------------------------- navigation

export async function navigate(tabId: string, url: string, opts: { record?: boolean } = {}) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  await dispatch({ type: "update", id: tabId, patch: { url } }, { type: "wake", id: tabId });
  const t = tabs.value.tabs.find((x) => x.id === tabId)!;
  if (isInternal(url)) { forgetBlocked(tabId); return; }
  if (enforceTab(t)) { if (pages.value[tabId]?.wvId || iframeSrc.value[tabId]) await closePage(tabId); return; }
  if (pages.value[tabId]?.failed) setPage(tabId, { failed: undefined });
  // `mini serve` has no native views, so Built-in pages are frames; an engine that streams its pages (Chromium) still runs through the host.
  if (mode.value === "iframe" && !isOff(pages.value[tabId]) && targetFor(t).kind === "native") {
    iframeSrc.value = { ...iframeSrc.value, [tabId]: url };
    setPage(tabId, { loading: true, loadStart: Date.now() });
    if (opts.record !== false) noteVisit(t, url, hostOf(url));
    return;
  }
  const info = pages.value[tabId];
  if (await followEngineRule(t)) return;
  if (info?.wvId) {
    setPage(tabId, { loading: true, loadStart: Date.now() });
    const version = loads.begin(tabId);
    try { const result = await wv.navigate(info.wvId, url); reconcileNavigation(tabId, info.wvId, version, result); }
    catch (e) { if (loads.loadVersion.get(tabId) === version) setPage(tabId, { loading: false }); throw e; }
  }
  else await ensurePage(t);
}

// ---------------------------------------------------------------- third-party cookies, inspector, reopen helpers

let appliedPolicy: string | null = null;
/**
 * Tell the engine how to treat third-party cookies for the stores the Browser uses (`setStorePolicy`, CONTRACT § 3.1.1). New pages
 * also get it on `create`, so a page never starts under an older policy. A host that does not know the op leaves the setting
 * unapplied; the next change (or `force`) tries again.
 */
export async function applyStorePolicy(policy: "allow" | "block" = cookiePolicy(), force = false): Promise<boolean> {
  if (!force && appliedPolicy === policy) return true;
  appliedPolicy = policy;
  let ok = false;
  for (const store of ["personal", "agent"] as const) {
    try { await wv.setStorePolicy(store, policy); ok = true; } catch { /* unsupported here, or no desktop */ }
  }
  if (!ok) appliedPolicy = null;
  return ok;
}
export const resetStorePolicy = () => { appliedPolicy = null; };

/** Open the engine's web inspector for the tab's page. Throws a plain sentence when this engine cannot. */
export async function inspectTab(tabId: string, opts: InspectOptions = {}): Promise<void> {
  const id = pages.value[tabId]?.wvId;
  if (!id) throw new MiniApiError("unsupported_role", "Inspect needs a page open in the Mini desktop app.");
  const reasonOf = (e: unknown) => String((e as { detail?: { reason?: unknown } })?.detail?.reason ?? "");
  try { await wv.inspect(id, opts); inspectedTabs.add(tabId); }
  catch (e) {
    if (String((e as { code?: unknown }).code) === "unsupported") throw new MiniApiError("unsupported_role", "This engine has no web inspector.");
    // Developer mode is off: the shell asks "Turn on developer mode?" (never an app-drawn dialog; it respects the organization's
    // lock), and the inspector opens once the person says yes. Locked by the organization or declined: a plain sentence.
    if (reasonOf(e) !== "developer_mode_off") throw e;
    const r = await mini.ui.askDeveloperMode();
    if (!r.enabled) throw new MiniApiError("forbidden", r.reason === "locked" ? "Your organization has turned developer mode off, so pages cannot be inspected." : "Developer mode stays off, so the page was not inspected.");
    try { await wv.inspect(id, opts); inspectedTabs.add(tabId); }
    catch (e2) {
      if (String((e2 as { code?: unknown }).code) === "unsupported") throw new MiniApiError("unsupported_role", "This engine has no web inspector.");
      throw e2;
    }
  }
}

/** Put the page back at this scroll position once it has loaded (reopening a closed tab). */
export const restoreScrollOnLoad = (tabId: string, at: { x: number; y: number }) => { scrollRestore.set(tabId, at); };

/** The tab's scroll position now, or undefined when it has none, is at the top, or the page does not answer in time. */
export const scrollOf = (tabId: string, waitMs = 300) => (pages.value[tabId]?.wvId ? readScroll(tabId, waitMs) : Promise.resolve(undefined));

// ---------------------------------------------------------------- engines: reopen, switch, rules

const readScroll = async (tabId: string, waitMs = 700): Promise<{ x: number; y: number } | undefined> => {
  try {
    const r = await Promise.race([evalIn<[number, number]>(tabId, "[Math.round(window.scrollX), Math.round(window.scrollY)]"), sleep(waitMs).then(() => undefined)]);
    return Array.isArray(r) && (r[0] || r[1]) ? { x: Number(r[0]) || 0, y: Number(r[1]) || 0 } : undefined;
  } catch { return undefined; }
};

/** Create the destination before releasing the source. Failure leaves the live page intact. */
const reopening = new Map<string, Promise<void>>();
export function reopenTab(tabId: string, opts: { engine?: string | null } = {}): Promise<void> {
  const previous = reopening.get(tabId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => replacePage(tabId, opts));
  reopening.set(tabId, next);
  void next.finally(() => { if (reopening.get(tabId) === next) reopening.delete(tabId); }).catch(() => {});
  return next;
}
async function replacePage(tabId: string, opts: { engine?: string | null }) {
  await taking.get(tabId);
  await creating.get(tabId);
  const inflight = pendingCommits.get(tabId);
  if (inflight?.kind === "switch") {
    pendingCommits.delete(tabId);
    clearTimeout(inflight.timer);
    const prevDest = inflight.destWvId;
    wvToTab.delete(prevDest); forgetPageAudio(prevDest); sentBounds.delete(prevDest); sentVis.delete(prevDest); closeSurface(prevDest);
    if (inflight.replacing.wvId) wvToTab.set(inflight.replacing.wvId, tabId);
    pages.value = { ...pages.value, [tabId]: inflight.replacing };
    await wv.close(prevDest).catch(() => {});
  } else if (inflight?.kind === "transfer") {
    pendingTransferOwners.set(tabId, inflight.prevOwner);
    try {
      pendingCommits.delete(tabId);
      clearTimeout(inflight.timer);
      const prevDest = inflight.destWvId;
      wvToTab.delete(prevDest); forgetPageAudio(prevDest); sentBounds.delete(prevDest); sentVis.delete(prevDest); closeSurface(prevDest);
      const { wvId: _w, ...restPage } = pages.value[tabId] ?? { loading: false };
      pages.value = { ...pages.value, [tabId]: { ...restPage, loading: false } };
      await wv.close(prevDest).catch(() => {});
      const restoreTransferOwner = async () => {
        await serial(async () => {
          const o = await readOwners();
          if (o[tabId]?.instance !== viewInstance()) return;
          if (inflight.prevOwner) o[tabId] = { ...inflight.prevOwner, at: Date.now() };
          else delete o[tabId];
          owners.value = o;
          await mini.kv.set(KV.owners, o).catch(() => {});
          ownersChannel?.postMessage(null);
        });
        setPage(tabId, { elsewhere: !!inflight.prevOwner });
      };
      const tab = tabs.value.tabs.find((t) => t.id === tabId);
      if (!tab || tab.sleeping || tab.snoozedUntil || isInternal(tab.url) || !isWebUrl(tab.url) || enforceTab(tab)) {
        await restoreTransferOwner();
        if (tab && opts.engine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
        return;
      }
      const mergedEngine = opts.engine !== undefined ? opts.engine : inflight.nextEngineOpt;
      const destination = { ...tab, ...(mergedEngine !== undefined ? { engine: mergedEngine } : {}) };
      const target = targetFor(destination);
      if (mode.value === "unknown") await resolveMode();
      if (target.kind === "native" && mode.value === "iframe") {
        if (mergedEngine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: mergedEngine } });
        iframeSrc.value = { ...iframeSrc.value, [tabId]: destination.url };
        setPage(tabId, { wvId: undefined, engine: target.id, adapter: undefined, loading: true, loadStart: Date.now(), failed: undefined, failedEngine: undefined, starting: undefined, elsewhere: false });
        await publishOwner(tabId);
        return;
      }
      const fromEngine = inflight.prevOwner?.engine ?? currentEngine.value;
      if (!tab.private && fromEngine && target.id && fromEngine !== target.id) {
        await wv.syncCookies(fromEngine, target.id, tab.agent ? "agent" : "personal").catch(() => {});
      }
      const outcome = await createNative(destination, target, undefined, mergedEngine);
      if (outcome === "committed" && mergedEngine !== undefined) {
        await dispatch({ type: "update", id: tabId, patch: { engine: mergedEngine } });
      } else if (outcome === "failed") {
        await restoreTransferOwner();
        if (mergedEngine !== undefined) {
          quietToast(engineFailureText(new Error(pages.value[tabId]?.failed || "The destination page could not load."), target.info), {
            label: "Retry",
            run: () => { void reopenTab(tabId, { engine: mergedEngine }); },
          });
        }
      }
    } finally {
      pendingTransferOwners.delete(tabId);
    }
    return;
  }
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (mode.value === "unknown") await resolveMode();
  const original = pages.value[tabId];
  const destination = { ...tab, ...(opts.engine !== undefined ? { engine: opts.engine } : {}) };
  const target = targetFor(destination);
  if (original?.wvId && !tab.sleeping && !tab.snoozedUntil) {
    if (target.kind === "native" && mode.value === "iframe") {
      const oldId = original.wvId;
      wvToTab.delete(oldId); forgetPageAudio(oldId); sentBounds.delete(oldId); sentVis.delete(oldId); closeSurface(oldId);
      await wv.close(oldId).catch(() => {});
      dropTabPrompts(tabId);
      for (const hook of closedHooks) { try { hook(tabId, oldId); } catch { /* cleanup */ } }
      if (opts.engine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
      iframeSrc.value = { ...iframeSrc.value, [tabId]: destination.url };
      setPage(tabId, { wvId: undefined, engine: target.id, adapter: undefined, loading: true, loadStart: Date.now(), failed: undefined, failedEngine: undefined, starting: undefined });
      await publishOwner(tabId);
      return;
    }
    const scroll = await readScroll(tabId);
    const fromEngine = original.engine ?? currentEngine.value;
    try {
      if (!tab.private && fromEngine && target.id && fromEngine !== target.id) await wv.syncCookies(fromEngine, target.id, tab.agent ? "agent" : "personal").catch(() => {});
      if (pages.value[tabId]?.wvId !== original.wvId) return;
      if (scroll) scrollRestore.set(tabId, scroll);
      const outcome = await createNative(destination, target, original, opts.engine);
      if (outcome === "committed" && opts.engine !== undefined) {
        await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
      }
    } catch (e) {
      scrollRestore.delete(tabId);
      quietToast(engineFailureText(e, target.info), { label: "Retry", run: () => { void reopenTab(tabId, opts); } });
    }
    return;
  }
  if (opts.engine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
  if (iframeSrc.value[tabId]) { const { [tabId]: _old, ...rest } = iframeSrc.value; iframeSrc.value = rest; }
  setPage(tabId, { askEngine: undefined, failed: undefined });
  await ensurePage(destination);
}

async function followEngineRule(tab: Tab): Promise<boolean> {
  const info = pages.value[tab.id];
  const target = targetFor(tab);
  if (!info?.wvId || !target.id || target.id === info.engine || tab.engine) return false;
  const ask = needsAsk(target, siteOf(tab.url), settings.value.askBeforeEngineSwitch && !acceptedSite(tab.id, siteOf(tab.url)), declinedFor(tab.id));
  if (ask) setPage(tab.id, { askEngine: ask });
  else await reopenTab(tab.id);
  return true;
}

/**
 * Explicit reopen-all action: every live tab reopens in the chosen engine, the shown one first. Choices made
 * for single tabs end here (the person just chose an engine for everything). Returns how many pages were reopened.
 */
export async function reopenAll(to: string | undefined): Promise<number> {
  if (to) currentEngine.value = to;
  const all = tabs.value.tabs;
  const overrides = all.filter((t) => t.engine);
  if (overrides.length) await dispatch(...overrides.map((t) => ({ type: "update" as const, id: t.id, patch: { engine: null } })));
  const act = activeTab.value?.id;
  const open = all.filter((t) => (held(t.id) || pages.value[t.id]?.askEngine) && !t.snoozedUntil);
  const order = [...open.filter((t) => t.id === act), ...open.filter((t) => t.id !== act)];
  let n = 0;
  for (const t of order) {
    if (!held(t.id)) { setPage(t.id, { askEngine: undefined }); if (t.id === act) await ensurePage(tabs.value.tabs.find((x) => x.id === t.id) ?? t); continue; }
    await reopenTab(t.id);
    n++;
  }
  return n;
}

/** The person answered "Open in Chromium" on a site rule's question. */
export async function acceptEngine(tabId: string) {
  const ask = pages.value[tabId]?.askEngine;
  if (!ask) return;
  acceptSite(tabId, ask.host);
  setPage(tabId, { askEngine: undefined });
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (t) { if (held(tabId)) await reopenTab(tabId); else await ensurePage(t); }
}

/** The person answered "Open here": keep the tab in the usual engine, and do not ask again for this site in this tab. */
export async function declineEngine(tabId: string) {
  const ask = pages.value[tabId]?.askEngine;
  if (!ask) return;
  decline(tabId, ask.host);
  setPage(tabId, { askEngine: undefined });
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (t) { if (held(tabId)) await navigate(tabId, t.url); else await ensurePage(t); }
}

/** The engine this tab's page runs in, or the one it would open in when it has no page yet. */
export function engineOfTab(tabId: string): string | undefined {
  const info = pages.value[tabId];
  if (info?.engine) return info.engine;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  return t ? targetFor(t).id : undefined;
}
export const engineInfoOfTab = (tabId: string) => engineById(engineOfTab(tabId));

const frame = (tabId: string) => frames.get(tabId);
const sameOrigin = (tabId: string): Window | null => { try { const w = frame(tabId)?.contentWindow; if (w && w.document) return w; } catch { /* cross-origin */ } return null; };

function reconcileNavigation(tabId: string, id: string, version: number, result?: NavigationResult) {
  if (!result || pages.value[tabId]?.wvId !== id || loads.loadVersion.get(tabId) !== version || !loads.accepts(tabId, result.loadVersion)) return;
  if (typeof result.canGoBack === "boolean") setPage(tabId, { canBack: result.canGoBack });
  if (typeof result.canGoForward === "boolean") setPage(tabId, { canForward: result.canGoForward });
  if (result.navigated === false || result.loading === false) setPage(tabId, { loading: false });
}

export async function control(tabId: string, op: "back" | "forward" | "reload" | "stop") {
  const info = pages.value[tabId];
  if (info?.wvId) {
    setPage(tabId, { loading: op !== "stop", loadStart: Date.now() });
    const version = loads.begin(tabId);
    if (op === "stop") loads.finish(tabId, false);
    try { const result = await wv[op](info.wvId); reconcileNavigation(tabId, info.wvId, version, result); }
    catch (e) { if (loads.loadVersion.get(tabId) === version) setPage(tabId, { loading: false }); throw e; }
    return;
  }
  const w = sameOrigin(tabId);
  if (op === "reload") {
    if (w) { w.location.reload(); } else { const src = iframeSrc.value[tabId]; if (src) { iframeSrc.value = { ...iframeSrc.value, [tabId]: "about:blank" }; setTimeout(() => { iframeSrc.value = { ...iframeSrc.value, [tabId]: src }; }, 30); } }
    setPage(tabId, { loading: true, loadStart: Date.now() });
  } else if (op === "stop") { try { w?.stop(); } catch { /* ignore */ } setPage(tabId, { loading: false }); }
  else if (w) { op === "back" ? w.history.back() : w.history.forward(); }
  else throw new MiniApiError("unsupported_role", "Back and forward need the Mini desktop app. This preview can't control other sites.");
}

export async function setZoom(tabId: string, factor: number) {
  const f = Math.min(3, Math.max(0.3, Math.round(factor * 100) / 100));
  await dispatch({ type: "update", id: tabId, patch: { zoom: f } });
  const info = pages.value[tabId];
  if (info?.wvId) await wv.zoom(info.wvId, f).catch(() => {});
}

// ---------------------------------------------------------------- page scripts and find

export async function evalIn<T = any>(tabId: string, script: string): Promise<T> {
  const info = pages.value[tabId];
  if (info?.wvId) return wv.eval<T>(info.wvId, script);
  const w = sameOrigin(tabId);
  if (w) return (w as any).eval(script) as T;
  if (mode.value === "iframe") throw new MiniApiError("unsupported_role", "This page can't be read in the browser preview because it belongs to another site. Use the Mini desktop app.");
  throw new MiniApiError("not_found", "The page is not open yet.");
}

export async function findIn(tabId: string, text: string, backwards = false): Promise<{ found: boolean; count: number; index?: number }> {
  const info = pages.value[tabId];
  if (!text) { if (info?.wvId) await evalIn(tabId, clearFindScript).catch(() => {}); return { found: false, count: 0 }; }
  let found = false;
  let hostCount: number | undefined, hostIndex: number | undefined;
  if (info?.wvId) {
    const r = await wv.find(info.wvId, text, backwards);
    found = r.found; hostCount = r.count; hostIndex = r.index;
  } else { const w = sameOrigin(tabId); if (w) found = (w as any).find?.(text, false, backwards, true) ?? false; else throw new MiniApiError("unsupported_role", "Find in page needs the Mini desktop app (or a same-site page in the preview)."); }
  // The host may report the count itself (CR B3b); otherwise count the visible text.
  if (typeof hostCount === "number") return { found, count: hostCount, index: hostIndex };
  let count = found ? 1 : 0;
  try { count = (await evalIn<{ count: number }>(tabId, findCountScript(text))).count; } catch { /* keep estimate */ }
  return { found, count };
}

export async function fetchArticle(tabId: string): Promise<Article & { url: string }> {
  const r = await evalIn<{ url: string; html: string; error?: string }>(tabId, READER_FETCH_SCRIPT);
  if (!r?.html) throw new MiniApiError("upstream_error", "The page didn't give up its text.");
  return { ...extractFromHtml(r.html), url: r.url };
}

// ---------------------------------------------------------------- background chores (icon, thumbnail, sound)

export async function pollAudible() {
  if (visible.value || tabs.value.tabs.some((t) => t.agent)) await pollPageAudio(() => pages.value, () => tabs.value.tabs, evalIn);
}

export async function setTabMuted(tabId: string, muted?: boolean) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const next = muted ?? !tab.muted;
  await dispatch({ type: "update", id: tabId, patch: { muted: next } });
  if (next) { const n = new Set(audible.value); n.delete(tabId); audible.value = n; }
  const id = pages.value[tabId]?.wvId;
  if (id) await mutePage(id, next);
}

const thumbTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Capture the tab's thumbnail a moment from now, if it is still the one on screen. A host without `capture` makes this a no-op. */
export function scheduleThumb(tabId: string, delay = 1800) {
  if (!pages.value[tabId]?.wvId) return;
  clearTimeout(thumbTimers.get(tabId));
  thumbTimers.set(tabId, setTimeout(() => {
    thumbTimers.delete(tabId);
    const t = tabs.value.tabs.find((x) => x.id === tabId);
    const id = pages.value[tabId]?.wvId;
    if (!t || !id || t.private || tabId !== activeTab.value?.id || !visible.value || cover.value || occlusionHolders().length > 0) return;
    // An off-screen page is already a canvas here: no round trip to the host.
    const cap = isOff(pages.value[tabId]) ? async () => ({ dataUrl: surfaceOf(id)?.canvas?.toDataURL("image/png") }) : () => wv.capture(id);
    void maybeCapture(tabId, cap);
  }, delay));
}

function afterLoad(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || t.private) return;
  void fetchIcon(t.url, (s) => evalIn(tabId, s));
  scheduleThumb(tabId);
}

// ---------------------------------------------------------------- events

/** True while an agent drives the tab: its prompts are the agent's to answer or hand to the person. */
const agentDriven = (t: { agent: boolean; control?: string }) => t.agent && t.control !== "person";

/** Drop questions the engine has stopped waiting for. */
export function sweepPrompts(now = Date.now()) { dropExpiredPrompts(now); }

function onEvent(e: WebviewEvent) {
  const tabId = wvToTab.get(e.id);
  if (!tabId) {
    if (pendingCreates && earlyEvents.size < 128) earlyEvents.set(e.id, [...(earlyEvents.get(e.id) ?? []).slice(-63), e]);
    return;
  }
  if (["navigated", "loaded", "loading", "progress"].includes(e.event) && !loads.accepts(tabId, e.loadVersion)) return;
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const pending = pendingCommits.get(tabId);
  if (pending?.destWvId === e.id) {
    if (e.event === "loadError" || e.event === "closed") {
      rollbackPending(tabId, e.error || e.message || e.reason || "The destination page could not load.", e.event === "closed");
      return;
    }
    if (isLoadFinished(e)) {
      commitPending(tabId);
    }
  }
  switch (e.event) {
    case "navigated":
      if (e.loading === false) { fire(tabId); setPage(tabId, { loading: false }); }
      if (typeof e.canGoBack === "boolean" || typeof e.canGoForward === "boolean") setPage(tabId, { canBack: e.canGoBack, canForward: e.canGoForward });
      if (e.url && e.url !== tab.url) {
        void dispatch({ type: "update", id: tabId, patch: { url: e.url } }).then(() => { const fresh = tabs.value.tabs.find((t) => t.id === tabId); if (fresh && !blockedTabs.value[tabId] && !pendingCommits.has(tabId)) void followEngineRule(fresh); });
        // A redirect or a followed link can land somewhere the organization blocks: the page goes and the card takes its place.
        if (isWebUrl(e.url) && enforceTab({ id: tabId, url: e.url, agent: tab.agent })) { void closePage(tabId); dropTabPrompts(tabId); break; }
        if (isWebUrl(e.url)) noteVisit(tab, e.url);
        dropTabPrompts(tabId);
      } else if (e.url && isWebUrl(e.url)) noteVisit(tab, e.url);
      break;
    case "title":
      if (e.title != null) { void dispatch({ type: "update", id: tabId, patch: { title: e.title } }); noteTitle(tab, e.url ?? tab.url, e.title); }
      break;
    case "loading": {
      const on = e.loading ?? true;
      if (!on) fire(tabId);
      setPage(tabId, on ? { loading: true, loadStart: pages.value[tabId]?.loading ? pages.value[tabId]?.loadStart : Date.now(), progress: undefined } : { loading: false, progress: undefined });
      break;
    }
    case "progress": if (typeof e.progress === "number") setPage(tabId, { progress: Math.max(0, Math.min(1, e.progress)) }); break;
    case "loaded": {
      fire(tabId); setPage(tabId, { loading: false, progress: undefined }); afterLoad(tabId);
      restorePageScroll(tabId);
      break;
    }
    case "cursor": setCursor(e.id, e.cursor); break;
    case "audible": { authoritativeAudio.add(e.id); const n = new Set(audible.value); if (e.audible && !tab.muted) n.add(tabId); else n.delete(tabId); audible.value = n; break; }
    case "newWindow":
      if (e.url && isWebUrl(e.url)) {
        // A pop-up becomes a tab next to the page that opened it, with a quiet note and a way back. It takes the front only
        // when the person is looking at the opener (they most likely clicked it); agent and background pages stay quiet.
        const id = uid("t");
        const front = !tab.agent && visible.value && activeTab.value?.id === tabId;
        void dispatch({ type: "open", id, url: e.url, private: tab.private, agent: tab.agent, activate: front, now: Date.now(), after: tabId, parentId: tabId, ...(tab.agent && tab.run ? { run: tab.run } : {}) });
        const host = hostOf(e.url) || "a page";
        quietToast(front ? `${host} opened in a new tab` : `${host} opened a pop-up in the background`, front ? { label: "Back", run: () => { void dispatch({ type: "activate", id: tabId, now: Date.now() }); } } : { label: "Show", run: () => { void dispatch({ type: "activate", id, now: Date.now() }); } });
      }
      break;
    case "download": {
      const policy = downloadVerdict(orgPolicy.value, hostOf(e.url ?? ""));
      const row = noteDownload(e, { private: tab.private, tabId, wvId: e.id, blocked: policy.rule === "block" });
      if (policy.rule === "block") {
        if (e.downloadId) void wv.cancelDownload(e.id, e.downloadId).catch(() => wv.stop(e.id).catch(() => {}));
        else if (e.state === "started") void wv.stop(e.id).catch(() => {});
        if (e.state !== "failed") quietToast(`${row.name} was blocked. ${policy.note}`);
      } else if (e.state === "started" && policy.rule === "ask" && policy.note) quietToast(policy.note);
      else if (e.state === "completed") quietToast(`${row.name} downloaded`);
      else if (e.state === "failed") quietToast(`${row.name} didn't download`);
      else if (e.state === "started") quietToast(`Downloading ${row.name}`);
      break;
    }
    case "permission": case "authRequest": case "dialog": case "fileChooser": {
      const parsed = parsePrompt(e as unknown as Record<string, unknown>, { wvId: e.id, tabId, now: Date.now() });
      if (!parsed) break;
      const p: Prompt = agentDriven(tab) ? { ...parsed, agent: true } : parsed;
      if (autoAnswer(p, tab)) break;
      queuePrompt(p);
      break;
    }
    case "loadError": setPage(tabId, { loading: false, failed: e.error || e.message || "The page could not load." }); break;
    case "closed": {
      forgetPageAudio(e.id);
      closeSurface(e.id);
      wvToTab.delete(e.id);
      sentBounds.delete(e.id); sentVis.delete(e.id);
      const { wvId: _w, ...rest } = pages.value[tabId] ?? { loading: false };
      loads.drop(tabId);
      pages.value = { ...pages.value, [tabId]: { ...rest, loading: false, failed: e.error || e.reason || "The page closed unexpectedly. Try again or open it in Built-in.", failedEngine: rest.engine } };
      break;
    }
  }
}

/**
 * Questions nobody needs to be asked: a remembered permission answer on the person's own tab, and a permission the person already
 * allowed for the agent's task on an agent tab. Everything else stays queued. On a tab an agent drives, dialogs, sign-ins and file
 * choosers are the agent's to answer (browser.prompt.answer.v1 / dismiss.v1, which every agent result points at) or to hand to the
 * person; the engine's own backstop still applies if nobody does.
 */
function autoAnswer(p: Prompt, tab: Tab): boolean {
  const quiet = (what: Promise<unknown>) => { void what.catch(() => {}); };
  if (p.kind === "permission" && !tab.private && !tab.agent) {
    const known = rememberedAnswer(p.origin, p.permission);
    if (known) { quiet(wv.answerPermission(p.wvId, p.requestId, known === "allow")); return true; }
  }
  if (p.kind === "permission" && tab.agent && permitFor(tab.id, p.origin, p.permission)) {
    quiet(wv.answerPermission(p.wvId, p.requestId, true));
    noteForAgent(tab.id, `The page asked to ${permissionPhrase(p.permission)} and was allowed, as the person said earlier in this task.`);
    return true;
  }
  return false;
}

/** iframe load (preview mode) */
export function onFrameLoad(tabId: string) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  fire(tabId);
  setPage(tabId, { loading: false });
  let title = "";
  try { title = frame(tabId)?.contentDocument?.title ?? ""; } catch { /* cross-origin */ }
  if (tab && title && title !== tab.title) { void dispatch({ type: "update", id: tabId, patch: { title } }); noteTitle(tab, tab.url, title); }
  else if (tab && !tab.title) { const h = hostOf(tab.url); if (h) void dispatch({ type: "update", id: tabId, patch: { title: h } }); }
  // A same-origin frame can also be read for its address and icon.
  try { const href = frame(tabId)?.contentWindow?.location.href; if (tab && href && href !== "about:blank" && isWebUrl(href) && href !== tab.url) void dispatch({ type: "update", id: tabId, patch: { url: href } }); } catch { /* cross-origin */ }
  afterLoad(tabId);
  fire(tabId);
}

function restorePageScroll(tabId: string) {
  const back = scrollRestore.get(tabId);
  if (back) { scrollRestore.delete(tabId); void evalIn(tabId, `window.scrollTo(${back.x}, ${back.y})`).catch(() => {}); }
}

function fire(tabId: string) { loads.finish(tabId); }

/**
 * After an action that may start a navigation (click, submit): wait `graceMs` for loading to begin; if it does,
 * wait for it to end (up to timeoutMs). Resolves quickly when nothing navigates. Never rejects.
 */
export function settled(tabId: string, graceMs = 600, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let started = !!pages.value[tabId]?.loading;
    const tick = () => {
      const loading = !!pages.value[tabId]?.loading;
      if (loading) started = true;
      const el = Date.now() - t0;
      if ((started && !loading) || (!started && el >= graceMs) || el >= timeoutMs) return resolve();
      setTimeout(tick, 50);
    };
    tick();
  });
}

/**
 * Resolves true when the tab has a page that is not loading (now, or once it finishes), false after timeoutMs.
 * State-based, so it is safe to call after the load already finished. Never rejects.
 */
export function waitLoaded(tabId: string, timeoutMs = 15000): Promise<boolean> {
  const idle = () => { const i = pages.value[tabId]; return !!i && !i.loading && (!!i.wvId || !!iframeSrc.value[tabId]); };
  if (idle()) return Promise.resolve(true);
  return loads.wait(tabId, false, timeoutMs);
}

/**
 * Resolves true when the page finishes its next load: now if one is under way, otherwise the next one to start and end.
 * False after timeoutMs, or when `abort()` turns true (the person took over). Never rejects.
 */
export function waitNextLoad(tabId: string, timeoutMs: number, abort: () => boolean = () => false): Promise<boolean> {
  return loads.wait(tabId, true, timeoutMs, abort);
}

export const isNative = () => mode.value === "native";
export const webviewIdOf = (tabId: string) => pages.value[tabId]?.wvId;

/** Close every webview this instance owns (the host also closes them with the instance). */
export async function closeAll() { for (const id of Object.keys(pages.value)) await closePage(id); }
