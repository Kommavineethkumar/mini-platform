// Shared snapshots and team skills (PORTAL_API.md § Shared snapshots, § Team skills): what teammates shared with the
// organisation, and the instructions the organisation gives its members' agents.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, Field, IconButton, KV, LinkButton, MenuItem, MenuSep, Pill, Popover, Section, Segmented, Select, Sheet, TextArea, Tile, ago } from "@mini/kit";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import * as api from "../portal";
import { Async, confirmDialog, CopyButton, copyText, EmptyState, ErrorState, Failed, LoadingRows, MoreMenu, Note, Page, PageHead, QuietSelect, run, SaysFound, SearchBox, toast, useBusy, useResource } from "../kitx";
import { PageText } from "../pageText";
import { useLive, useSession } from "../session";
import { EVIDENCE_LABEL, SKILL_MAX_BYTES, SKILL_MAX_PER_ORG, canDeleteSnapshot, canPublishScoped, canRetractScoped, canSeeSkillVersions, entryStatus, findSnapshots, fmtBytes, skillScopeLabel, skillErrors, skillSlug, skillUnchanged, snapshotIcon, snapshotKindCounts, snapshotLabel, snapshotWhere, utf8Bytes, viewOfSnapshot, type SnapshotView } from "../collab";
import { bare, fmtTime, plural } from "../util";
import { PAGE_NO_EXPIRY } from "../orgPages";
import type { Skill, SkillScope, Snapshot, SnapshotMeta } from "../types";
import { packetOf, type PacketView, type ReviewView } from "../collab";
import type { Session } from "../session";
import { KeptByTeams } from "./KeptByTeams";
import { PacketHistory } from "./PacketHistory";
import { PacketCorrections } from "./PacketCorrections";
import { mini } from "../host";
import { OpenPartnerShare, PartnerShares, ShareWithPartner } from "./PartnerReview";
import { PartnerWorkOrders } from "./PartnerWorkOrders";
import { SendTo, maySend } from "./SendTo";
import { answered, Panel, Rows } from "../moves";
import { SECRET_WORDS, heldBack, linkFor, linkedWords, mayLinkTask, readable, taskPlace, requestFor, usedWords, type Use } from "../useShared";

type Tab = "snapshots" | "kept" | "partners" | "skills";
const isTab = (t: string | undefined): t is Tab => t === "snapshots" || t === "kept" || t === "partners" || t === "skills";

export function Shared() {
  const s = useSession();
  const [tab, setTab] = useState<Tab>(isTab(s.nav.params.tab) ? s.nav.params.tab : "snapshots");
  useEffect(() => { if (isTab(s.nav.params.tab)) setTab(s.nav.params.tab); }, [s.nav.params.tab]);
  const consumed = useRef<typeof s.nav.params>();
  const params = s.nav.params;
  const takeSnapshotLaunch = useCallback(() => {
    if (!params.snapshot || consumed.current === params) return;
    consumed.current = params;
    return params.snapshot;
  }, [params]);
  return (
    <Page>
      <PageHead title="Shared" sub="Pages, snapshots, what teams keep, partner reviews and team skills." />
      {/* Library's page tabs sit above this section (nav.ts), so its own views are a Segmented control, one level down. */}
      <div class="portal-subtabs"><Segmented<Tab> label="Shared views" value={tab} onChange={setTab} items={[{ value: "snapshots", label: "Shared snapshots" },
        // Teams keep things in workspaces and projects: without one there is nothing to list.
        ...(s.org.workspaces.length > 0 || tab === "kept" ? [{ value: "kept" as const, label: "Kept by teams" }] : []), { value: "partners", label: "Partner review" }, { value: "skills", label: "Team skills" }]} /></div>
      <Panel shows={tab}>
      {tab === "snapshots" ? <Snapshots key={JSON.stringify([s.account, s.org.id])} takeLaunch={takeSnapshotLaunch} /> : tab === "kept" ? <KeptByTeams /> : tab === "partners" ? <Partners initial={s.nav.params.ref} /> : <Skills />}
      </Panel>
    </Page>
  );
}

/** Partner review: what this organisation shared and its record, and opening what a partner shared with you. */
function Partners({ initial }: { initial?: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <OpenPartnerShare initial={initial} Body={({ view }) => <SnapshotBody view={view} />} />
      <PartnerShares />
      <PartnerWorkOrders />
    </div>
  );
}

// ---------------------------------------------------------------- snapshots

const PAGE = 50;

function Snapshots({ takeLaunch }: { takeLaunch: () => string | undefined }) {
  const s = useSession();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  // What the list below has loaded. The chips keep their last counts while another place loads, so they do not jump away.
  const [loaded, setLoaded] = useState<SnapshotMeta[]>([]);
  const found = findSnapshots(loaded, q, s.org, s.nameOf);
  const counts = snapshotKindCounts(found);
  const kinds = kind && !counts.some((c) => c.kind === kind) ? [...counts, { kind, n: 0 }] : counts;
  const [where, setWhere] = useState("");
  const [mine, setMine] = useState(false);
  const whereOptions = [{ value: "", label: "Anywhere" }, ...s.org.workspaces.flatMap((w) => [
    { value: `ws:${bare(w.id)}`, label: w.name },
    ...w.projects.map((p) => ({ value: `p:${bare(p.id)}`, label: `${w.name} › ${p.name}` })),
  ])];
  const narrowed = where !== "" || mine;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      {(loaded.length > 1 || q !== "") && <search class="portal-toolbar">
        <SearchBox value={q} onInput={setQ} placeholder="Find by title or person" page />
      </search>}
      {(counts.length > 1 || kind !== "") && <ChipGroup label="Kind">
        <Chip pressed={kind === ""} count={found.length} onClick={() => setKind("")}>All</Chip>
        {kinds.map((c) => <Chip key={c.kind} pressed={kind === c.kind} count={c.n} onClick={() => setKind(c.kind)}>{snapshotLabel(c.kind)}</Chip>)}
      </ChipGroup>}
      {(loaded.length > 1 || q !== "" || narrowed) && <fieldset class="portal-sentence" aria-label="Shared by whom, and where">
        <span>Shared by <QuietSelect<"anyone" | "you"> label="Shared by" value={mine ? "you" : "anyone"} set={mine} words={(name) => `${name.toLowerCase()}${whereOptions.length > 1 ? "," : ""}`} options={[{ value: "anyone", label: "Anyone" }, { value: "you", label: "You" }]} onChange={(v) => setMine(v === "you")} /></span>
        {/* A place that was picked and is gone since is still what the list is narrowed to, so the sentence says so. */}
        {(whereOptions.length > 1 || where !== "") && <QuietSelect label="Where" value={where} set={where !== ""} words={(name, at) => (at ? `in ${name || "a place you can no longer see"}` : "anywhere")} options={whereOptions} onChange={setWhere} />}
        {narrowed && <LinkButton tone="muted" onClick={() => { setWhere(""); setMine(false); }}>Clear</LinkButton>}
      </fieldset>}
      <SnapshotList key={JSON.stringify([where, mine])} q={q} kind={kind} where={where} mine={mine} onLoaded={setLoaded} onClear={() => { setQ(""); setKind(""); setWhere(""); setMine(false); }} takeLaunch={takeLaunch} />
    </div>
  );
}

function SnapshotList({ q, kind, where, mine, onLoaded, onClear, takeLaunch }: { q: string; kind: string; where: string; mine: boolean; onLoaded: (items: SnapshotMeta[]) => void; onClear: () => void; takeLaunch: () => string | undefined }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [older, setOlder] = useState<SnapshotMeta[]>([]);
  const [end, setEnd] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const [olderReceipt, setOlderReceipt] = useState<"added" | "none">();
  const pending = useRef<object>();
  const deletion = useRef<AbortController>();
  const mounted = useRef(false);
  const closeDeleteReview = () => { deletion.current?.abort(); deletion.current = undefined; };
  const openSnapshot = (id: string | null) => { closeDeleteReview(); setOpenId(id); };
  useLayoutEffect(() => {
    const launched = takeLaunch();
    if (launched) openSnapshot(launched);
  }, [takeLaunch]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current = undefined;
      closeDeleteReview();
    };
  }, []);
  const filter = useMemo(() => ({
    workspace: where.startsWith("ws:") ? where.slice(3) : undefined,
    project: where.startsWith("p:") ? where.slice(2) : undefined,
    mine,
  }), [where, mine]);
  const res = useResource(() => api.snapshots(org, { ...filter, limit: PAGE }), [org, filter], false, ["snapshots"]);
  useLive(["snapshots"], () => {
    pending.current = undefined;
    setBusy(false);
    setOlder([]);
    setEnd(false);
    setOlderFailed(false);
    setOlderReceipt(undefined);
  });
  const items = useMemo(() => [...(res.data ?? []), ...older], [res.data, older]);
  useLayoutEffect(() => { if (res.data !== undefined) onLoaded(items); }, [items]);
  const shown = findSnapshots(items, q, s.org, s.nameOf).filter((m) => !kind || m.kind === kind);
  const more = (res.data?.length ?? 0) >= PAGE && !end;
  const loadOlder = async () => {
    const last = items[items.length - 1];
    if (!last || res.loading || pending.current) return;
    const request = {};
    pending.current = request;
    setBusy(true);
    setOlderFailed(false);
    setOlderReceipt(undefined);
    try {
      const more = await api.snapshots(org, { ...filter, limit: PAGE, before: last.createdAt });
      if (pending.current !== request) return;
      const added = more.filter(m => !items.some(i => i.id === m.id));
      setOlder(x => [...x, ...added]);
      setOlderReceipt(added.length ? "added" : "none");
      if (more.length < PAGE) setEnd(true);
    } catch {
      if (pending.current === request) setOlderFailed(true);
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  };
  const remove = async (m: SnapshotMeta) => {
    if (!mounted.current || deletion.current || api.getAccount() !== s.account) return false;
    const review = new AbortController();
    deletion.current = review;
    const current = () => !review.signal.aborted && api.getAccount() === s.account;
    try {
      if (!(await confirmDialog({ signal: review.signal, title: m.kind === "page" ? `Take down “${m.title}”?` : `Delete “${m.title}”?`, body: m.kind === "page" ? "Nobody will be able to open this page. The note it came from is not changed. This cannot be undone." : "Everyone it was shared with loses access to it. The board, run or note it came from is not changed. This cannot be undone.", confirmLabel: m.kind === "page" ? "Take down" : "Delete snapshot" })) || !current()) return false;
      await api.deleteSnapshot(org, m.id, s.account);
      if (!current()) return true;
      answered();
      setOlder(x => x.filter(i => i.id !== m.id));
      setOpenId(id => id === m.id ? null : id);
      await res.reload();
      if (current()) toast(m.kind === "page" ? `Took down “${m.title}”` : `Deleted “${m.title}”`, "ok");
      return true;
    } catch (e) {
      if (current()) toast((e as Error).message, "error");
      return false;
    } finally {
      if (deletion.current === review) deletion.current = undefined;
    }
  };

  return (
    <>
      <Async res={res} rows={4} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="link" title={mine || where ? "Nothing matches" : "Nothing shared yet"} sub={mine || where ? "Clear the filters to see everything shared with you." : "When a teammate shares a board, an agent run, a note or a dashboard, it shows up here, read-only."} action={mine || where ? <Button onClick={onClear}>Show everything</Button> : undefined} />}>
        {() => (
          <>
            <SaysFound text={q.trim() || kind ? (shown.length ? `${plural(shown.length, "shared item")} found` : "Nothing matches") : ""} />
            {shown.length === 0 && <EmptyState icon="filter" title="Nothing matches" sub={more ? `Looked through the latest ${items.length}. Older ones may match.` : "Try another word, or look at every kind."} action={<Button onClick={onClear}>Show everything</Button>} />}
            <Rows keys={shown.map((m) => m.id)} view={JSON.stringify([q, kind])} class="portal-list" aria-label="Shared snapshots">
              {shown.map((m) => (
                <li key={m.id} class="portal-row">
                  <button type="button" class="portal-rowbtn" onClick={() => openSnapshot(m.id)} aria-label={`${m.title}, ${snapshotLabel(m.kind)} shared by ${m.authorName ?? s.nameOf(m.authorId)}`}>
                    <Tile icon={snapshotIcon(m.kind)} size={28} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{m.title}</span>
                      <span class="muted ell" style={{ display: "block", fontSize: "var(--pt-fs-sm)" }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {snapshotWhere(m, s.org)} · {ago(m.updatedAt ?? m.createdAt)}</span>
                    </span>
                    {m.size ? <span class="num muted portal-hide-narrow" style={{ fontSize: "var(--pt-fs-sm)" }}>{fmtBytes(m.size)}</span> : null}
                  </button>
                  {canDeleteSnapshot(m, s.me.user.id, s.org) && <IconButton icon="trash" label={`Delete ${m.title}`} onClick={() => void remove(m)} />}
                </li>
              ))}
            </Rows>
            <div class="muted" role="status">
              {olderReceipt === "added" ? "Older snapshots added to this list." : olderReceipt === "none" ? "No additional snapshots to show from this check." : null}
            </div>
            {more && <div>
              {olderFailed && <Failed error="Could not load older snapshots. The snapshots already loaded are still available." />}
              <Button disabled={busy || res.loading} onClick={loadOlder}>{olderFailed ? "Retry older snapshots" : "Show older snapshots"}</Button>
            </div>}
          </>
        )}
      </Async>
      {openId && <SnapshotSheet key={JSON.stringify([s.account, org, openId])} id={openId} onOpen={openSnapshot} onClose={() => openSnapshot(null)} onDelete={remove} />}
    </>
  );
}

type SnapshotSheetProps = { id: string; onOpen: (id: string) => void; onClose: () => void; onDelete: (m: SnapshotMeta) => Promise<boolean> };
export function SnapshotSheet(props: SnapshotSheetProps) {
  const s = useSession();
  return <ScopedSnapshotSheet key={JSON.stringify([s.account, s.portalOrigin ?? s.portalHost, s.org.id, s.me.user.id, props.id])} {...props} />;
}
function ScopedSnapshotSheet({ id, onOpen, onClose, onDelete }: SnapshotSheetProps) {
  const s = useSession();
  const res = useResource(() => api.freshSnapshot(id, s.account), [id, s.account], false, ["snapshots"]);
  const retrying = useRef(false);
  const retryable = useRef(false);
  const readError = useRef<HTMLDivElement>(null);
  const retryClick = useRef<MouseEvent>();
  retryable.current = !!res.error && res.error.code !== "not_found";
  useLayoutEffect(() => { if (!res.loading) retrying.current = false; }, [res.loading, res.error, res.loadedAt]);
  useLayoutEffect(() => () => { retryable.current = false; }, []);
  const retry = () => {
    if (!retryable.current || retrying.current || api.getAccount() !== s.account) return;
    retrying.current = true;
    const activation = retryClick.current;
    retryClick.current = undefined;
    const region = readError.current;
    const doc = region?.ownerDocument;
    // Only the currently dispatched button click can move focus. A captured event cannot arm a later auto-retry.
    const button = activation?.currentTarget;
    if (activation?.eventPhase && button instanceof HTMLButtonElement && region?.isConnected && doc?.hasFocus() &&
      button === doc.activeElement && region.contains(button)) {
      region.closest<HTMLElement>('[role="dialog"][aria-modal="true"]')?.focus({ preventScroll: true });
    }
    void res.reload();
  };
  const snap = res.error || (res.loading && retrying.current) ? undefined : res.data;
  const packet = snap ? packetOf(snap.body) : null;
  const closing = useRef(false);
  const close = () => { closing.current = true; onClose(); };

  const using = useSharedIn(() => !closing.current);
  const [sharing, setSharing] = useState(false);
  const [sending, setSending] = useState(false);
  const item = snap ? { kind: "shared" as const, id: snap.id, title: snap.title, workspaceId: snap.workspaceId, projectId: snap.projectId } : undefined;
  const maySendIt = !!item && maySend(s, item);
  // Partner review is for project snapshots, by whoever made one or an org admin; the portal checks again.
  const canShare = !!snap?.projectId && canDeleteSnapshot(snap, s.me.user.id, s.org);
  return (
    <Sheet title={snap?.title ?? "Shared snapshot"} sub={snap ? `${snapshotLabel(snap.kind)} · shared by ${snap.authorName ?? s.nameOf(snap.authorId)} · ${fmtTime(snap.createdAt)}` : undefined} width={520} onClose={close}
      footer={snap ? <>
        {/* With somebody to send it to, that is the main thing here, and the rarest sits under More. */}
        {maySendIt && canShare && <MoreMenu label={`More for ${snap.title}`} up items={[{ label: "Share with a partner", icon: "share", onClick: () => setSharing(true) }]} />}
        {canDeleteSnapshot(snap, s.me.user.id, s.org) && <Button kind="danger" icon="trash" onClick={() => void onDelete(snap)}>{snap.kind === "page" ? "Take down" : "Delete"}</Button>}
        <span style={{ flex: 1 }} />
        {sharing && <ShareWithPartner snap={snap} onClose={() => setSharing(false)} />}
        <UseMenu snap={snap} use={using} main={!maySendIt} />
        {maySendIt ? <Button kind="primary" icon="send" onClick={() => setSending(true)}>Send to a teammate…</Button>
          : canShare && <Button icon="share" onClick={() => setSharing(true)}>Share with a partner</Button>}
        {sending && item && <SendTo item={item} onClose={() => setSending(false)} />}
        {using.said && <p role={using.said.bad ? "alert" : "status"} class="muted" style={{ flexBasis: "100%", order: -1, margin: 0, fontSize: "var(--pt-fs-sm)" }}>{using.said.text}</p>}
      </> : undefined}>
      {res.error && !snap ? <div ref={readError}
        onClickCapture={event => { retryClick.current = event; }}>
        <ErrorState error={res.error.code === "not_found" ? "This snapshot is gone, has expired, or is not shared with you." : res.error} onRetry={res.error.code === "not_found" ? undefined : retry} />
      </div> : !snap ? <LoadingRows rows={5} /> : (
          <>
            <KV keyWidth={110} rows={[
              ["Kind", snapshotLabel(snap.kind)],
              ["Shared with", snapshotWhere(snap, s.org)],
              ["Shared by", snap.authorName ?? s.nameOf(snap.authorId)],
              ...(snap.updatedAt ? [["Updated", `${fmtTime(snap.updatedAt)}${snap.updatedBy ? ` by ${s.nameOf(snap.updatedBy)}` : ""}`] as [string, string]] : []),
              ...(snap.expiresAt && !(snap.kind === "page" && snap.expiresAt >= PAGE_NO_EXPIRY) ? [["Expires", fmtTime(snap.expiresAt)] as [string, string]] : []),
              ...(snap.size ? [["Size", <span class="num">{fmtBytes(snap.size)}</span>] as [string, any]] : []),
            ]} />
            <Note icon="eye">{snap.kind === "page" ? "Everyone it is shared with can read this page. Only the person who published it or an administrator can change it or take it down." : "A read-only copy of what was shared. Changes to the original do not show here."}</Note>
            {packet && snap.projectId && snap.orgId && bare(snap.orgId) === bare(s.org.id) && !res.loading
              ? <PacketReviewBody key={JSON.stringify([snap.id, snap.projectId, snap.packetLineage?.revision ?? packet.revision])}
                  account={s.account} org={bare(s.org.id)} project={bare(snap.projectId)} id={snap.id} packet={packet} current={() => !closing.current} />
              : <>
                  {packet && snap.projectId && !res.loading && <p role="status">Review history may be incomplete. Portal did not confirm the review scope.</p>}
                  {snap.kind === "page" && typeof snap.body === "string" ? <PageText text={snap.body} title={snap.title} /> : <SnapshotBody view={viewOfSnapshot(snap.body)} reviewsUnavailable />}
                </>}
            {packet && snap.projectId && snap.packetLineage && snap.packetCorrectionVersion === 1 &&
              <PacketCorrections key={JSON.stringify([s.account,s.org.id,s.me.user.id,snap.projectId,snap.id])}
                account={s.account} person={s.me.user.id} author={snap.authorId}
                authorName={snap.authorName ?? s.nameOf(snap.authorId)} title={snap.title} expiresAt={snap.expiresAt} onOpen={onOpen}
                scope={{ projectId:bare(snap.projectId), snapshotId:snap.id, ...snap.packetLineage }} />}
            {packet && snap.projectId && snap.packetLineage && <PacketHistory account={s.account} project={snap.projectId}
              lineage={snap.packetLineage} opened={id} onOpen={onOpen} onRevise={bare(snap.authorId) === bare(s.me.user.id) ? () => mini.ui.openView({
                app: "dev.mini.browser", view: "main", slot: "pane", newInstance: true,
                params: { revisePacket: { account: s.account, projectId: bare(snap.projectId), snapshotId: snap.id, ...snap.packetLineage } },
              }) : undefined} />}
          </>
        )}
    </Sheet>
  );
}

/** Where this view works now, or nothing before Mini has said. */
function here() {
  try { return { at: mini.context, instance: mini.view?.instance }; } catch { return { at: undefined, instance: undefined }; }
}
const placeKey = (h: ReturnType<typeof here>) => JSON.stringify([h.at?.account, h.at?.org, h.at?.workspace, h.at?.project, h.instance]);

/** Hands a shared item to another app, one at a time. It lives as long as the sheet, so a refresh of the item cannot allow a second send. */
function useSharedIn(open: () => boolean) {
  const s = useSession();
  const flight = useRef<AbortController>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  useLayoutEffect(() => () => { flight.current?.abort(); flight.current = undefined; }, []);
  const send = async (use: Use | "link", snap: Snapshot) => {
    if (flight.current || !open() || api.getAccount() !== s.account) return;
    const mine = new AbortController();
    flight.current = mine;
    const current = () => flight.current === mine && open() && api.getAccount() === s.account;
    setBusy(true);
    setSaid(undefined);
    let board: string | undefined;
    try {
      const request = use === "link" ? linkFor(snap) : requestFor(use, snap, snap.authorName ?? s.nameOf(snap.authorId));
      if (!request) { setSaid({ text: SECRET_WORDS, bad: true }); return; }
      const from = here(), moved = () => placeKey(here()) !== placeKey(from);
      const held = heldBack(from.instance);
      if (held) { setSaid({ text: held, bad: true }); return; }
      if (use === "link" && !mayLinkTask(snap, from.at, s)) { setSaid({ text: "To add it to a task, open a workspace of this organisation first.", bad: true }); return; }
      if (use === "task") {
        const place = taskPlace(snap, from.at, s);
        if ("why" in place) { setSaid({ text: place.why, bad: true }); return; }
        board = place.board;
        if (place.wider && !(await confirmDialog({ signal: mine.signal, danger: false, title: `Add this to the ${board} board?`, body: `Everyone on the ${board} board will see it.`, confirmLabel: "Add task" }))) return;
        if (!current()) return;
        if (moved()) { setSaid({ text: "You are in another workspace or project now, so nothing was sent. Try again.", bad: true }); return; }
      }
      const sent = await mini.intents.send(request).catch(() => undefined);
      if (current()) setSaid(use === "link" ? linkedWords(sent) : usedWords(use, sent, board));
    } finally {
      if (flight.current === mine) { flight.current = undefined; setBusy(false); }
    }
  };
  return { busy, said, send };
}

/** What a shared item can be used for: a new task, a link on one that is there, a note, a question to the Agent, or a copy. */
function UseMenu({ snap, use, main }: { snap: Snapshot; use: ReturnType<typeof useSharedIn>; main: boolean }) {
  const s = useSession();
  const [at, setAt] = useState<{ x: number; y: number }>();
  const pick = (act: () => unknown) => () => { setAt(undefined); void act(); };
  const copy = async (text: string) => {
    const ok = await copyText(text);
    toast(ok ? "Copied" : "Could not copy. Select the text and copy it by hand.", ok ? "ok" : "error");
  };
  const menu = () => {
    const now = here(), held = heldBack(now.instance), place = taskPlace(snap, now.at, s), { text, raw } = readable(snap.body);
    const why = held ?? ("why" in place ? place.why : undefined);
    return <>
      {!held && "board" in place && <MenuItem icon="kanban" sub={`On the ${place.board} board`} onClick={pick(() => use.send("task", snap))}>Add as a task</MenuItem>}
      {!held && mayLinkTask(snap, now.at, s) && <MenuItem icon={TASK_LINK_ICON} sub="A link only you will see" onClick={pick(() => use.send("link", snap))}>{TASK_LINK_LABEL}</MenuItem>}
      {!held && <MenuItem icon="note" onClick={pick(() => use.send("note", snap))}>Save to my notes</MenuItem>}
      {!held && <MenuItem icon="agent" onClick={pick(() => use.send("agent", snap))}>Ask the Agent about it</MenuItem>}
      {!held && <MenuSep />}
      <MenuItem icon="copy" onClick={pick(() => copy(text))}>Copy as text</MenuItem>
      {raw !== undefined && <MenuItem icon="code" onClick={pick(() => copy(raw))}>Copy raw data</MenuItem>}
      {why && <p class="muted" style={{ margin: "var(--sp-1) var(--sp-25)", fontSize: "var(--pt-fs-sm)" }}>{why}</p>}
    </>;
  };
  return <>
    <Button kind={main ? "primary" : ""} haspopup="menu" expanded={!!at} busy={use.busy} onClick={(e) => {
      if (use.busy) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? undefined : { x: r.right - 300, y: r.top - 4 });
    }}>Use in…</Button>
    {at && <Popover x={Math.max(8, at.x)} y={at.y} up width={300} label="Use in…" onClose={() => setAt(undefined)}>{menu()}</Popover>}
  </>;
}

function PacketReviewBody({ account, org, project, id, packet, current }: {
  account: string; org: string; project: string; id: string; packet: NonNullable<ReturnType<typeof packetOf>>; current: () => boolean;
}) {
  const lifetime = useMemo(() => new AbortController(), []);
  useLayoutEffect(() => () => lifetime.abort(), [lifetime]);
  const reviews = useResource(() => api.packetReviews(account, org, project, id, lifetime.signal), [account, org, project, id]);
  const retrying = useRef(false);
  const retryable = useRef(false);
  retryable.current = !!reviews.error && !reviews.loading;
  useLayoutEffect(() => { if (!reviews.loading) retrying.current = false; }, [reviews.loading, reviews.error, reviews.loadedAt]);
  const retry = () => {
    if (!retryable.current || retrying.current || lifetime.signal.aborted || !current() || api.getAccount() !== account) return;
    retrying.current = true;
    void reviews.reload();
  };
  const data = reviews.loading || reviews.error ? undefined : reviews.data;
  return <>
    {reviews.loading && <p role="status">Checking teammate reviews…</p>}
    {reviews.error && <Failed error="Could not load teammate reviews."><Button size="sm" onClick={retry}>Retry teammate reviews</Button></Failed>}
    {data && <p role="status">{data.coverage === "partial" ? "Review history may be incomplete. Showing only the reviews Mini could check." : "Review history may be incomplete. Portal did not confirm the full history."}</p>}
    <SnapshotBody view={packet} reviews={data?.entries} reviewsUnavailable />
  </>;
}

export function SnapshotBody({ view, reviews, reviewsUnavailable }: { view: SnapshotView; reviews?: Map<number, ReviewView[]>; reviewsUnavailable?: boolean }) {
  switch (view.kind) {
    case "text": return <p class="portal-prose">{view.text}</p>;
    case "board": return (
      <section aria-label="Shared board tasks" style={{ display: "grid", gap: "var(--sp-3)" }}>
        {view.columns.map((column, index) => (
          <Section key={index} title={column.name} sub={plural(column.tasks.length, "task")} gap={4}>
            {column.tasks.length ? <ul class="portal-list">{column.tasks.map((task, row) => (
              <li key={row} style={{ padding: "var(--sp-15) 0" }}>
                <strong>{task.title}</strong>
                {task.notes && <p class="muted" style={{ margin: "var(--sp-05) 0", whiteSpace: "pre-wrap" }}>{task.notes}</p>}
              </li>
            ))}</ul> : <p class="muted">No shared tasks in this column.</p>}
          </Section>
        ))}
      </section>
    );
    case "columns": return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        {view.columns.map((c) => (
          <Section key={c.name} title={c.name} sub={`${c.items.length}`} gap={4}>
            {c.items.length ? <ul class="portal-list">{c.items.map((t, i) => <li key={i} class="portal-row" style={{ fontSize: "var(--fs-body)", padding: "var(--sp-15) 0" }}>{t}</li>)}</ul> : <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Empty</div>}
          </Section>
        ))}
      </div>
    );
    case "list": return <ul class="portal-list">{view.items.map((t, i) => <li key={i} class="portal-row" style={{ fontSize: "var(--fs-body)", padding: "var(--sp-15) 0" }}>{t}</li>)}</ul>;
    case "pairs": return <KV keyWidth={140} rows={view.rows.map(([k, v]) => [<span class="mono">{k}</span>, v])} />;
    case "json": return <pre class="mono portal-pre">{view.text}</pre>;
    case "packet": return (
      <Section title={view.title} sub={`${view.entries.length} ${view.entries.length === 1 ? "page" : "pages"} · version ${view.revision}`} gap={8}>
        <ol class="portal-list" aria-label="Pages in this packet" style={{ margin: 0, paddingLeft: "var(--sp-5)" }}>
          {view.entries.map((e, i) => (
            <li key={i} style={{ padding: "var(--sp-15) 0", fontSize: "var(--fs-body)" }}>
              {e.href ? <a href={e.href} target="_blank" rel="noopener noreferrer">{e.title}</a> : <span>{e.title}</span>}
              <div class="muted ell" style={{ fontSize: "var(--pt-fs-sm)" }}>{e.url}</div>
              {e.note && <div style={{ marginTop: "var(--sp-05)" }}>{e.note}</div>}
              {e.excerpt && <blockquote class="muted" style={{ margin: "var(--sp-1) 0 0", fontSize: "var(--pt-fs-sm)" }}>{e.excerpt}</blockquote>}
              <EvidenceLine entry={e} reviews={reviews?.get(i) ?? []} reviewsUnavailable={reviewsUnavailable} />
            </li>
          ))}
        </ol>
        <Note icon="eye">Links open the live pages, which may ask you to sign in. Only the notes and excerpts shown here were shared.</Note>
      </Section>
    );
  }
}

const STATUS_PILL = { unreviewed: ["neutral", "Not reviewed"], verified: ["ok", "Verified"], disputed: ["danger", "Disputed"], contested: ["warn", "Teammates disagree"] } as const;
const CHECK_TEXT = { unchanged: "page still matches", changed: "page looks different", unavailable: "page could not be opened", unchecked: "not compared" } as const;

/** What kind of evidence an entry is, when it was captured, and who has verified or disputed it. The citation above is never edited by a review. */
function EvidenceLine({ entry, reviews, reviewsUnavailable }: { entry: PacketView; reviews: ReviewView[]; reviewsUnavailable?: boolean }) {
  if (!entry.evidence && !reviews.length) return null;
  const status = entryStatus(reviews);
  const [tone, label] = STATUS_PILL[status];
  return (
    <div style={{ marginTop: "var(--sp-1)", display: "flex", flexDirection: "column", gap: "var(--sp-05)", fontSize: "var(--fs-sm)" }}>
      <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center", flexWrap: "wrap" }}>
        {entry.evidence && <Pill kind="neutral">{EVIDENCE_LABEL[entry.evidence]}{entry.by ? ` · ${entry.by}` : ""}</Pill>}
        {!reviewsUnavailable && <Pill kind={tone}>{label}</Pill>}
        {entry.capturedAt && <span class="muted">Captured {fmtTime(entry.capturedAt)}</span>}
      </div>
      {reviews.length > 0 && (
        <ul class="portal-list" aria-label="Reviews of this entry" style={{ margin: 0, paddingLeft: "var(--sp-4)" }}>
          {reviews.map((r) => (
            <li key={r.reviewerId} style={{ padding: "var(--sp-05) 0" }}>
              <b>{r.reviewerName}</b> {r.verdict === "verified" ? "verified" : "disputed"} · {CHECK_TEXT[r.check]}{r.checkedAt ? ` · ${fmtTime(r.checkedAt)}` : ""}
              {r.note && <span class="muted"> — {r.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- skills

type ScopeKind = SkillScope["kind"];
const SCOPE_ITEMS: { value: ScopeKind; label: string }[] = [{ value: "org", label: "Organisation" }, { value: "workspace", label: "Workspace" }, { value: "project", label: "Project" }];

/** The workspace or project the person most likely means: one they administer or manage, else the first. */
function defaultScopeId(s: Session, kind: ScopeKind): string {
  if (kind === "workspace") return bare((s.org.workspaces.find((w) => w.role === "admin") ?? s.org.workspaces[0])?.id);
  const all = s.org.workspaces.flatMap((w) => w.projects);
  return bare((all.find((p) => p.role === "manager") ?? all[0])?.id);
}

function Skills() {
  const s = useSession();
  const org = bare(s.org.id);
  const [kind, setKind] = useState<ScopeKind>(s.nav.params.scope === "workspace" || s.nav.params.scope === "project" ? s.nav.params.scope : "org");
  const [scopeId, setScopeId] = useState(() => s.nav.params.scopeId ?? defaultScopeId(s, kind));
  const changeKind = (k: ScopeKind) => { setKind(k); setScopeId(defaultScopeId(s, k)); };
  const scope: SkillScope | null = kind === "org" ? { kind: "org" } : scopeId ? { kind, id: scopeId } : null;
  const scopeKey = scope ? `${scope.kind}:${scope.kind === "org" ? "" : scope.id}` : "none";
  const read = useResource(async () => ({ scopeKey, skills: scope ? await api.scopedSkills(org, scope) : [] }), [org, scopeKey]);
  // The skills of the place before are not this one's, also while these are read or cannot be.
  const res = { ...read, set: () => {}, data: read.data?.scopeKey === scopeKey ? read.data.skills : undefined };
  useLive(["policy"], () => res.reload());
  const [q, setQ] = useState("");
  const [openName, setOpenName] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ skill?: Skill } | null>(null);
  useEffect(() => { setOpenName(null); setEditing(null); }, [scopeKey]);
  const publisher = !!scope && canPublishScoped(scope, s.role, s.org);
  const missing = res.data === null;
  const list = res.data ?? [];
  const shown = list.filter((k) => !q.trim() || `${k.name} ${k.description}`.toLowerCase().includes(q.trim().toLowerCase()));
  const openSkill = list.find((k) => k.name === openName) ?? null;
  const where = scope ? skillScopeLabel(scope, s.org) : "";
  const targets = kind === "workspace"
    ? s.org.workspaces.map((w) => ({ value: bare(w.id), label: w.name }))
    : s.org.workspaces.flatMap((w) => w.projects.map((p) => ({ value: bare(p.id), label: `${w.name} › ${p.name}` })));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <div class="portal-toolbar">
        <Segmented<ScopeKind> kind="choice" label="Skills for" value={kind} onChange={changeKind} items={SCOPE_ITEMS} />
        {kind !== "org" && targets.length > 0 && <Select ariaLabel={kind === "workspace" ? "Workspace" : "Project"} width={220} value={scopeId} options={targets} onChange={setScopeId} />}
        {(list.length > 6 || q !== "") && <SearchBox value={q} onInput={setQ} placeholder="Search skills" />}
        <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{list.length ? <span class="num">{list.length} of {SKILL_MAX_PER_ORG} skills</span> : null}</span>
        {publisher && !missing && <Button kind="primary" icon="plus" disabled={list.length >= SKILL_MAX_PER_ORG} onClick={() => setEditing({})}>New skill</Button>}
      </div>
      {kind !== "org" && targets.length === 0 ? <EmptyState icon="layers" title={kind === "workspace" ? "No workspaces" : "No projects"} sub="You are not in one yet, so there is nowhere to publish for." />
        : missing ? <Note icon="info">This portal keeps team skills for the whole organisation only. Ask your operator to update it to publish skills for a workspace or a project.</Note>
        : <>
          {!publisher && <Note icon="lock">{kind === "org" ? "Owners, admins and developers publish organisation skills." : kind === "workspace" ? "Workspace admins publish skills for their workspace." : "Project managers and workspace admins publish skills for a project."} Your agents follow the latest version of each.</Note>}
          {kind !== "org" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Agents working in {where.replace(/^(Workspace|Project) · /, "")} use these as well as the organisation's skills.</div>}
          <Async res={res} rows={4} isEmpty={(d) => !d || d.length === 0}
            empty={<EmptyState icon="book" title={kind === "org" ? "No team skills yet" : `No skills for ${where.replace(/^(Workspace|Project) · /, "")} yet`} sub="A skill is a set of Markdown instructions every member's agent can use, such as how your team writes release notes." action={publisher ? <Button kind="primary" onClick={() => setEditing({})}>Write the first skill</Button> : undefined} />}>
            {() => shown.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No skills match “{q}”.</div> : (
              <Rows keys={shown.map((k) => k.name)} view={scopeKey} class="portal-list" aria-label={`Team skills, ${where}`}>
                {shown.map((k) => (
                  <li key={k.name} class="portal-row">
                    <button type="button" class="portal-rowbtn" onClick={() => setOpenName(k.name)}>
                      <Tile icon="book" size={28} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
                          <span class="mono ell" style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)" }}>{k.name}</span>
                          <Pill kind="neutral">v{k.version}</Pill>
                          <Pill kind={k.scope?.kind && k.scope.kind !== "org" ? "progress" : "neutral"}>{skillScopeLabel(k.scope, s.org)}</Pill>
                        </span>
                        <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{k.description || "No description"} · {k.publishedBy?.name ?? "Someone"} · {ago(k.publishedAt)}</span>
                      </span>
                      <span class="num muted portal-hide-narrow" style={{ fontSize: "var(--fs-meta)" }}>{fmtBytes(k.bytes ?? utf8Bytes(k.body ?? ""))}</span>
                    </button>
                  </li>
                ))}
              </Rows>
            )}
          </Async>
        </>}
      {openSkill && scope && <SkillSheet skill={openSkill} scope={scope} onClose={() => setOpenName(null)} onEdit={() => setEditing({ skill: openSkill })}
        onRetracted={async () => { setOpenName(null); await res.reload(); }} />}
      {editing && scope && <SkillEditor scope={scope} existing={editing.skill} all={list} onClose={() => setEditing(null)} onPublished={async (k) => { setEditing(null); await res.reload(); setOpenName(k.name); }} />}
    </div>
  );
}

function SkillSheet({ skill, scope, onClose, onEdit, onRetracted }: { skill: Skill; scope: SkillScope; onClose: () => void; onEdit: () => void; onRetracted: () => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const publisher = canPublishScoped(scope, s.role, s.org);
  const seesVersions = scope.kind === "org" ? canSeeSkillVersions(s.role) : publisher;
  const scopeId = scope.kind === "org" ? "" : scope.id;
  const identity = JSON.stringify([s.account, s.me.user.id, org, scope.kind, scopeId, skill.name]);
  const [selection, setSelection] = useState<{ identity: string; version: number }>();
  // The default follows current instructions; a deliberate historical review does not.
  const version = seesVersions && selection?.identity === identity ? selection.version : skill.version;
  const versions = useResource(() => api.scopedSkillVersions(org, scope, skill.name), [org, skill.name, skill.version], !seesVersions);
  const old = useResource(async () => {
    const selected = await api.scopedSkill(org, scope, skill.name, version);
    if (selected?.name !== skill.name || selected.version !== version) {
      throw new Error("Portal did not return the selected skill version.");
    }
    return selected;
  }, [org, scope.kind, scope.kind === "org" ? "" : scope.id, skill.name, version], version === skill.version);
  const shown = version === skill.version ? skill :
    !old.loading && !old.error && old.data?.name === skill.name && old.data.version === version ? old.data : undefined;
  const where = skillScopeLabel(scope, s.org);
  const canRetract = canRetractScoped(scope, s.role, s.org);
  const review = useMemo(() => ({ abort: new AbortController(), pending: false }),
    [s.account, s.me.user.id, org, scope.kind, scopeId, skill.name, skill.version, canRetract]);
  useLayoutEffect(() => () => review.abort.abort(), [review]);
  const close = () => { review.abort.abort(); onClose(); };
  const current = () => canRetract && !review.abort.signal.aborted && api.getAccount() === s.account;

  const retract = async () => {
    if (!current() || review.pending) return;
    review.pending = true;
    const { signal } = review.abort;
    try {
      if (!(await confirmDialog({ title: `Retract ${skill.name}?`, body: `Every version is withdrawn and agents in ${where === "Org" ? "the organisation" : where.replace(/^(Workspace|Project) · /, "")} stop using it on their next sync. Publishing the name again starts at v${skill.version + 1}.`, confirmLabel: "Retract skill", signal })) || !current()) return;
      await run({ done: `Retracted ${skill.name}`, signal }, async () => {
        try { await api.retractScopedSkill(org, scope, skill.name); }
        finally { if (!current()) review.abort.abort(); }
      }, onRetracted);
    } finally { review.pending = false; }
  };

  const copyToPersonal = () => {
    if (!shown || typeof window === "undefined" || !window.parent || window.parent === window) return;
    window.parent.postMessage({
      type: "mini.skill.copyToPersonal",
      name: shown.name,
      description: shown.description || "",
      body: shown.body,
      from: `${s.org.name} · ${where}`,
    }, "*");
  };

  return (
    <Sheet title={<span class="mono">{skill.name}</span>} label={`Skill ${skill.name}`} sub={skill.description || undefined} width={540} onClose={close}
      footer={<>
        {canRetract && <Button kind="danger" onClick={retract}>Retract</Button>}
        <span style={{ flex: 1 }} />
        {shown && <CopyButton text={shown.body} label="Copy" />}
        {shown && <Button onClick={copyToPersonal}>Copy to Personal…</Button>}
        {publisher && <Button kind="primary" icon="edit" onClick={onEdit}>Publish new version</Button>}
      </>}>
      <KV keyWidth={110} rows={[
        ["Applies to", <Pill kind={scope.kind === "org" ? "neutral" : "progress"}>{where}</Pill>],
        ["Version", <span class="num">v{version}{version === skill.version ? " (current)" : ""}</span>],
        ["Published", shown ? `${fmtTime(shown.publishedAt)} by ${shown.publishedBy?.name ?? "someone"}` : "…"],
        ["Size", <span class="num">{shown ? fmtBytes(shown.bytes ?? utf8Bytes(shown.body)) : "…"}</span>],
      ]} />
      {version !== skill.version && <Note icon="history">You are reading an older version. Agents use v{skill.version}.</Note>}
      {old.error && version !== skill.version ? <ErrorState error={old.error} onRetry={old.reload} /> : !shown ? <LoadingRows rows={4} /> : <pre class="mono portal-pre" aria-label={`Instructions, version ${version}`}>{shown.body}</pre>}
      {seesVersions && !(versions.error && api.isMissingRoute(versions.error)) && (
        <Section title="History" sub={versions.data ? plural(versions.data.length, "version") : undefined}>
          <Async res={versions} rows={2}>
            {(vs) => (
              <ul class="portal-list" aria-label="Versions">
                {vs.map((v) => (
                  <li key={v.version} class="portal-row">
                    <button type="button" class="portal-rowbtn" aria-pressed={v.version === version} onClick={() => setSelection(v.version === skill.version ? undefined : { identity, version: v.version })}>
                      <span class="num" style={{ fontWeight: "var(--fw-semibold)", width: 34 }}>v{v.version}</span>
                      <span style={{ flex: 1, minWidth: 0 }} class="ell">{v.description || "No description"}</span>
                      <span class="muted portal-hide-narrow" style={{ fontSize: "var(--fs-meta)" }}>{v.publishedBy?.name ?? ""} · {ago(v.publishedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Async>
        </Section>
      )}
    </Sheet>
  );
}

function SkillEditor({ scope, existing, all, onClose, onPublished }: { scope: SkillScope; existing?: Skill; all: Skill[]; onClose: () => void; onPublished: (k: Skill) => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const scopeId = scope.kind === "org" ? "" : scope.id;
  const review = useMemo(() => ({ open: true, sending: false }), [s.account, org, scope.kind, scopeId, existing?.name]);
  useLayoutEffect(() => () => { review.open = false; }, [review]);
  const currentReview = () => review.open && api.getAccount() === s.account;
  const close = () => { if (review.open) { review.open = false; onClose(); } };
  const draft = { name: name.trim(), description, body };
  const exactDraft = useRef(draft);
  const composingInstructions = useRef(false);
  const openedDraft = useRef(draft).current;
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const dismiss = () => {
    const latest = exactDraft.current;
    if (!review.sending && (latest.name !== openedDraft.name || latest.description !== openedDraft.description || latest.body !== openedDraft.body)) {
      setDismissBlocked(true);
      return;
    }
    close();
  };
  const editDraft = (field: keyof typeof draft, value: string, paint: (value: string) => void) => {
    if (!currentReview() || review.sending) return;
    exactDraft.current = { ...exactDraft.current, [field]: value };
    paint(value);
  };
  const errors = skillErrors(draft);
  const current = all.find((k) => k.name === draft.name) ?? null;
  const next = (current?.version ?? 0) + 1;
  const unchanged = skillUnchanged(draft, current);
  const bytes = utf8Bytes(body);
  const where = skillScopeLabel(scope, s.org);

  const publish = async () => {
    if (!currentReview() || review.sending || composingInstructions.current) return;
    const latest = exactDraft.current;
    const reviewed = { ...latest, name: latest.name.trim() };
    if (reviewed.name !== draft.name || skillUnchanged(reviewed, current)) return;
    setShow(true);
    if (Object.keys(skillErrors(reviewed)).length) return;
    review.sending = true;
    try {
      await wrap(async () => {
        const k = await api.publishScopedSkill(org, scope, { name: reviewed.name, description: reviewed.description.trim() || undefined, body: reviewed.body });
        if (!currentReview()) return;
        toast(current && k.version === current.version ? `No changes. ${k.name} v${k.version} is still current.` : `Published ${k.name} v${k.version}`);
        await onPublished(k);
      });
    } catch (e) { if (currentReview()) toast((e as Error).message, "error"); }
    finally { review.sending = false; }
  };

  return (
    <Dialog title={existing ? `Publish ${existing.name} v${next}` : scope.kind === "org" ? "New team skill" : `New skill for ${where.replace(/^(Workspace|Project) · /, "")}`}
      sub={`${scope.kind === "org" ? "Every member's agent" : `Agents working in ${where.replace(/^(Workspace|Project) · /, "")}`} use the latest version on their next sync. Every version stays in the history.`} width={620} onClose={dismiss}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || unchanged} onClick={publish}>{unchanged ? `v${current?.version} is current` : `Publish v${next}`}</Button></>}>
      {dismissBlocked && <p role="status">Unsaved skill changes. Keep editing or use Cancel to discard them.</p>}
      <Field label="Name" required mono value={name} disabled={!!existing} autoFocus={!existing} placeholder="release-notes" error={show ? errors.name : undefined}
        hint={!existing && current ? `A skill with this name exists here. Publishing adds v${next}.` : "Lowercase letters, numbers, dashes and underscores."}
        onInput={(v) => editDraft("name", v.includes(" ") ? skillSlug(v) : v.toLowerCase(), setName)} />
      <Field label="Description" value={description} placeholder="One line on when an agent should use it" error={show ? errors.description : undefined} onInput={v => editDraft("description", v, setDescription)} />
      <div onCompositionStart={event => {
        if (event.target instanceof HTMLTextAreaElement && currentReview() && !review.sending) composingInstructions.current = true;
      }} onCompositionEnd={event => {
        if (event.target instanceof HTMLTextAreaElement && composingInstructions.current) {
          editDraft("body", event.target.value, setBody);
          composingInstructions.current = false;
        }
      }}>
        <TextArea label="Instructions (Markdown)" required invalid={show && !!errors.body} describedBy="skill-body-e" mono rows={14} value={body} onInput={v => editDraft("body", v, setBody)} placeholder={"# Release notes\n\nWrite in the past tense. Group changes under Added, Changed and Fixed."} />
        <div class="hint" style={{ display: "flex", gap: "var(--sp-2)" }}>
          {show && errors.body ? <span id="skill-body-e" role="alert" style={{ color: "var(--danger-ink)" }}>{errors.body}</span> : <span>Never put passwords, tokens or keys in a skill.</span>}
          <span class="num" style={{ marginLeft: "auto", color: bytes > SKILL_MAX_BYTES ? "var(--danger-ink)" : undefined }}>{fmtBytes(bytes)} of 64 KB</span>
        </div>
      </div>
    </Dialog>
  );
}
