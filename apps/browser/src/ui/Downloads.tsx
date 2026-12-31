import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge, Button, EmptyPanel, Icon, IconButton, useAutoChunk, useListMotion } from "@mini/kit";
import { canOpenInReader, canOpenLink, canRetry, inProgress, nameWarning, sourceAddress, sourceLine, statusLine, type Download } from "../core/downloads";
import { cancelDownload, cancellingDownloads, openDownloadInReader, openingDownloads, clearDownloads, downloads, downloadsUnseen, loadDownloads, quietToast, removeDownload, restoreDownloads, retryDownload, retryingDownloads, retryPendingInView, reviewedDownload } from "../live";
import { control, pages } from "../pages";
import { pageLeftBy } from "../lookAgainPageSignIn";
import { blockFor } from "../orgPolicy";
import { activeTab, tabs } from "../state";
import { copyAndToast, openTab } from "../tabActions";
import { Popup } from "./common";
import { downloadsLandOn, openShelf } from "../landing";
import { keepable } from "../keepDownload";
import { KeepDownload } from "./KeepDownload";
import { downloadOriginOf } from "../askWhere";
import { downloadOriginLine } from "../core/askDownload";
import { ProjectOnlyRow, useProjectOnly } from "./ProjectOnly";
import { fileSize, groupByDay, isFreshDownload } from "../core/downloadDays";
import { DOWNLOAD_FILTERS, downloadFilterCounts, downloadKind, emptyFilterTitle, filterDownloads, type DownloadFilter } from "../core/downloadKinds";

/** What a row shows beside a file's name, so a list of files can be told apart at a glance. */
const KIND_ICON = { documents: "doc", images: "image", media: "play", archives: "box", other: "file" } as const;

/** The search and kind chips show once the list is long enough to need them. */
const FILTERS_FROM = 4;

/** The addresses a download is of: the file's, and the page it started from while that is known. One from a private tab is in no project. */
const pagesOf = (d: Download): readonly (string | undefined)[] => (d.private ? [] : [d.url, d.pageUrl]);
const hasLocation = (d: Download) => !!d.path && d.state === "completed";

/** The letters of a long name that always show: its ending, which says what kind of file it is and which of several. */
const NAME_END = 14;
/** A file's name on one line. A long one gives way in its middle: "a very long file na…2026 final 2.docx". */
function FileName({ name }: { name: string }) {
  const letters = [...name];
  if (letters.length <= 2 * NAME_END) return <div class="dl-name" dir="auto" title={name}>{name}</div>;
  // Two parts for the eye; one unbroken name for a screen reader, a search in the page and a copy.
  return <div class="dl-name dl-name-long" dir="auto" title={name}><span>{letters.slice(0, -NAME_END).join("")}</span><span>{letters.slice(-NAME_END).join("")}</span></div>;
}

/** What left the list, in words. The files themselves stay where they were saved. */
export const takenText = (rows: readonly Download[]): string =>
  rows.length === 1 && rows[0] ? `Removed “${rows[0].name}” from the list.` : `Cleared ${rows.length} downloads from the list.`;

export function DownloadsPopover({ x, y, onClose }: { x: number; y: number; onClose(): void }) {
  const list = downloads.value;
  // Labs, Projects: only what was downloaded in the project the person is in. The search and the kinds then work inside it.
  const project = useProjectOnly(list, pagesOf);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<DownloadFilter>("all");
  const searchBox = useRef<HTMLInputElement>(null);
  const filtering = list.length >= FILTERS_FROM;
  const counts = downloadFilterCounts(project.list, filtering ? query : "");
  const shown = filtering ? filterDownloads(project.list, kind, query) : project.list;
  const chips = DOWNLOAD_FILTERS.filter(f => f.id === "all" || f.id === kind || counts[f.id] > 0);
  // Rows close up when one is removed; another kind is another list. Every match is named, not only those drawn so far.
  const rowsBox = useRef<HTMLDivElement>(null);
  // Even a single named kind can narrow All when some matching files have no kind chip.
  const showKinds = kind !== "all" || chips.some(f => f.id !== "all" && counts[f.id] < counts.all);
  const chunk = useAutoChunk(shown.length, { initial: 40, step: 40 });
  const visible = chunk.shown < shown.length ? shown.slice(0, chunk.shown) : shown;
  useEffect(() => {
    if (!filtering) return;
    // "/" jumps to the search, as on most lists, unless the person is already typing somewhere.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.matches("input, textarea, select"))) return;
      e.preventDefault();
      searchBox.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [filtering]);
  // The row whose "More" is open. It opens in the row itself: the list is a menu, and a second menu over it would close it.
  const [more, setMore] = useState<string>();
  const closeMore = (id: string) => { setMore(undefined); rowsBox.current?.querySelector<HTMLElement>(`[data-more-for="${CSS.escape(id)}"] button`)?.focus({ preventScroll: true }); };
  // Clear takes the whole list, or, while only the project's downloads show, just the ones that show.
  const finished = (project.on ? shown : list).filter(d => d.state !== "started" && !d.runningAt);
  const cancelling = cancellingDownloads.value;
  const opening = openingDownloads.value;
  const retrying = retryingDownloads.value;
  const retryingViews = new Set(retrying.values());
  const live = useRef(true);
  const reading = useRef(false);
  const cancelFocus = useRef<{ id: string; row: Element; trigger: HTMLButtonElement }>();
  useLayoutEffect(() => {
    const restore = cancelFocus.current;
    if (!live.current || !restore || list.find(d => d.id === restore.id)?.state !== "cancelled") return;
    cancelFocus.current = undefined;
    const active = document.activeElement;
    if (restore.row.isConnected && document.hasFocus() && (active === restore.trigger || active === document.body)) {
      restore.row.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')?.focus();
    }
  }, [list]);
  const finishFocus = useRef<{ download: Download; row: HTMLElement; trigger: HTMLButtonElement }>();
  useLayoutEffect(() => {
    const restore = finishFocus.current;
    if (!live.current || !restore) return;
    const reviewed = restore.download;
    const current = list.find(d => d.id === reviewed.id && d.downloadId === reviewed.downloadId &&
      d.wvId === reviewed.wvId && d.startedAt === reviewed.startedAt);
    if (current?.state === "started") return;
    finishFocus.current = undefined;
    if ((current?.state === "completed" || current?.state === "failed") &&
        !restore.trigger.isConnected && restore.row.isConnected && document.hasFocus() &&
        (document.activeElement === restore.trigger || document.activeElement === document.body)) {
      // The natural result removed Cancel, not the row. Avoid moving to another action (including Remove).
      restore.row.focus({ preventScroll: true });
    }
  }, [list]);
  const heading = useRef<HTMLHeadingElement>(null);
  const dismissFocus = useRef<{ trigger: HTMLButtonElement; neighbours: HTMLElement[]; awaitsCancel?: boolean }>();
  useLayoutEffect(() => {
    const restore = dismissFocus.current;
    if (!restore || (restore.awaitsCancel && restore.trigger.isConnected)) return;
    dismissFocus.current = undefined;
    if (restore.trigger.isConnected || !live.current
      || (document.activeElement !== restore.trigger && document.activeElement !== document.body)) return;
    // Return to a surviving row or the heading, never another control that removes items.
    (restore.neighbours.find(row => row.isConnected) ?? heading.current)?.focus();
  }, [list]);
  const [history, setHistory] = useState<"loading" | "ready" | "unavailable">("loading");
  useListMotion(rowsBox, [...shown.map((d) => d.id), "foot"], { ready: history !== "loading", view: `${kind}\u0001${filtering ? query : ""}\u0001${project.on}` });
  const historyError = useRef<HTMLDivElement>(null);
  const retryFocus = useRef<{ from: HTMLElement; atHeading?: boolean }>();
  const retryButton = () => historyError.current?.querySelector("button");
  useLayoutEffect(() => {
    const handoff = retryFocus.current;
    if (!handoff || !live.current) return;
    const active = document.activeElement;
    if (handoff.atHeading ? active !== heading.current : active !== handoff.from && active !== document.body) {
      retryFocus.current = undefined;
      return;
    }
    if (history === "loading") {
      // Retry's button disappears, but the closeable popup and its heading are still here.
      heading.current?.focus({ preventScroll: true });
      handoff.atHeading = true;
      return;
    }
    retryFocus.current = undefined;
    (history === "unavailable" ? retryButton() : heading.current)?.focus({ preventScroll: true });
  }, [history]);
  const readHistory = async (from?: HTMLElement | null) => {
    if (!live.current || reading.current) return;
    reading.current = true;
    retryFocus.current = from && document.activeElement === from ? { from } : undefined;
    setHistory("loading");
    const ok = await loadDownloads();
    reading.current = false;
    if (live.current) setHistory(ok ? "ready" : "unavailable");
  };
  useEffect(() => { downloadsUnseen.value = 0; void readHistory(); }, []);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const close = () => {
    if (!live.current) return;
    live.current = false;
    onClose();
  };
  const actOnList = (action: () => void) => { if (live.current) action(); };
  const cancelFrom = (id: string, event: MouseEvent) => {
    if (!live.current || cancellingDownloads.peek().includes(id)) return;
    const trigger = event.currentTarget;
    const row = trigger instanceof HTMLButtonElement && trigger === document.activeElement ? trigger.closest(".dl-row") : null;
    const restore = row && trigger instanceof HTMLButtonElement ? { id, row, trigger } : undefined;
    if (restore) cancelFocus.current = restore;
    void cancelDownload(id).then(() => {
      if (restore && cancelFocus.current === restore && downloads.peek().find(d => d.id === id)?.state !== "cancelled") {
        cancelFocus.current = undefined;
      }
    });
  };
  // What Remove or Clear last took off the list, so Undo can put it back while the popup is open.
  type Taken = { rows: Download[]; order: Download[] };
  const [taken, setTaken] = useState<Taken>();
  const noteTaken = (order: Download[]) => {
    const left = new Set(downloads.peek());
    const rows = order.filter(d => !left.has(d));
    if (rows.length) setTaken({ rows, order });
  };
  const undoTaken = (from: Taken, event: MouseEvent) => {
    if (!live.current) return;
    // Undo goes away once it has worked: the heading keeps the keyboard's place in the popup.
    if (event.currentTarget === document.activeElement) heading.current?.focus({ preventScroll: true });
    restoreDownloads(from.rows, from.order);
    setTaken(undefined);
  };
  const removeFrom = (d: Download, event: MouseEvent) => {
    if (!live.current) return;
    const current = downloads.peek().find(row => row.id === d.id);
    if (current?.state !== d.state || current.path !== d.path || current.downloadId !== d.downloadId ||
        cancellingDownloads.peek().includes(d.id)) return;
    const trigger = event.currentTarget;
    if (trigger instanceof HTMLButtonElement && trigger === document.activeElement) {
      const row = trigger.closest(".dl-row");
      const neighbours = [row?.nextElementSibling, row?.previousElementSibling]
        .filter((el): el is HTMLElement => el instanceof HTMLElement && el.matches(".dl-row"));
      dismissFocus.current = { trigger, neighbours, awaitsCancel: current.state === "started" };
    }
    if (current.state !== "started") {
      const order = downloads.peek();
      removeDownload(d.id);
      noteTaken(order);
      return;
    }
    const restore = dismissFocus.current;
    void cancelDownload(d.id, true).then(() => {
      if (restore?.trigger === trigger && dismissFocus.current === restore && downloads.peek().some(row => row.id === d.id)) {
        // A refusal or normal completion kept this row; it will not disappear for this request.
        dismissFocus.current = undefined;
      }
    });
  };
  const retryFrom = (d: Download, event: MouseEvent) => {
    if (!live.current) return;
    const tabId = d.tabId;
    const tab = tabs.peek().tabs.find(t => t.id === tabId);
    const page = tabId ? pages.peek()[tabId] : undefined;
    if (page?.wvId && retryPendingInView(page.wvId)) return;
    const trigger = event.currentTarget;
    let restore: typeof dismissFocus.current;
    if (trigger instanceof HTMLButtonElement && trigger === document.activeElement) {
      const row = trigger.closest(".dl-row");
      const neighbours = [row?.nextElementSibling, row?.previousElementSibling]
        .filter((el): el is HTMLElement => el instanceof HTMLElement && el.matches(".dl-row"));
      // `awaitsCancel` is reused: the layout effect then waits while this row is still here, as the new download's row arrives beside it.
      restore = dismissFocus.current = { trigger, neighbours, awaitsCancel: true };
    }
    // The Browser sends the page on, not the page itself: said right before the engine is told, as pages.ts does for its own moves.
    void retryDownload(d, tab, page, tabId ? () => pageLeftBy(tabId, "browser") : undefined).then(result => {
      if (result !== "started" && restore && dismissFocus.current === restore) dismissFocus.current = undefined;
      // A refused retry can leave a stale loading flag. Never stop a different visit in the reused webview.
      if (result !== "refused" || !tabId || !tab || !page?.wvId) return;
      const currentTab = tabs.peek().tabs.find(t => t.id === tabId);
      const currentPage = pages.peek()[tabId];
      if (currentTab?.url === tab.url && currentTab.openedAt === tab.openedAt && currentTab.profile === tab.profile &&
          currentTab.private === tab.private && currentTab.agent === tab.agent && currentPage?.wvId === page.wvId &&
          currentPage.loading && currentPage.loadStart === page.loadStart && currentPage.loadCompletion === page.loadCompletion) {
        void control(tabId, "stop").catch(() => {});
      }
    });
  };
  const clearFrom = (event: MouseEvent) => {
    if (!live.current) return;
    const trigger = event.currentTarget;
    const focused = trigger instanceof HTMLButtonElement && trigger === document.activeElement;
    const before = downloads.peek();
    clearDownloads(finished);
    const after = downloads.peek();
    noteTaken(before);
    if (focused && after !== before && (project.on || after.every(d => d.state === "started"))) {
      dismissFocus.current = { trigger, neighbours: [] };
    }
  };
  const copyLocation = (d: Download) => {
    const path = live.current && reviewedDownload(d)?.path;
    if (path) void copyAndToast(path, "Location copied", "Couldn't copy the location", () => live.current && reviewedDownload(d)?.path === path);
  };
  const openLink = (d: Download) => {
    if (!live.current) return;
    // The tab goes away by itself when a file comes instead of a page, back to the one in front now.
    const front = activeTab.peek();
    close();
    void openTab(d.url, front && !front.private && !front.agent ? { after: front.id, parentId: front.id } : {}).catch(() => quietToast("Couldn’t open that link."));
  };
  const copySource = (d: Download) => {
    const address = live.current && sourceAddress(d);
    if (address) void copyAndToast(address, "Address copied", "Couldn't copy the address", () => live.current);
  };
  const now = Date.now();
  // Day headings ("Today", "Yesterday", a date) only once the list spans more than one day.
  const days = groupByDay(visible, now);
  const dayOf = new Map(days.length > 1 ? days.map(g => [g.rows[0]?.id, g.day] as const) : []);
  return (
    // Its rows say where the keyboard goes when one leaves: on the next row, never on that row's own Remove.
    <Popup label="Downloads" x={x} y={y} width={360} onClose={close} ownPlace>
      <div class="dl-head">
        <h2 ref={heading} tabIndex={-1}
          onBlur={() => { if (retryFocus.current?.atHeading) retryFocus.current = undefined; }}>Downloads</h2>
        {downloadsLandOn.value && <Button size="sm" kind="ghost" icon="box" onClick={() => actOnList(() => { close(); void openShelf(); })}>Shelf</Button>}
        {finished.length > 0 && <Button size="sm" kind="ghost" label={project.on ? `Clear these: ${finished.length.toLocaleString()} from ${project.name}` : undefined} onClick={clearFrom}>{project.on ? "Clear these" : "Clear"}</Button>}
      </div>
      {taken && <p class="dl-undo" role="status">
        <span class="dl-undo-t">{takenText(taken.rows)}</span>
        <Button size="sm" kind="ghost" onClick={(e) => undoTaken(taken, e)}>Undo</Button>
      </p>}
      {history === "loading" && <EmptyPanel size={list.length ? "inline" : "compact"} kind="loading"
        title={list.length ? "Loading saved downloads…" : "Loading downloads…"} />}
      {history === "unavailable" && <div ref={historyError}>
        <EmptyPanel size="compact" kind="error" title="Saved downloads couldn’t be loaded"
          action={{ label: "Retry downloads", icon: "refresh", onClick: () => void readHistory(retryButton()) }} />
      </div>}
      <ProjectOnlyRow project={project} noun={["download", "downloads"]} />
      {filtering && <div class="dl-filter">
        <span class="dl-find">
        <input ref={searchBox} type="search" class="dl-search" placeholder="Search downloads" aria-label="Search downloads by file name or site"
          value={query} onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); } }} />
        {!query && <span class="lff-key dl-key" aria-hidden="true">/</span>}
        </span>
        {showKinds && <fieldset class="dl-chips" aria-label="Show downloads of one kind">
          {chips.map(f => <button type="button" key={f.id} class="dl-chip" aria-pressed={kind === f.id} onClick={() => setKind(f.id)}>
            {f.label}<span class="dl-chip-n">{counts[f.id]}</span>
          </button>)}
        </fieldset>}
      </div>}
      {project.on && shown.length === 0 && <EmptyPanel size="compact" icon="download" title={project.list.length ? emptyFilterTitle(kind, query) : project.emptyTitle}
        body={project.emptySub(project.list.length > 0)} action={{ label: "Show everything", onClick: project.showAll }} />}
      {!project.on && filtering && shown.length === 0 && <EmptyPanel size="compact" icon="search" title={emptyFilterTitle(kind, query)}
        action={{ label: "Show all downloads", onClick: () => { setQuery(""); setKind("all"); } }} />}
      {history === "ready" && list.length === 0 && <EmptyPanel size="compact" icon="download" title="No downloads yet" body="Files you download show up here." />}
      <div ref={rowsBox}>
      {visible.map((d) => {
        const percent = d.totalBytes && d.totalBytes > 0 && d.receivedBytes !== undefined && Number.isFinite(d.receivedBytes)
          ? Math.max(0, Math.min(100, Math.floor(100 * d.receivedBytes / d.totalBytes))) : undefined;
        // Where it came from: the Lab's (Ask from where it asked, core/askDownload.ts) richer line when it has one, else plain "From <host>" from the row's own addresses.
        const origin = d.private ? undefined : downloadOriginOf(d.id);
        const from = origin ? downloadOriginLine(origin) : sourceLine(d);
        const warning = nameWarning(d);
        const retryable = canRetry(d, tabs.value.tabs.find(t => t.id === d.tabId), d.tabId ? pages.value[d.tabId] : undefined) && !blockFor(d.url);
        const linkOnly = !retryable && canOpenLink(d) && !blockFor(d.url);
        const day = dayOf.get(d.id);
        const size = d.state === "completed" && !d.blocked ? fileSize(d.totalBytes) : undefined;
        return (
        <Fragment key={d.id}>
        {day && <h3 class="dl-day" data-flip-key={`day:${d.id}`}>{day}</h3>}
        <fieldset class="dl-row" data-flip-key={d.id} tabIndex={-1} aria-label={d.name}
          onFocusCapture={(e) => {
            const trigger = e.target;
            if (d.state === "started" && trigger instanceof HTMLButtonElement && trigger.classList.contains("dl-cancel")) {
              finishFocus.current = { download: d, row: e.currentTarget, trigger };
            }
          }}
          onBlurCapture={(e) => {
            if (!(e.relatedTarget instanceof Element) || e.relatedTarget === document.body) return;
            if (finishFocus.current?.trigger === e.target) finishFocus.current = undefined;
            if (dismissFocus.current?.trigger === e.target) dismissFocus.current = undefined;
          }}>
          <span class="dl-file" aria-hidden="true"><Icon name={d.state === "failed" && !d.runningAt ? "warn" : KIND_ICON[downloadKind(d.name)]} size={16} /></span>
          <div class="dl-main">
            <FileName name={d.name} />
            <div class="dl-sub" style={{ color: d.state === "failed" && !d.runningAt ? "var(--danger-ink)" : undefined }}>{size ?? statusLine(d, now)}{d.private ? " · Private" : ""}</div>
            {from && <div class="dl-sub dl-from" data-download-from="" title={from}>{from}</div>}
            {warning && <div class="dl-sub dl-warn" data-download-warning="">{warning}</div>}
            {keepable(d) ? <KeepDownload d={d} sub="dl-sub dl-from" ok={() => live.current && !!reviewedDownload(d)} /> : canOpenInReader(d) && <Button size="sm" kind="ghost" class="dl-do" disabled={opening.includes(d.id)} onClick={() => actOnList(() => void openDownloadInReader(d))}>{opening.includes(d.id) ? "Opening…" : "Open in Reader"}</Button>}
            {retryable && <Button size="sm" kind="ghost" class="dl-do" disabled={retrying.has(d.id) || (!!d.wvId && retryingViews.has(d.wvId))} onClick={(e) => retryFrom(d, e)}>{retrying.has(d.id) ? "Trying again…" : "Try again"}</Button>}
            {linkOnly && <Button size="sm" kind="ghost" class="dl-do" title="Opens the file’s address in a new tab" onClick={() => openLink(d)}>Open the link again</Button>}
            {more === d.id && <div class="dl-more">
              {hasLocation(d) && <Button size="sm" kind="ghost" icon="copy" onClick={() => { closeMore(d.id); copyLocation(d); }}>Copy file location</Button>}
              {sourceAddress(d) && <Button size="sm" kind="ghost" icon="link" onClick={() => { closeMore(d.id); copySource(d); }}>Copy address it came from</Button>}
            </div>}
            {d.state === "started" && <div class="dl-bar" role="progressbar" aria-label={d.name} aria-valuenow={percent}>
              <span style={percent === undefined ? undefined : { width: `${percent}%` }} />
            </div>}
          </div>
          {isFreshDownload(d, now) && <Badge kind="progress">New</Badge>}
          {d.state === "started" && <Button size="sm" kind="ghost" class="dl-cancel" disabled={cancelling.includes(d.id)} onClick={(e) => cancelFrom(d.id, e)}>{cancelling.includes(d.id) ? "Cancelling…" : "Cancel"}</Button>}
          {/* More and Remove rest hidden and show on hover or keyboard focus (styles.css .row-acts). */}
          <span class="row-acts">
          {(hasLocation(d) || sourceAddress(d)) && <span data-more-for={d.id}><IconButton icon="more" label={`More for ${d.name}`} size={14} expanded={more === d.id} onClick={() => setMore(more === d.id ? undefined : d.id)} /></span>}
          {!d.runningAt && <IconButton icon="x" disabled={cancelling.includes(d.id)} label={`${d.state === "started" ? "Cancel and remove" : "Remove"} ${d.name} from the list`} size={13} onClick={(e) => removeFrom(d, e)} />}
          </span>
        </fieldset>
        </Fragment>
        );
      })}
      {chunk.hasMore && <div ref={chunk.sentinelRef} aria-hidden="true" data-auto-chunk-sentinel="" style={{ height: 1, width: "100%", pointerEvents: "none" }} />}
      <div class="dl-foot muted" data-flip-key="foot">{inProgress(list) ? `${inProgress(list)} in progress` : "Files are saved to your Downloads folder."}</div>
      </div>
    </Popup>
  );
}
