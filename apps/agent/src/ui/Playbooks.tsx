// Project playbooks in the Agent view (Prompt 42). Three screens over `controllerPlaybooks.ts`, which the controller
// loads on first use (`usePlaybookUi`):
//  - `PlaybooksPage`: the project's playbooks; pick one and a revision, fill its inputs, check it against your own
//    access and start it in a new chat (the run is held at the playbook's review points by the loop itself).
//  - `CapturePlaybook`: from a finished run, choose its inputs and review points, preview the method and publish it.
//  - `PlaybookRunPanel`: on a run, the playbook revision it used, how it went, and what changed if a newer one is out;
//    on a finished run that is not a playbook run, "Save as playbook" for people who may publish.
import { Banner, Button, Checkbox, Empty, ErrorNote, Field, Pill, Section, Select, Spinner, TextArea, agoInline, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import "./playbooks.css";
import { useKeepFocusNear } from "./keyFocus";
import { useActedSettle, useRoom } from "./motion";
import { useSlashFind } from "./slashFind";
import { saveBlob } from "./keepFile";
import type { Mini } from "@mini/sdk";
import { attachSharedAction, type PlaybookDraft, type PlaybookIndex, type PlaybookInputValue, type PlaybookParamType, type PlaybookProblem, type PlaybookReview, type PlaybookRevision, type PlaybookStep, type PreparedPlaybookRun } from "../core/playbooks";
import type { PlaybookRef, Run, SideEffect } from "../core/types";
import { PlaybookActions, type PlaybookPortalTarget, type PlaybookShareReview, type PortalPlaybookEntry,
  type PortalPlaybookSuccessor, type PortalSuccessorReview, type SharedPlaybookSelection, type ReviewedSharedAction, type SharedActionOption, type SharedActionOptionPage, type SharedActionCursor } from "./controllerPlaybooks";

import { SharedActionRehearsal } from "./SharedActionRehearsal";
import type { FixtureCheckItem } from "./playbookFixtureRehearsal";
import { playbookScopeKey, watchPlaybookScope } from "./playbookScope";

/** What these screens need from the controller (kept narrow so they can be tested on their own). */
export interface PlaybookUi {
  readonly playbooks: PlaybookActions;
  startPlaybook(prepared: PreparedPlaybookRun, shared?: SharedPlaybookSelection): Promise<string>;
}

/** A host that loads the playbook actions on first use (the controller): nothing is fetched until a screen needs them. */
export interface LazyPlaybookUi {
  loadPlaybooks(): Promise<PlaybookActions>;
  startPlaybook(prepared: PreparedPlaybookRun, shared?: SharedPlaybookSelection): Promise<string>;
}

/** What a screen is given: the actions already there, or a way to load them. */
export type PlaybookHost = PlaybookUi | LazyPlaybookUi;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One ready view per lazy host, so a screen opened after the first load draws at once and effects keyed on the view hold still. */
const readyViews = new WeakMap<LazyPlaybookUi, PlaybookUi>();

/**
 * The host as these screens use it: at once when its actions are there, else once `loadPlaybooks` answers, which is
 * asked only while `wanted`. A failed load is reported and can be asked again; a screen closed mid-load hears nothing.
 */
function usePlaybookUi(host: PlaybookHost, wanted: boolean): { ui: PlaybookUi | undefined; loadError: string | undefined; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [, setLoaded] = useState(0);
  const [loadError, setLoadError] = useState<string | undefined>();
  const ui = "playbooks" in host ? host : readyViews.get(host);
  useEffect(() => {
    if (!wanted || ui || "playbooks" in host) return;
    // Another screen finished the load after this one drew: draw again with its view.
    if (readyViews.has(host)) { setLoaded((n) => n + 1); return; }
    let live = true;
    setLoadError(undefined);
    host.loadPlaybooks().then((playbooks) => {
      if (!readyViews.has(host)) readyViews.set(host, { playbooks, startPlaybook: (prepared, shared) => host.startPlaybook(prepared, shared) });
      if (live) setLoaded((n) => n + 1);
    }, (e) => { if (live) setLoadError(msg(e)); });
    return () => { live = false; };
  }, [host, wanted, ui, attempt]);
  return { ui, loadError, retry: () => setAttempt((n) => n + 1) };
}

/** The playbook actions could not be loaded: say so, and offer to ask again. */
function LoadFailed({ error, retry }: { error: string; retry: () => void }) {
  return (
    <>
      <ErrorNote error={`Playbooks could not be loaded: ${error}`} />
      <div><Button size="sm" onClick={retry}>Try again</Button></div>
    </>
  );
}

/** A problem found when checking a playbook against the runner, in plain words. */
export function problemWords(p: PlaybookProblem): string {
  switch (p.kind) {
    case "missing_input": return `"${p.label}" is needed.`;
    case "bad_input": return `"${p.label}": ${p.reason}`;
    case "missing_tool": return `${p.action}: this tool is not in your apps. Install it, or ask the author to publish a revision without it.`;
    case "old_contract": return `${p.action}: ${p.reason}`;
    case "blocked_tool": return `${p.action}: ${p.reason}`;
    case "no_access": return p.reason;
  }
}

const HOLD_WORDS: Record<SideEffect, string> = { none: "Reads", local: "Local changes", external: "Sends or publishes", destructive: "Deletes or overwrites" };

// ------------------------------------------------------------------------------------------------- library + run

/** The playbooks the list shows: titles holding every word of the query (any case), newest first or by name. */
export function shownPlaybooks<T extends { title: string; updatedAt: number }>(list: readonly T[], query: string, order: "newest" | "name"): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = list.filter((p) => words.every((w) => p.title.toLowerCase().includes(w)));
  return kept.sort((a, b) => (order === "name" ? a.title.localeCompare(b.title) : b.updatedAt - a.updatedAt));
}

export function PlaybooksPage({ c, onOpenChat }: { c: PlaybookHost; onOpenChat?: () => void }) {
  const { ui, loadError, retry } = usePlaybookUi(c, true);
  const [scopeEpoch, refreshScope] = useState(0);
  useEffect(() => {
    if (!ui) return;
    let previous = ui.playbooks.libraryScopeKey();
    return ui.playbooks.onPortalScopeChange(() => {
      const next = ui.playbooks.libraryScopeKey();
      if (next !== previous) { previous = next; refreshScope(n => n + 1); }
    });
  }, [ui]);
  if (ui) return <PlaybooksPageBody key={JSON.stringify([scopeEpoch, ui.playbooks.libraryScopeKey()])}
    c={ui} {...(onOpenChat ? { onOpenChat } : {})} />;
  return (
    <div class="pb-page">
      {loadError ? <LoadFailed error={loadError} retry={retry} /> : <Spinner />}
    </div>
  );
}

function PlaybooksPageBody({ c, onOpenChat }: { c: PlaybookUi; onOpenChat?: () => void }) {
  const who = c.playbooks.who();
  const canPublish = c.playbooks.canPublish(who);
  const [list, setList] = useState<PlaybookIndex[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [picked, setPicked] = useState<PlaybookIndex | undefined>();
  const [importing, setImporting] = useState<{ draft: PlaybookDraft; warnings: string[]; fileName: string } | undefined>();
  const [importTitle, setImportTitle] = useState("");
  const [importRepin, setImportRepin] = useState(true);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<"newest" | "name">("newest");
  const importPicker = useRef<HTMLInputElement>(null);
  useSlashFind("Find a playbook");
  const shownList = useRef<HTMLUListElement>(null);
  useListMotion(shownList, shownPlaybooks(list ?? [], query, order).map((p) => p.id), { view: query });
  // A playbook picked, and back to the list.
  const pageRef = useRef<HTMLDivElement>(null);
  useActedSettle(pageRef, picked?.id);
  // Use and Back swap the whole page, and a shared revision's buttons take turns: the one that was pressed is gone after it.
  useKeepFocusNear(pageRef);
  useEffect(() => {
    let live = true;
    setList(undefined);
    setError(undefined);
    c.playbooks.list().then((l) => live && setList(l), (e) => {
      if (live) setError(msg(e) || "Could not read playbooks.");
    });
    return () => { live = false; };
  }, [c, attempt]);

  const onPickImport = (file: File) => {
    setNotice(undefined);
    setImportError(undefined);
    void file.text().then((text) => {
      const parsed = c.playbooks.parseImportFile(text);
      if (!parsed.ok) {
        setImporting(undefined);
        setImportError(parsed.message);
        return;
      }
      setImporting({ draft: parsed.draft, warnings: parsed.warnings, fileName: file.name });
      setImportTitle(parsed.draft.title);
      setImportRepin(true);
    }, () => {
      setImporting(undefined);
      setImportError("Could not read that file.");
    });
  };

  const confirmImport = async () => {
    if (!importing || importBusy) return;
    setImportBusy(true);
    setImportError(undefined);
    try {
      const saved = await c.playbooks.importDraft(importing.draft, { title: importTitle, repinTools: importRepin });
      setImporting(undefined);
      setNotice(`Imported “${saved.title}” into this project.`);
      setAttempt((a) => a + 1);
    } catch (e) {
      setImportError(msg(e));
    } finally {
      setImportBusy(false);
    }
  };

  if (!who.projectId) return <div class="pb-page"><Empty icon="book" title="Playbooks are for projects"
    sub="A playbook is a way of working saved from a finished chat, so the next one can follow the same steps. Switch to a project to save or run one."
    action={onOpenChat && <Button onClick={onOpenChat}>Back to chat</Button>} /></div>;
  if (picked) return <div ref={pageRef} class="pb-page"><PlaybookRunForm c={c} index={picked} onBack={() => setPicked(undefined)} onForked={(forked) => {
    setPicked(undefined);
    setNotice(`Forked “${forked.title}” into this project.`);
    setAttempt((a) => a + 1);
  }} {...(onOpenChat ? { onStarted: onOpenChat } : {})} /></div>;
  return (
    <div ref={pageRef} class="pb-page">
      <Section
        title="Playbooks"
        sub={`Methods saved on this device for ${who.projectName ?? "this project"}. Each run uses a pinned revision and your own access.`}
      >
        {notice && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>{notice}</div>}
        {importError && <ErrorNote error={importError} />}
        {importing && (
          <fieldset class="pb-flow pb-preview" aria-label="Import playbook">
            <p style={{ margin: 0 }}><strong>Import playbook from {importing.fileName}?</strong></p>
            <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>Review the steps first. Importing never grants tool permissions.</p>
            <Field label="Title" value={importTitle} disabled={importBusy} onInput={setImportTitle} />
            {importing.draft.summary && <p style={{ margin: 0 }}>{importing.draft.summary}</p>}
            <ol class="pb-steps">
              {importing.draft.steps.map((s) => <li key={s.id}>{s.text}</li>)}
            </ol>
            {importing.draft.tools.length > 0 && (
              <Checkbox checked={importRepin} disabled={importBusy} onChange={setImportRepin} label="Refresh pinned tool contracts for my installed apps" />
            )}
            {importing.warnings.map((w, i) => <p key={i} class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{w}</p>)}
            <div style={{ display: "flex", gap: "var(--sp-2)" }}>
              <Button size="sm" disabled={importBusy} onClick={() => { setImporting(undefined); setImportError(undefined); }}>Cancel</Button>
              <Button size="sm" kind="primary" disabled={importBusy} onClick={() => void confirmImport()}>{importBusy ? "Importing…" : "Import playbook"}</Button>
            </div>
          </fieldset>
        )}
        {error ? <>
          <ErrorNote error={error} />
          <Button size="sm" onClick={() => setAttempt(attempt + 1)}>Retry playbooks</Button>
        </> : list === undefined ? <Spinner /> : list.length === 0 ? (
          <Empty icon="book" title="No playbooks yet" sub={canPublish ? "Open a finished run and choose Save as playbook, or import a playbook file." : "Someone who can publish in this project can save a finished run as one."} />
        ) : (<>
          {list.length > 1 && <div class="pb-find">
            <Field value={query} onInput={setQuery} icon="search" placeholder="Find a playbook" ariaLabel="Find a playbook" trailing={query ? undefined : <kbd class="ag-find-kbd" title="Press / to find">/</kbd>} />
            <button type="button" class="pick" aria-pressed={order === "newest"} onClick={() => setOrder("newest")}>Newest</button>
            <button type="button" class="pick" aria-pressed={order === "name"} onClick={() => setOrder("name")}>A–Z</button>
            <span class="muted nb-count" role="status">{query.trim() ? `${shownPlaybooks(list, query, order).length} of ${list.length}` : `${list.length} playbooks`}</span>
          </div>}
          {shownPlaybooks(list, query, order).length === 0 ? (
            <div class="muted pb-none">No playbooks match “{query.trim()}”. <button type="button" class="ag-look-reset" onClick={() => setQuery("")}>Clear the search</button></div>
          ) : (
          <ul ref={shownList} class="pb-list" aria-label="Playbooks">
            {shownPlaybooks(list, query, order).map((p) => (
              <li key={p.id} data-flip-key={p.id}>
                <div class="pb-row-text">
                  <div class="pb-row-title">{p.title}</div>
                  <div class="pb-sub">Revision {p.latest} · updated {agoInline(p.updatedAt)}</div>
                </div>
                <Button size="sm" label={`Use ${p.title}`} onClick={() => setPicked(p)}>Use</Button>
              </li>
            ))}
          </ul>
          )}
        </>)}
        {canPublish && !importing && (
          <div class="pb-flow">
            <input ref={importPicker} type="file" accept=".mini-playbook.json,.json,application/json" hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) onPickImport(file);
            }} />
            <Button size="sm" kind="ghost" disabled={importBusy} onClick={() => importPicker.current?.click()}>Import playbook file…</Button>
          </div>
        )}
      </Section>
      <PendingPortalPublication c={c} />
      <PendingFixtureChecks c={c} />
      <PortalPlaybookLibrary c={c} onStarted={onOpenChat} onForked={(forked) => {
        setNotice(`Forked “${forked.title}” into this project.`);
        setAttempt((a) => a + 1);
      }} />
    </div>
  );
}

function PortalPlaybookLibrary({ c, onStarted, onForked }: { c: PlaybookUi; onStarted?: (() => void) | undefined; onForked?: ((rev: PlaybookRevision) => void) | undefined }) {
  const target = c.playbooks.portalTarget(false);
  return target ? <PortalLibraryViews key={JSON.stringify([target.key, target.account, target.projectId, target.author])}
    c={c} target={target} onStarted={onStarted} onForked={onForked} /> : null;
}

type PortalLibraryProps = { c: PlaybookUi; target: PlaybookPortalTarget; onStarted?: (() => void) | undefined; onForked?: ((rev: PlaybookRevision) => void) | undefined };

function PortalLibraryViews(props: PortalLibraryProps) {
  const [archiveSelected, setArchiveSelected] = useState(false);
  const canPublish = props.c.playbooks.canPublish(props.c.playbooks.who());
  const archive = archiveSelected && canPublish;
  return <PortalProjectLibrary {...props} key={archive ? "retired" : "active"} archive={archive}
    switchView={canPublish ? () => setArchiveSelected(!archive) : undefined} />;
}

function PortalProjectLibrary({ c, target, onStarted, onForked, archive, switchView }: PortalLibraryProps & {
  archive: boolean; switchView: (() => void) | undefined;
}) {
  const [library, setLibrary] = useState<Awaited<ReturnType<PlaybookActions["listPortalPlaybooks"]>>>();
  const [error, setError] = useState<string>();
  const [selected, select] = useState<PortalPlaybookEntry>();
  const [failedPreview, setFailedPreview] = useState<PortalPlaybookEntry>();
  const retryPreview = useRef<PortalPlaybookEntry>();
  const [method, setMethod] = useState<string>();
  const [retired, setRetired] = useState(false);
  const [successor, setSuccessor] = useState<PortalPlaybookSuccessor>();
  const [adopting, setAdopting] = useState<SharedPlaybookSelection>();
  const [withdrawal, setWithdrawal] = useState<"confirm" | "unknown">();
  const [checking, setChecking] = useState(false);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [replacementReview, setReplacementReview] = useState<PortalSuccessorReview>();
  const [replacementSearch, setReplacementSearch] = useState("");
  const [replacementQuery, setReplacementQuery] = useState<string>();
  const [replacementPage, setReplacementPage] = useState<Awaited<ReturnType<PlaybookActions["listPortalPlaybooks"]>>>();
  const [replacementCursor, setReplacementCursor] = useState<string>();
  type FailedReplacementRead = { query: string; after: string | undefined };
  const [failedReplacementRead, paintFailedReplacementRead] = useState<FailedReplacementRead>();
  const retryReplacementRead = useRef<FailedReplacementRead>();
  const setFailedReplacementRead = (read?: FailedReplacementRead) => {
    retryReplacementRead.current = read;
    paintFailedReplacementRead(read);
  };
  const clearReplacement = () => { setReplacement(""); setReplacementReview(undefined); };
  const resetReplacementPicker = () => {
    clearReplacement(); setReplacementSearch(""); setReplacementQuery(undefined);
    setReplacementPage(undefined); setReplacementCursor(undefined); setFailedReplacementRead();
  };
  const [retiring, setRetiring] = useState(false);
  const [checkRetirement, setCheckRetirement] = useState(false);
  const [canClearRetirement, setCanClearRetirement] = useState(false);
  const [retirementMessage, setRetirementMessage] = useState<string>();
  const libraryOpen = useRef(true);
  useEffect(() => { libraryOpen.current = true; return () => { libraryOpen.current = false; }; }, []);
  const retirementInFlight = useRef(false);
  const [reload, refresh] = useState(0);
  const [search, paintSearch] = useState("");
  const searchText = useRef("");
  const composingSearch = useRef(false);
  const setSearch = (text: string) => { searchText.current = text; paintSearch(text); };
  const [query, setQuery] = useState("");
  const [pages, paintPages] = useState<string[]>([]);
  const [pageReadFailed, setPageReadFailed] = useState(false);
  const retryPage = useRef<() => void>();
  const setPages = (next: string[] | ((was: string[]) => string[])) => {
    retryPage.current = undefined;
    setPageReadFailed(false);
    paintPages(next);
  };
  const cursor = pages.at(-1);
  const nextCursor = library?.nextCursor && !pages.includes(library.nextCursor) ? library.nextCursor : undefined;
  useEffect(() => {
    let live = true;
    retryPage.current = undefined; setPageReadFailed(false);
    retryPreview.current = undefined; setFailedPreview(undefined);
    setLibrary(undefined); setError(undefined); select(undefined); setMethod(undefined); setRetired(false); setSuccessor(undefined); setAdopting(undefined); setWithdrawal(undefined); setChecking(false); setConfirmRetire(false);
    setCheckRetirement(false); setCanClearRetirement(false); setRetirementMessage(undefined); resetReplacementPicker();
    c.playbooks.listPortalPlaybooks(target, query, cursor, archive ? "retired-by-me" : "active").then((entries) => { if (live) setLibrary(entries); },
      (e) => {
        if (!live) return;
        setError(archive ? `Could not load your retired revisions. ${msg(e)}` : cursor ? `Could not read this playbook page. ${msg(e)}` : query ? `Could not search shared playbooks. ${msg(e)}` : "Could not load shared playbooks from Portal. Reconnect or try again.");
        if (cursor) {
          retryPage.current = () => {
            if (!live) return;
            retryPage.current = undefined;
            setPageReadFailed(false);
            refresh(n => n + 1);
          };
          setPageReadFailed(true);
        }
      });
    return () => { live = false; retryPage.current = undefined; };
  }, [c, target.key, target.author, reload, query, cursor, archive]);
  useEffect(() => {
    if (!selected) return;
    let live = true;
    const read = async () => {
      if (await c.playbooks.hasPendingPortalRetirement(target, selected)) return undefined;
      if (!live) return undefined;
      return c.playbooks.readPortalPlaybook(target, selected);
    };
    read().then((result) => {
      if (!live) return;
      if (!result) { setCheckRetirement(true); return; }
      if (result.kind === "retired") hideRetired(selected, result.successor);
      else if (!archive) setMethod(result.method);
      else setError("Portal no longer confirms this revision as retired. No method was opened.");
    }, (e) => {
      if (!live) return;
      retryPreview.current = selected; setFailedPreview(selected);
      setError(`Could not open this Portal revision. ${msg(e)}`);
    });
    return () => {
      live = false;
      if (retryPreview.current === selected) retryPreview.current = undefined;
    };
  }, [c, selected, target.key, target.author]);
  const show = (entry: PortalPlaybookEntry) => {
    retryPreview.current = undefined; setFailedPreview(undefined);
    setMethod(undefined); setRetired(false); setSuccessor(undefined); setAdopting(undefined); setWithdrawal(undefined); setChecking(false); setError(undefined); setConfirmRetire(false); setCheckRetirement(false); setCanClearRetirement(false); setRetirementMessage(undefined); resetReplacementPicker(); select({ ...entry });
  };
  const canRetire = selected?.publisherId === target.author && c.playbooks.canPublish(c.playbooks.who());
  const hideRetired = (entry: PortalPlaybookEntry, replacement?: PortalPlaybookSuccessor) => {
    setMethod(undefined); setRetired(true); setSuccessor(replacement); setConfirmRetire(false); setCheckRetirement(false); setCanClearRetirement(false); resetReplacementPicker();
    if (!archive) setLibrary((l) => l && { ...l, entries: l.entries.filter((row) =>
      row.publisherId !== entry.publisherId || row.playbookId !== entry.playbookId || row.revision !== entry.revision) });
  };
  const candidateKey = (entry: PortalPlaybookEntry) => JSON.stringify([entry.publisherId, entry.playbookId, entry.revision]);
  const candidates = (replacementQuery === undefined ? library : replacementPage)?.entries
    .filter((entry) => selected && candidateKey(entry) !== candidateKey(selected)) ?? [];
  const searchReplacement = async (text: string, after?: string) => {
    const q = text.trim();
    if (!libraryOpen.current || !selected || !canRetire || !confirmRetire || !q || retirementInFlight.current) return;
    retirementInFlight.current = true;
    setRetiring(true); setError(undefined); clearReplacement(); setReplacementPage(undefined); setFailedReplacementRead();
    setReplacementQuery(q); setReplacementCursor(after);
    try {
      const page = await c.playbooks.listPortalPlaybooks(target, q, after);
      if (libraryOpen.current) setReplacementPage(page);
    } catch (e) {
      if (libraryOpen.current) {
        setFailedReplacementRead({ query: q, after });
        setError(`Could not search for a replacement. Nothing was retired. ${msg(e)}`);
      }
    } finally {
      retirementInFlight.current = false;
      if (libraryOpen.current) setRetiring(false);
    }
  };
  const reviewReplacement = async () => {
    const entry = candidates.find((candidate) => candidateKey(candidate) === replacement);
    if (!selected || !canRetire || !confirmRetire || !entry || retirementInFlight.current) return;
    retirementInFlight.current = true;
    setRetiring(true); setError(undefined); setReplacementReview(undefined);
    try {
      const review = await c.playbooks.previewPortalSuccessor(target, selected, entry);
      if (libraryOpen.current) setReplacementReview(review);
    } catch (e) {
      if (libraryOpen.current) setError(`Could not review this replacement. Nothing was retired. ${msg(e)}`);
    } finally {
      retirementInFlight.current = false;
      if (libraryOpen.current) setRetiring(false);
    }
  };
  const retire = async () => {
    if (!selected || !canRetire || !confirmRetire || retirementInFlight.current) return;
    if (!replacement && replacementQuery !== undefined) return;
    if (replacement && (!replacementReview || candidateKey(replacementReview.entry) !== replacement
      || candidateKey(replacementReview.source) !== candidateKey(selected))) return;
    retirementInFlight.current = true;
    setRetiring(true); setError(undefined); setRetirementMessage(undefined);
    setMethod(undefined); setConfirmRetire(false);
    try {
      let recommended: PortalPlaybookSuccessor | undefined;
      if (replacement && replacementReview) recommended = await c.playbooks.confirmPortalSuccessor(replacementReview);
      else await c.playbooks.retirePortalPlaybook(target, selected);
      if (libraryOpen.current) hideRetired(selected, recommended);
    } catch (e) {
      if (!libraryOpen.current) return;
      setMethod(undefined); setConfirmRetire(false); setCheckRetirement(true); resetReplacementPicker();
      setError(`Portal did not confirm retirement. ${msg(e)}`);
    } finally {
      retirementInFlight.current = false;
      if (libraryOpen.current) setRetiring(false);
    }
  };
  const lookUpRetirement = async (clearActive = false) => {
    if (!selected || !checkRetirement || retirementInFlight.current || (clearActive && !canClearRetirement)) return;
    retirementInFlight.current = true;
    setRetiring(true); setError(undefined); setCanClearRetirement(false);
    try {
      const { current, pending, exact } = await c.playbooks.checkPortalRetirement(target, selected, clearActive);
      if (!libraryOpen.current) return;
      if (current.kind === "retired") {
        hideRetired(selected, current.successor);
        setRetirementMessage(exact ? "Portal confirmed this exact retirement. Nothing was sent again."
          : "This revision is retired, but Portal did not confirm the same recommendation.");
      } else if (archive) {
        setRetirementMessage("Portal did not confirm a retirement for this revision. Refresh your retired revisions before continuing.");
      } else {
        setCanClearRetirement(pending);
        if (!pending) { setMethod(current.method); setCheckRetirement(false); }
        setRetirementMessage(pending
          ? "Portal still lists this revision as active. Clearing the local check does not cancel or submit a retirement."
          : "Portal still lists this revision as active. Mini did not send another retirement.");
      }
    } catch (e) {
      if (libraryOpen.current) setError(`Could not check this revision. ${msg(e)}`);
    } finally {
      retirementInFlight.current = false;
      if (libraryOpen.current) setRetiring(false);
    }
  };
  const recommendation = successor?.status === "available" ? successor.entry : successor?.reference;
  const withdraw = async (checkOnly: boolean) => {
    if (!selected || !canRetire || retirementInFlight.current) return;
    if (checkOnly ? withdrawal !== "unknown" : withdrawal !== "confirm" || !recommendation) return;
    retirementInFlight.current = true;
    setRetiring(true); setError(undefined); setRetirementMessage(undefined); setWithdrawal("unknown");
    try {
      if (checkOnly) {
        const current = await c.playbooks.readPortalPlaybook(target, selected);
        if (!libraryOpen.current) return;
        if (current.kind !== "retired") throw new Error("Portal did not confirm the retired revision.");
        setSuccessor(current.successor);
        setRetirementMessage(current.successor
          ? "Portal still lists a recommendation. Mini did not send another withdrawal."
          : "Portal no longer lists a recommendation. This revision remains retired.");
      } else if (recommendation) {
        await c.playbooks.withdrawPortalSuccessor(target, selected, recommendation);
        if (!libraryOpen.current) return;
        setSuccessor(undefined);
        setRetirementMessage("Recommendation withdrawn. This revision remains retired.");
      }
      setWithdrawal(undefined);
    } catch (e) {
      if (libraryOpen.current) setError(`Could not confirm withdrawal. ${msg(e)}`);
    } finally {
      retirementInFlight.current = false;
      if (libraryOpen.current) setRetiring(false);
    }
  };
  return <Section title={archive ? "My retired revisions" : "Shared through Portal"}
    sub={archive ? `Retired revisions you published for ${target.projectName}. They cannot be run.`
      : `Published methods for ${target.projectName}. Opening one does not run it.`}
    right={<div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
      {switchView && <Button size="sm" kind="ghost" disabled={retiring} onClick={switchView}>
        {archive ? "Active shared playbooks" : "My retired revisions"}
      </Button>}
      <Button size="sm" disabled={retiring} onClick={() => { setPages([]); refresh((n) => n + 1); }}>
        {archive ? "Refresh my retired revisions" : "Refresh shared playbooks"}
      </Button>
    </div>}>
    <form class="pb-search" aria-label="Search shared playbooks" onSubmit={(event) => {
      event.preventDefault();
      if (retiring || composingSearch.current) return;
      setPages([]); setQuery(searchText.current.trim()); refresh((n) => n + 1);
    }}>
      <label>Playbook title <input class="inp" value={search} maxLength={120} disabled={retiring}
        onCompositionStart={() => { composingSearch.current = true; }}
        onCompositionEnd={(event) => { composingSearch.current = false; setSearch(event.currentTarget.value); }}
        onInput={(event) => setSearch(event.currentTarget.value)} /></label>
      <Button disabled={retiring} type="submit">Search</Button>
      {query && <Button kind="ghost" disabled={retiring} onClick={() => { setPages([]); setSearch(""); setQuery(""); }}>Clear search</Button>}
    </form>
    <ErrorNote error={error} />
    {pageReadFailed && <Button size="sm" disabled={retiring} onClick={() => retryPage.current?.()}>Retry this page</Button>}
    {!library && !error && <Spinner />}
    {library && (library.entries.length === 0 ? <p class="muted">{cursor ? (archive ? "No more retired revisions on this page." : "No more active revisions on this page.") : archive ? (query ? "No retired revisions match this title." : "You have no retired revisions in this project.")
      : query ? "No active revisions match this title." : "No playbooks have been shared here."}</p> :
      <ul class="pb-shared" aria-label="Shared playbook revisions">
        {library.entries.map((entry) => {
          const name = `Open ${entry.title}, revision ${entry.revision}`;
          const sameLabel = library.entries.some((other) => other !== entry && other.title === entry.title && other.revision === entry.revision);
          return <li key={JSON.stringify([entry.publisherId, entry.playbookId, entry.revision])}>
            <Button kind="ghost" disabled={retiring}
              {...(sameLabel ? { label: `${name}, publisher ${entry.publisherId}, method ${entry.playbookId}` } : {})}
              onClick={() => show(entry)}>{name}</Button>
            {sameLabel && <p class="muted" style={{ margin: 0, overflowWrap: "anywhere" }}>Publisher ID: {entry.publisherId} · Method ID: {entry.playbookId}</p>}
          </li>;
        })}
      </ul>)}
    {library?.hasMore && !library.nextCursor && <p>Showing the first 100 {query ? "matching revisions. Narrow the title to find more." : "active revisions. Search by title to find older revisions."}</p>}
    {(cursor || nextCursor) && <section class="pb-flow" aria-label="Playbook pages">
      {cursor && <Button size="sm" kind="ghost" disabled={retiring} onClick={() => setPages([])}>First page</Button>}
      {pages.length > 1 && <Button size="sm" kind="ghost" disabled={retiring} onClick={() => setPages((trail) => trail.slice(0, -1))}>Previous page</Button>}
      {nextCursor && <Button size="sm" disabled={retiring} onClick={() => setPages((trail) => trail.includes(nextCursor) ? trail : [...trail, nextCursor])}>Next page</Button>}
    </section>}
    {selected && <section class="pb-flow pb-preview" aria-label="Shared playbook preview">
      <p><strong>{selected.title}</strong> · revision {selected.revision} · Publisher ID: {selected.publisherId} · Method ID: {selected.playbookId}</p>
      {failedPreview === selected && <Button size="sm" disabled={retiring} onClick={() => {
        if (retryPreview.current === selected) show(selected);
      }}>Retry this revision</Button>}
      {retired && <>
        <p role="status">This revision was retired. Its method is no longer available.</p>
        {withdrawal !== "unknown" && <SuccessorNotice successor={successor} />}
        {withdrawal === "unknown" && <Button size="sm" disabled={retiring} onClick={() => void withdraw(true)}>
          {retiring ? "Checking recommendation…" : "Check withdrawal"}
        </Button>}
        {withdrawal === "confirm" && recommendation && <fieldset class="pb-flow" aria-label="Confirm recommendation withdrawal">
          <p>Withdraw the recommendation for revision {recommendation.revision} · Publisher ID: {recommendation.publisherId} · Method ID: {recommendation.playbookId}? The original revision stays retired.</p>
          <Button size="sm" disabled={retiring} onClick={() => void withdraw(false)}>Confirm withdrawal</Button>
          <Button size="sm" kind="ghost" disabled={retiring} onClick={() => setWithdrawal(undefined)}>Cancel withdrawal</Button>
        </fieldset>}
        {!adopting && !withdrawal && <>
          {canRetire && recommendation && <Button size="sm" kind="ghost" disabled={retiring}
            onClick={() => { setError(undefined); setRetirementMessage(undefined); setWithdrawal("confirm"); }}>Withdraw recommendation</Button>}
          <Button size="sm" kind="ghost" onClick={() => show(selected)}>Refresh replacement status</Button>
          {!archive && successor?.status === "available" && successor.comparison && <Button size="sm"
            onClick={() => setAdopting({ target, entry: successor.entry, recommendedFrom: selected })}>
            Check recommended revision
          </Button>}
        </>}
        {adopting && <PlaybookRunForm c={c} shared={adopting}
          index={{ projectId: adopting.entry.projectId, id: adopting.entry.playbookId, title: adopting.entry.title,
            latest: adopting.entry.revision, updatedAt: 0 }} onBack={() => setAdopting(undefined)}
          {...(onForked ? { onForked: (f) => { setAdopting(undefined); onForked(f); } } : {})}
          {...(onStarted ? { onStarted } : {})} />}
      </>}
      {retirementMessage && <p role="status">{retirementMessage}</p>}
      {checkRetirement && <>
        {!retirementMessage && <p role="status">Mini has an unconfirmed retirement check for this revision.</p>}
        <Button disabled={retiring} onClick={() => void lookUpRetirement()}>{retiring ? "Checking retirement…" : "Check retirement"}</Button>
      </>}
      {checkRetirement && canClearRetirement && <Button disabled={retiring}
        onClick={() => void lookUpRetirement(true)}>Clear local check and review again</Button>}
      {method !== undefined && !checking && <>
        <section aria-label="Published method">{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long method scrolls here, and must be reachable to scroll from the keyboard */}
          <pre class="mem-file pb-method" tabIndex={0}>{method}</pre></section>
        {!confirmRetire && <Button onClick={() => setChecking(true)}>Check this revision</Button>}
        {canRetire && (confirmRetire ? <fieldset class="pb-flow" aria-label="Confirm playbook retirement">
          <p>Retire revision {selected.revision} of {selected.title}? Teammates will no longer be able to start this revision. Its history and your local copy remain.</p>
          <form class="pb-search" aria-label="Search for a replacement" onSubmit={(e) => {
            e.preventDefault();
            void searchReplacement(String(new FormData(e.currentTarget).get("replacementTitle") ?? ""));
          }}>
            <label>Replacement title <input class="inp" aria-label="Replacement title" name="replacementTitle" maxLength={120} value={replacementSearch}
              disabled={retiring} onInput={(e) => setReplacementSearch(e.currentTarget.value)} /></label>
            <Button type="submit" disabled={retiring || !replacementSearch.trim()}>Find replacement</Button>
            {replacementQuery !== undefined && <Button size="sm" kind="ghost" disabled={retiring} onClick={() => {
              resetReplacementPicker(); setError(undefined);
            }}>Return to library page</Button>}
          </form>
          {failedReplacementRead && <Button size="sm" disabled={retiring} onClick={() => {
            if (retryReplacementRead.current === failedReplacementRead) {
              void searchReplacement(failedReplacementRead.query, failedReplacementRead.after);
            }
          }}>Retry replacement results</Button>}
          {replacementPage && !candidates.length && <p>No matching replacements on this page.</p>}
          {replacementCursor && replacementQuery !== undefined && <Button size="sm" kind="ghost" disabled={retiring}
            onClick={() => void searchReplacement(replacementQuery)}>First replacement page</Button>}
          {replacementPage?.nextCursor && replacementQuery !== undefined && <Button size="sm" disabled={retiring}
            onClick={() => void searchReplacement(replacementQuery, replacementPage.nextCursor)}>Next replacement page</Button>}
          {replacementPage?.hasMore && !replacementPage.nextCursor && <p>More matches exist. Narrow the title to find the exact replacement.</p>}
          {candidates.length > 0 && <label>{replacementQuery === undefined ? "Recommend a replacement from this page" : "Recommend a replacement from search"}
            <select class="inp" aria-label="Recommend a replacement"
            value={replacement} disabled={retiring} onChange={(e) => {
              setReplacement(e.currentTarget.value); setReplacementReview(undefined); setError(undefined);
            }}>
            <option value="">{replacementQuery === undefined ? "No replacement" : "Choose a result"}</option>
            {candidates.map((entry) => <option value={candidateKey(entry)} key={candidateKey(entry)}>
              {entry.title} · revision {entry.revision} · Publisher ID: {entry.publisherId} · Method ID: {entry.playbookId}
            </option>)}
          </select></label>}
          {replacement && <Button disabled={retiring} onClick={() => void reviewReplacement()}>Review replacement</Button>}
          {replacementReview && <SuccessorNotice successor={{
            status: "available", entry: replacementReview.entry, comparison: replacementReview.comparison,
          }} />}
          {((!replacement && replacementQuery === undefined) || replacementReview) && <Button disabled={retiring} onClick={() => void retire()}>
            {replacement ? "Confirm retirement with replacement" : "Confirm retirement"}
          </Button>}
          <Button kind="ghost" disabled={retiring} onClick={() => { setConfirmRetire(false); resetReplacementPicker(); }}>Cancel retirement</Button>
        </fieldset> : <Button kind="ghost" onClick={() => { setError(undefined); setConfirmRetire(true); }}>Retire this revision</Button>)}
      </>}
      {checking && <PlaybookRunForm key={JSON.stringify([selected.publisherId, selected.playbookId, selected.revision])}
        c={c} index={{ projectId: selected.projectId, id: selected.playbookId, title: selected.title, latest: selected.revision, updatedAt: 0 }}
        shared={{ target, entry: selected }} onBack={() => setChecking(false)} {...(onStarted ? { onStarted } : {})} />}
      {method === undefined && !retired && !error && !checkRetirement && <Spinner />}
    </section>}
  </Section>;
}

function initialInputs(rev: PlaybookRevision): Record<string, PlaybookInputValue | undefined> {
  const out: Record<string, PlaybookInputValue | undefined> = {};
  for (const p of rev.params) out[p.name] = p.type === "brief" ? { title: "", body: "" } : p.default;
  return out;
}

const successorGroups = {
  steps: "Steps", inputs: "Inputs", actionContracts: "Action contracts", reviewPoints: "Review points",
} as const;

function SuccessorNotice({ successor }: { successor?: PortalPlaybookSuccessor | undefined }) {
  if (!successor) return <p>Portal did not list a recommended replacement.</p>;
  if (successor.status === "unavailable") return <p>The recommended replacement is no longer available.</p>;
  const { entry, comparison } = successor;
  const other = comparison && [
    comparison.titleChanged && "title",
    comparison.summaryChanged && "summary",
    comparison.outcomeChanged && "expected outcome",
    comparison.actionReferenceChanged && "shared action reference",
  ].filter(Boolean);
  return <section class="pb-flow" aria-label="Recommended replacement">
    <p>Recommended replacement: {entry.title} · revision {entry.revision} · Publisher ID: {entry.publisherId} · Method ID: {entry.playbookId}</p>
    {comparison ? <ul class="pb-items" aria-label="Changes in the recommended revision">
      {(Object.keys(successorGroups) as (keyof typeof successorGroups)[]).map((key) => {
        const group = comparison[key];
        return <li key={key}>{successorGroups[key]}: {group.changedPositions.length
          ? `changed positions ${group.changedPositions.join(", ")} (${group.beforeCount} → ${group.afterCount})`
          : "no changes"}</li>;
      })}
      {!!other?.length && <li>Also changed: {other.join(", ")}</li>}
    </ul> : <p>Portal did not provide a comparison for this recommendation.</p>}
    <p>Existing runs stay on their original revision. Nothing has been started.</p>
  </section>;
}

export function PlaybookRunForm({ c, index, onBack, onStarted, onForked, shared }: {
  c: PlaybookUi; index: PlaybookIndex; onBack?: () => void; onStarted?: (convId: string) => void;
  onForked?: (rev: PlaybookRevision) => void;
  shared?: SharedPlaybookSelection;
}) {
  const canPublish = c.playbooks.canPublish(c.playbooks.who());
  const [revision, setRevision] = useState(index.latest);
  const [readAttempt, setReadAttempt] = useState(0);
  const [rev, setRev] = useState<PlaybookRevision | undefined>();
  const [inputs, setInputs] = useState<Record<string, PlaybookInputValue | undefined>>({});
  const [problems, setProblems] = useState<PlaybookProblem[]>([]);
  const [ready, setReady] = useState<PreparedPlaybookRun | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [shareNote, setShareNote] = useState<string | undefined>();
  const [forking, setForking] = useState(false);
  const [forkTitle, setForkTitle] = useState("");
  const [forkSummary, setForkSummary] = useState("");
  const [forkOutcome, setForkOutcome] = useState("");
  const [forkSteps, setForkSteps] = useState<PlaybookStep[]>([]);
  const [forkRepin, setForkRepin] = useState(true);
  const [forkBusy, setForkBusy] = useState(false);
  const [forkError, setForkError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // What Check found comes in over the button, which makes room for it.
  const room = useRoom(ready ? "ready" : "");
  const inputRevision = useRef(0);
  const renderedInputRevision = inputRevision.current;
  const starting = useRef(false);
  const active = useRef(true);
  const scope = useRef(c.playbooks.libraryScopeKey()).current;
  const inScope = () => active.current && scope === c.playbooks.libraryScopeKey();
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  useEffect(() => {
    let live = true;
    setRev(undefined); setReady(undefined); setProblems([]); setError(undefined); setShareNote(undefined); setForking(false);
    const read = shared ? c.playbooks.loadPortalForCheck(shared.target, shared.entry, shared.recommendedFrom) : c.playbooks.load(index.id, revision);
    read.then((r) => { if (live && inScope()) { setRev(r); setInputs(initialInputs(r)); } }, (e) => {
      if (live && inScope()) setError(msg(e) || "Could not read this playbook revision.");
    });
    return () => { live = false; };
  }, [c, index.id, revision, shared?.entry, shared?.recommendedFrom, readAttempt]);

  const setInput = (name: string, v: PlaybookInputValue | undefined) => { inputRevision.current++; setInputs((x) => ({ ...x, [name]: v })); setReady(undefined); setProblems([]); };
  /** One part of a brief, merged into the latest value (not the one this render saw) so quick edits never drop a part. */
  const setBrief = (name: string, part: "title" | "body", text: string) => {
    inputRevision.current++;
    setInputs((x) => {
      const cur = x[name];
      const b = typeof cur === "object" ? cur : { title: "", body: "" };
      return { ...x, [name]: { ...b, [part]: text } };
    });
    setReady(undefined); setProblems([]);
  };

  const checkedSelection = () => !!rev && rev.id === index.id && rev.revision === revision && renderedInputRevision === inputRevision.current;
  const check = async () => {
    if (!rev || busy || !checkedSelection()) return;
    if (!inScope()) { setError("The project changed. Open a playbook in the current project."); return; }
    setError(undefined); setReady(undefined); setBusy(true);
    const version = inputRevision.current;
    try {
      const r = shared ? await c.playbooks.checkPortalRun(shared.target, shared.entry, inputs, shared.recommendedFrom) : c.playbooks.prepare(rev, inputs);
      if (!inScope() || version !== inputRevision.current) return;
      if (r.ok) { setReady(r.run); setProblems([]); } else setProblems(r.problems);
    } catch (e) { if (version === inputRevision.current) setError(msg(e)); }
    finally { setBusy(false); }
  };
  const start = async () => {
    if (!ready || busy || starting.current || !checkedSelection()) return;
    if (!inScope()) { setError("The project changed. Open a playbook in the current project."); return; }
    const version = inputRevision.current;
    starting.current = true;
    setError(undefined); setBusy(true);
    try {
      let launch = ready;
      if (shared) {
        const updated = await c.playbooks.verifyPortalLaunch(shared, ready, inputs);
        if (!inScope() || version !== inputRevision.current) return;
        if (!updated.ok) { setReady(undefined); setProblems(updated.problems); return; }
        launch = updated.run;
      }
      const id = await c.startPlaybook(launch, shared);
      if (active.current) onStarted?.(id);
    } catch (e) {
      if (shared) setReady(undefined);
      setError(msg(e));
    } finally { starting.current = false; setBusy(false); }
  };

  const exportPlaybook = () => {
    if (!rev) return;
    setError(undefined);
    setShareNote(undefined);
    const out = c.playbooks.exportRevision(rev);
    if (!out.ok) { setError(out.message); return; }
    if (saveBlob(out.name, out.text, "application/json;charset=utf-8")) {
      setShareNote(`Exported ${out.name}.`);
    } else {
      setError("Could not download the playbook file.");
    }
  };

  const openFork = () => {
    if (!rev) return;
    setForkTitle(`${rev.title} (copy)`);
    setForkSummary(rev.summary);
    setForkOutcome(rev.outcome);
    setForkSteps(rev.steps.map((s) => ({ ...s })));
    setForkRepin(true);
    setForkError(undefined);
    setShareNote(undefined);
    setForking(true);
  };

  const saveFork = async () => {
    if (!rev || forkBusy) return;
    if (!inScope()) { setForkError("The project changed. Open a playbook in the current project."); return; }
    setForkBusy(true);
    setForkError(undefined);
    try {
      const saved = await c.playbooks.fork(rev, {
        title: forkTitle,
        summary: forkSummary,
        outcome: forkOutcome,
        steps: forkSteps,
        repinTools: forkRepin,
      });
      if (!active.current) return;
      setForking(false);
      setShareNote(`Forked as “${saved.title}”.`);
      onForked?.(saved);
    } catch (e) {
      if (active.current) setForkError(msg(e));
    } finally {
      if (active.current) setForkBusy(false);
    }
  };

  const revisions = shared ? [] : Array.from({ length: index.latest }, (_, i) => index.latest - i).map((n) => ({ value: String(n), label: n === index.latest ? `Revision ${n} (latest)` : `Revision ${n}` }));
  return (
    <section class="pb-form" aria-label="Run a playbook">
      <div class="pb-form-head">
        {onBack && <Button size="sm" kind="ghost" icon="left" onClick={onBack}>Playbooks</Button>}
        <div class="pb-form-title">{index.title}</div>
        {!shared && <Select ariaLabel="Revision" value={String(revision)} options={revisions} onChange={(v) => {
          const next = Number(v);
          if (next !== revision) {
            inputRevision.current++;
            setReady(undefined);
            setRevision(next);
          }
        }} width={170} />}
        {rev && <Button size="sm" kind="ghost" disabled={busy || forkBusy} onClick={exportPlaybook}>Export</Button>}
        {rev && canPublish && !forking && <Button size="sm" kind="ghost" disabled={busy || forkBusy} onClick={openFork}>Fork</Button>}
      </div>
      {shareNote && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>{shareNote}</div>}
      <ErrorNote error={error} />
      {!rev ? (error ? <div><Button size="sm" onClick={() => {
        if (inScope() && renderedInputRevision === inputRevision.current) setReadAttempt(readAttempt + 1);
      }}>Retry revision</Button></div> : <Spinner />) : forking ? (
        <fieldset class="pb-flow pb-preview" aria-label="Fork playbook">
          <p style={{ margin: 0 }}><strong>Fork {rev.title}</strong></p>
          <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>Saves your own editable copy in this project. The original revision stays unchanged and no permissions carry over.</p>
          <Field label="Title" value={forkTitle} disabled={forkBusy} onInput={setForkTitle} />
          <Field label="Summary" value={forkSummary} disabled={forkBusy} onInput={setForkSummary} />
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
            <div class="lbl">Steps</div>
            {forkSteps.map((st, idx) => (
              <Field key={st.id} label={`Step ${idx + 1}`} value={st.text} disabled={forkBusy} onInput={(val) => {
                setForkSteps((xs) => xs.map((x, j) => (j === idx ? { ...x, text: val } : x)));
              }} />
            ))}
          </div>
          <Field label="Outcome" value={forkOutcome} disabled={forkBusy} onInput={setForkOutcome} />
          {rev.tools.length > 0 && (
            <Checkbox checked={forkRepin} disabled={forkBusy} onChange={setForkRepin} label="Refresh pinned tool contracts for my installed apps" />
          )}
          <ErrorNote error={forkError} />
          <div style={{ display: "flex", gap: "var(--sp-2)" }}>
            <Button size="sm" disabled={forkBusy} onClick={() => setForking(false)}>Cancel</Button>
            <Button size="sm" kind="primary" disabled={forkBusy} onClick={() => void saveFork()}>{forkBusy ? "Saving fork…" : "Save fork"}</Button>
          </div>
        </fieldset>
      ) : (
        <>
          <div class="pb-sub" data-pb="pinned">
            Revision {rev.revision} · {rev.hash.slice(0, 8)} · published {agoInline(rev.publishedAt)}{rev.note ? ` · ${rev.note}` : ""}
          </div>
          {rev.summary && <div>{rev.summary}</div>}
          {rev.sharedAction && <Section title="Pinned shared action" sub="This reference does not grant permission to run the action.">
            <div>{rev.sharedAction.actionId} · revision {rev.sharedAction.revision}</div>
            <div class="muted">Owner workspace: {rev.sharedAction.ownerTeamId} · contract {rev.sharedAction.contractHash.slice(0, 8)}</div>
          </Section>}
          {rev.sharedAction && shared && <SharedActionRehearsal key={JSON.stringify([shared.target.key, shared.target.author, shared.entry.publisherId, rev.hash])}
            actions={c.playbooks} shared={shared} revision={rev} />}
          <Section title="Steps">
            <ol class="pb-steps">
              {rev.steps.map((s) => (
                <li key={s.id}>
                  {s.text}
                  {rev.reviewPoints.filter((r) => r.afterStep === s.id).map((r) => <div key={r.id}><Pill kind="warn" icon="pause">Review point: {r.name}</Pill></div>)}
                </li>
              ))}
            </ol>
          </Section>
          <Section title="Inputs" sub="What you supply is used as data for this run, not as instructions.">
            {rev.params.length === 0 && <div class="muted">This playbook needs no inputs.</div>}
            {rev.params.map((p) => {
              const v = inputs[p.name];
              const label = `${p.label}${p.required ? "" : " (optional)"}`;
              if (p.type === "brief") {
                const b = (typeof v === "object" ? v : { title: "", body: "" });
                return (
                  <fieldset key={p.name} class="pb-input">
                    <legend>{label}</legend>
                    <Field disabled={busy} label="Title" value={b.title} onInput={(t) => setBrief(p.name, "title", t)} />
                    <TextArea disabled={busy} label="Brief" rows={4} value={b.body} onInput={(t) => setBrief(p.name, "body", t)} />
                  </fieldset>
                );
              }
              if (p.type === "choice") {
                const opts = [{ value: "", label: "Choose…" }, ...(p.options ?? []).map((o) => ({ value: o, label: o }))];
                return <Select disabled={busy} key={p.name} label={label} value={typeof v === "string" ? v : ""} options={opts} onChange={(x) => setInput(p.name, x || undefined)} />;
              }
              return <Field disabled={busy} key={p.name} label={label} value={typeof v === "string" ? v : ""} onInput={(x) => setInput(p.name, x)} />;
            })}
          </Section>
          {problems.length > 0 && (
            <Banner tone="warn" role="alert" title="This playbook cannot start yet" attrs={{ "data-pb": "problems" }}>
              <ul class="pb-items">{problems.map((p, i) => <li key={i}>{problemWords(p)}</li>)}</ul>
            </Banner>
          )}
          <div ref={room} class="ag-room">{ready && (
            <Section title={shared ? "Inputs and access checked" : "Ready to start"} sub={`Runs in ${ready.mode === "full" ? "full" : ready.mode === "ask" ? "ask" : "read-only"} mode under your own access. Nothing the author was allowed carries over.`}>
              <ul aria-label="Tools this run may use" class="pb-items" data-pb="tools">
                {ready.tools.map((t) => <li key={t.action}>{t.action} <Pill kind={t.access.kind}>{t.access.label}</Pill> <span class="pb-sub">{t.why}</span></li>)}
              </ul>
              {ready.reviewPoints.length > 0 && (
                <div class="pb-sub" data-pb="holds">
                  The run stops for your approval at: {ready.reviewPoints.map((r) => `${r.name} (${r.holds.map((h) => HOLD_WORDS[h]).join(", ") || "any change"})`).join("; ")}.
                </div>
              )}
            </Section>
          )}</div>
          <div class="pb-flow">
            {!ready ? <Button kind="primary" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "Check"}</Button> : <Button kind="primary" icon="play" disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start run"}</Button>}
          </div>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------- capture + publish

interface ParamRow { name: string; type: PlaybookParamType; label: string; required: boolean; text: string; title: string; body: string; options: string }
interface PointRow { name: string; afterStep: string; holds: SideEffect[] }

const blankParam = (): ParamRow => ({ name: "", type: "text", label: "", required: true, text: "", title: "", body: "", options: "" });

function toParam(r: ParamRow) {
  const options = r.options.split(",").map((o) => o.trim()).filter(Boolean);
  const value: PlaybookInputValue | undefined = r.type === "brief" ? (r.title || r.body ? { title: r.title, body: r.body } : undefined) : (r.text || undefined);
  return {
    name: r.name.trim(), type: r.type, label: r.label.trim() || r.name.trim(), required: r.required,
    ...(r.type === "choice" ? { options } : {}),
    ...(value !== undefined ? { value } : {}),
  };
}

export function CapturePlaybook({ c, run, onDone }: { c: PlaybookUi; run: Run; onDone?: (rev: PlaybookRevision) => void }) {
  const steps = run.plan?.steps ?? [];
  const [title, setTitle] = useState(run.plan?.title ?? run.title);
  const [summary, setSummary] = useState(run.plan?.summary ?? "");
  const [outcome, setOutcome] = useState("");
  const [params, setParams] = useState<ParamRow[]>([blankParam()]);
  const [points, setPoints] = useState<PointRow[]>([]);
  const [existing, setExisting] = useState<PlaybookIndex[]>([]);
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<PlaybookDraft | undefined>();
  const [reviewedIn, setReviewedIn] = useState<PlaybookPortalTarget>();
  const [error, setError] = useState<string | undefined>();
  const [published, setPublished] = useState<PlaybookRevision | undefined>();
  const [savedWhileEditing, setSavedWhileEditing] = useState<PlaybookRevision>();
  const [savedIn, setSavedIn] = useState<PlaybookPortalTarget>();
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<SharedActionOptionPage>();
  const [candidate, setCandidate] = useState<{ target: PlaybookPortalTarget; option: SharedActionOption; preview: ReviewedSharedAction }>();
  const [selected, setSelected] = useState<typeof candidate>();
  const generation = useRef(0);
  const saving = useRef(false);
  const edits = useRef(0);
  const pendingPreview = useRef<number>();
  const reviewedDraft = useRef<PlaybookDraft>();

  const clearDraft = () => {
    reviewedDraft.current = undefined;
    setDraft(undefined);
  };
  const draftEdited = () => {
    edits.current++;
    clearDraft();
    // An unfinished capture belongs to the earlier form, not to the newly typed values.
    if (pendingPreview.current === generation.current) {
      generation.current++;
      pendingPreview.current = undefined;
      setBusy(false);
    }
  };

  useEffect(() => { c.playbooks.list().then(setExisting, () => setExisting([])); }, [c]);
  useEffect(() => {
    const off = c.playbooks.onPortalScopeChange(() => {
      if (reviewedDraft.current || pendingPreview.current === generation.current) {
        setError("The Portal account or project changed. Preview the method again before saving.");
      }
      generation.current++;
      pendingPreview.current = undefined;
      clearDraft();
      setSavedWhileEditing(undefined);
      setOptions(undefined); setCandidate(undefined); setSelected(undefined); setBusy(false);
    });
    return () => { generation.current++; reviewedDraft.current = undefined; off(); };
  }, [c]);

  const browse = async (cursor?: SharedActionCursor) => {
    const current = ++generation.current;
    const destination = c.playbooks.portalTarget();
    if (!destination) return;
    setOptions(undefined); setCandidate(undefined); setError(undefined); setBusy(true);
    try {
      const page = await c.playbooks.sharedActionOptions(destination, cursor);
      if (current === generation.current) setOptions(page);
    } catch (e) { if (current === generation.current) setError(msg(e)); }
    finally { if (current === generation.current) setBusy(false); }
  };
  const inspect = async (option: SharedActionOption) => {
    const current = ++generation.current;
    const destination = c.playbooks.portalTarget();
    if (!destination) return;
    setCandidate(undefined); setError(undefined); setBusy(true);
    try {
      const preview = await c.playbooks.reviewSharedAction(destination, option);
      if (current === generation.current) setCandidate({ target: destination, option, preview });
    } catch (e) { if (current === generation.current) setError(msg(e)); }
    finally { if (current === generation.current) setBusy(false); }
  };

  const edit = <T,>(set: (f: (x: T[]) => T[]) => void, i: number, patch: Partial<T>) => { set((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x))); draftEdited(); };

  const checkSelected = async (captured: PlaybookDraft, destination?: PlaybookPortalTarget) => {
    if (!selected) return captured;
    if (!destination || destination.key !== selected.target.key || destination.author !== selected.target.author) {
      throw new Error("The action was reviewed in a different Portal project or account.");
    }
    const expected = attachSharedAction(captured, selected.preview);
    const liveAction = await c.playbooks.reviewSharedAction(selected.target, selected.option);
    const fresh = attachSharedAction(captured, liveAction);
    if (fresh.sharedAction?.contractHash !== expected.sharedAction?.contractHash) throw new Error("The action changed. Review its exact revision again.");
    return fresh;
  };

  const preview = async () => {
    if (saving.current) return;
    const current = ++generation.current;
    pendingPreview.current = current;
    setError(undefined); setBusy(true); clearDraft();
    const destination = c.playbooks.portalTarget();
    try {
      const captured = await c.playbooks.capture(run.id, {
        params: params.filter((p) => p.name.trim()).map(toParam),
        reviewPoints: points.map((p, i) => ({ id: `rp${i + 1}`, name: p.name.trim(), afterStep: p.afterStep, holds: p.holds })),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(summary.trim() ? { summary: summary.trim() } : {}),
        ...(outcome.trim() ? { outcome: outcome.trim() } : {}),
      });
      if (current !== generation.current) return;
      const method = await checkSelected(captured, destination);
      if (current !== generation.current) return;
      if (destination) c.playbooks.requirePortalTarget(destination);
      reviewedDraft.current = method;
      setReviewedIn(destination);
      setDraft(method);
    } catch (e) { if (current === generation.current) setError(msg(e)); }
    finally {
      if (pendingPreview.current === current) pendingPreview.current = undefined;
      if (current === generation.current) setBusy(false);
    }
  };
  const publish = async () => {
    if (!draft || reviewedDraft.current !== draft || saving.current) return;
    const current = ++generation.current;
    const reviewedEdit = edits.current;
    saving.current = true;
    setError(undefined); setBusy(true);
    try {
      if (reviewedIn) c.playbooks.requirePortalTarget(reviewedIn);
      const checked = draft.sharedAction ? await checkSelected(draft, reviewedIn) : draft;
      if (current !== generation.current || reviewedDraft.current !== draft) return;
      if (draft.sharedAction?.contractHash !== checked.sharedAction?.contractHash) throw new Error("Review the shared action again before saving.");
      const rev = await c.playbooks.publish(checked, { ...(target ? { id: target } : {}), ...(note.trim() ? { note } : {}) });
      if (current !== generation.current) return;
      if (edits.current !== reviewedEdit) {
        // The saved revision is real, but the author has a different draft on screen now.
        clearDraft();
        setSavedWhileEditing(rev);
        return;
      }
      setSavedIn(reviewedIn);
      setPublished(rev); onDone?.(rev);
    } catch (e) { if (current === generation.current) setError(msg(e)); }
    finally { saving.current = false; if (current === generation.current) setBusy(false); }
  };

  if (published) {
    return <>
      <Banner tone="ok" role="status" attrs={{ "data-pb": "published" }}>Saved "{published.title}" as revision {published.revision} on this device.</Banner>
      {savedIn && <PortalPlaybookShare c={c} rev={published} savedIn={savedIn} />}
    </>;
  }
  const stepOpts = steps.map((s, i) => ({ value: s.id, label: `After step ${i + 1}: ${s.text.slice(0, 50)}` }));
  const savedChoice = savedWhileEditing && !existing.some((item) => item.id === savedWhileEditing.id && item.latest >= savedWhileEditing.revision)
    ? savedWhileEditing : undefined;
  return (
    <section class="pb-form" aria-label="Save as playbook">
      {savedWhileEditing && <Banner tone="ok" role="status">Saved "{savedWhileEditing.title}" as revision {savedWhileEditing.revision}. Your newer edits are still here. Preview them before saving.</Banner>}
      <Section title="Save as playbook" sub="Only the method is kept: the approved plan, the inputs you mark, the tools it used and its review points. Not your chat, files or permissions.">
        <Field label="Title" value={title} onInput={(v) => { setTitle(v); draftEdited(); }} />
        <TextArea label="Summary" rows={2} value={summary} onInput={(v) => { setSummary(v); draftEdited(); }} />
        <Field label="Result" placeholder="Leave the result as a draft for review. Do not publish, send or share it." value={outcome} onInput={(v) => { setOutcome(v); draftEdited(); }} />
      </Section>
      <Section title="Inputs" sub="Name each value someone should supply fresh. Where this run's value appears in a step it becomes a placeholder." right={<Button size="sm" icon="plus" onClick={() => { setParams((x) => [...x, blankParam()]); draftEdited(); }}>Add input</Button>}>
        {params.map((p, i) => (
          <fieldset key={i} aria-label={`Input ${i + 1}`} class="pb-box">
            <div style={{ display: "flex", gap: "var(--sp-15)" }}>
              <Field ariaLabel={`Input ${i + 1} name`} placeholder="name (brief_a)" value={p.name} onInput={(v) => edit(setParams, i, { name: v })} />
              <Select<PlaybookParamType> ariaLabel={`Input ${i + 1} type`} value={p.type} options={[{ value: "brief", label: "Brief" }, { value: "text", label: "Text" }, { value: "choice", label: "Choice" }]} onChange={(v) => edit(setParams, i, { type: v })} width={110} />
              <Button size="sm" kind="ghost" icon="trash" label={`Remove input ${i + 1}`} onClick={() => { setParams((x) => x.filter((_, j) => j !== i)); draftEdited(); }} />
            </div>
            <Field ariaLabel={`Input ${i + 1} label`} placeholder="Label people see" value={p.label} onInput={(v) => edit(setParams, i, { label: v })} />
            {p.type === "brief" ? (
              <>
                <Field ariaLabel={`Input ${i + 1} value title`} placeholder="This run's brief title" value={p.title} onInput={(v) => edit(setParams, i, { title: v })} />
                <TextArea ariaLabel={`Input ${i + 1} value body`} placeholder="This run's brief text" rows={2} value={p.body} onInput={(v) => edit(setParams, i, { body: v })} />
              </>
            ) : (
              <Field ariaLabel={`Input ${i + 1} value`} placeholder="This run's value" value={p.text} onInput={(v) => edit(setParams, i, { text: v })} />
            )}
            {p.type === "choice" && <Field ariaLabel={`Input ${i + 1} options`} placeholder="Options, comma separated" value={p.options} onInput={(v) => edit(setParams, i, { options: v })} />}
            <Checkbox checked={p.required} label="Required" onChange={(v) => edit(setParams, i, { required: v })} />
          </fieldset>
        ))}
      </Section>
      <Section title="Review points" sub="The run stops for the runner's approval here before any later step that changes something." right={steps.length > 0 && <Button size="sm" icon="plus" onClick={() => { setPoints((x) => [...x, { name: "", afterStep: steps[0]?.id ?? "", holds: ["external", "destructive"] }]); draftEdited(); }}>Add review point</Button>}>
        {points.length === 0 && <div class="pb-sub">None. Add one after the step whose result someone should check.</div>}
        {points.map((p, i) => (
          <fieldset key={i} aria-label={`Review point ${i + 1}`} class="pb-box">
            <div style={{ display: "flex", gap: "var(--sp-15)" }}>
              <Field ariaLabel={`Review point ${i + 1} name`} placeholder="Review the decision note" value={p.name} onInput={(v) => edit(setPoints, i, { name: v })} />
              <Button size="sm" kind="ghost" icon="trash" label={`Remove review point ${i + 1}`} onClick={() => { setPoints((x) => x.filter((_, j) => j !== i)); draftEdited(); }} />
            </div>
            <Select ariaLabel={`Review point ${i + 1} step`} value={p.afterStep} options={stepOpts} onChange={(v) => edit(setPoints, i, { afterStep: v })} />
            <div style={{ display: "flex", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              {(["local", "external", "destructive"] as const).map((h) => (
                <Checkbox key={h} checked={p.holds.includes(h)} label={`Hold: ${HOLD_WORDS[h]}`} onChange={(on) => edit(setPoints, i, { holds: on ? [...p.holds, h] : p.holds.filter((x) => x !== h) })} />
              ))}
            </div>
          </fieldset>
        ))}
      </Section>
      {c.playbooks.portalTarget() && <Section title="Optional shared action" sub="Pin one action another workspace shared with this project. It adds no permissions and stays review-only for now.">
        <Button size="sm" disabled={busy} onClick={() => void browse()}>Browse shared actions</Button>
        {options && <div class="pb-flow">
          {!options.offered.length && <p>No actions are shared with this project’s workspace.</p>}
          {options.offered.map(row => <Button size="sm" key={JSON.stringify([row.ownerTeamId, row.revision])} disabled={busy}
            onClick={() => void inspect(row)}>Review {row.ownerTeamName} · revision {row.revision}</Button>)}
          {options.next && <Button size="sm" disabled={busy} onClick={() => void browse(options.next ?? undefined)}>Next shared actions</Button>}
        </div>}
        {candidate && <div class="pb-flow" aria-label="Reviewed shared action contract">
          <strong>{candidate.option.ownerTeamName} · revision {candidate.option.revision}</strong>
          <p>{candidate.preview.contract.description} Input: {candidate.preview.contract.input}. Output: {candidate.preview.contract.output}.
            Side effect: {candidate.preview.contract.sideEffect}. Required permission: {candidate.preview.contract.scope}.</p>
          <Button size="sm" disabled={busy} onClick={() => { setSelected(candidate); draftEdited(); setCandidate(undefined); }}>Pin this action revision</Button>
        </div>}
        {selected && <div class="pb-flow">Selected: {selected.option.ownerTeamName} · revision {selected.option.revision}{" "}
          <Button size="sm" disabled={busy} onClick={() => { setSelected(undefined); draftEdited(); }}>Remove selected action</Button></div>}
      </Section>}
      <ErrorNote error={error} />
      {draft && (
        <Section title="Preview" sub="Review this method before saving it locally. Portal sharing is a separate step.">
          <ol class="pb-steps" data-pb="draft-steps">{draft.steps.map((s) => <li key={s.id}>{s.text}</li>)}</ol>
          <div class="pb-sub">Tools pinned: {draft.tools.map((t) => t.action).join(", ") || "none"}</div>
          {draft.sharedAction && <div>Shared action pinned: {selected?.option.ownerTeamName} · revision {draft.sharedAction.revision} · {draft.sharedAction.contractHash.slice(0, 8)}.</div>}
          <Select ariaLabel="Save as" value={target} options={[{ value: "", label: "A new playbook" },
            ...existing.filter((p) => p.id !== savedChoice?.id).map((p) => ({ value: p.id, label: `Revision ${p.latest + 1} of ${p.title}` })),
            ...(savedChoice ? [{ value: savedChoice.id, label: `New revision of ${savedChoice.title}` }] : []),
          ]} onChange={(value) => { edits.current++; setTarget(value); }} />
          <Field label="What changed (optional)" value={note} onInput={(value) => { edits.current++; setNote(value); }} />
        </Section>
      )}
      <div class="pb-flow">
        <Button disabled={busy} onClick={() => void preview()}>Preview</Button>
        {draft && <Button kind="primary" disabled={busy} onClick={() => void publish()}>Save locally</Button>}
      </div>
    </section>
  );
}

/** The stand-alone view never loads the Agent controller, run library or Portal listing. */
export function AgentPlaybookChecks({ mini }: { mini: Mini }) {
  const [scope, setScope] = useState(() => playbookScopeKey(mini));
  useEffect(() => {
    const refresh = () => setScope(playbookScopeKey(mini));
    const unwatch = watchPlaybookScope(mini, refresh);
    refresh();
    return unwatch;
  }, [mini]);
  return <PlaybookChecksScope key={scope} mini={mini} />;
}

function PlaybookChecksScope({ mini }: { mini: Mini }) {
  const [playbooks] = useState(() => {
    const workspace = mini.context?.workspace;
    return new PlaybookActions({
      mini, store: { getRun: async () => undefined }, catalog: () => [], mode: () => "read",
      kv: {
        get: key => mini.kv.get(key, workspace),
        set: async () => { throw new Error("Playbook checks do not save methods."); },
        compareExchange: async (key, before, after) => await mini.kv.compareExchange?.(key, before, after, workspace) === true,
      },
    });
  });
  // Stable across async state changes in the child checks.
  const [c] = useState(() => ({ playbooks }));
  if (!mini.context?.workspace || !playbooks.portalTarget(false)) return <Empty icon="clock" title="Open a Portal project"
    sub="Playbook checks are saved for the original project and account." />;
  return <div class="pb-page">
    <Section title="Playbook checks" sub="Check original results without sharing or running anything again." />
    <PendingPortalPublication c={c} checkOnly />
    <PendingFixtureChecks c={c} showEmpty />
  </div>;
}

function PendingFixtureChecks({ c, showEmpty = false }: { c: Pick<PlaybookUi, "playbooks">; showEmpty?: boolean }) {
  const [rows, setRows] = useState<FixtureCheckItem[]>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const [checking, setChecking] = useState(false);
  const live = useRef(false);
  useEffect(() => {
    let mounted = true;
    live.current = true;
    c.playbooks.pendingFixtureChecks().then(
      found => { if (mounted) setRows(found); },
      problem => { if (mounted) setError(msg(problem)); },
    );
    return () => { mounted = false; live.current = false; };
  }, [c]);

  const confirm = async (row: FixtureCheckItem) => {
    if (busy.current || !live.current) return;
    busy.current = true; setChecking(true); setNotice(""); setError(undefined);
    try {
      const result = await c.playbooks.checkIndexedRehearsal(row);
      if (!live.current) return;
      if (result) {
        setRows(previous => previous?.filter(item => item.checkId !== row.checkId));
        setNotice(`Rehearsal confirmed. Action revision ${result.revision} · ${result.value}`);
      } else {
        setNotice("Result not confirmed. The check is still saved; Mini did not run the action again.");
      }
    } catch (problem) {
      if (live.current) setError(msg(problem));
    } finally {
      busy.current = false;
      if (live.current) setChecking(false);
    }
  };

  if (!rows?.length && !notice && !error) return showEmpty ? <p class="muted">{rows
    ? "No saved action checks found in this project." : "Looking for saved action checks…"}</p> : null;
  return <Section title="Saved action checks" sub="Check the original result without starting another rehearsal.">
    <ErrorNote error={error} />
    {/* Always there for a screen reader, and no line of its own while it has nothing to say. */}
    <p role="status" class={notice ? undefined : "visually-hidden"}>{notice}</p>
    <ul class="pb-shared" aria-label="Pending rehearsals">
      {rows?.map(row => <li key={row.checkId}>
        <span class="pb-row-text">{row.playbookId} · Revision {row.revision}</span>{" "}
        <Button size="sm" disabled={checking} label={`Check rehearsal for ${row.playbookId}, revision ${row.revision}, publisher ${row.publisherId}`}
          onClick={() => void confirm(row)}>Check rehearsal result</Button>
      </li>)}
    </ul>
  </Section>;
}

function PendingPortalPublication({ c, checkOnly = false }: { c: Pick<PlaybookUi, "playbooks">; checkOnly?: boolean }) {
  const [pending, setPending] = useState<Awaited<ReturnType<PlaybookActions["pendingPortalShare"]>>>();
  const [problem, setProblem] = useState<string>();
  const [readState, setReadState] = useState<"loading" | "retrying" | "ready" | "failed">("loading");
  const retryRead = useRef<() => void>();
  useEffect(() => {
    let live = true, reading = false, failed = false;
    const read = async (retrying = false) => {
      if (!live || reading || (retrying && !failed)) return;
      reading = true; failed = false;
      setPending(undefined); setProblem(undefined); setReadState(retrying ? "retrying" : "loading");
      try {
        const value = await c.playbooks.pendingPortalShare(!checkOnly);
        if (live) { setPending(value); setReadState("ready"); }
      } catch (error) {
        if (live) {
          failed = true;
          setProblem(msg(error) || "Mini could not read the saved publication check.");
          setReadState("failed");
        }
      } finally { reading = false; }
    };
    const retry = () => void read(true);
    retryRead.current = retry;
    void read();
    return () => { live = false; if (retryRead.current === retry) retryRead.current = undefined; };
  }, [c, checkOnly]);
  if (readState === "failed") return <><ErrorNote error={problem} />
    <Button size="sm" onClick={() => retryRead.current?.()}>Retry saved publication check</Button></>;
  if (readState === "retrying") return <p class="muted" role="status">Looking for the saved publication check again…</p>;
  if (!pending) return checkOnly ? <p class="muted">{readState === "ready"
    ? "No saved publication check found in this project." : "Looking for a saved publication check…"}</p> : null;
  return <Section title="Saved publication check" sub={pending.local
    ? `${pending.local.rev.title} · Revision ${pending.receipt.revision}` : `Revision ${pending.receipt.revision}`}>
    {pending.local && !checkOnly
      ? <PortalPlaybookShare c={c} rev={pending.local.rev} savedIn={pending.target} pendingReview={pending.local.review} />
      : <ReadOnlyPublicationCheck c={c} pending={pending} checkOnly={checkOnly} />}
  </Section>;
}

function ReadOnlyPublicationCheck({ c, pending, checkOnly = false }: {
  c: Pick<PlaybookUi, "playbooks">; checkOnly?: boolean; pending: NonNullable<Awaited<ReturnType<PlaybookActions["pendingPortalShare"]>>>;
}) {
  const busy = useRef(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [missing, setMissing] = useState(false);
  const check = async (dismissing = false) => {
    if (busy.current || (dismissing && (checkOnly || !missing))) return;
    busy.current = true; setChecking(true); setMissing(false); setNotice(""); setProblem(undefined);
    try {
      const status = dismissing ? await c.playbooks.dismissMissingPortalShare(pending)
        : (await c.playbooks.checkPendingPortalShare(pending)).status;
      setNotice(status === "active" ? `Portal confirms shared revision ${pending.receipt.revision}. Nothing was shared again.`
        : status === "retired" ? `Portal has retired revision ${pending.receipt.revision}. Nothing was shared again.`
        : status === "dismissed" ? "Dismissed the check on this device. Nothing was changed in Portal."
        : checkOnly ? "Publication not confirmed. The check is still saved."
        : "Portal did not find this revision. You can dismiss the check on this device without changing Portal.");
      setConfirmed(status !== "not_found");
      setMissing(status === "not_found");
    } catch (e) { setProblem(msg(e)); }
    finally { busy.current = false; setChecking(false); }
  };
  return <>
    <p>{checkOnly ? "Check the exact revision without sharing it again."
      : "The local method is unavailable. You can check the exact revision without sharing it again."}</p>
    <ErrorNote error={problem} />
    {notice && <p role="status">{notice}</p>}
    {!confirmed && <Button kind="primary" disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check publication"}</Button>}
    {missing && !checkOnly && <Button disabled={checking} onClick={() => void check(true)}>Dismiss local check</Button>}
  </>;
}

function PortalPlaybookShare({ c, rev, savedIn, pendingReview }: {
  c: Pick<PlaybookUi, "playbooks">; rev: PlaybookRevision; savedIn: PlaybookPortalTarget; pendingReview?: PlaybookShareReview;
}) {
  const [review, setReview] = useState<PlaybookShareReview | undefined>(pendingReview);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState<string>();
  const [result, setResult] = useState<"ready" | "uncertain" | "active" | "retired" | "not_found">(pendingReview ? "uncertain" : "ready");
  const sending = useRef(false);
  const open = () => {
    setProblem(undefined);
    try { setReview(c.playbooks.reviewPortalShare(rev, savedIn)); }
    catch (e) { setProblem(msg(e)); }
  };
  const submit = async (checking: boolean) => {
    if (!review || sending.current || result !== (checking ? "uncertain" : "ready")) return;
    sending.current = true;
    setBusy(true); setProblem(undefined);
    try {
      if (checking) {
        const checked = await c.playbooks.checkPortalShare(review);
        if (checked.status === "not_found" && !checked.retryAttempt) throw new Error("The local method is needed to review sharing again.");
        setRetryAttempt(checked.status === "not_found" ? checked.retryAttempt : undefined);
        setResult(checked.status);
      } else { await c.playbooks.shareToPortal(review, retryAttempt); setResult("active"); }
    } catch (e) { setRetryAttempt(undefined); setResult("uncertain"); setProblem(msg(e)); }
    finally { sending.current = false; setBusy(false); }
  };
  if (result === "active") return <p role="status">Shared revision {rev.revision} with members who can access {savedIn.projectName}.</p>;
  if (result === "retired") return <p role="status">Portal has retired revision {rev.revision}. Nothing was shared again.</p>;
  return <>
    <ErrorNote error={problem} />
    {!review ? <Button onClick={open}>Review Portal sharing</Button> : (
      <Section title="Share this revision" sub={`Only members who can access ${review.target.projectName} can open it. Review all method text and defaults below before sharing. The source run, local note and permissions are not included.`}>
        <section aria-label="Exact method shared with Portal">{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long method scrolls here, and must be reachable to scroll from the keyboard */}
          <pre class="mem-file pb-method" tabIndex={0}>{review.body}</pre></section>
        {result === "uncertain" ? <>
          <p>The local revision is still saved. Check the exact Portal revision without sharing it again.</p>
          <Button kind="primary" disabled={busy} onClick={() => void submit(true)}>{busy ? "Checking…" : "Check publication"}</Button>
        </> : result === "not_found" ? <>
          <p role="status">Portal did not find this exact revision. Nothing was shared again.</p>
          <Button onClick={() => {
            try { c.playbooks.requirePortalTarget(review.target); setResult("ready"); }
            catch (e) { setResult("uncertain"); setProblem(msg(e)); }
          }}>Review sharing again</Button>
        </> : <div class="pb-flow">
          <Button kind="ghost" disabled={busy} onClick={() => {
            if (pendingReview || retryAttempt) { setResult("uncertain"); setRetryAttempt(undefined); }
            else setReview(undefined);
            setProblem(undefined);
          }}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={() => void submit(false)}>{busy ? "Sharing…" : "Share with project"}</Button>
        </div>}
      </Section>
    )}
  </>;
}

// ------------------------------------------------------------------------------------------------- on a run

function PinnedPortalRevision({ c, reference }: { c: PlaybookUi; reference: PlaybookRef }) {
  const [, refresh] = useState(0);
  useEffect(() => c.playbooks.onPortalScopeChange(() => refresh((n) => n + 1)), [c]);
  const target = c.playbooks.portalTarget(false);
  if (!reference.portalPublisherId || !target || target.projectId !== reference.projectId) {
    return <p>Open this run’s Portal project to check its shared revision.</p>;
  }
  const entry = { projectId: reference.projectId, publisherId: reference.portalPublisherId,
    playbookId: reference.id, revision: reference.revision, methodHash: reference.hash, title: reference.title };
  return <PinnedPortalRevisionStatus c={c} target={target} entry={entry}
    key={JSON.stringify([target.key, target.account, target.author, entry.publisherId, entry.playbookId, entry.revision, entry.methodHash])} />;
}

function PinnedPortalRevisionStatus({ c, target, entry }: {
  c: PlaybookUi; target: PlaybookPortalTarget; entry: PortalPlaybookEntry;
}) {
  const [status, setStatus] = useState<"active" | "retired">();
  const [successor, setSuccessor] = useState<PortalPlaybookSuccessor>();
  const [selection, setSelection] = useState<SharedPlaybookSelection>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const check = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setStatus(undefined); setSuccessor(undefined); setError(undefined);
    try {
      const result = await c.playbooks.readPortalPlaybook(target, entry);
      if (!mounted.current) return;
      setStatus(result.kind);
      if (result.kind === "retired") setSuccessor(result.successor);
    } catch (e) {
      if (mounted.current) setError(`Could not check the pinned Portal revision. ${msg(e)}`);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return <section class="pb-flow" aria-label="Pinned Portal revision status">
    <ErrorNote error={error} />
    {!selection && <Button size="sm" kind="ghost" disabled={busy} onClick={() => void check()}>
      {busy ? "Checking pinned revision…" : "Check pinned Portal revision"}
    </Button>}
    {status === "active" && <p role="status">This exact pinned revision is still available.</p>}
    {status === "retired" && <>
      <p role="status">This pinned revision was retired. This run stays on that revision.</p>
      <SuccessorNotice successor={successor} />
      {!selection && successor?.status === "available" && successor.comparison &&
        <Button size="sm" onClick={() => setSelection({ target, entry: successor.entry, recommendedFrom: entry })}>
          Check recommended revision
        </Button>}
      {selection && <PlaybookRunForm c={c} shared={selection}
        index={{ projectId: selection.entry.projectId, id: selection.entry.playbookId, title: selection.entry.title,
          latest: selection.entry.revision, updatedAt: 0 }}
        onBack={() => setSelection(undefined)} onStarted={() => setSelection(undefined)} />}
    </>}
  </section>;
}

/** A finished run that can be saved as a playbook: the button, then the form in its place. */
function CaptureSide({ c, run }: { c: PlaybookUi; run: Run }) {
  const [capturing, setCapturing] = useState(false);
  const box = useRef<HTMLElement>(null);
  // The button goes as the form comes, and so do the form's own (Remove input, Pin this action): the keyboard stays in here.
  useKeepFocusNear(box);
  return <section ref={box} class="run-side pb-side" aria-label="Playbook">{capturing ? <CapturePlaybook c={c} run={run} />
    : <Button size="sm" icon="book" onClick={() => setCapturing(true)}>Save as playbook</Button>}</section>;
}

export function PlaybookRunPanel({ c: host, run }: { c: PlaybookHost; run: Run }) {
  const capturable = !run.playbook && run.status === "done" && !!run.plan && (run.plan.status === "approved" || run.plan.status === "executing" || run.plan.status === "completed");
  // Only a playbook run, or a run that could be saved as one, asks for the playbook actions: any other run loads nothing.
  const { ui: c, loadError, retry } = usePlaybookUi(host, !!run.playbook || capturable);
  const [review, setReview] = useState<PlaybookReview | undefined>();
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    if (!run.playbook || !c) return;
    let live = true;
    c.playbooks.review(run).then((r) => live && setReview(r), (e) => live && setError(msg(e)));
    return () => { live = false; };
  }, [c, run.id, run.playbook?.revision, run.status]);

  if (!run.playbook) {
    if (!capturable) return null;
    if (!c) return loadError ? <section class="run-side pb-side" aria-label="Playbook"><LoadFailed error={loadError} retry={retry} /></section> : null;
    if (!c.playbooks.canPublish()) return null;
    return <CaptureSide c={c} run={run} />;
  }
  const ref = run.playbook;
  return (
    <section class="run-side pb-side" aria-label="Playbook" data-pb="run-panel">
      <div class="cap">{ref.portalPublisherId ? "Shared Portal playbook" : "Playbook"}</div>
      {ref.portalPublisherId && <div class="muted">Publisher ID: {ref.portalPublisherId}</div>}
      <div class="pb-row-title">{ref.title}</div>
      <div class="pb-sub">Revision {ref.revision} (pinned) · {ref.hash.slice(0, 8)}</div>
      {c && ref.portalPublisherId && <PinnedPortalRevision c={c} reference={ref} />}
      <ErrorNote error={error} />
      {!c && loadError && <LoadFailed error={loadError} retry={retry} />}
      {review && (
        <>
          {review.reviewPoints.length > 0 && (
            <ul class="pb-items" aria-label="Review points">
              {review.reviewPoints.map((r) => <li key={r.id}>{r.name} <Pill kind={r.reached ? "ok" : "neutral"}>{r.reached ? "Reached" : "Not reached"}</Pill></li>)}
            </ul>
          )}
          {review.drafts.length > 0 && <div class="pb-sub">Drafts: {review.drafts.join(", ")}</div>}
          {review.sentOrPublished.length > 0 && <Banner tone="warn" role="alert">Sent or published: {review.sentOrPublished.join(", ")}</Banner>}
          {review.offPlaybook.length > 0 && <Banner tone="warn" role="alert">Used tools outside the playbook: {review.offPlaybook.join(", ")}</Banner>}
          {review.upgradeAvailable && (
            <div class="pb-upgrade" data-pb="upgrade">
              <Pill kind="agent" icon="up">Revision {review.upgradeAvailable.latest} is out</Pill>
              <ul class="pb-items pb-changes">{review.upgradeAvailable.changes.map((x, i) => <li key={i}>{x}</li>)}</ul>
              <div class="pb-sub">This run stays on revision {ref.revision}. Start a new run from Playbooks to use the latest.</div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
