// Labs: X-ray (browse.html#xray), first step: in site information, the other sites this page sent requests to. The
// engine host counts origins per document (CONTRACT § 3.1.1 `origins`); core/xray.ts groups them into sites. Read when the
// panel opens, never stored. "Show on the page" asks the engine to outline, on the page itself, each visible frame, image
// or video that loads from another site (CONTRACT `overlay` `xray`), until pressed again or the panel closes. "Kept on
// this device" is what the engine keeps for those sites: cookie counts per site and how long the longest lasts, and the
// page's storage sizes (CONTRACT `stored`), never a name or a value. "Cut" stops pages of this site loading anything
// more from another site (xrayCuts.ts, CONTRACT `setBlocked`), kept for the site until "Uncut". Sites a company Mini
// knows runs are folded under that company (core/xrayOwners.ts), with what they are for; its Cut cuts all of them, and
// "Sites" opens them to cut one at a time. When cuts break a site, "Pause cuts" lets its pages load from those sites
// again while the list stays for "Resume cuts" (BRW-20, "turned off for this site only"); Reload is the person's own press.
// A cut site can be cut on every site ("Cut everywhere", BRW-20 content blocking), on a press, and lifted the same way;
// a site's pause holds those too, and a site its own company runs is never cut on that company's pages. A site cut on
// every site can be let through on this one ("Let through here", BRW-20 per-site toggle), on a press, and cut here again.
// Sites Mini's list knows as ads, analytics, session recording or marketing are gathered in one line, "Cut these 3"
// (core/xrayTrackers.ts): one press cuts them on this site, Which lists them first, and Undo lifts exactly that press.
// "Cut everywhere" beside it cuts the same sites on every site in one press (BRW-20 content blocking), Undo the same way.
// Under the cut list, how many of this page's requests to the cut sites didn't go through, and per cut site (BRW-20,
// "7 blocked on this page"; core/xrayStopped.ts), from the same counts; the address field's mark says the same.
// "Scripts by layer" (ui/XrayLayers.tsx, core/xrayLayers.ts) folds the script files the page loaded into this site, the
// purposes Mini knows and the rest, with counts and sizes ("scripts become layers"); each other sites' layer has Cut,
// which cuts that layer's sites on this site on a press, with Reload and Undo, while cuts can be made here. After a
// layer's or a thread's Cut, Cut everywhere widens the same sites to every site on a second press, and Undo narrows them
// back to this site only (ui/XrayCutDone.tsx, xrayCuts.ts `setEverywhereFromHere`).
// "Threads" (ui/XrayThreads.tsx, core/xrayThreads.ts) draws the same rows as threads from this page to each company,
// thicker the busier, marked for known trackers and broken when cut, each with its own Cut ("cut a thread"); the choice
// between the list and the threads lasts while the Browser is open and is never stored.
// "Keep on in this tab" (xrayKeep.ts, the hub's "Keep on (for touch and switch control)") keeps the outlines after the
// panel closes and asks for them again on each new page in this tab, until unticked, the tab closes or the switch goes
// off; never stored, and not offered in an Agent tab, so nothing the Agent sees changes.
// "Cuts on other sites" (ui/XrayAllCuts.tsx, core/xrayAllCuts.ts) lists, from any page, the cuts kept for every other
// page site and the every-site cuts this page doesn't list, each lifted (or a let-through cut again) on a press, with Undo.
// "Watch" (core/xrayWatch.ts, the hub's "who the page is quietly talking to") reads the same counts again every few seconds
// while this stays open, on the person's press: new sites are marked new and busier ones get "+N", and the threads and
// counts follow. It stops on a second press, when this closes, after 10 minutes, or if a read fails; a new page load starts
// the comparison over. Nothing is stored, nothing is cut, and the Agent gets nothing. Each new site's row and thread
// say when it first turned up ("new 0:04"), and Copy report adds what the watch saw, in the order the sites turned up.
// Once a watch stops, by a press, the 10 minute limit, a failed read or this closing, what it saw stays for this tab and
// document (xrayWatchKept.ts): "Watched for 3 minutes: ...", the rows' marks and the report's part, until Clear, Watch
// again or a new page load. In memory only.
// "Copy report" (core/xrayReport.ts, the hub's "evidence rather than a blocked count") copies, on the person's press,
// what this panel shows as plain text: sites, counts and sizes, never an address or what the page holds. Nothing is kept
// or sent; it goes only to this computer's clipboard, and nothing reaches the Agent.
// "Save report" (round sixty-nine) hands the same text to this computer's downloads as a plain text file, named for the
// page's site and the time, on the person's press. In a private tab its tooltip says the file outlasts the tab.
// "What your cut changed" (ui/XrayCutSaved.tsx, core/xrayBefore.ts, xrayBefore.ts): each read of the request log notes the
// load in memory, per tab; once the same page loads again with sites newly cut, this compares the two loads: what the cut
// sites sent before and now, and the whole page's requests and size. A read taken while the page was still loading is not
// noted. Only shows, and the reports carry it; nothing is stored, cut or sent, and the Agent gets nothing.
// Round seventy-three (core/xrayRefresh.ts): when a load finishes while this is open, after the Reload a cut offers or any
// other, it reads the page again once, so the figures, the cut counts and "What your cut changed" follow without closing
// it, and outlines it was showing are asked for again on the new page. A running Watch keeps doing its own reads.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { dataLines, lastsWords, siteDetail, storedLines, storedSites, xrayOf, xraySummary, type SiteRow, type Xray } from "../core/xray";
import { wv, type OriginsResult, type StoredResult } from "../webview";
import { XrayLayers } from "./XrayLayers";
import type { Layers } from "../core/xrayLayers";
import { REPORT_BUTTON, REPORT_COPIED, REPORT_FAILED, REPORT_SAVE, REPORT_SAVE_FAILED, REPORT_SAVE_PRIVATE_TITLE, REPORT_SAVE_TITLE, REPORT_TITLE, agentFigureLine, agentFigureOf, reportFileName, reportSaved, xrayReport, type AgentFigure } from "../core/xrayReport";
import { isUnsupported } from "../engines/model";
import { copyText } from "../clipboard";
import { saveText } from "../saveText";
import { XrayThreads } from "./XrayThreads";
import { useAgentStorage } from "./useAgentStorage";
import { agentSiteOf } from "../core/agentStorageRows";
import { signal } from "@preact/signals";
import { keepXray, xrayKept } from "../xrayKeepState";
import { stoppedLine, stoppedOf, stoppedTitle, type Stopped } from "../core/xrayStopped";
import { ownerDetail, ownerNote, ownerOf, ownersLine, ownersOf, type OwnerRow } from "../core/xrayOwners";
import { TRACKERS_EVERYWHERE, trackersButton, trackersDone, trackersDoneEverywhere, trackersEverywhereTitle, trackersLine, trackersNote, trackersOf, trackersTitle } from "../core/xrayTrackers";
import { blockedHostsFor, cuts, cutsForPage, cutUnsupported, liftEverywhere, noteStopped, everywhere, letThrough, paused, privateCuts, privateEverywhere, privateLetThrough, privatePaused, reloadPage, setCut, setCuts, setCutsOn, setEverywhere, setEverywhereFromHere, setEverywhereSites, setLetThrough, setLetThroughOn, setPaused } from "../xrayCuts";
import { XrayAllCuts } from "./XrayAllCuts";
import { allCutsOf } from "../core/xrayAllCuts";
import { WATCHED_CLEAR, WATCHED_CLEAR_TITLE, WATCH_FAILED, WATCH_FOR_MS, WATCH_LABEL, WATCH_MS, WATCH_RELOADED, WATCH_TIMED_OUT, WATCH_TITLE, keptFits, keptWatchOf, noteFirstSeen, watchBase, watchDelta, watchHeard, watchLine, watchedLine, type FirstSeen, type WatchBase, type WatchDelta } from "../core/xrayWatch";
import { keepWatch, watchKept } from "../xrayWatchKept";
import { XrayWatchMark } from "./XrayWatchMark";
import { XrayCutSaved } from "./XrayCutSaved";
import { addressKey, loadShotOf, type CutSaved } from "../core/xrayBefore";
import { noteLoad } from "../xrayBefore";
import type { NetworkEntry } from "../webview";
import { loadFinished, refreshLine } from "../core/xrayRefresh";

/** Rows shown before "Show all". */
export const XRAY_FIRST = 5;
/** Threads instead of the list, while the Browser is open (never stored). */
export const xrayThreadsOn = signal(false);

/** The keep-on box's words. */
export const KEEP_LABEL = "Keep on in this tab";
export const KEEP_SUB = "The outlines stay after this closes and come back on each new page in this tab, until you untick this.";

/** `address` is the tab's address and `loading` whether its page is still loading, both only so "What your cut changed"
 *  compares whole loads of the same page; neither is shown or kept beyond this tab's memory. */
export function XraySection({ wvId, tabId, agentTab = false, address, loading = false, storageTab }: { wvId: string; tabId?: string; agentTab?: boolean; address?: string; loading?: boolean; storageTab: { url: string; private?: boolean } | null }) {
  const [x, setX] = useState<Xray | null>(null);
  const [raw, setRaw] = useState<OriginsResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [onPage, setOnPage] = useState(false);
  const [drawFailed, setDrawFailed] = useState(false);
  const [stored, setStored] = useState<StoredResult | "unsupported" | "failed" | null>(null);
  // What agents saved for this page's site: counted here beside the engine's own figures. A private tab, or a page that is not
  // on the web, has no site, so nothing is read for it and nothing about agent storage is shown or copied.
  const agentSite = agentSiteOf(storageTab);
  const agentRead = useAgentStorage(agentSite.kind === "site" ? agentSite.origin : undefined);
  const agentFigure = agentFigureOf(agentSite.kind === "site", agentRead);
  const [layers, setLayers] = useState<Layers | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // The request log as Scripts by layer read it, for which load, and whether the page was still loading then.
  const [logRead, setLogRead] = useState<{ entries: readonly NetworkEntry[]; since: number; whileLoading: boolean } | null>(null);
  const [saved, setSaved] = useState<CutSaved | null>(null);
  const loadingNow = useRef(loading);
  loadingNow.current = loading;
  // The view ID can survive a reload. Retire any counts read across an observed load boundary before
  // its callback can paint or update the address mark for a newer document.
  const countsVisit = useRef({ wvId, loading });
  if (countsVisit.current.wvId !== wvId || countsVisit.current.loading !== loading) countsVisit.current = { wvId, loading };
  // Round seventy-three: which read this is (0 when the panel opened), and its confirmation for the active view.
  const [readNo, setReadNo] = useState(0);
  const [refreshed, setRefreshed] = useState<{ readNo: number; wvId: string }>();
  const automaticRead = useRef<typeof refreshed>();
  const wasLoading = useRef(loading);
  // `from` is when the comparison began: the press, or the page loading again while watching.
  const [watch, setWatch] = useState<{ base: WatchBase; started: number; from: number } | null>(null);
  const [seen, setSeen] = useState<FirstSeen>({});
  const [watchNote, setWatchNote] = useState<string | null>(null);
  // What the running watch has seen, for keeping it when the watch stops (round sixty-seven). Set once a read of the same
  // document comes back, so a watch stopped before any read keeps nothing.
  const keepKey = tabId ?? wvId;
  const seenSoFar = useRef<{ key: string; wvId: string; base: WatchBase; from: number; started: number; delta: WatchDelta; seen: FirstSeen } | null>(null);
  const keepSeen = () => {
    const w = seenSoFar.current;
    seenSoFar.current = null;
    if (w) keepWatch(w.key, keptWatchOf({ wvId: w.wvId, since: w.base.since, forMs: Date.now() - w.from, delta: w.delta, seen: w.seen, restarted: w.from !== w.started }));
  };
  useEffect(() => {
    let live = true;
    const visit = countsVisit.current;
    const again = readNo > 0;
    const receipt = again ? { readNo, wvId } : undefined;
    automaticRead.current = receipt;
    wv.origins(wvId).then(
      (r) => {
        if (!live || countsVisit.current !== visit) return;
        setFailed(null); setX(xrayOf(r)); setRaw(r); noteStopped(wvId, r);
        if (receipt && automaticRead.current === receipt) setRefreshed(receipt);
      },
      (e: { code?: string; message?: string }) => {
        if (!live || countsVisit.current !== visit) return;
        // A failed read again takes the earlier load's figures away, so they are never shown as this load's.
        if (again) { setX(null); setRaw(null); setRefreshed(undefined); }
        setFailed(isUnsupported(e) ? "This page's engine can't show this." : "Couldn't read this page's requests just now.");
      },
    );
    wv.stored(wvId).then(
      (r) => { if (live) setStored(r); },
      (e: { code?: string }) => { if (live) setStored(isUnsupported(e) ? "unsupported" : "failed"); },
    );
    return () => { live = false; };
  }, [wvId, readNo]);
  // Watch: read the counts again every few seconds while this is open, one read at a time.
  useEffect(() => {
    if (!watch) return;
    let live = true;
    let reading = false;
    const timer = setInterval(() => {
      if (Date.now() - watch.started >= WATCH_FOR_MS) { live = false; keepSeen(); setWatch(null); setWatchNote(WATCH_TIMED_OUT); return; }
      if (reading) return;
      reading = true;
      // A new site is timed by when this read was asked for, not when its answer came back.
      const asked = Date.now();
      const visit = countsVisit.current;
      wv.origins(wvId).then(
        (r) => {
          reading = false;
          if (!live || countsVisit.current !== visit) return;
          const next = xrayOf(r);
          setX(next); setRaw(r); noteStopped(wvId, r);
          if (r.since !== watch.base.since) { seenSoFar.current = null; setWatch({ base: watchBase(next, r.since), started: watch.started, from: Date.now() }); setSeen({}); setWatchNote(WATCH_RELOADED); return; }
          const at = asked - watch.from;
          const d = watchDelta(watch.base, next);
          const prev = seenSoFar.current;
          const seenNow = noteFirstSeen(prev?.base === watch.base ? prev.seen : {}, d, at);
          seenSoFar.current = { key: keepKey, wvId, base: watch.base, from: watch.from, started: watch.started, delta: d, seen: seenNow };
          setSeen(seenNow);
        },
        () => { reading = false; if (live && countsVisit.current === visit) { keepSeen(); setWatch(null); setWatchNote(WATCH_FAILED); } },
      );
    }, WATCH_MS);
    return () => { live = false; clearInterval(timer); };
  }, [watch, wvId, keepKey]);
  // Closing site information stops the watch and keeps what it saw.
  useEffect(() => () => { keepSeen(); }, []);
  const toggleWatch = () => {
    setWatchNote(null);
    if (watch || !x || !raw) { keepSeen(); setWatch(null); return; }
    const now = Date.now();
    setSeen({});
    keepWatch(keepKey, null);
    seenSoFar.current = null;
    setWatch({ base: watchBase(x, raw.since), started: now, from: now });
  };
  // A load this was open for finished: read the page again, unless a Watch is reading, and ask the new page for the
  // outlines this was showing (a new document starts without them; a kept tab's are asked for by xrayKeep.ts).
  const watching = !!watch;
  const showingOnPage = useRef(onPage);
  showingOnPage.current = onPage;
  useEffect(() => {
    const was = wasLoading.current;
    wasLoading.current = loading;
    if (!loadFinished(was, loading)) return;
    automaticRead.current = undefined;
    if (showingOnPage.current && !(tabId && xrayKept.peek().has(tabId))) {
      wv.overlay(wvId, { xray: true }).then(() => { setDrawFailed(false); }, () => { setDrawFailed(true); setOnPage(false); });
    }
    if (watching) return;
    setCopied(null);
    setReadNo((n) => n + 1);
  }, [loading, wvId, tabId, watching]);
  // A finished load can render before its effect retires the previous receipt.
  const refreshedCurrent = refreshed?.wvId === wvId && refreshed.readNo === readNo &&
    refreshed === automaticRead.current && !loadFinished(wasLoading.current, loading);
  const refreshNote = refreshLine({ loading, read: !!x, refreshed: refreshedCurrent, watching });
  const delta = watch && x ? watchDelta(watch.base, x) : null;
  // A stopped watch's summary, while this shows the page view and document it watched.
  const keptRaw = watchKept.value[keepKey];
  const watched = !watch && keptFits(keptRaw, wvId, raw?.since) ? keptRaw : null;
  useEffect(() => { if (keptRaw && raw && !keptFits(keptRaw, wvId, raw.since)) keepWatch(keepKey, null); }, [keptRaw, raw, wvId, keepKey]);
  const marks = delta ?? watched?.delta ?? null;
  const marksSeen = watch ? seen : watched?.seen ?? {};
  // The outlines go when the panel closes: they are for looking, not a mode the page stays in, unless the person
  // chose to keep them on in this tab.
  useEffect(() => {
    if (!onPage) return;
    return () => { if (tabId && xrayKept.peek().has(tabId)) return; void wv.overlay(wvId, { xray: false }).catch(() => {}); };
  }, [wvId, onPage, tabId]);
  const keepTab = agentTab ? undefined : tabId;
  const canKeep = !!keepTab;
  const kept = !!keepTab && xrayKept.value.has(keepTab);
  const shownOnPage = onPage || kept;
  const toggleOnPage = () => {
    const next = !shownOnPage;
    // Taking the outlines away here also stops keeping them: one press, one state.
    if (!next && kept && keepTab) keepXray(keepTab, false);
    wv.overlay(wvId, { xray: next }).then(() => { setDrawFailed(false); setOnPage(next); }, () => { setDrawFailed(true); setOnPage(false); });
  };
  const toggleKeep = (on: boolean) => {
    if (!keepTab) return;
    if (!on) { keepXray(keepTab, false); setOnPage(false); void wv.overlay(wvId, { xray: false }).catch(() => {}); return; }
    wv.overlay(wvId, { xray: true }).then(() => { setDrawFailed(false); setOnPage(true); keepXray(keepTab, true); }, () => { setDrawFailed(true); setOnPage(false); });
  };
  // Read so the panel follows cuts made here or in another view.
  void cuts.value; void privateCuts.value; void paused.value; void privatePaused.value; void everywhere.value; void privateEverywhere.value; void letThrough.value; void privateLetThrough.value;
  const pageCuts = cutsForPage(wvId);
  const { page, isPrivate, sites: here, paused: isPaused, pausedOutside, everywhere: cutAll, everywhereOutside, spared, letThrough: allowed, letThroughOutside } = pageCuts;
  const blockedNow = blockedHostsFor(pageCuts);
  const stops = stoppedOf(raw, blockedNow);
  const blockedKey = blockedNow.join(",");
  const addr = addressKey(address);
  // Note each read load for this tab and compare with the last load before a cut (core/xrayBefore.ts).
  useEffect(() => {
    if (!logRead || logRead.whileLoading || !page || !addr) { setSaved(null); return; }
    setSaved(noteLoad(keepKey, wvId, loadShotOf(logRead.entries, { page, address: addr, since: logRead.since, blocked: blockedKey ? blockedKey.split(",") : [] })));
  }, [logRead, page, addr, blockedKey, keepKey, wvId]);
  const cut = [...here, ...cutAll];
  // A thread's or a layer's cut here can be widened to every site, and that undone, from this tab (ui/XrayCutDone.tsx).
  const widen = { everywhere: cutAll.filter((s) => !everywhereOutside.includes(s)), isPrivate, onEverywhere: (sites: string[], on: boolean) => setEverywhereFromHere(wvId, sites, on) };
  const owners = x ? ownersOf(x, page) : [];
  const shown = all ? owners : owners.slice(0, XRAY_FIRST);
  const grouped = ownersLine(owners);
  const cannotCut = cutUnsupported.value.has(wvId);
  const reportAt = (now: Date) => xrayReport({ page, now, x, layers, cuts: { here, everywhere: cutAll, letThrough: allowed, paused: isPaused }, stops, stored: typeof stored === "string" ? null : stored, agentStorage: agentFigure, saved, watch: watch && delta ? { forMs: now.getTime() - watch.from, delta, seen, restarted: watch.from !== watch.started } : watched });
  const copyReport = async () => {
    setCopied((await copyText(reportAt(new Date()))) ? REPORT_COPIED : REPORT_FAILED);
  };
  const saveReport = () => {
    const now = new Date();
    const name = reportFileName(page, now);
    setCopied(saveText(name, reportAt(now)) ? reportSaved(name) : REPORT_SAVE_FAILED);
  };
  return (
    <div class="xray" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }} aria-live={watch ? "off" : "polite"}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Other sites this page reached</div>
      {!x && !failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Looking…</div>}
      {failed && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{failed}</div>}
      {x && <div style={{ fontSize: "var(--fs-sm)" }}>{xraySummary(x)}</div>}
      {refreshNote && <div class="xray-refresh muted" style={{ fontSize: "var(--fs-meta)" }}>{refreshNote}</div>}
      {grouped && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{grouped}</div>}
      {x && raw && <div class="xray-watch" style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", flexWrap: "wrap" }}>
        <Button size="sm" kind="ghost" pressed={!!watch} title={WATCH_TITLE} onClick={toggleWatch}>{WATCH_LABEL}</Button>
        {delta && <span class="xray-watch-line" style={{ fontSize: "var(--fs-meta)" }}>{watchLine(delta)}</span>}
        {watched && <span class="xray-watched" style={{ fontSize: "var(--fs-meta)" }}>{watchedLine(watched)}</span>}
        {watched && <Button size="sm" kind="ghost" title={WATCHED_CLEAR_TITLE} onClick={() => keepWatch(keepKey, null)}>{WATCHED_CLEAR}</Button>}
        {watchNote && <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{watchNote}</span>}
      </div>}
      {watch && <span class="sr-only" role="status" aria-live="polite">{watchHeard(delta)}</span>}
      {x && page && !isPaused && !cannotCut && <TrackersPart x={x} page={page} here={here} cut={cut} everywhere={cutAll} isPrivate={isPrivate} letThrough={allowed} onCut={(sites, on) => setCuts(wvId, sites, on)} onEverywhere={(sites, on) => setEverywhereSites(wvId, sites, on)} onReload={() => { void reloadPage(wvId).catch(() => {}); }} />}
      {owners.length > 0 && <Button size="sm" kind="ghost" pressed={xrayThreadsOn.value} title="Draw the sites this page reached as threads from it, each with its own Cut" onClick={() => { xrayThreadsOn.value = !xrayThreadsOn.value; }}>Threads</Button>}
      {xrayThreadsOn.value && owners.length > 0 && <XrayThreads rows={owners} page={page} cut={cut} paused={isPaused} watch={marks ? { delta: marks, seen: marksSeen } : undefined} cutting={page && !isPaused && !cannotCut ? { here, letThrough: allowed, onCut: (sites, on) => setCuts(wvId, sites, on), onReload: () => { void reloadPage(wvId).catch(() => {}); }, widen } : undefined} />}
      {!xrayThreadsOn.value && shown.length > 0 && (
        <ul class="xray-list" aria-label="Other sites" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {shown.map((r) => r.known
            ? <OwnerItem key={`c:${r.name}`} row={r} page={page} cut={cut} delta={marks} seen={marksSeen} onCut={(sites, on) => setCuts(wvId, sites, on)} />
            : <SiteItem key={r.name} s={r.sites[0]} page={page} cut={cut} delta={marks} seen={marksSeen} onCut={(site) => setCut(wvId, site, true)} />)}
        </ul>
      )}
      {!xrayThreadsOn.value && owners.length > XRAY_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${owners.length}`}</Button>}
      {x && x.sites.length > 0 && <Button size="sm" kind="ghost" pressed={shownOnPage} onClick={toggleOnPage}>Show on the page</Button>}
      {x && x.sites.length > 0 && canKeep && <div class="xray-keep" style={{ padding: "var(--sp-05) 0 var(--sp-05) var(--sp-1)" }}><Checkbox checked={kept} onChange={toggleKeep} label={KEEP_LABEL} sub={KEEP_SUB} /></div>}
      {drawFailed && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>This page can't show outlines right now.</div>}
      {raw && <XrayLayers wvId={wvId} top={raw.top} since={raw.since} onRead={(l, read) => { setLayers(l); setLogRead(read ? { ...read, whileLoading: loadingNow.current } : null); }} cutting={page && !isPaused && !cannotCut ? { page, here, cut, letThrough: allowed, onCut: (sites, on) => setCuts(wvId, sites, on), onReload: () => { void reloadPage(wvId).catch(() => {}); }, widen } : undefined} />}
      {(cut.length > 0 || spared.length > 0 || allowed.length > 0) && <CutPart page={page} isPrivate={isPrivate} stops={stops} cut={here} everywhere={cutAll} everywhereOutside={everywhereOutside} spared={spared} letThrough={allowed} letThroughOutside={letThroughOutside} paused={isPaused} pausedOutside={pausedOutside} onUncut={(site) => setCut(wvId, site, false)} onEverywhere={(site, on) => setEverywhere(wvId, site, on)} onLetThrough={(site, on) => setLetThrough(wvId, site, on)} onPause={(on) => setPaused(wvId, on)} onReload={() => { void reloadPage(wvId).catch(() => {}); }} />}
      {saved && <XrayCutSaved saved={saved} />}
      {cannotCut && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>This computer's engine can't cut sites yet.</div>}
      {page && <XrayAllCuts key={page} focusOwner={JSON.stringify([wvId, addr, isPrivate])} isPrivate={isPrivate} data={allCutsOf({ here: page, isPrivate, cuts: cuts.value, privateCuts: privateCuts.value, letThrough: letThrough.value, privateLetThrough: privateLetThrough.value, paused: paused.value, privatePaused: privatePaused.value, everywhere: everywhere.value, privateEverywhere: privateEverywhere.value, shownAbove: [...cutAll, ...allowed] })}
        actions={{ onCuts: (p, sites, on) => setCutsOn(p, sites, on, isPrivate), onLetThrough: (p, sites, on) => setLetThroughOn(p, sites, on, isPrivate), onLift: (site) => liftEverywhere(site, isPrivate) }} />}
      <StoredPart stored={stored} agent={agentFigure} />
      {x && <div class="xray-report" style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", flexWrap: "wrap", paddingTop: "var(--sp-1)" }}>
        <Button size="sm" kind="ghost" title={REPORT_TITLE} onClick={() => { void copyReport(); }}>{REPORT_BUTTON}</Button>
        <Button size="sm" kind="ghost" title={isPrivate ? REPORT_SAVE_PRIVATE_TITLE : REPORT_SAVE_TITLE} onClick={saveReport}>{REPORT_SAVE}</Button>
        {copied && <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{copied}</span>}
      </div>}
      {x && !x.complete && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>This computer's engine may miss some requests.</div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Counted since this page loaded. Only sites and counts, gone when the page closes. Hold Option (Alt) on the page to see the outlines there.</div>
    </div>
  );
}

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };
const reqTitle = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

/** A site Mini doesn't know who runs: its own line, as in the first step. */
function SiteItem({ s, page, cut, delta, seen, onCut }: { s: SiteRow; page: string; cut: string[]; delta: WatchDelta | null; seen: FirstSeen; onCut: (site: string) => void }) {
  return (
    <li title={s.origins.join("\n")} style={rowStyle}>
      <span style={nameStyle}>{s.site} <span class="muted">· {siteDetail(s)}</span></span>
      <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
        <XrayWatchMark delta={delta} seen={seen} sites={[s.site]} />
        <span class="muted" title={reqTitle(s.count)}>{s.count}</span>
        {page && !cut.includes(s.site) && <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from ${s.site}`} onClick={() => onCut(s.site)}>Cut</Button>}
      </span>
    </li>
  );
}

/** A company Mini knows, with what its sites are for. Cut cuts every site of it this page reached; Sites lists them. */
function OwnerItem({ row, page, cut, delta, seen, onCut }: { row: OwnerRow; page: string; cut: string[]; delta: WatchDelta | null; seen: FirstSeen; onCut: (sites: string[], on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const left = row.sites.map((s) => s.site).filter((s) => !cut.includes(s));
  const names = row.sites.map((s) => s.site);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const warn = row.sameOwner ? ` ${row.name} also runs ${page}, so this may break the page.` : "";
  return (
    <li class="xray-owner" title={names.join("\n")} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
      <div style={rowStyle}>
        <span style={nameStyle}>{row.name} <span class="muted">· {ownerDetail(row)}{row.sameOwner ? ", same owner as this site" : ""}</span></span>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
          <XrayWatchMark delta={delta} seen={seen} sites={names} />
          <span class="muted" title={reqTitle(row.count)}>{row.count}</span>
          {row.sites.length > 1 && <Button size="sm" kind="ghost" expanded={open} title={`The sites of ${row.name} this page reached`} onClick={() => setOpen(!open)}>Sites</Button>}
          {page && left.length > 0 && <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from ${list}.${warn}`} onClick={() => onCut(left, true)}>Cut</Button>}
        </span>
      </div>
      {row.sites.length === 1 && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{names[0]}</div>}
      {open && (
        <ul class="xray-sites" aria-label={`Sites of ${row.name}`} style={{ listStyle: "none", margin: 0, padding: "0 0 0 var(--sp-2)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {row.sites.map((s) => (
            <li key={s.site} title={s.origins.join("\n")} style={rowStyle}>
              <span style={nameStyle}>{s.site} <span class="muted">· {siteDetail(s)}</span></span>
              <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
                <XrayWatchMark delta={delta} seen={seen} sites={[s.site]} />
                <span class="muted" title={reqTitle(s.count)}>{s.count}</span>
                {page && !cut.includes(s.site) && <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from ${s.site}.${warn}`} onClick={() => onCut([s.site], true)}>Cut</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Known trackers in one line: "Mini knows 3 of these sites as ads and analytics." with Which, "Cut these 3" and "Cut
 *  everywhere". The first cuts them on this site only, like each row's Cut; the second on every site, like each cut row's
 *  Cut everywhere. Undo then lifts the ones that press cut and that still hold here, the same way. */
function TrackersPart({ x, page, here, cut, everywhere, isPrivate, letThrough, onCut, onEverywhere, onReload }: { x: Xray; page: string; here: string[]; cut: string[]; everywhere: string[]; isPrivate: boolean; letThrough: string[]; onCut: (sites: string[], on: boolean) => void; onEverywhere: (sites: string[], on: boolean) => void; onReload: () => void }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<{ sites: string[]; everywhere: boolean } | null>(null);
  const t = trackersOf(x, page, cut, letThrough);
  const undoable = done ? done.sites.filter((s) => (done.everywhere ? everywhere : here).includes(s)) : [];
  if (done && undoable.length) {
    const back = undoable.length === 1 ? "it" : "them";
    return (
      <div class="xray-trackers" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", paddingTop: "var(--sp-1)" }}>
        <span>{done.everywhere ? trackersDoneEverywhere(undoable.length, isPrivate) : trackersDone(undoable.length, page)}</span>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
          <Button size="sm" kind="ghost" title="Reload this page" onClick={onReload}>Reload</Button>
          <Button size="sm" kind="ghost" title={done.everywhere ? `Let every site load from ${back} again` : `Let pages of ${page} load from ${back} again`} onClick={() => { (done.everywhere ? onEverywhere : onCut)(undoable, false); setDone(null); }}>Undo</Button>
        </span>
      </div>
    );
  }
  if (!t.sites.length) return null;
  return (
    <div class="xray-trackers" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", paddingTop: "var(--sp-1)" }}>
      <div style={rowStyle}>
        <span style={nameStyle}>{trackersLine(t)}</span>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
          <Button size="sm" kind="ghost" expanded={open} title="The sites this would cut" onClick={() => setOpen(!open)}>Which</Button>
          <Button size="sm" kind="ghost" title={trackersTitle(t, page)} onClick={() => { const sites = t.sites; onCut(sites, true); setDone({ sites, everywhere: false }); setOpen(false); }}>{trackersButton(t)}</Button>
          <Button size="sm" kind="ghost" title={trackersEverywhereTitle(t, isPrivate)} onClick={() => { const sites = t.sites; onEverywhere(sites, true); setDone({ sites, everywhere: true }); setOpen(false); }}>{TRACKERS_EVERYWHERE}</Button>
        </span>
      </div>
      {open && (
        <ul aria-label="Sites this would cut" style={{ listStyle: "none", margin: 0, padding: "0 0 0 var(--sp-2)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {t.sites.map((site) => <li key={site} style={rowStyle}><CutName site={site} /></li>)}
        </ul>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{trackersNote(page)}</div>
    </div>
  );
}

/** Words under the cut list: what the cuts do now, and what a reload shows. */
export function cutNote(page: string, paused: boolean, pausedOutside: boolean): string {
  if (pausedOutside) return `Paused from a regular tab: pages of ${page} load from these sites again. Resume from a regular tab.`;
  if (paused) return `Paused: pages of ${page} load from these sites again. The list stays for when you resume. Reload to see this page with them.`;
  return `Pages of ${page} load nothing more from these sites. Reload to see this page without what they already sent.`;
}

/** Why a site cut on every site is not cut on this page: "doubleclick.net isn't cut here: Google runs it and youtube.com." */
export function sparedNote(page: string, spared: readonly string[]): string {
  if (!spared.length) return "";
  const company = ownerOf(page)?.company ?? "One company";
  const list = spared.length === 1 ? spared[0] : `${spared.slice(0, -1).join(", ")} and ${spared[spared.length - 1]}`;
  return `${list} ${spared.length === 1 ? "isn't" : "aren't"} cut here: ${company} runs ${spared.length === 1 ? "it" : "them"} and ${page}.`;
}

/** Words under the sites let through on this site: "Pages of news.test load from these sites, which stay cut on every other site." */
export function letThroughNote(page: string): string {
  return `Pages of ${page} load from these sites, which stay cut on every other site. Reload to see this page with them.`;
}

const listStyle = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" };
const cutRowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const CutName = ({ site }: { site: string }) => <span style={nameStyle}>{site}{ownerNote(site) && <span class="muted"> · {ownerNote(site)}</span>}</span>;

/** The sites cut on pages of this site, each with Uncut and Cut everywhere, then those cut on every site, each with
 *  Uncut and Let through here, then those let through here, each with Cut here again. A cut site sends nothing, so it
 *  may not be in the list above. Pause cuts lets pages of this site load from all of them again, keeping the lists;
 *  Resume cuts puts them back. */
function CutPart({ page, stops, cut, everywhere, everywhereOutside, spared, letThrough, letThroughOutside, isPrivate, paused, pausedOutside, onUncut, onEverywhere, onLetThrough, onPause, onReload }: { page: string; stops: Stopped; isPrivate: boolean; cut: string[]; everywhere: string[]; everywhereOutside: string[]; spared: string[]; letThrough: string[]; letThroughOutside: string[]; paused: boolean; pausedOutside: boolean; onUncut: (site: string) => void; onEverywhere: (site: string, on: boolean) => void; onLetThrough: (site: string, on: boolean) => void; onPause: (on: boolean) => void; onReload: () => void }) {
  const any = cut.length + everywhere.length > 0;
  const line = paused ? "" : stoppedLine(stops);
  const count = (site: string) => {
    const n = paused ? 0 : stops.sites.find((s) => s.site === site)?.count ?? 0;
    return n > 0 ? <span class="muted xray-stopped-n" title={stoppedTitle(site, n)}>{n}</span> : null;
  };
  return (
    <div class={`xray-cut${paused ? " paused" : ""}`} style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>{paused ? `Cut on ${page}, paused` : `Cut on ${page}`}</div>
      {cut.length > 0 && (
        <ul aria-label="Cut sites" style={listStyle}>
          {cut.map((site) => (
            <li key={site} style={cutRowStyle}>
              <CutName site={site} />
              <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
                {count(site)}
                <Button size="sm" kind="ghost" title={isPrivate ? `Cut ${site} on every site in private tabs, until the Browser closes` : `Cut ${site} on every site, not just ${page}`} onClick={() => onEverywhere(site, true)}>Cut everywhere</Button>
                <Button size="sm" kind="ghost" title={`Let pages of ${page} load from ${site} again`} onClick={() => onUncut(site)}>Uncut</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {everywhere.length > 0 && (
        <>
          <div class="muted" style={{ fontSize: "var(--fs-meta)", padding: "var(--sp-1) 0 var(--sp-05)" }}>Cut on every site</div>
          <ul aria-label="Sites cut on every site" class="xray-everywhere" style={listStyle}>
            {everywhere.map((site) => (
              <li key={site} style={cutRowStyle}>
                <CutName site={site} />
                <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
                  {count(site)}
                  <Button size="sm" kind="ghost" title={isPrivate ? `Let pages of ${page} load from ${site} in private tabs, until the Browser closes. It stays cut on every other site.` : `Let pages of ${page} load from ${site}. It stays cut on every other site.`} onClick={() => onLetThrough(site, true)}>Let through here</Button>
                  {everywhereOutside.includes(site)
                    ? <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>Uncut from a regular tab</span>
                    : <Button size="sm" kind="ghost" title={`Let every site load from ${site} again`} onClick={() => onEverywhere(site, false)}>Uncut</Button>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {letThrough.length > 0 && (
        <>
          <div class="muted" style={{ fontSize: "var(--fs-meta)", padding: "var(--sp-1) 0 var(--sp-05)" }}>{`Let through on ${page}`}</div>
          <ul aria-label={`Let through on ${page}`} class="xray-let" style={listStyle}>
            {letThrough.map((site) => (
              <li key={site} style={cutRowStyle}>
                <CutName site={site} />
                {letThroughOutside.includes(site)
                  ? <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>Cut again from a regular tab</span>
                  : <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from ${site}, as on every other site`} onClick={() => onLetThrough(site, false)}>Cut here again</Button>}
              </li>
            ))}
          </ul>
          <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>{letThroughNote(page)}</div>
        </>
      )}
      {line && <div class="xray-stopped" style={{ fontSize: "var(--fs-sm)", paddingTop: "var(--sp-1)" }}>{line}</div>}
      {spared.length > 0 && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>{sparedNote(page, spared)}</div>}
      {any && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-05)" }}>{cutNote(page, paused, pausedOutside)}</div>}
      {(any || letThrough.length > 0) && <div style={{ display: "flex", gap: "var(--sp-1)", paddingTop: "var(--sp-05)" }}>
        {any && !paused && <Button size="sm" kind="ghost" title={`If ${page} doesn't work with these cuts, let its pages load from these sites again. The list stays.`} onClick={() => onPause(true)}>Pause cuts</Button>}
        {any && paused && !pausedOutside && <Button size="sm" kind="ghost" title={`Pages of ${page} load nothing more from these sites again`} onClick={() => onPause(false)}>Resume cuts</Button>}
        <Button size="sm" kind="ghost" title="Reload this page" onClick={onReload}>Reload</Button>
      </div>}
    </div>
  );
}

/** "Kept on this device": cookie counts per site and storage sizes, as the engine counted them just now. */
function StoredPart({ stored, agent }: { stored: StoredResult | "unsupported" | "failed" | null; agent: AgentFigure | null }) {
  const [all, setAll] = useState(false);
  // Agent storage is not the engine's, so it is its own line: said where the engine cannot show its own figures, and while its read
  // is still pending, as the copied report says it.
  const agentLine = agentFigureLine(agent);
  if (stored === null && !agentLine) return null;
  const lines = stored === null || typeof stored === "string" ? [] : storedLines(stored);
  const sites = stored === null || typeof stored === "string" ? [] : storedSites(stored);
  const data = stored === null || typeof stored === "string" ? [] : dataLines(stored);
  const shown = all ? sites : sites.slice(0, XRAY_FIRST);
  return (
    <div class="xray-stored" style={{ paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Kept on this device</div>
      {stored === "unsupported" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This page's engine can't show this.</div>}
      {stored === "failed" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Couldn't read what's kept just now.</div>}
      {stored !== null && typeof stored !== "string" && !lines.length && !data.length && !agentLine && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing Mini can see</div>}
      {lines.map((l) => <div key={l} style={{ fontSize: "var(--fs-sm)" }}>{l}</div>)}
      {agentLine && <div class="xray-agent-storage" style={{ fontSize: "var(--fs-sm)" }}>{agentLine}</div>}
      {shown.length > 0 && (
        <ul class="xray-cookies" aria-label="Cookies by site" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {shown.map((s) => (
            <li key={s.site} style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{s.site}{s.own ? " (this site)" : ""} {s.longestDays > 0 && <span class="muted">· lasts {lastsWords(s.longestDays)}</span>}</span>
              <span class="muted" title={`${s.count} ${s.count === 1 ? "cookie" : "cookies"}`}>{s.count}</span>
            </li>
          ))}
        </ul>
      )}
      {sites.length > XRAY_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${sites.length}`}</Button>}
      {data.length > 0 && (
        <ul class="xray-data" aria-label="Other data by site" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {data.map((l) => <li key={l} style={{ fontSize: "var(--fs-sm)" }}>{l}</li>)}
        </ul>
      )}
      {stored !== null && typeof stored !== "string" && <div class="muted" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Read from this device just now: counts only, never what they hold.</div>}
    </div>
  );
}
