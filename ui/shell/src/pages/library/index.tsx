import { blockedHostNotice } from "../../state/hostCompatibility";
// Library (L1): catalog of apps, installed apps, updates; install, review, settings, install from file, publish.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, ErrorNote, Field, Icon, IconButton, LinkButton, PageHead, Pill, reducedMotion, Select, Skeleton, Table, Tabs, Toggle, useAutoChunk, useFieldId, useRovingGrid, Waiting } from "@mini/kit";
import type { ContextsTree } from "@mini/types";
import { api, type CatalogWithStatus, type ShellApp } from "../../api/client";
import { useApps, useContexts } from "../common/data";
import { focusIsLost } from "../common/keepPlace";
import { useAction, useLoad, useSettleSm } from "../common/hooks";
import { installScopes } from "../common/scopes";
import { AppIcon, Body, Chips, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { catalogVersion } from "../../state";
import { appById, status as hostStatus } from "../../state/store";
import { appTags, missingFor, missingLine } from "./appTags";
import { dedupeCatalog } from "../../state/appList";
import { dedupedApps } from "../../state/appListStore";
import { agentInstalled, builderInstalled, makeInBuilder, openAgentToBuild } from "../../state/builderHook";
import { launcher, openApp } from "../../state/launcher";
import { UpdateButton } from "../../frame/UpdateButton";
import { updateIsIn } from "../../state/updates";
import { offerFromEntry } from "../../state/updatesModel";
import { labGrow, labLibBlocked, labPoint, labStreet } from "../../state/labs";
import { appPartFilterFrom } from "./appPartFilter";
import { forgetGrow, growPreview, growTiles, snoozeGrowNudge } from "../../state/growStore";
import { loadUsage, usageInfo } from "../../state/usage";
import "./library.css";
import { Garden } from "./Garden";
import { StreetView } from "./Street";
import { readStreetView, saveStreetView, type StreetView as StreetMode } from "./streetModel";
import { AppDetail } from "./AppDetail";
import { EngineFacts } from "./EngineFacts";
import { AppSettings, focusAreas } from "./AppSettings";
import { FileDialog } from "./FileDialog";
import { OfflineNote, useOnline } from "./OfflineNote";
import { ProbationNotes } from "./ProbationNotes";
import { RetiredApps } from "./RetiredApps";
import { CatalogSources, CatalogSourcesDialog } from "./CatalogSources";
import { LibraryMenu } from "./LibraryMenu";
import { leaveOff, pickUp } from "./leftOff";
import { forgetViewed, readRecentViewed, rememberViewed } from "./recentViewed";
import { INSTALLED_SORT_OPTIONS, SORT_OPTIONS, countLine, readInstalledSort, readSort, saveInstalledSort, sortInstalled, type InstalledSort, readView, saveSort, saveView, sortCatalog, type CatalogSort, type CatalogView } from "./catalogSort";
import { cardSources, contextKey, mergeSave, offlineSources, readSaved, sourceLabel, sourceRows, sourcesByPackage, withSaved, writeSaved, type WithSaved } from "./savedCatalog";
import { activeTeamScope } from "../../state/itemDiscussions";
import { activeContext, appInventoryRefresh, contexts, relaySessionId } from "../../state/store";
import { InstallFlow, type InstallTarget } from "./InstallFlow";
import { UpdateAllButton } from "./UpdateAllButton";
import { UpdatesList } from "./UpdatesList";
import { UpdateStatus } from "./UpdateStatus";
import { askedOf, reviewComes } from "./installSteps";
import { PublishDialog } from "./PublishDialog";
import { MyListings } from "./MyListings";
import type { ListingRow, PublishOutcome } from "./publish";
import { blockLine, installedBlockNote } from "./blockLine";
import { BlockWords } from "./BlockWords";
import { AddsToFoot } from "./AddOnParts";
import { ThemeShelf } from "./ThemeShelf";
import { InstalledRowActs } from "./InstalledRowActs";
import { collectionForm } from "./collections/acts";
import { AddToCollection, CardCollections, CollectionMenu } from "./collections/AppCollections";
import { CollectionForms } from "./collections/CollectionForms";
import { CollectionPage, CollectionsAll, type PageActs } from "./collections/CollectionPage";
import { CollectionShelf } from "./collections/CollectionShelf";
import { CollectionFilter, filterable } from "./collections/CollectionFilter";
import { useCollectionsHere } from "./collections/useHere";
import { MadeAll, MadeOne } from "./made/MadePage";
import { InstalledUseLine } from "./InstalledUseLine";
import { InstalledChips, InstalledTidyBar, TidyBox, TidyEmpty, TidyWhy } from "./InstalledTidyBar";
import { inTidyFilter, type TidyFacts } from "./installedTidy";
import { useInstalledTidy } from "./useInstalledTidy";
import { KIND_CHIPS, canSummary, programsOf, kindCounts, catalogKey, entryByline, entryStatus, filterCatalog, installedNote, installedOffLine, installedStatus, installSource, kindLabel, kindOf, noticesOf, scopeFilterOptions, enginePackView, isEnginePack, isShared, isMine, type EnginePackView, type EngineRowFacts, type KindFilter, type LibTab, type RichEntry } from "./logic";
import { matchesPurpose, purposeChips, type PurposeFilter } from "./purposes";
import { insteadWords } from "../../state/calmRows";
import { bestFirst, findIn, hitsIn, meantSearch, whyFound } from "./findApps";
import { noteSeen } from "./newApps";
import { openLedgerLinkOr } from "../../frame/PaneTouch";
import { labGroupId } from "../settings/labsGroups";
import { menuAt } from "../../frame/HomeSection";

const BROWSER_ID = "dev.mini.browser";

/** What a visit to the Library leaves for the next one (leftOff.ts). */
interface LibraryView { tab: LibTab; scope: string; kind: KindFilter; purpose: PurposeFilter; query: string; added: string[]; top: number }

type GrowView = "garden" | "list";
const GROW_VIEW_KEY = "mini.grow.view";
const readGrowView = (): GrowView => { try { return localStorage.getItem(GROW_VIEW_KEY) === "list" ? "list" : "garden"; } catch { return "garden"; } };

function recommendationScope(tree: ContextsTree | null | undefined, relay: string | null) {
  const active = tree?.active;
  if (relay || !active?.account || !active.org || !active.workspace) return;
  const account = tree?.accounts.find(a => a.id === active.account);
  if (account?.status !== "online" || !account.user.id) return;
  const workspace = account.orgs.find(o => o.id === active.org)?.workspaces.find(w => w.id === active.workspace);
  if (!workspace?.portalId || workspace.id !== `${account.id}/${workspace.portalId}`) return;
  return { account:account.id, orgId:active.org, workspaceId:workspace.portalId,
    key:JSON.stringify([account.id, account.portalUrl, account.user.id, active.org, workspace.id]) };
}

/** The first two names, then how many more: "Canvas and Notes", "Canvas, Notes and 1 more". */
const nameTwo = (list: readonly { name: string }[]): string =>
  list.length > 2 ? `${list.slice(0, 2).map((a) => a.name).join(", ")} and ${list.length - 2} more` : list.map((a) => a.name).join(" and ");

/** `nameOf` gives the app's name when the catalogue knows the package; otherwise the list shows the id itself. */
function WorkspaceRecommendations({ nameOf }: { nameOf: (id: string) => string | undefined }) {
  const scope = recommendationScope(contexts.value, relaySessionId.value);
  return scope ? <ScopedRecommendations key={scope.key} scope={scope} nameOf={nameOf} /> : null;
}

type RecommendationRead = { kind:"idle" | "loading" | "failed" } | { kind:"checked"; ids:string[] };

function ScopedRecommendations({ scope, nameOf }: { scope: NonNullable<ReturnType<typeof recommendationScope>>; nameOf: (id: string) => string | undefined }) {
  const [read, setRead] = useState<RecommendationRead>({ kind:"idle" });
  const live = useRef(false);
  const attempt = useRef<object>();
  const matches = () => recommendationScope(contexts.peek(), relaySessionId.peek())?.key === scope.key;
  useLayoutEffect(() => {
    live.current = true;
    const retire = () => {
      if (matches()) return;
      attempt.current = undefined;
      setRead({ kind:"idle" });
    };
    const stopContext = contexts.subscribe(retire);
    const stopRelay = relaySessionId.subscribe(retire);
    return () => {
      live.current = false;
      attempt.current = undefined;
      stopContext(); stopRelay();
    };
  }, []);
  const check = async () => {
    if (!live.current || !matches() || attempt.current) return;
    const request = {};
    attempt.current = request;
    const current = () => live.current && attempt.current === request && matches();
    setRead({ kind:"loading" });
    try {
      const query = new URLSearchParams({ workspace:scope.workspaceId });
      const reply = await api.portal<{ orgId?:unknown; workspaceId?:unknown; items?:unknown }>(encodeURIComponent(scope.account),
        "GET", `orgs/${encodeURIComponent(scope.orgId)}/templates/effective?${query}`, undefined, { cache:"no-store" });
      if (!current()) return;
      if (reply?.orgId !== scope.orgId || reply.workspaceId !== scope.workspaceId || !Array.isArray(reply.items)) {
        throw new Error("The recommendation list did not match this workspace.");
      }
      const ids:string[] = [];
      const seen = new Set<string>();
      for (const item of reply.items) {
        if (typeof item?.packageId !== "string" || !/^[a-z0-9.-]{3,100}$/.test(item.packageId) ||
            !item.packageId.includes(".") || seen.has(item.packageId) || typeof item.required !== "boolean") {
          throw new Error("The recommendation list could not be verified.");
        }
        seen.add(item.packageId);
        if (!item.required) ids.push(item.packageId);
      }
      setRead({ kind:"checked", ids });
    } catch {
      if (current()) setRead({ kind:"failed" });
    } finally {
      if (attempt.current === request) attempt.current = undefined;
    }
  };
  return <section class="lib-rec" aria-label="Workspace recommendations">
    <Button size="sm" disabled={read.kind === "loading"} onClick={() => void check()}>
      {read.kind === "idle" ? "Review workspace recommendations" : read.kind === "loading" ? "Checking recommendations…" :
        read.kind === "failed" ? "Retry recommendations" : "Check recommendations again"}
    </Button>
    {read.kind === "failed" && <p role="status">Could not verify workspace recommendations.</p>}
    {read.kind === "checked" && (read.ids.length
      ? <><p>Recommended by this workspace’s template. This list does not check installation.</p>
        <ul aria-label="Recommended packages">{read.ids.map(id => { const name = nameOf(id); return <li key={id} title={name ? id : undefined}>{name ?? id}</li>; })}</ul></>
      : <p role="status">No apps recommended for this workspace.</p>)}
  </section>;
}

export function LibraryPage(props: PageProps) {
  const tree = useContexts();
  const apps = useApps();
  const ctxKey = contextKey(activeContext.value);
  const catalogRequest = useRef<object>();
  const catalogReceipt = useRef<{ data: CatalogWithStatus; context: string }>();
  const catalog = useLoad(() => {
    const request = {};
    catalogRequest.current = request;
    const response = api.catalogWithStatus();
    void response.then(data => {
      if (catalogRequest.current === request) catalogReceipt.current = { data, context: ctxKey };
    }, () => {});
    return response;
  }, [ctxKey, catalogVersion.value]);
  const checkingContext = catalogReceipt.current?.data !== catalog.data || catalogReceipt.current?.context !== ctxKey;
  // A newer catalogue mirror can be browsed, but its metadata never describes a built-in update.
  const localBrowserRows = !checkingContext && !catalog.error && !catalog.loading
    ? (catalog.data?.entries as RichEntry[] | undefined)?.filter(e => e.packageId === BROWSER_ID && e.source === "local" && e.installed === true && e.updateAvailable === true && !updateIsIn(e.packageId, e.version)) ?? []
    : [];
  const candidate = localBrowserRows[0];
  const browserUpdate = localBrowserRows.length === 1 && candidate && typeof candidate.version === "string" && candidate.version.trim()
    && typeof candidate.sha256 === "string" && /^[a-f\d]{64}$/i.test(candidate.sha256) ? candidate : undefined;
  const browserUnverified = localBrowserRows.length > 0 && !browserUpdate;
  const currentBrowserUpdate = useRef(browserUpdate);
  currentBrowserUpdate.current = browserUpdate;
  const mayStartUpdate = (entry: RichEntry) => entry.packageId !== BROWSER_ID
    || (entry === currentBrowserUpdate.current && ctxKey === contextKey(activeContext.peek()));
  // Cold-start progressive fallback: when nothing is cached on disk yet and the live portal is slow,
  // fetch local bundled entries immediately so the page paints in <5 ms instead of waiting on remote portals.
  const [localPreview, setLocalPreview] = useState<RichEntry[] | null>(null);
  useEffect(() => {
    if (catalog.data || readSaved(ctxKey)) return;
    let alive = true;
    api.catalogWithStatus({ localOnly: true })
      .then((res) => { if (alive && res?.entries?.length) setLocalPreview(res.entries as RichEntry[]); })
      .catch(() => { /* best-effort fast local preview */ });
    return () => { alive = false; };
  }, [ctxKey, catalog.data]);

  const p = props.params ?? {};
  const sub = typeof p.sub === "string" ? p.sub : "";
  // Back from the app that was just added, or from another page: the same chip, search and place in the list (leftOff.ts).
  const back = useMemo(() => pickUp<LibraryView>(ctxKey, props.params), []);
  const [tab, setTab] = useState<LibTab>(back?.tab ?? ((p.tab as string) || (["apps", "installed", "updates"].includes(sub) ? sub : "apps")) as LibTab);
  const inventoryRead = tab === "installed" ? appInventoryRefresh.value : undefined;
  const inventory = inventoryRead && contextKey(inventoryRead.context) === ctxKey ? inventoryRead : undefined;
  const retryingInventory = useRef<typeof inventory>();
  const retryInventory = () => {
    if (inventory?.kind !== "unavailable" || appInventoryRefresh.peek() !== inventory ||
        contextKey(activeContext.peek()) !== ctxKey || retryingInventory.current === inventory) return;
    retryingInventory.current = inventory;
    void apps.reload().finally(() => {
      if (retryingInventory.current === inventory) retryingInventory.current = undefined;
    });
  };
  const [scope, setScope] = useState(back?.scope ?? "all");
  const [kind, setKind] = useState<KindFilter>(back?.kind ?? "all");
  // One choice between what an app is for and what kind of thing it is: picking one lets go of the other.
  const [purpose, setPurposeState] = useState<PurposeFilter>(back?.purpose ?? "all");
  const pickPurpose = (v: PurposeFilter) => { setPurposeState(v); setKind("all"); };
  const pickKind = (v: KindFilter) => { setKind(v); setPurposeState("all"); };
  const [moreKinds, setMoreKinds] = useState(false);
  // `q`: opened to look for something ("Find Builder in Library").
  const [query, setQuery] = useState(back?.query ?? (typeof p.q === "string" ? p.q : ""));
  const [sort, setSortState] = useState<CatalogSort>(readSort);
  const setSort = (v: CatalogSort) => { setSortState(v); saveSort(v); };
  const [installedSort, setInstalledSortState] = useState<InstalledSort>(readInstalledSort);
  const setInstalledSort = (v: InstalledSort) => { setInstalledSortState(v); saveInstalledSort(v); };
  const [view, setViewState] = useState<CatalogView>(readView);
  const setView = (v: CatalogView) => { setViewState(v); saveView(v); };
  const [recentViewed, setRecentViewed] = useState<string[]>(readRecentViewed);
  const [selected, setSelected] = useState<string | undefined>();
  const [flow, setFlow] = useState<InstallTarget | undefined>();
  const [fileDlg, setFileDlg] = useState(false);
  const [publishDlg, setPublishDlg] = useState<false | true | { account: string; row: ListingRow }>(false);
  const [sourcesDlg, setSourcesDlg] = useState(false);
  const [allNotices, setAllNotices] = useState(false);
  const [listings, setListings] = useState<{ account?: string; outcome?: PublishOutcome } | undefined>();
  // Installed: the collection it is narrowed to, and the app whose menu of collections is open.
  const [onlyCollection, setOnlyCollection] = useState("");
  const [collect, setCollect] = useState<{ id: string; name: string; at: { x: number; y: number } }>();
  const toggle = useAction();
  const growOn = labGrow.value;
  const [growView, setGrowViewState] = useState<GrowView>(readGrowView);
  const setGrowView = (v: GrowView) => { setGrowViewState(v); try { localStorage.setItem(GROW_VIEW_KEY, v); } catch { /* kept for this visit */ } };
  // A street, not a store (labs.street): Library › Apps as a street, with Plain list (the usual grid) one press away, remembered here.
  const streetOn = labStreet.value;
  const [streetMode, setStreetModeState] = useState<StreetMode>(readStreetView);
  const setStreetMode = (v: StreetMode) => { setStreetModeState(v); saveStreetView(v); };
  const panel = useRef<HTMLDivElement>(null);
  // What was added on this visit stays where it stood, its button now Open, until the list itself is another one: moved at once to
  // "Apps you have", far below, the app a person had just added was gone from in front of them, and the keyboard with it.
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set(back?.added));
  /** The app whose windows are open to add it. */
  const getting = useRef<string>();
  const [lit, setLit] = useState<string>();
  const searchBox = useRef<HTMLDivElement>(null);
  // "/" moves to the search box, unless the person is already typing somewhere or a dialog is open.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "/" || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const t = ev.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='dialog']"))) return;
      const input = searchBox.current?.querySelector("input");
      if (!input) return;
      ev.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // A chip, a scope, another order, or cards that become a list put other things in the same places, so the panel settles for those too; a search never moves it.
  const tidy = useInstalledTidy(ctxKey, tab === "installed" && !(growOn && growView === "garden"));
  const listKey = (tab === "installed" ? [tab, growView, tidy.filter] : [tab, streetMode, kind, purpose, scope, sort, view]).join("|");
  useSettleSm(panel, listKey);
  const addedTo = useRef(listKey);
  useEffect(() => {
    if (addedTo.current === listKey) return;
    addedTo.current = listKey;
    setAdded(new Set());
    setLit(undefined);
  }, [listKey]);
  // Apps that grow reads the host's own app counters too (opens in its last few days), to size a tile it has not seen opened yet.
  // Library › Installed reads them too, for each row's "Opened N× in the last 7 days" (LIB-11).
  useEffect(() => { if (tab === "installed") void loadUsage(); }, [tab]);

  const appId = typeof p.appId === "string" ? p.appId : sub.startsWith("app/") ? sub.slice(4) : undefined;
  // Back from an app's settings: the keyboard returns to that app in the list, not to the top of the page.
  const backTo = useRef<string>();
  if (appId) backTo.current = appId;
  useLayoutEffect(() => {
    if (appId || !backTo.current || !apps.data) return;
    const at = panel.current?.querySelector<HTMLElement>(`[data-app-row="${CSS.escape(backTo.current)}"]`);
    backTo.current = undefined;
    if (at && focusIsLost()) (at.closest<HTMLElement>("tr") ?? at).focus();
  }, [appId, !apps.data]);
  // A collection, or all of them, takes the page over (`library {collection}`); Back shows the list where it was, on the cover pressed.
  const collectionId = typeof p.collection === "string" && p.collection ? p.collection : sub === "collections" ? "all" : sub.startsWith("collection/") ? sub.slice(11) : undefined;
  const listTop = useRef<number>();
  const cameTo = useRef<string>();
  // The apps this team made, or one of them, takes it over the same way (`library {made}`). A personal workspace has no team to show.
  const team = activeTeamScope.value;
  const madeId = !team ? undefined : typeof p.made === "string" && p.made ? p.made : sub === "made" ? "all" : sub.startsWith("made/") ? sub.slice(5) : undefined;
  const madeFrom = useRef<string>();
  const goMade = (id: string | undefined) => {
    if (!madeId) listTop.current = panel.current?.closest<HTMLElement>("[data-page-scroll]")?.scrollTop;
    madeFrom.current = id === "all" && madeId !== "all" ? madeId : undefined;
    props.navigate("library", id ? { made: id } : {});
  };
  const goCollection = (id: string | undefined) => {
    if (!collectionId) listTop.current = panel.current?.closest<HTMLElement>("[data-page-scroll]")?.scrollTop;
    if (id && id !== "all") cameTo.current = id;
    props.navigate("library", id ? { collection: id } : {});
  };
  useLayoutEffect(() => {
    if (collectionId || madeId) { document.querySelector<HTMLElement>(".col-page, .made-page")?.closest<HTMLElement>("[data-page-scroll]")?.scrollTo?.({ top: 0 }); return; }
    if (listTop.current === undefined) return;
    const page = panel.current?.closest<HTMLElement>("[data-page-scroll]");
    if (page) page.scrollTop = listTop.current;
    listTop.current = undefined;
    if (focusIsLost()) (page?.querySelector<HTMLElement>(`[data-collection="${CSS.escape(cameTo.current ?? "")}"]`) ?? page?.querySelector<HTMLElement>(".col-fold"))?.focus({ preventScroll: true });
  }, [collectionId, madeId]);
  useEffect(() => () => { collectionForm.value = null; }, []);
  const refresh = () => { void catalog.reload(); void apps.reload(); };
  const note = useRef<() => void>(() => {});
  note.current = () => {
    const page = panel.current?.closest<HTMLElement>("[data-page-scroll]");
    if (!page) return;
    // "Open Habits" on the last window takes this page away before the window has said that it is done.
    const justIn = getting.current && appById.peek().has(getting.current) ? [getting.current] : [];
    leaveOff<LibraryView>(ctxKey, { tab, scope, kind, purpose, query, added: [...new Set([...added, ...justIn])], top: page.scrollTop });
  };
  useLayoutEffect(() => () => note.current(), []);

  // LIB-27: the last good list of each source is saved on this device; an offline source shows it, marked with its date.
  const online = useOnline();
  // The connected portals; before the account list has loaded (or with no host), the ones saved here.
  const portals = useMemo(() => tree.data ? tree.data.accounts.map((a) => `portal:${a.id}`) : Object.keys(readSaved(ctxKey) ?? {}).filter((k) => k.startsWith("portal:")), [tree.data, ctxKey]);
  const hostDown = !!catalog.error && !catalog.data;
  const uncheckedAccounts = new Set((catalog.data?.uncheckedUpdates ?? []).flatMap((u) => { const src = apps.data?.find((a) => a.id === u.id)?.source; return src?.startsWith("portal:") ? [src.slice("portal:".length)] : []; }));
  const offline = offlineSources({ portals, online, hostDown, uncheckedAccounts });
  const offlineKey = [...offline].sort().join(",");
  const savedCat = useMemo(() => readSaved(ctxKey), [ctxKey, catalog.data, offlineKey]);
  useEffect(() => {
    if (!catalog.data || catalog.error) return;
    const prev = readSaved(ctxKey);
    const drop = tree.data ? Object.keys(prev ?? {}).filter((k) => k.startsWith("portal:") && !portals.includes(k)) : [];
    writeSaved(ctxKey, mergeSave(prev, catalog.data.entries, Date.now(), drop), Date.now());
  }, [catalog.data, catalog.error, ctxKey, portals]); // eslint-disable-line react-hooks/exhaustive-deps
  const sourceList = useMemo(() => sourceRows({ live: catalog.data?.entries ?? [], saved: savedCat, offline, portals, tree: tree.data }), [catalog.data, savedCat, offlineKey, portals, tree.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // LIB-24: every source that offers a package, for the source pills on its card.
  const sources = useMemo(() => sourcesByPackage(catalog.data?.entries ?? []), [catalog.data]);
  // An update that is in is over here at once, whatever the catalogue said before it: the next read asks every portal again.
  const isIn = (e: { packageId: string; version: string; updateAvailable?: boolean }) => !!e.updateAvailable && updateIsIn(e.packageId, e.version);
  const doneUpdates = (catalog.data?.entries ?? localPreview ?? []).filter(isIn).map((e) => e.packageId).join(" ");
  const entries = useMemo(() => {
    const installedIds = new Set((apps.data ?? []).map((a) => a.id));
    const liveEntries = (catalog.data?.entries ?? localPreview ?? []) as RichEntry[];
    // Disk-first progressive loading: while a live portal fetch is still pending, paint disk-saved entries immediately
    // on frame 0 without marking online sources as offline (avoiding blank spinners on slow portals).
    const hydratingSaved = !catalog.data && catalog.loading && savedCat ? new Set([...offline, ...Object.keys(savedCat)]) : offline;
    const saved = dedupeCatalog(withSaved(liveEntries, savedCat, hydratingSaved, installedIds));
    const ready = !catalog.data && catalog.loading
      ? saved.map((e) => (e.savedAt && !offline.has(e.source) ? { ...e, savedAt: undefined } : e))
      : saved;
    return ready.map(e => {
      // Added a moment ago: its card says Open at once, and not Install until the catalogue has been read again.
      if (!e.installed && added.has(e.packageId) && installedIds.has(e.packageId)) return { ...e, installed: true, installedVersion: e.version };
      if (isIn(e)) return { ...e, updateAvailable: false, installedVersion: e.version, permissionsAdded: [] };
      if (e.packageId === BROWSER_ID && browserUpdate && catalogKey(e) === catalogKey(browserUpdate)
          && e.version === browserUpdate.version && e.sha256 === browserUpdate.sha256) return browserUpdate;
      return (e.packageId === BROWSER_ID || catalog.error) && e.updateAvailable ? { ...e, updateAvailable: false } : e;
    });
  }, [catalog.data, catalog.loading, catalog.error, localPreview, savedCat, offlineKey, apps.data, browserUpdate, doneUpdates, added]); // eslint-disable-line react-hooks/exhaustive-deps
  const around = useCollectionsHere(entries, apps.data, tree.data);
  // Once, when the list is there to be scrolled.
  const goTo = useRef(back?.top ?? 0);
  useLayoutEffect(() => {
    if (!goTo.current || !entries.length) return;
    const page = panel.current?.closest<HTMLElement>("[data-page-scroll]");
    if (page) page.scrollTop = goTo.current;
    goTo.current = 0;
  }, [entries.length]);
  const unchecked = catalog.data?.uncheckedUpdates ?? [];
  const scopeOptions = scopeFilterOptions(tree.data);
  const scopeUnavailable = !!tree.data && scope.startsWith("org:") && !scopeOptions.some(o => o.value === scope);
  const filtersActive = !!query.trim() || scope !== "all" || kind !== "all" || purpose !== "all";
  const updates = useMemo(() => entries.filter(e => e.packageId === BROWSER_ID ? !!browserUpdate : e.updateAvailable)
    .map(e => e.packageId === BROWSER_ID && browserUpdate ? browserUpdate : e), [entries, browserUpdate]);
  const counts = useMemo(() => kindCounts(entries), [entries]);
  // EUX1: an engine pack's card names the engine and its download size from the host's engines list, read only when the
  // catalogue offers an engine pack.
  const offersEngine = entries.some(isEnginePack);
  const engineRows = useLoad<EngineRowFacts[]>(() => offersEngine ? api.engines() : Promise.resolve([]), [offersEngine, catalogVersion.value]);
  // Settings › Browser engine's "Get from Library" opens `library {appId}` for a pack that is not installed: the Library
  // installs it there (with the usual confirm and review), then goes back to Settings to download the engine.
  const packToGet = appId && !apps.data?.some((a) => a.id === appId)
    ? entries.find((e) => e.packageId === appId && !e.installed && !(e as WithSaved<RichEntry>).savedAt && isEnginePack(e)) : undefined;
  const [backToEngine, setBackToEngine] = useState(false);
  const askedFor = useRef<unknown>();
  useEffect(() => {
    if (!packToGet || askedFor.current === props.params) return;
    askedFor.current = props.params;
    setBackToEngine(true);
    getNow(packToGet);
  }, [packToGet, props.params]); // eslint-disable-line react-hooks/exhaustive-deps
  // `library {tab: "apps", show: <package id>}` (Settings › Connected agents' "Add Platform tools") opens that app's details
  // once the catalogue has it and it is not installed here. Nothing is installed: the person presses Install there.
  // The launcher's "Get …" comes by route alone, as `library/show/<package id>`.
  const showId = typeof p.show === "string" ? p.show : sub.startsWith("show/") ? sub.slice(5) : undefined;
  const shownFor = useRef<unknown>();
  useEffect(() => {
    if (!showId || shownFor.current === props.params) return;
    const e = entries.find((x) => x.packageId === showId && !x.installed && !isEnginePack(x));
    if (!e) return;
    shownFor.current = props.params;
    setSelected(catalogKey(e));
  }, [showId, entries, props.params]); // eslint-disable-line react-hooks/exhaustive-deps
  // `library {tab: "apps", add: <package id>}` (the inbox's "Asha shared an app with you"): that app's Add window, with one press left.
  // The catalogue may have been read before the app was shared, so it is read once more before saying the app is not here.
  const addId = typeof p.add === "string" ? p.add : undefined;
  const adding = useRef<{ params?: unknown; readAgain: boolean; settled: boolean }>({ readAgain: false, settled: false });
  useEffect(() => {
    if (adding.current.params !== props.params) adding.current = { params: props.params, readAgain: false, settled: false };
    const at = adding.current;
    if (!addId || at.settled || !catalog.data || catalog.loading || checkingContext) return;
    const e = entries.find((x) => x.packageId === addId && !(x as WithSaved<RichEntry>).savedAt);
    if (!e && !at.readAgain) { at.readAgain = true; void catalog.reload(); return; }
    at.settled = true;
    if (!e) props.toast("That app is not shared with you here any more.");
    else if (e.installed) openSettings(e.packageId);
    else getNow(e, true);
  }, [addId, entries, catalog.data, catalog.loading, checkingContext, props.params]); // eslint-disable-line react-hooks/exhaustive-deps
  // A kind with nothing in it is not a filter yet: its chip shows once it has apps, or while it is the one pressed.
  const kindChips = KIND_CHIPS.filter((c) => c.value === "all" || counts[c.value] > 0 || kind === c.value);
  // What an app is for comes first in a long catalogue; its kinds (Services, Packs, Themes) wait behind "More kinds" in the same row.
  const forChips = useMemo(() => purposeChips(entries), [entries]);
  const kindRow = !forChips.length ? kindChips : moreKinds || kind !== "all" ? kindChips.filter((c) => c.value !== "all" && c.value !== "app") : [];
  const hasMoreKinds = forChips.length > 0 && kindChips.some((c) => c.value !== "all" && c.value !== "app");
  const tabEntries = tab === "updates" ? updates : entries;
  // With one slip in it ("recipie") a search that finds nothing is made for the word that was meant, and the count line says so.
  const meant = useMemo(() => (tab === "apps" && query.trim() ? meantSearch(entries, query) : null), [tab, entries, query]);
  const sought = meant ?? query;
  const shown = useMemo(() => (filterCatalog(tabEntries, { tab: tab === "installed" ? "apps" : tab, scope, query: sought, kind, tree: tree.data }) as RichEntry[]).filter((e) => matchesPurpose(e, purpose)), [tabEntries, tab, scope, sought, kind, purpose, tree.data]);
  // Library › Apps: the order the person chose (kept on this device), and how many show out of how many.
  useEffect(() => { if (sort === "used") void loadUsage(); }, [sort]);
  const opens = useMemo(() => new Map((usageInfo.value?.apps ?? []).map((u) => [u.app, u.opens])), [usageInfo.value]); // eslint-disable-line react-hooks/exhaustive-deps
  const listed = useMemo(() => (tab !== "apps" ? shown : sort === "suggested" && query.trim() ? bestFirst(shown, sought) : sortCatalog(shown, sort, opens)), [shown, sort, opens, tab, query, sought]);
  // Apps people here share that are not added yet: on top of the Apps tab, where someone told about one looks first.
  const toAdd = (e: RichEntry) => !e.installed || added.has(e.packageId);
  const sharedToAdd = useMemo(() => (tab === "apps" && !query.trim() && scope === "all" && kind === "all" && purpose === "all" ? listed.filter((e) => (isShared(e) || isMine(e, tree.data)) && toAdd(e)) : []), [listed, tab, query, scope, kind, purpose, tree.data, added]);
  const sharedHere = useMemo(() => sharedToAdd.filter((e) => !isMine(e, tree.data)), [sharedToAdd, tree.data]);
  // What the person shares, or keeps for themselves, and this computer does not have: they made it on another one, and find it here at once.
  const mineElsewhere = useMemo(() => sharedToAdd.filter((e) => isMine(e, tree.data)), [sharedToAdd, tree.data]);
  // What came to the catalogue since this device first saw it: read from a full answer only, never from the quick local preview.
  const newHere = useMemo(() => (catalog.data ? noteSeen(catalog.data.entries.map((e) => e.packageId)) : new Set<string>()), [catalog.data]);
  const isNew = (e: RichEntry) => !e.installed && newHere.has(e.packageId);
  const rest = sharedToAdd.length ? listed.filter((e) => !sharedToAdd.includes(e)) : listed;
  // In the suggested order, what a person does not have yet comes first (the newest of it on top) and what they have follows. Another
  // order, or a search, is one list. "Shared with you" has its own place above.
  const split = tab === "apps" && sort === "suggested" && !query.trim() && rest.some((e) => !toAdd(e)) && rest.some(toAdd);
  const cameLately = (e: RichEntry) => toAdd(e) && newHere.has(e.packageId);
  const toGet = split ? [...rest.filter(cameLately), ...rest.filter((e) => toAdd(e) && !cameLately(e))] : [];
  const have = split ? rest.filter((e) => !toAdd(e)) : [];
  const appsTotal = useMemo(() => filterCatalog(entries, { tab: "apps", scope: "all", query: "", kind: "all", tree: tree.data }).length, [entries, tree.data]);
  // Recently viewed: an app whose details open goes to the front of the row (kept on this device).
  useEffect(() => { if (selected && tab === "apps" && entries.some((e) => catalogKey(e) === selected)) setRecentViewed(rememberViewed(selected)); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  const recentEntries = useMemo(() => recentViewed.map((k) => entries.find((e) => catalogKey(e) === k)).filter((e): e is RichEntry => !!e), [recentViewed, entries]);
  const entry = tab === "updates" && selected === catalogKey({ packageId: BROWSER_ID, source: "local" })
    ? browserUpdate : entries.find(e => catalogKey(e) === selected);

  // An id that is not installed here may be a pack to get: wait for the catalogue's first answer before showing app settings.
  // `{appId, show: <the same id>}` (a routine whose app is off or gone): the app's own page when it is here, else its details, to get it.
  const notHere = appId !== undefined && p.show === appId && !!apps.data && !apps.data.some((a) => a.id === appId);
  if (appId && !packToGet && !apps.data?.some((a) => a.id === appId) && !catalog.data && catalog.loading) return <Page><Body><Loading /></Body></Page>;
  if (appId && !packToGet && !notHere && !(backToEngine && flow)) {
    // "Change it by pointing" opens an app's settings at a section, with a row to light (frame/layoutEdit/pointFrame.ts).
    // Round one hundred and forty-five: Open in Library on a stopped widget also names the areas it stopped for (ids, never shown).
    const focus = typeof p.section === "string" ? { section: p.section, row: typeof p.row === "string" ? p.row : undefined, at: p.at, areas: focusAreas(p.areas) } : undefined;
    // A wilted tile's "Uninstall…" (Apps that grow) opens the app's own Uninstall confirmation; nothing is removed without its press.
    const askUninstall = p.ask === "uninstall" ? (p.at ?? true) : undefined;
    // Opened from a part that names rows of the app's settings: only those rows show until the person shows all (labs.point).
    const part = labPoint.value ? appPartFilterFrom(p) ?? undefined : undefined;
    // Round two hundred and seventeen: Open beside an app's yes opens the pane's Trust ledger sheet at the line with a split
    // pane showing an app whose sheet lists it (frame/PaneTouch.tsx `openLedgerLinkOr`), else Settings › Trust as before.
    return <AppSettings appId={appId} tree={tree.data} focus={focus} part={part} askUninstall={askUninstall} onBack={() => props.navigate("library", { tab: "installed" })} toast={props.toast}
      openApp={(id, view, params) => props.openApp(id, view, params)} onGone={() => { refresh(); props.navigate("library", { tab: "installed" }); }}
      openLedgerLine={(line) => { const at = { section: "agent", row: "trust", line }; openLedgerLinkOr(at, () => props.navigate("settings", at)); }}
      openLedger={(at) => props.navigate("settings", { section: "agent", row: "trust", areasOf: at })}
      openLabs={(id) => props.navigate("settings", { section: "labs", row: labGroupId(id), rowAt: Date.now() })} />;
  }

  const openEngineSettings = () => props.navigate("settings", { section: "engine" });
  const get = (e: WithSaved<RichEntry>) => {
    // EUX1: an engine pack is set up in Settings › Browser engine, not installed here as an app.
    if (isEnginePack(e)) { setSelected(undefined); openEngineSettings(); return; }
    if (e.savedAt) { props.toast(`${e.name} can’t be installed while ${sourceLabel(e.source, tree.data)} is offline.`, undefined, "error"); return; }
    getNow(e);
  };
  const targetOf = (e: RichEntry, just = false): InstallTarget => ({ source: installSource(e), name: e.name, icon: e.icon, category: e.category, appId: e.installed ? e.packageId : undefined, needs: programsOf(e), missing: missingLine(missingFor(e, hostStatus.value?.capabilityAvailability)),
    ...(e.installed ? {} : { version: e.version, asks: askedOf(e as RichEntry & { manifest?: unknown }), reviewed: isShared(e) && reviewComes(e as { manifest?: unknown }), about: e.summary || e.description }),
    ...(!e.installed && isShared(e) ? { team: entryByline(e, tree.data) } : {}),
    // Someone here shared it: added for the person alone, without asking who it is for. Whoever may add it for a whole workspace still chooses.
    ...(!e.installed && isShared(e) && (just || installScopes(tree.data).filter((o) => !o.disabled).length < 2) ? { shared: { by: e.publisher || "someone here" } } : {}) });
  const getNow = (e: RichEntry, just = false) => { getting.current = e.installed ? undefined : e.packageId; setFlow(targetOf(e, just)); };
  const update = (e: RichEntry) => {
    if (catalog.error || !mayStartUpdate(e)) return;
    const cur = apps.data?.find((a) => a.id === e.packageId);
    if (!cur) { props.toast("Mini couldn’t verify the installed copy. Check for updates again.", undefined, "error"); return; }
    setFlow({ source: installSource(e), name: e.name, icon: e.icon, category: e.category, appId: e.packageId, needs: programsOf(e), updating: cur,
      updateOffer: { version: e.version, expectedSource: e.source, expectedSha256: e.sha256 } });
  };
  const openSettings = (id: string) => { setSelected(undefined); props.navigate("library", { appId: id }); };

  // LIB-23 (labs.libblocked): a blocked or yanked copy says who did it and when, before the usual note.
  const noteOf = (a: ShellApp) => {
    const own = entries.find((e) => e.packageId === a.id && e.installed);
    return (labLibBlocked.value ? installedBlockNote(a, own) : undefined) ?? installedNote(a, own);
  };
  const statusOf = (a: ShellApp) => {
    const s = blockedHostNotice(a) ? installedStatus(a) : noteOf(a)?.status ?? installedStatus(a);
    return s.text === "On" || s.text === "Off" ? undefined : s;
  };
  const installedAll = dedupedApps(tree.data);
  // From the search box: Down goes into what was found, and Enter opens the first of it.
  const onSearchKey = (ev: KeyboardEvent) => {
    if (ev.isComposing || !(ev.target instanceof HTMLInputElement)) return;
    if (ev.key === "Escape" && query) { ev.preventDefault(); ev.stopPropagation(); setQuery(""); return; }
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const first = ev.key === "ArrowDown" || (ev.key === "Enter" && query.trim()) ? panel.current?.querySelector<HTMLElement>("[data-grid-focus], tr[tabindex]") : null;
    if (!first) return;
    ev.preventDefault();
    first.focus();
    if (ev.key === "Enter" && !ev.repeat) first.click();
  };
  const removeApp = (id: string) => props.navigate("library", { appId: id, ask: "uninstall", at: Date.now() });
  const narrow = filterable(around.all, new Set(installedAll.map((x) => x.id))), only = narrow.find((c) => c.id === onlyCollection);
  const nameOf = (id: string) => around.names.get(id) ?? id;
  const inOnly = only ? installedAll.filter((x) => only.apps.includes(x.id)) : installedAll;
  const tidyFacts: TidyFacts = { usage: usageInfo.value, noted: (a) => !!noteOf(a) };
  const tidyFilter = growOn && growView === "garden" ? "all" : tidy.filter;
  const installedApps = sortInstalled(inOnly.filter(({ app: a }) => inTidyFilter(a, tidyFilter, tidyFacts) && findIn({ name: a.manifest.name, description: a.manifest.description, id: a.id, manifest: a.manifest }, query)), installedSort, launcher.recent.value, opens);
  const notices = installedAll.flatMap(({ app: a }) => noticesOf(a).map((n) => ({ a, n })));

  // With a search typed, the one next step is clearing it; with none, getting a first app.
  const installedEmpty = inventory ? null : tidyFilter !== "all" && installedAll.length > 0 ? <TidyEmpty filter={tidyFilter} query={query.trim()} onAll={() => tidy.setFilter("all")} /> : query.trim()
    ? <Empty icon="search" title={`No installed apps match “${query.trim().length > 40 ? `${query.trim().slice(0, 39)}…` : query.trim()}”`} sub="Check the spelling, or look in the Apps tab." action={<Button onClick={() => { setQuery(""); searchBox.current?.querySelector("input")?.focus(); }}>Clear search</Button>} />
    : <Empty icon="grid" title="No apps installed yet" sub="Install one from the Apps tab, or from a file." action={<Button onClick={() => setTab("apps")}>Browse apps</Button>} />;
  const body = () => {
    if (tab === "installed") {
      if (apps.loading && !apps.data) return <Loading />;
      return (
        <>
          {inventory?.kind === "checking" && <p role="status">Checking installed apps…</p>}
          {inventory?.kind === "unavailable" && <div role="status" class="lib-strip">
            <p>Mini couldn’t check installed apps.{installedAll.length ? " Showing the last checked list." : ""}</p>
            <Button size="sm" onClick={retryInventory}>Check installed apps again</Button>
          </div>}
          {catalog.error && <div role="status" class="lib-strip">
            <p>Mini could not check the catalogue.{installedApps.length ? " Installed apps are still listed below." : ""}</p>
            <Button size="sm" disabled={catalog.loading} onClick={() => void catalog.reload()}>Check catalogue again</Button>
          </div>}
          <ErrorNote error={toggle.error} />
          <ProbationNotes apps={apps.data ?? []} onChanged={refresh} toast={props.toast} />
          {growOn && <fieldset class="grow-view"><legend class="sr-only">Show installed apps as</legend>
            <Button size="sm" kind={growView === "garden" ? "" : "ghost"} pressed={growView === "garden"} onClick={() => setGrowView("garden")}>Garden</Button>
            <Button size="sm" kind={growView === "list" ? "" : "ghost"} pressed={growView === "list"} onClick={() => setGrowView("list")}>List</Button>
          </fieldset>}
          {growOn && growView === "garden" ? (installedApps.length ? <Garden list={installedApps} tiles={growTiles.value} preview={growPreview} counting={usageInfo.value?.enabled !== false}
            onOpen={openSettings} onRemove={removeApp}
            onNotNow={snoozeGrowNudge} onStartOver={forgetGrow} /> : installedEmpty) :
          (installedApps.length > 0 || !inventory) && <>
          <InstalledChips tidy={tidy} rows={inOnly} facts={tidyFacts} />
          {/* One or two apps have no order to choose, and are not several. */}
          {(!!only || installedApps.length > 2 || (installedApps.length > 0 && installedAll.length > 2 && (tidy.on || tidyFilter !== "all"))) && <div class="lib-meta">
            <span class="lib-count muted" role="status" data-testid="installed-count">{countLine(installedApps.length, installedAll.length, !!query.trim() || tidyFilter !== "all" || !!only)}</span>
            <span style={{ flex: 1 }} />
            {!tidy.on && installedApps.length > 0 && <Button size="sm" kind="ghost" label="Select apps" onClick={tidy.start}>Select</Button>}
            <CollectionFilter list={narrow} value={only?.id ?? ""} onChange={setOnlyCollection} />
            <span class="lib-sort"><span class="muted" aria-hidden="true">Sort</span><Select<InstalledSort> width={140} ariaLabel="Sort installed apps" value={installedSort} onChange={setInstalledSort} options={INSTALLED_SORT_OPTIONS} /></span>
          </div>}
          <div class={`lib-installed${installedApps.every((x) => x.installs.length === 1) ? " is-plain" : ""}${tidy.on ? " is-picking" : ""}`} {...tidy.keys(installedApps)}><Table rows={installedApps}
            empty={installedEmpty}
            onRowClick={(e) => { if (tidy.on) tidy.press(e.id, installedApps); else openSettings(e.id); }}
            columns={[
              { key: "app", title: "App", render: ({ app: a }) => <span data-app-row={a.id} style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-25)" }}>{tidy.on && <TidyBox app={a} picked={tidy.picked.has(a.id)} />}<AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={28} /><span><b style={{ fontWeight: "var(--fw-semibold)" }}>{a.manifest.name}</b><span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{a.manifest.publisher.name}</span>{noteOf(a) && <span class="muted" data-installed-note style={{ display: "block", fontSize: "var(--fs-sm)", whiteSpace: "normal" }}>{noteOf(a)!.line}</span>}{installedOffLine(a) && !noteOf(a) && <span class="muted" data-installed-off style={{ display: "block", fontSize: "var(--fs-sm)", whiteSpace: "normal" }}>{installedOffLine(a)}</span>}{tidy.on && <TidyWhy app={a} />}<InstalledUseLine app={a} onRemove={removeApp} /></span></span> },
              { key: "scope", title: "Installed for", render: (e) => <span style={{ display: "inline-flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>{e.installs.map((i) => {
                const blocked = i.active && !!blockedHostNotice(e.app);
                // One copy that runs here is the usual case: plain words, so a coloured pill still means something needs a look.
                if (!blocked && i.active && i.enabled && e.installs.length === 1) return <span>{i.label}<span class="muted"> · <span class="num">{i.version}</span></span></span>;
                return <span title={blocked ? "Selected, but incompatible with this Mini version" : e.installs.length > 1 ? (i.active && i.enabled ? "This one runs here" : "Installed, but not running here") : undefined}>
                  <Pill kind={blocked ? "warn" : i.active && i.enabled ? "ok" : "neutral"}>{i.label} · <span class="num">{i.version}</span></Pill>
                </span>;
              })}</span> },
              // Where an app appears is in its settings and its details sheet. "On" and "Off" are what the toggle beside says already.
              // With nothing to say about any app, the column is not there.
              ...(installedApps.some(({ app: a }) => statusOf(a)) ? [{ key: "status", title: "Status", render: ({ app: a }: (typeof installedApps)[number]) => { const s = statusOf(a); return s && <Pill kind={s.kind}>{s.text}</Pill>; } }] : []),
              { key: "on", title: "On", width: 70, align: "center", render: ({ app: a }) => <span class="lib-on" role="presentation" onClick={(e) => e.stopPropagation()}><Toggle label={`Turn on ${a.manifest.name}`} on={a.enabled || !!blockedHostNotice(a)} disabled={a.required || toggle.busy} onChange={async (on) => { const ok = await toggle.run(() => api.enable(a.id, on)); if (ok !== undefined) refresh(); }} /></span> },
              { key: "acts", title: <span class="sr-only">Open or remove</span>, width: 110, align: "right", render: ({ app: a }) => <InstalledRowActs app={a} onSettings={openSettings} onRemove={removeApp} onCollect={(at) => setCollect({ id: a.id, name: a.manifest.name, at })} /> },
            ]} /></div>
          {tidy.on && <InstalledTidyBar tidy={tidy} all={installedAll} shown={installedApps} tree={tree.data} toast={props.toast} refresh={refresh}
            also={(ids) => <AddToCollection small ids={ids} nameOf={nameOf} />} />}</>}
          {installedAll.some((e) => e.installs.length > 1) && <details class="set-disc"><summary>Some apps are installed more than once</summary>
            <p class="muted" style={{ fontSize: "var(--fs-sm)", margin: "var(--sp-1) 0 0" }}>Mini selects the most specific copy that is turned on. An incompatible copy stays selected but cannot run. Removing one copy never removes the others.</p></details>}
        </>
      );
    }
    if (catalog.error && hostDown && !entries.length) return <ErrorState error={catalog.error} cause={catalog.cause} onRetry={catalog.reload} title="Mini cannot load the library" safe="Your installed apps were not changed." />;
    if (catalog.loading && !catalog.data && !entries.length) return tab === "apps" ? <CardsLoading /> : <Loading rows={5} />;
    if (!shown.length) {
      const unavailable = scopeUnavailable ? <Empty icon="search" title="Selected organisation is unavailable" sub="Choose another scope to see results." /> : undefined;
      if (tab === "updates") {
        if (catalog.loading) return <Loading />;
        if (catalog.error) return <ErrorState error={catalog.error} cause={catalog.cause} onRetry={catalog.reload} title="Mini couldn’t check for updates" safe="Your installed apps were not changed." />;
        if (checkingContext) return <Loading />;
        if (unavailable) return unavailable;
        if (filtersActive) return <Empty icon="search" title="No updates match" sub="Try another search, scope or kind." />;
        if (browserUnverified || unchecked.length || !catalog.data?.uncheckedUpdates) return <Empty icon="grid" title="No confirmed updates to show" />;
        return <Empty icon="check" title="Everything is up to date"
          sub={`${installedAll.length > 1 ? `Your ${installedAll.length} apps have their newest versions. ` : ""}A new version shows here, with anything new it asks for.`}
          action={<Button icon="refresh" onClick={() => void catalog.reload()}>Check for updates</Button>} />;
      }
      if (unavailable) return unavailable;
      // One clear next step: with only a search typed, clearing the search; with a scope or kind picked too, clearing them all.
      const q = query.trim();
      const onlySearch = !!q && scope === "all" && kind === "all" && purpose === "all";
      // Nothing here does it, and the Builder makes small apps from a sentence: what was typed goes along, to be read and added to there.
      const make = !!q && builderInstalled() && !entries.some((e) => findIn(e, q)) && <Button icon="wand" onClick={() => { makeInBuilder(q); }}>Make an app for this</Button>;
      return <Empty icon="search" title={filtersActive ? (q ? `No apps match “${q.length > 40 ? `${q.slice(0, 39)}…` : q}”` : "Nothing matches") : "The catalogue is empty"}
            sub={filtersActive ? (make ? "Try a shorter word, or describe the app you need and make it yourself." : onlySearch ? "Check the spelling, or try a shorter word." : "Try another search, scope or kind.") : "No apps are available in this context yet."}
            action={filtersActive ? <><Button onClick={() => { setQuery(""); setScope("all"); pickKind("all"); searchBox.current?.querySelector("input")?.focus(); }}>{onlySearch ? "Clear search" : "Clear filters"}</Button>{make}</> : undefined} />;
    }
    if (tab === "updates") {
      const batchContext = !checkingContext && !catalog.loading && !catalog.error ? ctxKey : undefined;
      return <UpdatesList key={ctxKey} entries={shown} tree={tree.data} onUpdate={update} onDetails={(e) => setSelected(catalogKey(e))}
        onDone={refresh} toast={props.toast} batchContext={batchContext} mayStartUpdate={mayStartUpdate} />;
    }
    // LIB-16: the Themes chip shows the theme packs as a shelf with previews in their own colours.
    if (tab === "apps" && kind === "theme") return <ThemeShelf entries={listed} onGet={get} onDetails={(e) => setSelected(catalogKey(e))} toast={props.toast} />;
    if (streetOn && tab === "apps" && streetMode === "street") {
      return <StreetView entries={listed} tree={tree.data} onGet={get} onUpdate={update} onDetails={(e) => setSelected(catalogKey(e))} onSettings={openSettings} />;
    }
    const grid = (list: RichEntry[], label?: string) => <CatalogGrid label={label} view={view} query={sought} entries={list} all={entries} sources={sources} tree={tree.data} apps={apps.data} engines={engineRows.data} selected={selected} isNew={isNew} lit={lit} onOpen={(e) => setSelected(catalogKey(e))} onGet={get} onUpdate={update} mayStartUpdate={mayStartUpdate} />;
    const part = (id: string, title: string, list: RichEntry[], all?: ComponentChildren) => list.length > 0 && <section class="lib-shared" aria-labelledby={id}>{all ? <div class="lib-shared-head"><h3 id={id}>{title}</h3>{all}</div> : <h3 id={id}>{title}</h3>}{grid(list, title)}</section>;
    const gone = !filtersActive && <RetiredApps tree={tree.data} has={(id) => installedAll.some((x) => x.id === id)} onGet={get} />;
    if (!sharedToAdd.length && !split) return <>{grid(listed)}{gone}</>;
    return <>
      {part("lib-mine-h", "Yours, from another computer", mineElsewhere)}
      {part("lib-shared-h", "Shared with you", sharedHere, team && <LinkButton size="sm" tone="muted" label="See all the apps your team made" onClick={() => goMade("all")}>See all</LinkButton>)}
      {split ? <>{part("lib-get-h", "Apps you can add", toGet)}{part("lib-have-h", "Apps you have", have)}</>
        : part("lib-rest-h", "Everything else", rest)}
      {gone}
    </>;
  };

  const pageActs: PageActs = { onOpen: goCollection, onAll: () => goCollection("all"), onBack: () => goCollection(undefined), onDetails: (e) => setSelected(catalogKey(e)), onUpdate: update, onGet: get, onChanged: refresh, targetOf };
  const dialogs = <>
      {collect && <CollectionMenu ids={[collect.id]} nameOf={() => collect.name} at={collect.at} onClose={() => setCollect(undefined)} />}
      <CollectionForms around={around} onOpen={goCollection} />
      {entry && <AppDetail entry={entry} engine={enginePackView(entry, engineRows.data)} all={entries} tree={tree.data} onClose={() => setSelected(undefined)} onGet={() => { setSelected(undefined); get(entry); }} onUpdate={() => { setSelected(undefined); update(entry); }} onSettings={() => openSettings(entry.packageId)}
        openApp={(id, view, params) => props.openApp(id, view, params)} onChanged={refresh} toast={props.toast} />}
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => { setFlow(undefined); setBackToEngine(false); }} onCheckUpdates={() => { setFlow(undefined); refresh(); }}
        onDone={(app) => { setFlow(undefined); if (!flow.updating && app?.id) { setAdded((was) => new Set(was).add(app.id)); setLit(app.id); } refresh(); if (backToEngine) { setBackToEngine(false); openEngineSettings(); } }} />}
      {fileDlg && <FileDialog onClose={() => setFileDlg(false)} onInstall={(source, name) => { setFileDlg(false); setFlow({ source, name }); }} />}
      {sourcesDlg && <CatalogSourcesDialog rows={sourceList} busy={catalog.loading} onRetry={() => void catalog.reload()} onClose={() => setSourcesDlg(false)}
        goAccounts={() => { setSourcesDlg(false); props.navigate("settings", { section: "accounts" }); }} />}
      {publishDlg && <PublishDialog tree={tree.data} onClose={() => setPublishDlg(false)} goAccounts={() => props.navigate("settings", { section: "accounts" })}
        resubmit={publishDlg === true ? undefined : publishDlg.row} initialAccount={publishDlg === true ? undefined : publishDlg.account}
        onSubmitted={(account, outcome) => setListings({ account, outcome })} />}
      {listings && <MyListings tree={tree.data} account={listings.account} outcome={listings.outcome} onClose={() => setListings(undefined)}
        onResubmit={(row, account) => { setListings(undefined); setPublishDlg({ account, row }); }} />}
  </>;
  if (collectionId) return (
    <Page>
      <Body max={1180}>
        {collectionId === "all" ? <CollectionsAll around={around} loading={catalog.loading} {...pageActs} /> : <CollectionPage id={collectionId} around={around} loading={!entries.length && (catalog.loading || apps.loading)} {...pageActs} />}
      </Body>
      {dialogs}
    </Page>
  );
  if (team && madeId) {
    const made = { scope: team, around, loading: !catalog.data && catalog.loading, onOpen: goMade, onAll: () => goMade("all"), onBack: () => goMade(undefined), onDetails: pageActs.onDetails, onGet: get, onUpdate: update };
    return <Page><Body max={1180}>{madeId === "all" ? <MadeAll key={team.key} {...made} from={madeFrom.current} /> : <MadeOne id={madeId} {...made} />}</Body>{dialogs}</Page>;
  }
  return (
    <Page>
      <Body max={1180}>
        <PageHead icon="grid" title="Library" sub="Apps you can add to Mini"
          right={agentInstalled() ? <Button icon="plus" onClick={() => { openAgentToBuild(); }}>Build with the Agent</Button> : undefined} />
        <div class="lib-barbox"><div class="lib-bar">
          <Tabs<LibTab> label="Library sections" value={tab} onChange={setTab} items={[
            { value: "apps", label: "Apps" },
            { value: "installed", label: `Installed${apps.data && !inventory ? ` · ${installedAll.length}` : ""}` },
            { value: "updates", label: `Updates${updates.length ? ` · ${updates.length}` : ""}` },
          ]} />
          <span class="lib-bar-gap" />
          {/* Everywhere and Global are always there; the select is a choice only once an organisation adds its own row (or one was chosen). */}
          {tab !== "installed" && (scopeOptions.length > 2 || scope !== "all") && <Select width={190} ariaLabel="Library scope" value={scope} onChange={setScope}
            options={scopeUnavailable ? [...scopeOptions, { value: scope, label: "Organisation unavailable" }] : scopeOptions} />}
          {/* A pill search: "/" jumps to it from anywhere on the page, Esc or the × clears it (the box keeps focus). */}
          <div ref={searchBox} role="search" class="lib-search" onKeyDown={onSearchKey}>
            <Field width={240} icon="search" value={query} onInput={setQuery} placeholder={tab === "apps" && appsTotal > 1 ? `Search ${appsTotal} apps` : tab === "installed" ? "Search installed apps" : tab === "updates" ? "Search updates" : "Search library"} ariaLabel="Search library"
              trailing={query ? <button type="button" class="lib-search-x" aria-label="Clear search" title="Clear search (Esc)" onClick={() => { setQuery(""); searchBox.current?.querySelector("input")?.focus(); }}><Icon name="x" size={13} /></button>
                : <span aria-hidden="true" title="Press / to search"><kbd class="lib-search-key">/</kbd></span>} />
          </div>
          <LibraryMenu made={team ? () => goMade("all") : undefined} collections={() => goCollection("all")} installFile={() => setFileDlg(true)} publish={() => setPublishDlg(true)} sources={() => setSourcesDlg(true)}
            listings={() => setListings({})} developer={() => props.navigate("settings", { section: "developer" })} />
        </div></div>
        {/* The chips count the whole catalog, so on Updates ("26 apps" over "Everything is up to date") they only mislead; they stay while a kind is picked, to undo it. */}
        {tab !== "installed" && (tab !== "updates" || kind !== "all" || purpose !== "all") && (forChips.length > 0 || kindChips.length > 2 || kind !== "all") && (
          // Left and Right (Home, End) move between the chips, so a keyboard person need not Tab through each one.
          <div class="kind-chips" role="group" aria-label={forChips.length ? "What the apps are for" : "Kind"} onKeyDown={(ev) => {
            const chips = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(".kind-chip")];
            const at = chips.indexOf(ev.target as HTMLButtonElement);
            if (at < 0) return;
            const rtl = getComputedStyle(ev.currentTarget as HTMLElement).direction === "rtl";
            const next = ev.key === "Home" ? 0 : ev.key === "End" ? chips.length - 1
              : ev.key === (rtl ? "ArrowLeft" : "ArrowRight") ? Math.min(chips.length - 1, at + 1)
              : ev.key === (rtl ? "ArrowRight" : "ArrowLeft") ? Math.max(0, at - 1) : -1;
            if (next < 0) return;
            ev.preventDefault();
            chips[next]?.focus();
          }}>
            {forChips.length > 0 && <button type="button" class="kind-chip" aria-pressed={purpose === "all" && kind === "all"} onClick={() => pickPurpose("all")}>All<span class="num"> {counts.all}</span></button>}
            {forChips.map((c) => <button key={c.value} type="button" class="kind-chip" aria-pressed={purpose === c.value} onClick={() => pickPurpose(c.value)}>{c.label}<span class="num"> {c.count}</span></button>)}
            {kindRow.map((c) => <button key={c.value} type="button" class="kind-chip" aria-pressed={kind === c.value} onClick={() => pickKind(c.value)}>{c.label}<span class="num"> {counts[c.value]}</span></button>)}
            {hasMoreKinds && kind === "all" && <button type="button" class="kind-chip lib-more-kinds" aria-expanded={moreKinds} onClick={() => setMoreKinds(!moreKinds)}>{moreKinds ? "Fewer kinds" : "More kinds"}</button>}
          </div>
        )}
        {/* A standing notice is part of the page, not news: a note, so it is not read out on every visit. Its button names the app. */}
        {/* One notice at a time (SIMPLE_FIRST): the first shows, the rest open in place. */}
        {(allNotices ? notices : notices.slice(0, 1)).map(({ a, n }) => (
          <Banner key={`${a.id}:${n.scope?.kind}:${n.scope?.id ?? ""}`} tone="warn" role="note"
            action={<Button size="sm" label={`Open ${a.manifest.name} settings`} onClick={() => openSettings(a.id)}>Open</Button>}>
            {n.message}
          </Banner>
        ))}
        {notices.length > 1 && <span><Button size="sm" kind="ghost" expanded={allNotices} onClick={() => setAllNotices(!allNotices)}>
          {allNotices ? "Show fewer notices" : `Show ${notices.length - 1} more ${notices.length === 2 ? "notice" : "notices"}`}</Button></span>}
        {streetOn && tab === "apps" && <fieldset class="street-view"><legend class="sr-only">Show the apps as</legend>
          <Button size="sm" kind={streetMode === "street" ? "" : "ghost"} pressed={streetMode === "street"} onClick={() => setStreetMode("street")}>Walk the street</Button>
          <Button size="sm" kind={streetMode === "list" ? "" : "ghost"} pressed={streetMode === "list"} onClick={() => setStreetMode("list")}>Plain list</Button>
        </fieldset>}
        {tab === "apps" && <WorkspaceRecommendations nameOf={(id) => entries.find((e) => e.packageId === id)?.name} />}
        {tab === "apps" && <OfflineNote />}
        {/* With nothing to list, the error below says it and has the same button: not twice. */}
        {tab === "apps" && !(hostDown && !entries.length) && <CatalogSources rows={sourceList} busy={catalog.loading} onRetry={() => void catalog.reload()} />}
        {tab === "apps" && updates.length > 0 && (
          // A quiet line, not a banner: the Updates tab carries the count and the review shows new permissions first.
          <div role="status" class="lib-ready">
            <span class="lib-ready-t"><Icon name="refresh" size={15} /><span><b>{updates.length} {updates.length === 1 ? "update" : "updates"} ready:</b> <span class="muted">{nameTwo(updates)}</span></span></span>
            <Button size="sm" onClick={() => setTab("updates")}>Review updates</Button>
            {!checkingContext && !catalog.error && <UpdateAllButton offers={updates.flatMap((e) => offerFromEntry(e) ?? [])} onDone={refresh}
              onGone={() => { if (focusIsLost()) document.querySelector<HTMLElement>('.lib-bar [role="tab"][aria-selected="true"]')?.focus(); }}
              mayStart={(o) => updates.some((e) => e.packageId === o.appId && mayStartUpdate(e))} />}
          </div>
        )}
        {tab === "updates" && browserUnverified && <div role="status" class="lib-strip">Couldn’t verify the built-in Browser update.</div>}
        {tab === "updates" && unchecked.length > 0 && (
          <div role="status" class="lib-strip">
            <span>Couldn’t check updates for {nameTwo(unchecked)}. Installed versions are unchanged.</span>
            <Button size="sm" disabled={catalog.loading} onClick={() => void catalog.reload()}>Check again</Button>
          </div>
        )}
        {/* Another tab (or the street/list view) replaces the panel below the bar: it settles into place. So do a kind
            chip, a scope and another order; the search box narrows it without moving it. */}
        {tab === "apps" && !filtersActive && recentEntries.length > 0 && (
          <section class="lib-recent" aria-labelledby="lib-recent-h">
            <h3 id="lib-recent-h" class="lib-recent-h muted">Recently viewed</h3>
            <ul class="lib-recent-row">
              {recentEntries.map((e) => (
                <li key={catalogKey(e)}><button type="button" class="lib-recent-chip" title={`Open details for ${e.name}`} aria-haspopup="dialog" onClick={() => setSelected(catalogKey(e))}>
                  <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} packId={e.packageId} name={e.name} category={e.category} size={18} /><span>{e.name}</span>
                </button></li>
              ))}
            </ul>
            <Button size="sm" kind="ghost" label="Clear recently viewed" onClick={() => { forgetViewed(); setRecentViewed([]); }}>Clear</Button>
          </section>
        )}
        {tab === "apps" && entries.length > 0 && scope === "all" && kind === "all" && purpose === "all" && (
          <CollectionShelf list={around.all} around={around} query={query} onOpen={goCollection} onAll={() => goCollection("all")} />
        )}
        {tab === "apps" && shown.length > 0 && (
          <div class="lib-meta">
            <span class="lib-count muted" role="status" data-testid="lib-count">{countLine(shown.length, appsTotal, filtersActive, kind === "theme")}{meant && ` · ${insteadWords(meant)}`}</span>
            <span style={{ flex: 1 }} />
            {/* One result has no order to choose. */}
            {shown.length > 1 && <span class="lib-sort"><span class="muted" aria-hidden="true">Sort</span><Select<CatalogSort> width={140} ariaLabel="Sort apps" value={sort} onChange={setSort} options={SORT_OPTIONS} /></span>}
            {/* The themes shelf and the street have a shape of their own. The button names what a press gives. */}
            {kind !== "theme" && !(streetOn && streetMode === "street") && <IconButton icon={view === "list" ? "grid" : "list"} label={view === "list" ? "Show as cards" : "Show as a list"}
              onClick={() => setView(view === "list" ? "cards" : "list")} />}
          </div>
        )}
        <div ref={panel} class="lib-panel">{body()}</div>
        {/* A long catalogue ends with a way back up to the search, so nobody scrolls all the way back by hand. */}
        {tab === "apps" && shown.length > 24 && (
          <div class="lib-backtop">
            <Button size="sm" kind="ghost" onClick={() => { const input = searchBox.current?.querySelector("input"); searchBox.current?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }); input?.focus({ preventScroll: true }); }}>Back to top</Button>
          </div>
        )}
      </Body>

      {dialogs}
    </Page>
  );
}

/**
 * The catalogue as a grid of cards (NU7): one Tab stop, the arrows move in two dimensions over the rows as laid out (the
 * grid reflows with the window), Home and End go to a row's ends (the grid's with Ctrl or ⌘), Enter or Space opens a card's
 * details. Tab from the focused card reaches its own Install or Update button, then leaves the grid.
 */
export function CatalogGrid({ entries, all, sources, tree, apps, engines, selected, onOpen, onGet, onUpdate, mayStartUpdate, query, label, isNew, lit, view = "cards" }: {
  label?: string;
  /** Cards, or one app to a line. The keys and what a row says and does are the same. */
  view?: CatalogView;
  /** The search typed in the Library: the part of each name it matches is marked. */
  query?: string;
  /** The app that was just added here: its card is marked for a moment. */
  lit?: string;
  /** Came to the catalogue in the last week (newApps.ts). */
  isNew?: (e: RichEntry) => boolean;
  /** Every entry, filters aside: an add-on's foot names its host app from them (LIB-14). */
  all?: RichEntry[];
  /** The host's engines list (EUX1): an engine pack's card takes its size and availability from it. */
  engines?: readonly EngineRowFacts[];
  entries: RichEntry[]; sources?: Map<string, string[]>; tree: ContextsTree | undefined; apps?: ShellApp[]; selected?: string;
  onOpen: (e: RichEntry) => void; onGet: (e: RichEntry) => void; onUpdate: (e: RichEntry) => void;
  mayStartUpdate?: (e: RichEntry) => boolean;
}) {
  const selectedIdx = selected ? entries.findIndex((e) => catalogKey(e) === selected) : -1;
  const chunk = useAutoChunk(entries.length, { initial: 48, step: 48, minShown: selectedIdx >= 0 ? selectedIdx + 1 : undefined });
  const visible = chunk.shown < entries.length ? entries.slice(0, chunk.shown) : entries;
  const grid = useRovingGrid(visible.length);
  return (
    <>
      <div {...grid.props} class={view === "list" ? "lib-grid is-list" : "lib-grid"} role="list" aria-label={label ?? "Apps"}>
        {visible.map((e, i) => (
          <CatalogCard key={catalogKey(e)} list={view === "list"} entry={e} engine={enginePackView(e, engines)} all={all ?? entries} sources={sources ? cardSources(e, sources) : [e.source]} tree={tree} installedApp={apps?.find((a) => a.id === e.packageId)} selected={catalogKey(e) === selected}
            query={query} fresh={isNew?.(e)} lit={lit === e.packageId} tabIndex={grid.tabIndex(i)} onOpen={() => onOpen(e)} onGet={() => onGet(e)} onUpdate={() => onUpdate(e)} mayStartUpdate={mayStartUpdate ? () => mayStartUpdate(e) : undefined} />
        ))}
      </div>
      {chunk.hasMore && <div ref={chunk.sentinelRef} aria-hidden="true" data-auto-chunk-sentinel="" style={{ height: 1, width: "100%", pointerEvents: "none" }} />}
    </>
  );
}

/** One card: its name is the button that opens the details, stretched over the card (styles.css `.lib-open`), so a press anywhere opens it; Install and Update sit above. */
function CatalogCard({ list, entry: e, engine, all, sources, tree, installedApp, onOpen, onGet, onUpdate, selected, tabIndex, mayStartUpdate, query, fresh, lit }: {
  /** One line of the list: a smaller icon. */
  list?: boolean;
  query?: string;
  fresh?: boolean;
  lit?: boolean;
  entry: WithSaved<RichEntry>; engine?: EnginePackView; all: RichEntry[]; sources: string[]; tree: ContextsTree | undefined; installedApp?: ShellApp; onOpen: () => void; onGet: () => void; onUpdate: () => void; selected: boolean; tabIndex: 0 | -1;
  mayStartUpdate?: () => boolean;
}) {
  const status = entryStatus(e, tree);
  const offer = offerFromEntry(e);
  const showUpdate = e.packageId !== BROWSER_ID || !!offer;
  const dev = installedApp?.source === "dev";
  const id = useFieldId("lib");
  // An app that is here and has a screen opens from its own card; only one without a screen, or switched off, just says Installed.
  const openButton = installedApp?.enabled && installedApp.manifest.views?.length
    ? <Button size="sm" label={`Open ${e.name}`} tabIndex={tabIndex} onClick={() => openApp(installedApp)}>Open</Button> : null;
  // LIB-23 (labs.libblocked): Blocked or Yanked with who and when, and a plain line in place of Install.
  const block = labLibBlocked.value && !dev ? blockLine(e, installedApp) : undefined;
  // An engine pack's card already says what it is and whether it runs here; its asks are on the details sheet.
  const can = engine ? undefined : canSummary(e);
  const why = whyFound(e, query);
  const tags = appTags(e, hostStatus.value?.capabilityAvailability);
  // One update control per card: when the "Update" button (review flow) shows, the one-click icon steps aside.
  // It is still on the launcher tile, the sidebar and the Updates tab rows; UpdateStatus below still shows progress and retry.
  const updateButton = block ? !!block.update : !dev && !!e.updateAvailable;
  // "More" on the card, and a right press anywhere on it: its details, and the person's collections.
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  return (
    <div role="listitem" data-grid-cell data-rest-scope="" class={`card lib-card${selected ? " sel" : ""}`} data-lit={lit ? "" : undefined} {...(engine ? {} : menuAt((x, y) => setMenu({ x, y })))}>
      <div class="lib-top">
        <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} packId={e.packageId} name={e.name} category={e.category} size={list ? 28 : 40} />
        <div class="lib-name">
          <button type="button" class="lib-open" data-grid-focus tabIndex={tabIndex} title={e.name} aria-haspopup="dialog" aria-describedby={`${id}-by ${id}-sum${block ? ` ${id}-blk` : ""}`} onClick={onOpen}><span class="lib-open-t"><Hit text={engine?.label ?? e.name} query={query} /></span></button>
          <div id={`${id}-by`} class="lib-by muted">{fresh && <><span class="lib-new">New</span> · </>}{entryByline(e, tree)}</div>
        </div>
        {showUpdate && !updateButton && <UpdateButton appId={e.packageId} offer={offer} tabIndex={tabIndex} mayStart={mayStartUpdate} quiet="failure" />}
        {block ? <>
          <Pill kind={block.kind === "yanked" ? "warn" : "danger"}>{block.pill}</Pill>
          {block.update && <Button size="sm" kind="primary" label={`Update ${e.name}`} tabIndex={tabIndex} onClick={onUpdate}>Update</Button>}
        </> : <>
          {!dev && status?.kind === "danger" && <Pill kind="danger">{status.text}</Pill>}
          {dev ? <><Pill kind="progress">Dev</Pill>{openButton}</>
            : status?.kind === "danger" && !e.updateAvailable ? null
            : e.updateAvailable ? <Button size="sm" kind="primary" label={`Update ${e.name}`} tabIndex={tabIndex} onClick={onUpdate}>Update</Button>
            : status?.kind === "ok" && openButton ? openButton
            : status ? <Pill kind={status.kind} dot={status.kind === "ok"}>{status.text}</Pill>
            : engine ? <Button size="sm" label={`Set up ${engine.label} in Settings › Advanced › Browser engine`} tabIndex={tabIndex} onClick={onGet}>Set up</Button>
            : e.savedAt ? <Pill kind="warn">Offline</Pill>
            : <Button size="sm" label={`Install ${e.name}`} tabIndex={tabIndex} onClick={onGet}>Install</Button>}
        </>}
      </div>
      <div id={`${id}-sum`} class="lib-sum muted">{why && <span class="lib-why"><Hit text={why} query={query} />. </span>}<Hit text={e.summary || e.description || ""} query={query} /></div>
      {engine && <EngineFacts engine={engine} />}
      {e.installed && !dev && showUpdate && <UpdateStatus appId={e.packageId} name={e.name} offer={offer} mayStart={mayStartUpdate} />}
      {block && <BlockWords id={`${id}-blk`} block={block} />}
      <span style={{ flex: 1 }} />
      <div class="lib-tags">
        {/* Tags say only what is not the usual: a plain app built into Mini needs neither. The detail sheet and settings still say both. */}
        {tags.map((t) => <span key={t.id} data-tag={t.id} title={t.title}><Pill kind={t.kind}>{t.label}</Pill></span>)}
        {/* A service is the kind that works in the background, so that tag already says it in plain words. */}
        {kindOf(e) !== "app" && !(kindOf(e) === "service" && tags.some((t) => t.id === "background")) && <Pill>{kindLabel(e)}</Pill>}
        {/* A shared app says who shares it; the address of the Portal it comes through is on its details. */}
        {!(sources.length === 1 && (sources[0] === "local" || isShared(e))) && sources.map((s) => <span key={s} class="lib-src" data-source={s} title={s === e.source ? (e.savedAt ? `Saved from ${sourceLabel(s, tree)}` : `From ${sourceLabel(s, tree)}`) : `Also offered by ${sourceLabel(s, tree)}`}><Pill>{sourceLabel(s, tree)}</Pill></span>)}
        {e.slots && e.slots.length > 0 && <Chips items={e.slots} />}
      </div>
      <AddsToFoot entry={e} all={all} />
      {/* What it can reach is the card's foot, so the line sits level across a row however long the summaries are. */}
      {can && <div class="lib-can muted" data-testid="lib-can"><Icon name="shield" size={13} /><span title={can}>{can}</span></div>}
      {!engine && <CardCollections id={e.packageId} name={e.name} onDetails={onOpen} at={menu} setAt={setMenu} />}
    </div>
  );
}

/** The catalogue while its first answer is on the way: the cards' own shape, so nothing jumps when they arrive. */
function CardsLoading() {
  return (
    <Waiting role="status">
      <span class="sr-only">Loading…</span>
      <div class="lib-grid lib-grid-wait" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} class="card lib-card">
            <div class="lib-top"><Skeleton width={40} height={40} radius={9} /><div class="lib-name"><Skeleton width={i % 2 ? "62%" : "78%"} height={12} /></div></div>
            <Skeleton width="100%" height={10} /><Skeleton width={i % 3 ? "70%" : "52%"} height={10} />
          </div>
        ))}
      </div>
    </Waiting>
  );
}

/** A text with the parts the search meets marked, so a person sees why a card is in the results. */
function Hit({ text, query }: { text: string; query?: string }) {
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const [from, to] of hitsIn(text, query)) { out.push(text.slice(at, from), <mark key={from} class="lib-hit">{text.slice(from, to)}</mark>); at = to; }
  return <>{out}{text.slice(at)}</>;
}
