// "Search this project" (Prompt 24): a tab in the project sheet. Searches only this project's shared task titles,
// published notes and research packets (PORTAL_API § Search this project). Every result says where it came from and
// whether it is historical; opening one or sending picked ones to the Agent rechecks them first, so nothing revoked,
// hidden or moved since the search is shown or handed over. Above them, as one types, stands what the team is working from
// (TeamItems.tsx): opened in its own app like everywhere else, and never picked for the Agent, whose recheck knows portal records only.
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, KV, Pill, Section, Who, ago } from "@mini/kit";
import * as api from "../portal";
import { mini, toPortalError } from "../host";
import { EmptyState, Note, SaysFound, toast } from "../kitx";
import { AGENT_APP } from "../bots";
import { viewOfSnapshot } from "../collab";
import {
  MAX_AGENT_SOURCES, SOURCE_LABEL, agentHandoff, cleanQuery, currentOf, prunePicks, recheck, togglePick,
  type Checked, type Dropped, type ProjectSearch as SearchData, type SearchResult,
} from "../projectsearch";
import { useSession } from "../session";
import { TEAM_LIMIT, findRows, itemText, placesOf } from "../teamItems";
import { bare, fmtTime } from "../util";
import { SnapshotBody } from "./Shared";
import { ItemRows, NotChecked, rowOf, useTeamItems } from "./TeamItems";

const ICON = { task: "check", note: "doc", packet: "book" } as const;

export function ProjectSearch(props: { projectId: string; projectName: string }) {
  const s = useSession();
  return <SearchView key={JSON.stringify([s.account, s.me.user.id, s.org.id, props.projectId])} {...props} />;
}

const GONE = "You no longer have access to this project.";

/** What the team is working from here whose title or note holds the words typed. The project's Home has mostly read it already, and that serves however old it is; else it is read once something is typed. */
function useWorkingFrom(projectId: string, q: string) {
  const s = useSession(), id = bare(projectId), typed = q.trim() !== "";
  const at = placesOf(s.org.workspaces).filter((p) => p.place.kind === "project" && p.place.id === id);
  const asked = useRef(false);
  if (typed) asked.current = true;
  const { reads, failed, loading, again } = useTeamItems(at, at.length > 0 && asked.current, Infinity);
  const rows = typed ? (reads ?? []).flatMap(({ read }) => findRows(read.items, q, itemText).map((i) => rowOf(i, read))) : [];
  return { rows, failed: typed && failed, loading, again };
}

function SearchView({ projectId, projectName }: Parameters<typeof ProjectSearch>[0]) {
  const resultDetailId = useId();
  const [q, setQ] = useState("");
  const [data, setData] = useState<SearchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Said by the Portal, and true until it answers a search again: nothing of the project is shown meanwhile.
  const [gone, setGone] = useState(false);
  const working = useWorkingFrom(projectId, q);
  const [picked, setPicked] = useState<string[]>([]);
  const currentPicks = useRef<string[]>([]);
  const choosePicks = (next: string[]) => { currentPicks.current = next; setPicked(next); };
  const [dropped, setDropped] = useState<Dropped[]>([]);
  const [open, setOpen] = useState<Checked | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchingRevision, setSearchingRevision] = useState<number>();
  const resultRevision = useRef<number>();
  const previewFocus = useRef<{ button: HTMLButtonElement; result: Checked; revision: number; account: string; workspace?: string }>();
  const pending = useRef<{ kind: "preview" | "agent" }>();
  const searchOwner = useRef<AbortController>();
  const composingQuery = useRef(false);
  const query = useRef({ text: "", revision: 0 });
  const setQuery = (text: string) => {
    const previous = query.current;
    const changed = cleanQuery(text) !== cleanQuery(previous.text);
    query.current = { text, revision: previous.revision + Number(changed) };
    setQ(text);
    if (changed) {
      searchOwner.current?.abort();
      searchOwner.current = undefined;
      setSearchingRevision(undefined);
      // Editing abandons a read-only preview, never an Agent handoff that may already have opened.
      if (pending.current?.kind === "preview") { pending.current = undefined; setBusy(false); }
      setData(null); choosePicks([]); setDropped([]); setError(null); setOpen(null);
    }
  };
  const once = async (kind: "preview" | "agent", fn: () => Promise<void>) => {
    if (!active.current || pending.current || searchOwner.current || composingQuery.current) return;
    const owner = { kind };
    pending.current = owner;
    setBusy(true);
    try { await fn(); } finally {
      if (pending.current === owner) { pending.current = undefined; if (active.current) setBusy(false); }
    }
  };

  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; searchOwner.current?.abort(); searchOwner.current = undefined; };
  }, []);

  const deps = (query: string, stillHere: () => boolean) => ({
    search: async () => {
      const fresh = await api.projectSearch(projectId, query);
      // A retired revision must not start a new body read when its initial verification finally returns.
      if (!stillHere()) throw new Error("Search changed.");
      return fresh;
    },
    snapshot: api.snapshot, task: api.task,
  });

  const current = (revision: number) => active.current && !composingQuery.current && query.current.revision === revision;

  const search = async () => {
    if (!active.current || pending.current || searchOwner.current || composingQuery.current) return;
    const { text, revision } = query.current;
    const owner = new AbortController();
    searchOwner.current = owner;
    const account = api.getAccount();
    const workspace = mini.context?.workspace;
    const ownsSearch = () => searchOwner.current === owner && current(revision) &&
      api.getAccount() === account && mini.context?.workspace === workspace;
    setSearchingRevision(revision);
    setError(null); setDropped([]);
    try {
      const r = await api.projectSearch(projectId, cleanQuery(text), owner.signal);
      if (!ownsSearch()) return;
      resultRevision.current = revision;
      setData(r); setGone(false);
      choosePicks(prunePicks(currentPicks.current, r.results));
    } catch (e: any) {
      if (!ownsSearch()) return;
      const failure = toPortalError(e);
      const retryable = ["network_error", "upstream_error", "timeout"].includes(failure.code) ||
        failure.status === 502 || failure.status === 503 || failure.status === 504;
      setData(null);
      // An interrupted refresh hides old results. Keep only the picks for this query until a fresh result can prune them.
      if (!retryable) choosePicks([]);
      setGone(failure.code === "not_found");
      setError(failure.code === "not_found" ? GONE :
        retryable && currentPicks.current.length ? `${failure.message} Search again to recover picks that are still available.` : failure.message);
    } finally {
      if (searchOwner.current === owner) {
        searchOwner.current = undefined;
        if (active.current) setSearchingRevision(undefined);
      }
    }
  };

  /** Recheck the given results; show anything dropped and refresh the list from the fresh search. */
  const checked = async (rs: SearchResult[], stillHere = () => true, beforeRefresh?: () => void):
    Promise<{ ok: Checked[]; view: SearchData } | null> => {
    const { text, revision } = query.current;
    try {
      const r = await recheck(rs, projectId, deps(cleanQuery(text), () => current(revision) && stillHere()));
      if (!current(revision) || !stillHere()) return null;
      if (!r.fresh) {
        setData(null); choosePicks([]); setOpen(null); setDropped([]);
        setGone(true); setError(GONE);
        return null;
      }
      const omitted = new Set(r.dropped.map(({ result }) => result.id));
      const safeLink = (result: SearchResult) => result.supersededBy && omitted.has(result.supersededBy)
        ? { ...result, supersededBy: null } : result;
      const results = r.fresh.results.filter(result => !omitted.has(result.id)).map(safeLink);
      const view = { ...r.fresh, results, total: r.fresh.total - (r.fresh.results.length - results.length) };
      beforeRefresh?.();
      setDropped(r.dropped);
      setData(view); choosePicks(prunePicks(currentPicks.current, results));
      return { ok: r.ok.map(source => ({ ...source, result: safeLink(source.result) })), view };
    } catch (e: any) {
      if (current(revision) && stillHere()) toast(e?.message ?? String(e), "error");
      return null;
    }
  };

  useLayoutEffect(() => {
    const focus = previewFocus.current;
    previewFocus.current = undefined;
    if (!focus || open !== focus.result || focus.revision !== query.current.revision ||
      focus.account !== api.getAccount() || focus.workspace !== mini.context?.workspace) return;
    const { button } = focus;
    const doc = button.ownerDocument;
    // Row movement can drop focus during the refresh, before Dialog captures its return target.
    if (button.isConnected && !button.closest("[inert]") && doc.hasFocus() && doc.activeElement === doc.body)
      button.focus({ preventScroll: true });
  }, [open]);

  const openOne = (r: SearchResult, event: MouseEvent) => {
    const target = event.currentTarget;
    const keyboard = event.detail === 0 && target instanceof HTMLButtonElement &&
      target.ownerDocument.hasFocus() && target.ownerDocument.activeElement === target;
    return once("preview", async () => {
      const revision = query.current.revision;
      const account = api.getAccount();
      const workspace = mini.context?.workspace;
      if (!data?.results.includes(r) || revision !== resultRevision.current) return;
      let opener: HTMLButtonElement | undefined;
      const result = await checked([r], undefined, () => {
        if (keyboard && target.ownerDocument.activeElement === target) opener = target;
      });
      const exact = result?.ok[0];
      if (!current(revision) || !exact) return;
      if (opener) previewFocus.current = { button: opener, result: exact, revision, account, workspace };
      setOpen(exact);
    });
  };

  const toAgent = () => once("agent", async () => {
    const revision = query.current.revision;
    if (!data || revision !== resultRevision.current) return;
    const rs = data.results.filter((r) => currentPicks.current.includes(r.id));
    if (!rs.length) return;
    const workspace = mini.context?.workspace;
    const stillHere = () => current(revision) && mini.context?.workspace === workspace;
    const result = await checked(rs, stillHere);
    if (!stillHere() || !result) return;
    const { ok, view } = result;
    if (!ok.length) { toast("None of the picked results can be shared any more.", "error"); return; }
    const h = agentHandoff(ok, view.project, view.results);
    try {
      await mini.ui.openView({ app: AGENT_APP, view: "main", slot: "full-page", params: h });
      if (stillHere()) toast(ok.length < rs.length ? `Opened the Agent with ${ok.length} of ${rs.length} picked sources.` : "Opened the Agent. Review the prompt before sending.");
    } catch {
      if (stillHere()) toast("The Agent could not be opened. Check that it is installed.", "error");
    }
  });

  const results = data?.results ?? [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div class="pt-field-go">
        <div>
          <Field ariaLabel={`Search ${projectName}`} icon="search" placeholder="Task titles, notes, research packets" value={q} onInput={setQuery}
            onCompositionStart={() => { composingQuery.current = true; }}
            onCompositionEnd={text => { setQuery(text); composingQuery.current = false; }}
            onEnter={() => void search()} autoFocus />
        </div>
        <Button kind="primary" disabled={busy || searchingRevision !== undefined} onClick={() => void search()}>Search</Button>
      </div>
      <Note icon="lock">Only what is shared in this project: task titles, published notes, research packets and what the team is working from. Private notes, workspace-only snapshots and other projects never show here.</Note>

      {!gone && (working.rows.length > 0 || working.failed) && (
        <Section title="What we are working from" sub={working.rows.length > TEAM_LIMIT ? `${TEAM_LIMIT} of ${working.rows.length}` : undefined}>
          {working.rows.length > 0 && <ItemRows rows={working.rows.slice(0, TEAM_LIMIT)} label={`What people in ${projectName} are working from that matches`} />}
          {working.failed && <NotChecked words={working.rows.length ? "Some of this could not be checked." : "This could not be checked."} checking={working.loading} onRetry={() => void working.again()} />}
        </Section>
      )}
      {dropped.length > 0 && (
        <div role="status" class="hint" style={{ color: "var(--warn-ink, var(--muted))", fontSize: "var(--pt-fs-sm)" }}>
          {dropped.length === 1 ? "1 result was left out" : `${dropped.length} results were left out`}: {[...new Set(dropped.map(d => d.reason))].join(" ")}
        </div>
      )}
      {searchingRevision !== undefined && <p role="status">Searching this project…</p>}
      {/* "Searching…" was the last thing heard: what came of it stood on the page without a word. */}
      <SaysFound text={searchingRevision !== undefined ? "" : error ? `Search not available. ${error}` : !data ? "" : results.length ? `${results.length} ${results.length === 1 ? "result" : "results"} found` : dropped.length ? "No results could be verified" : "Nothing found"} />
      {error ? <EmptyState icon="lock" title="Search not available" sub={error} />
        : !data ? null
        : results.length === 0 && dropped.length ? <EmptyState icon="search" title="No results could be verified" />
        : results.length === 0 && searchingRevision !== undefined ? null
        : results.length === 0 ? <EmptyState icon="search" title={working.rows.length ? "Nothing else found" : "Nothing found"} sub={data.query ? `No shared task, note or packet in ${data.project.name || projectName} matches "${data.query}".` : "No shared task titles, published notes or research packets were returned for this project."} />
        : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
              <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>
                {data.truncated ? `Newest ${results.length} of ${data.total}` : `${results.length} ${results.length === 1 ? "result" : "results"}`} in {data.project.name || projectName}
              </span>
              <span style={{ flex: 1 }} />
              <Button kind="primary" size="sm" icon="agent" disabled={busy || searchingRevision !== undefined || picked.length === 0} onClick={() => void toAgent()}>
                {picked.length ? `Ask the Agent with ${picked.length}` : "Pick results to ask the Agent"}
              </Button>
            </div>
            {picked.length >= MAX_AGENT_SOURCES && <div class="hint">Up to {MAX_AGENT_SOURCES} sources go to the Agent at a time.</div>}
            <ul class="portal-list" aria-label="Search results">
              {results.map((r, index) => {
                const cur = currentOf(r, results);
                const isPicked = picked.includes(r.id);
                const detail = `${resultDetailId}-pick-${index}`;
                const detailWords = [SOURCE_LABEL[r.source], r.historical ? "Historical" : r.source !== "task" ? "Current" : null,
                  r.revision ? `Version ${r.revision}` : null, r.createdBy ? `Shared by ${r.createdBy.name}` : null].filter(Boolean).join(". ");
                return (
                  <li key={`${r.source}:${r.id}`} class="portal-row" style={{ alignItems: "flex-start", gap: "var(--sp-25)" }}>
                    <input type="checkbox" aria-label={`Pick "${r.title}" for the Agent`} aria-describedby={detail} checked={isPicked} disabled={!isPicked && picked.length >= MAX_AGENT_SOURCES}
                      onChange={() => {
                        if (query.current.revision === resultRevision.current) choosePicks(togglePick(currentPicks.current, r.id));
                      }} style={{ marginTop: 3 }} />
                    <span hidden id={detail}>{detailWords}</span>
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                      <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center", flexWrap: "wrap" }}>
                        <Pill icon={ICON[r.source]}>{SOURCE_LABEL[r.source]}</Pill>
                        {r.historical ? <Pill kind="warn">Historical</Pill> : r.source !== "task" ? <Pill kind="ok">Current</Pill> : null}
                        <button type="button" class="portal-linkbtn" style={{ fontWeight: "var(--fw-semibold)" }} onClick={event => void openOne(r, event)}>{r.title}</button>
                      </div>
                      {r.snippet && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.snippet}</span>}
                      <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>
                        {r.createdBy ? `${r.createdBy.name} · ` : ""}{r.updatedAt ? ago(r.updatedAt) : ""}{r.revision ? ` · version ${r.revision}` : ""}
                        {r.historical && ` · superseded by ${cur ? `"${cur.title}"${cur.revision ? ` (version ${cur.revision})` : ""}` : "a newer version"}`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}

      {open && <Opened c={open} projectName={data?.project.name || projectName} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Opened({ c, projectName, onClose }: { c: Checked; projectName: string; onClose: () => void }) {
  const r = c.result;
  return (
    <Dialog title={r.title} sub={`${SOURCE_LABEL[r.source]} · ${projectName}`} width={560} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <KV keyWidth={110} rows={[
        ["Source", `${SOURCE_LABEL[r.source]} shared in ${projectName}`],
        ["Status", r.historical ? <Pill kind="warn">Historical: a newer version exists</Pill> : r.source === "task" ? "Live task" : <Pill kind="ok">Current</Pill>],
        ...(r.createdBy ? [["Shared by", <Who name={r.createdBy.name} />] as [string, any]] : []),
        ...(r.updatedAt ? [["Updated", fmtTime(r.updatedAt)] as [string, string]] : []),
      ]} />
      {c.fetched.kind === "task"
        ? <Note icon="check">Task status: {c.fetched.task.done ? "done" : c.fetched.task.columnName || c.fetched.task.column || "open"}. Open the board to see the task itself.</Note>
        : <><Note icon="eye">A read-only copy of what was shared.</Note><SnapshotBody view={viewOfSnapshot(c.fetched.snapshot.body)} /></>}
    </Dialog>
  );
}
