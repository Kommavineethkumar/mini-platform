import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Card, Field, Icon, MenuItem, MenuSep, Pill, Popover, Section, Segmented, agoInline } from "@mini/kit";
import * as api from "../portal";
import { mini } from "../host";
import { Async, EmptyState, LoadingRows, Note, Page, PageHead, SaysFound, SearchBox, confirmDialog, copyText, run, say, toast, useDebounced, useNow, useResource, type Resource } from "../kitx";
import {
  ACCESS_NOTE, SEARCH_MAX, SKIP_REASON, canSave, crumbs, entryFolderLabel, entryTags, mergeLabels, parentPath, repoBody, repoForm, safeLink, searchTerm, shouldPoll, staleNote, statusLine,
  refreshedLine, treeChanges,
  type EntryHead, type RepoForm, type RepoStatus, type Tree,
} from "../knowledge";
import { Fold } from "../fold";
import { isAdminRole } from "../perms";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { safeEntryPath } from "../kept";
import { Panel } from "../moves";
import type { LiveScope } from "../live";
import { heldBack, knowledgeRequestFor, SECRET_WORDS, usedWords } from "../useShared";

const FAULT_TEXT = "This folder's access file could not be read. Only organisation owners can open it.";
const NOT_CONNECTED = "Your organisation has not connected a knowledge repository yet.";

// Who may read here changes with the people and the places. While that is checked the text is out of sight, so it is not checked
// for every task that somebody moves.
const READERS: LiveScope[] = ["members", "tree"];

// A pending or refused read must not reveal text from an older Knowledge response.
function currentRead<T>(res: Resource<T>): Resource<T> {
  return res.loading || res.error ? { ...res, data: undefined, loadedAt: undefined } : res;
}

export function Knowledge() {
  const session = useSession();
  const scope = JSON.stringify([session.account, session.portalOrigin ?? session.portalHost, session.org.id, session.role, session.isOperator]);
  return <ScopedKnowledge key={scope} session={session} />;
}

function ScopedKnowledge({ session: s }: { session: ReturnType<typeof useSession> }) {
  const org = bare(s.org.id);
  const manage = isAdminRole(s.role) || s.isOperator;
  const now = useNow();
  const [path, setPath] = useState("");
  // An entry named by the nav (a row from Notes: `{ section: "knowledge", entry }`) opens on arrival and on each new open.
  const navEntry = () => (s.nav?.section === "knowledge" ? safeEntryPath(s.nav.params?.entry) : null);
  const [entryPath, setEntryPath] = useState<string | null>(navEntry);
  const [q, setQ] = useState("");
  const searchBar = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const typed = useDebounced(q);
  const term = q.trim() === "" ? null : searchTerm(typed);

  const tree = useResource(() => api.knowledgeTree(org, path), [org, path], false, READERS);
  // Only the owners and admins may read the repository status; the server refuses everyone else.
  const status = useResource(() => api.knowledgeRepo(org), [org], !manage);
  const syncing = status.data?.syncing === true;
  const wasSyncing = useRef(false);

  const refresh = () => { setTick((n) => n + 1); void tree.reload(); if (manage) void status.reload(); };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // PTL-10: the Refresh button says what changed in the folder on screen. Only a read that came back counts; a failed one
  // keeps the old rows and says nothing about changes.
  const baseline = useRef<Tree | null>(null);
  const [refreshed, setRefreshed] = useState<{ path: string; text: string } | null>(null);
  const refreshNow = () => { baseline.current = tree.data ?? null; setRefreshed(null); refresh(); };
  useEffect(() => {
    const before = baseline.current;
    if (!before || tree.loading) return;
    baseline.current = null;
    if (tree.error || !tree.data || tree.data === before) return;
    const changed = treeChanges(before, tree.data);
    if (changed !== null) { const text = refreshedLine(changed); setRefreshed({ path: tree.data.path, text }); say(text); }
  }, [tree.data, tree.loading, tree.error]);

  useEffect(() => { if (tree.data) setLabels((l) => mergeLabels(l, tree.data?.folders ?? [])); }, [tree.data]);
  const firstNav = useRef(s.nav);
  useEffect(() => {
    if (s.nav === firstNav.current) return;
    const e = navEntry();
    if (e) { setQ(""); setEntryPath(e); }
  }, [s.nav]);

  const [visible, setVisible] = useState(document.visibilityState !== "hidden");
  const visibleRef = useRef(visible);

  // While a sync runs, read the status two seconds after the last read came back (never two in flight).
  // A failed read stops the chain; Refresh or returning to the app starts it again.
  const poll = shouldPoll({ manage, syncing, failed: status.error !== null, visible });
  useEffect(() => {
    if (!poll) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      timer = setTimeout(async () => {
        await status.reload();
        if (!stop) next();
      }, 2000);
    };
    next();
    return () => { stop = true; clearTimeout(timer); };
  }, [poll, org]);
  useEffect(() => {
    if (wasSyncing.current && !syncing) void tree.reload();
    wasSyncing.current = syncing;
  }, [syncing]);

  // Both sources set the flag through one function; only a change from hidden to visible refreshes.
  useEffect(() => {
    const set = (v: boolean) => {
      const was = visibleRef.current;
      visibleRef.current = v;
      setVisible(v);
      if (v && !was) refreshRef.current();
    };
    const onVis = () => set(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVis);
    const offs: (() => void)[] = [];
    try { offs.push(mini.on("visibility", (v) => set(!!v))); } catch { /* not ready */ }
    return () => { document.removeEventListener("visibilitychange", onVis); for (const f of offs) f(); };
  }, []);

  const onChanged = async () => { setTick((n) => n + 1); await tree.reload(); if (manage) await status.reload(); };
  const reset = () => { setLabels({}); openFolder(""); };
  const openFolder = (p: string) => { setQ(""); setEntryPath(null); setPath(p); setRefreshed(null); baseline.current = null; };
  const connected = tree.data ? tree.data.connected : true;
  const checkingConnection = useRef(false);
  const checkConnection = async () => {
    if (checkingConnection.current) return;
    checkingConnection.current = true;
    try { await tree.reload(); } finally { checkingConnection.current = false; }
  };

  const backFromEntry = (event: MouseEvent) => {
    const trigger = event.currentTarget;
    if (term !== null && event.detail === 0 && trigger instanceof HTMLButtonElement && trigger.isConnected &&
        document.hasFocus() && document.activeElement === trigger) {
      // The retained search field still exists, even while the results remount.
      searchBar.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    }
    setEntryPath(null);
  };

  // What the page shows now: an entry, search results or a folder (once it is read). Another one settles into place.
  const shows = entryPath !== null ? `entry ${entryPath}` : term !== null ? "search" : tree.data?.connected ? `folder ${tree.data.path}` : "";

  const body = () => {
    if (entryPath !== null) return <EntryView key={entryPath} org={org} path={entryPath} tick={tick} now={now} onBack={backFromEntry} onFolder={() => openFolder(parentPath(entryPath))} />;
    if (term !== null) return <Results key={term} account={s.account} org={org} term={term} settling={searchTerm(q) !== term} tick={tick} now={now} labels={labels} onOpen={setEntryPath} />;
    return (
      <Async res={currentRead(tree)}>
        {(t) => {
          if (!t.connected) return manage ? null : <EmptyState icon="book" title={NOT_CONNECTED}
            action={<Button size="sm" onClick={() => void checkConnection()}>Check for Knowledge</Button>} />;
          if (t.path !== path) return <LoadingRows />;
          const note = staleNote(t.stamp, now);
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
              <nav aria-label="Folder" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1)" }}>
                {crumbs(path, labels).map((c, i, all) => (
                  <span key={c.path} style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-1)" }}>
                    {i === all.length - 1 ? <b style={{ fontWeight: "var(--fw-semibold)" }} aria-current="page">{c.label}</b> : <Button size="sm" kind="ghost" onClick={() => openFolder(c.path)}>{c.label}</Button>}
                    {i < all.length - 1 && <span class="muted" aria-hidden="true">/</span>}
                  </span>
                ))}
              </nav>
              {note && <Note icon="clock">{note}</Note>}
              {refreshed && refreshed.path === t.path && <Note icon="check" tone="ok">{refreshed.text}</Note>}
              {t.stamp.syncedAt !== null && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>Last refresh from the repository {agoInline(t.stamp.syncedAt)}</div>}
              {t.folders.length === 0 && t.entries.length === 0 ? <EmptyState icon="folder" title="This folder is empty" sub="Files added to it in the knowledge repository show up here after the next refresh." /> : (
                <>
                  {t.folders.length > 0 && (
                    <ul class="portal-list" aria-label="Folders">
                      {t.folders.map((f) => (
                        <li key={f.path} class="portal-row">
                          <button type="button" class="portal-rowbtn" onClick={() => openFolder(f.path)}>
                            <Icon name="folder" size={16} color="var(--muted)" />
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)" }}>{f.label}</span>
                              {f.fault && <span class="muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{FAULT_TEXT}</span>}
                            </span>
                            {f.fault && <Pill kind="warn" icon="lock">Access file error</Pill>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {t.entries.length > 0 && <EntryList entries={t.entries} labels={labels} onOpen={setEntryPath} label="Entries" />}
                </>
              )}
              <p class="muted" style={{ margin: 0, fontSize: "var(--fs-meta)" }}>{ACCESS_NOTE}</p>
            </div>
          );
        }}
      </Async>
    );
  };

  return (
    <Page>
      <PageHead title="Knowledge" sub={s.org.name} />
      {connected && (
        <div ref={searchBar} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
          <SearchBox value={q} onInput={(v) => { setEntryPath(null); setQ(v.slice(0, SEARCH_MAX)); }} placeholder="Search knowledge" page />
          <Button icon="refresh" onClick={refreshNow}>Refresh</Button>
        </div>
      )}
      {entryPath === null && term === null && tree.data?.connected === false ? body() : <Panel shows={shows}>{body()}</Panel>}
      {manage && <RepoPanel org={org} status={status} now={now} onChanged={onChanged} onReset={reset} />}
    </Page>
  );
}

function EntryList({ entries, labels, onOpen, label }: { entries: (EntryHead & { snippet?: string })[]; labels: Record<string, string>; onOpen: (path: string) => void; label: string }) {
  return (
    <ul class="portal-list" aria-label={label}>
      {entries.map((e) => (
        <li key={e.path} class="portal-row">
          <button type="button" class="portal-rowbtn" onClick={() => onOpen(e.path)}>
            <Icon name={e.kind === "link" ? "link" : "doc"} size={16} color="var(--muted)" />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)" }}>{e.title}</span>
              <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>
                {e.snippet === undefined ? `${e.kind}${e.author ? ` · ${e.author}` : ""} · updated ${agoInline(e.updatedAt)}` : entryFolderLabel(e.path, labels)}
              </span>
              {e.snippet !== undefined && e.snippet !== "" && <span style={{ display: "block", fontSize: "var(--fs-meta)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{e.snippet}</span>}
            </span>
            <span class="pt-row-tags">{entryTags(e).map((t) => <Pill key={t} kind="neutral">{t}</Pill>)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Results({ account, org, term, settling, tick, now, labels, onOpen }: { account: string; org: string; term: string; settling: boolean; tick: number; now: number; labels: Record<string, string>; onOpen: (path: string) => void }) {
  const initialTick = useRef(tick).current;
  const res = useResource(() => tick === initialTick ? api.knowledgeSearch(org, term)
    : api.checkKnowledgeSearch(account, org, term), [account, org, term, tick], false, READERS);
  if (settling) return <><p class="muted" role="status">Preparing your search…</p><SaysFound text="" /></>;
  const found = currentRead(res).data?.results.length;
  return (<>
    <Async res={currentRead(res)} isEmpty={(r) => r.results.length === 0} empty={<EmptyState icon="search" title="No results" sub="Try other words." />}>
      {(r) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          {staleNote(r.stamp, now) && <Note icon="clock">{staleNote(r.stamp, now)}</Note>}
          <EntryList entries={r.results} labels={labels} onOpen={onOpen} label="Search results" />
        </div>
      )}
    </Async>
    <SaysFound text={found === undefined ? "" : found ? `${plural(found, "result")} found` : "No results"} />
  </>);
}

function UseKnowledgeMenu({ entry }: { entry: { path: string; title: string; text: string; url?: string | null; author?: string | null; updatedAt: number } }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const pick = (fn: () => unknown) => () => { setAt(undefined); void fn(); };
  const send = async (use: "note" | "agent") => {
    if (busy) return;
    const held = heldBack(mini.view?.instance);
    if (held) { setSaid({ text: held, bad: true }); return; }
    const req = knowledgeRequestFor(use, entry);
    if (!req) { setSaid({ text: SECRET_WORDS, bad: true }); return; }
    setBusy(true);
    setSaid(undefined);
    try {
      const sent = await mini.intents.send(req).catch(() => undefined);
      setSaid(usedWords(use, sent));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    const ok = await copyText(entry.text);
    toast(ok ? "Copied" : "Could not copy. Select the text and copy it by hand.", ok ? "ok" : "error");
  };
  const held = heldBack(mini.view?.instance);
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--sp-1)" }}>
        <Button size="sm" haspopup="menu" expanded={!!at} busy={busy} onClick={(e) => {
          if (busy) return;
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? undefined : { x: r.right - 260, y: r.bottom + 4 });
        }}>Use in…</Button>
        {at && (
          <Popover x={Math.max(8, at.x)} y={at.y} width={260} label="Use in…" onClose={() => setAt(undefined)}>
            {!held && <MenuItem icon="note" onClick={pick(() => send("note"))}>Save to my notes</MenuItem>}
            {!held && <MenuItem icon="agent" onClick={pick(() => send("agent"))}>Ask the Agent about it</MenuItem>}
            {!held && <MenuSep />}
            <MenuItem icon="copy" onClick={pick(copy)}>Copy as text</MenuItem>
            {held && <p class="muted" style={{ margin: "var(--sp-1) var(--sp-25)", fontSize: "var(--pt-fs-sm)" }}>{held}</p>}
          </Popover>
        )}
      </div>
      {said && <p role="status" class={said.bad ? "pt-err" : "muted"} style={{ margin: 0, fontSize: "var(--fs-meta)", width: "100%" }}>{said.text}</p>}
    </>
  );
}

function EntryView({ org, path, tick, now, onBack, onFolder }: { org: string; path: string; tick: number; now: number; onBack: (event: MouseEvent) => void; onFolder: () => void }) {
  const res = useResource(async () => {
    const result = await api.withFreshPortalReads(() => api.knowledgeEntry(org, path));
    if (result.entry && result.entry.path !== path) throw new Error("Portal did not return the selected Knowledge entry.");
    return result;
  }, [org, path, tick], false, READERS);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div><Button class="pt-flush" icon="left" size="sm" kind="ghost" onClick={onBack}>Back</Button></div>
      <Async res={currentRead(res)}>
        {({ entry, stamp }) => {
          if (entry === null) return <EmptyState icon="doc" title="This entry is not available." action={<Button onClick={onFolder}>Back to its folder</Button>} />;
          const note = staleNote(stamp, now);
          const link = safeLink(entry.url);
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
              {note && <Note icon="clock">{note}</Note>}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: "var(--sp-2)" }}>
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <h2 style={{ margin: 0, fontSize: "var(--pt-fs-title)", lineHeight: "var(--lh-tight)", fontWeight: "var(--fw-semibold)" }}>{entry.title}</h2>
                  <div class="muted" style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center", fontSize: "var(--fs-meta)", marginTop: "var(--sp-1)" }}>
                    <Pill kind="neutral">{entry.kind}</Pill>
                    {entry.author && <span>{entry.author}</span>}
                    <span>Updated {agoInline(entry.updatedAt)}</span>
                    {entryTags(entry).map((t) => <Pill key={t} kind="neutral">{t}</Pill>)}
                  </div>
                </div>
                <UseKnowledgeMenu entry={entry} />
              </div>
              {parentPath(entry.path) && <div>
                <Button class="pt-flush" icon="folder" size="sm" kind="ghost" onClick={onFolder}>Open containing folder</Button>
              </div>}
              {entry.kind === "link" && entry.url && (
                <div style={{ overflowWrap: "anywhere" }}>
                  {link ? <a href={link} target="_blank" rel="noopener noreferrer">{link}</a> : <span class="mono">{entry.url}</span>}
                </div>
              )}
              <Card style={{ padding: "var(--sp-35)" }}>
                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" }}>{entry.text}</div>
              </Card>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

function RepoPanel({ org, status, now, onChanged, onReset }: { org: string; status: Resource<RepoStatus>; now: number; onChanged: () => Promise<void>; onReset: () => void }) {
  const st = status.data;
  const stored = st?.repo ?? null;
  const [form, setForm] = useState<RepoForm>(() => repoForm(stored));
  const [busy, setBusy] = useState(false);
  const storedKey = stored ? [stored.url, stored.branch, stored.username, stored.auth, stored.sshKey].join("|") : "";
  // Fill the form again only when the stored values change, so a poll during a sync does not wipe what is being typed.
  useEffect(() => { setForm(repoForm(stored)); }, [storedKey]);
  const set = <K extends keyof RepoForm>(k: K, v: RepoForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const acting = useRef(false);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    if (acting.current) return false;
    acting.current = true;
    setBusy(true);
    try { return await run({ done }, fn, onChanged); } finally { acting.current = false; setBusy(false); }
  };
  const save = async () => {
    const otherRepo = stored !== null && stored.url !== form.url.trim();
    if (!(await act(() => api.saveKnowledgeRepo(org, repoBody(form)), "Repository saved"))) return;
    set("token", ""); // a typed token is never kept after it was sent
    if (otherRepo) onReset();
  };
  const sync = () => act(() => api.syncKnowledge(org), "Sync started");
  const [reviewScope] = useState(() => new AbortController());
  const disconnecting = useRef(false);
  useLayoutEffect(() => () => reviewScope.abort(), [reviewScope]);
  const disconnect = async () => {
    if (reviewScope.signal.aborted || disconnecting.current) return;
    disconnecting.current = true;
    try {
      const ok = await confirmDialog({ title: "Disconnect the repository?", body: "People will no longer see its entries here. The repository itself is not changed.", confirmLabel: "Disconnect", danger: true, signal: reviewScope.signal });
      if (!ok || reviewScope.signal.aborted) return;
      const done = await act(() => api.disconnectKnowledge(org), "Repository disconnected");
      if (done && !reviewScope.signal.aborted) onReset();
    } finally { disconnecting.current = false; }
  };

  return (
    <Section title="Repository" sub="Owners and admins only">
      <Async res={status}>
        {(d) => {
          const line = statusLine(d, now);
          const icon = line.kind === "ok" ? "check" : line.kind === "neutral" ? "info" : "warn";
          const usable = d.available;
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
              <Note icon={icon}>{line.text}</Note>
              {d.connected && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{plural(d.counts.entries, "entry", "entries")} in {plural(d.counts.folders, "folder")}</div>}
              <Card style={{ padding: "var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
                <Field label="Repository" value={form.url} onInput={(v) => set("url", v)} placeholder="https://example.com/team/knowledge.git" disabled={!usable} />
                <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
                  <Button kind="primary" disabled={busy || !canSave(form, usable)} onClick={save}>{d.connected ? "Save" : "Add a source"}</Button>
                  {d.connected && <Button disabled={busy || !usable || d.syncing} onClick={sync}>Sync now</Button>}
                </div>
                <Fold id="knowledge-repo-options" title="More options" sub="Branch, sign-in and disconnecting">
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
                    <div style={{ display: "flex", gap: "var(--sp-25)", flexWrap: "wrap" }}>
                      <Field label="Branch" value={form.branch} onInput={(v) => set("branch", v)} placeholder="Default branch" disabled={!usable} />
                      <Field label="User name" value={form.username} onInput={(v) => set("username", v)} placeholder="Optional" disabled={!usable} />
                    </div>
                    <fieldset disabled={!usable} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
                      <legend style={{ padding: 0, marginBottom: "var(--sp-15)", fontSize: "var(--pt-fs-sm)", fontWeight: "var(--fw-semibold)" }}>Sign-in</legend>
                      <Segmented<RepoForm["auth"]> kind="choice" label="Sign-in" value={form.auth} onChange={(v) => setForm((f) => ({ ...f, auth: v, token: v === "token" ? f.token : "" }))}
                        items={[{ value: "token", label: "Token" }, { value: "sshKey", label: "SSH key" }, { value: "none", label: "None" }]} />
                    </fieldset>
                    {form.auth === "token" && <Field label="Token" type="password" value={form.token} onInput={(v) => set("token", v)} placeholder={stored?.tokenSet ? (stored.tokenHint ?? "Saved") : "Access token"} hint={stored?.tokenSet ? "Leave empty to keep the saved token." : undefined} disabled={!usable} />}
                    {form.auth === "sshKey" && <Field label="SSH key file name" mono value={form.sshKey} onInput={(v) => set("sshKey", v)} disabled={!usable} />}
                    {stored?.tokenSet && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>Choosing SSH key or None removes the saved token.</div>}
                    {d.connected && <Button kind="danger" disabled={busy} onClick={disconnect}>Disconnect</Button>}
                  </div>
                </Fold>
              </Card>
              {d.faults.length > 0 && (
                <div>
                  <b style={{ fontSize: "var(--fs-body)" }}>Folders with a problem</b>
                  <ul style={{ margin: "var(--sp-15) 0 0", paddingLeft: 18 }}>{d.faults.map((f) => <li key={f.folder}><span class="mono">{f.folder}</span>: {f.message}</li>)}</ul>
                </div>
              )}
              {d.unattached.length > 0 && (
                <div>
                  <b style={{ fontSize: "var(--fs-body)" }}>Folders without a home</b>
                  <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>No workspace or project matches this folder. Rename the folder to the workspace's short name.</div>
                  <ul style={{ margin: "var(--sp-15) 0 0", paddingLeft: 18 }}>{d.unattached.map((u) => <li key={u}><span class="mono">{u}</span></li>)}</ul>
                </div>
              )}
              {d.skipped.length > 0 && (
                <div>
                  <b style={{ fontSize: "var(--fs-body)" }}>Files left out</b>
                  <ul style={{ margin: "var(--sp-15) 0 0", paddingLeft: 18 }}>{d.skipped.map((k) => <li key={k.path}><span class="mono">{k.path}</span>: {SKIP_REASON[k.reason] ?? k.reason}</li>)}</ul>
                  {d.skippedTotal > d.skipped.length && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>and {d.skippedTotal - d.skipped.length} more</div>}
                </div>
              )}
            </div>
          );
        }}
      </Async>
    </Section>
  );
}
