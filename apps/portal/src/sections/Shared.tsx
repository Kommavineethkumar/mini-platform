// Shared snapshots and team skills (PORTAL_API.md § Shared snapshots, § Team skills): what teammates shared with the
// organisation, and the instructions the organisation gives its members' agents.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, IconButton, KV, Pill, Section, Segmented, Select, Sheet, TextArea, Tile, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, ErrorState, LoadingRows, Note, Page, SearchBox, confirmDialog, run, toast, useBusy, useResource, PageHead } from "../kitx";
import { useLive, useSession } from "../session";
import { EVIDENCE_LABEL, SKILL_MAX_BYTES, SKILL_MAX_PER_ORG, canDeleteSnapshot, canPublishScoped, canRetractScoped, canSeeSkillVersions, entryStatus, fmtBytes, reviewsByEntry, skillScopeLabel, skillErrors, skillSlug, skillUnchanged, snapshotIcon, snapshotLabel, snapshotWhere, utf8Bytes, viewOfSnapshot, SNAPSHOT_KINDS, type SnapshotView } from "../collab";
import { bare, fmtTime, plural } from "../util";
import type { Skill, SkillScope, SnapshotMeta } from "../types";
import { packetOf, type PacketView, type ReviewView } from "../collab";
import type { Session } from "../session";
import { PacketHistory } from "./PacketHistory";
import { PacketCorrections } from "./PacketCorrections";
import { mini, PortalError } from "../host";
import { evidenceIsCurrent, ofProject } from "../projectHome";
import { checkProjectReadScope, takeProjectPin, type ProjectPinEntry, type ProjectReadReceipt, type ProjectReadScope } from "../projectScope";
import { OpenedPartnerShare, OpenPartnerShare, PartnerShares, ShareWithPartner } from "./PartnerReview";
import type { OpenedShare } from "../partnerShare";
export { openedPartnerShareError } from "./PartnerReview";
import { PartnerWorkOrders } from "./PartnerWorkOrders";
import { Fold } from "../fold";

type Tab = "snapshots" | "partners" | "skills";
const isTab = (t: string | undefined): t is Tab => t === "snapshots" || t === "partners" || t === "skills";

export function Shared() {
  const s = useSession();
  const [tab, setTab] = useState<Tab>(isTab(s.nav.params.tab) ? s.nav.params.tab : "snapshots");
  useEffect(() => { if (isTab(s.nav.params.tab)) setTab(s.nav.params.tab); }, [s.nav.params.tab]);
  const consumed = useRef<typeof s.nav.params>();
  const params = s.nav.params;
  const { snapshotAccount, snapshotOrg, snapshotWorkspace, snapshotProject } = params;
  const projectEntry = [snapshotAccount, snapshotOrg, snapshotWorkspace, snapshotProject].some(value => value !== undefined);
  // A retired or partial project link must never silently open the organization-wide snapshot list.
  const org = bare(s.org.id), viewer = bare(s.me.user.id);
  const scope = snapshotWorkspace && snapshotProject && viewer && snapshotAccount === s.account &&
    api.getAccount() === s.account && snapshotOrg === org
    ? { account: s.account, viewer, org, workspace: snapshotWorkspace, project: snapshotProject } : null;
  const takeSnapshotLaunch = useCallback(() => {
    if (projectEntry || !params.snapshot || consumed.current === params) return;
    consumed.current = params;
    return params.snapshot;
  }, [params, projectEntry]);
  return (
    <Page>
      <PageHead title="Shared" sub="Snapshots, partner reviews and team skills." />
      {/* Library's page tabs sit above this section (nav.ts), so its own views are a Segmented control, one level down. */}
      <div class="portal-subtabs"><Segmented<Tab> label="Shared views" value={tab} onChange={setTab} items={[{ value: "snapshots", label: "Shared snapshots" }, { value: "partners", label: "Partner review" }, { value: "skills", label: "Team skills" }]} /></div>
      {tab === "snapshots" ? projectEntry
        ? scope
          ? <ProjectSnapshots key={JSON.stringify(scope)} s={s} scope={scope} takeLaunch={takeSnapshotLaunch} />
          : <div role="status"><Note icon="lock">This project is no longer available here.</Note></div>
        : <Snapshots key={JSON.stringify([s.account, s.org.id, s.me.user.id])} initialWhere="" takeLaunch={takeSnapshotLaunch} />
        : tab === "partners" ? <Partners initial={s.nav.params.ref} /> : <Skills />}
    </Page>
  );
}

type AccessCheck = "checking" | "unavailable" | "absent" | ProjectReadReceipt;

function ProjectSnapshots({ s, scope, takeLaunch }: { s: Session; scope: ProjectReadScope; takeLaunch: () => string | undefined }) {
  const roster = s.org.workspaces;
  const rosterNow = useRef(roster);
  rosterNow.current = roster;
  const ws = roster.find(w => bare(w.id) === scope.workspace);
  const project = ws?.projects.find(p => bare(p.id) === scope.project);
  const [checked, setChecked] = useState<{ roster: typeof roster; result: AccessCheck }>();
  const flight = useRef<AbortController>();
  const region = useRef<HTMLDivElement>(null);
  const abort = () => { flight.current?.abort(); flight.current = undefined; };
  useLayoutEffect(() => abort, [roster]);
  useLive(["members", "tree"], () => { abort(); setChecked(undefined); });
  const result = checked?.roster === roster ? checked.result : undefined;
  const confirmed = result && typeof result === "object" ? result : undefined;
  const retry = async (source: EventTarget | null) => {
    if (flight.current || rosterNow.current !== roster || api.getAccount() !== scope.account) return;
    const read = new AbortController();
    flight.current = read;
    const target = region.current;
    if (target && source === target.ownerDocument.activeElement) target.focus({ preventScroll: true });
    const current = () => flight.current === read && !read.signal.aborted && rosterNow.current === roster && api.getAccount() === scope.account;
    setChecked({ roster, result: "checking" });
    try {
      const receipt = await checkProjectReadScope(scope, read.signal);
      if (current()) setChecked({ roster, result: receipt ?? "absent" });
    } catch {
      if (current()) setChecked({ roster, result: "unavailable" });
    } finally { if (flight.current === read) flight.current = undefined; }
  };
  const initialWhere = `p:${scope.project}`;
  // A later access check may open the project list, not replay an earlier pin.
  useLayoutEffect(() => { if (!project) takeProjectPin(s.nav.params); }, [project, s.nav.params]);
  return <div ref={region} role="region" aria-label="Project shared evidence" tabIndex={-1}>
    {project || confirmed ? <Snapshots initialWhere={initialWhere} takeLaunch={takeLaunch} pinScope={project ? scope : undefined} returnRegion={region}
      checkedWhere={!project && confirmed ? { value: initialWhere, label: `${confirmed.workspaceName} › ${confirmed.projectName}` } : undefined} />
      : <>
        <div role="status"><Note icon="lock">
          {result === "checking" ? "Checking project access…" : result === "unavailable" ? "Could not check project access." :
            result === "absent" ? "This project is no longer available here." : "This project isn’t in your current Portal list yet."}
        </Note></div>
        <Button size="sm" disabled={result === "checking"} onClick={e => void retry(e.currentTarget)}>Check project access</Button>
      </>}
  </div>;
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

/** A read-only result we can render without navigating away from its originating conversation. */
export function MessagePartnerArtifact({ opened }: { opened: OpenedShare }) {
  return <OpenedPartnerShare opened={opened} Body={SnapshotBody} />;
}

// ---------------------------------------------------------------- snapshots

const PAGE = 50;
type KindFilter = "" | (typeof SNAPSHOT_KINDS)[number];

function Snapshots({ initialWhere, takeLaunch, checkedWhere, returnRegion, pinScope }: { initialWhere: string; takeLaunch: () => string | undefined; checkedWhere?: { value: string; label: string }; returnRegion?: RefObject<HTMLDivElement>; pinScope?: ProjectReadScope }) {
  const s = useSession();
  const [kind, setKind] = useState<KindFilter>("");
  const [where, setWhere] = useState(initialWhere);
  const [mine, setMine] = useState(false);
  const whereOptions = [{ value: "", label: "Anywhere" }, ...s.org.workspaces.flatMap((w) => [
    { value: `ws:${bare(w.id)}`, label: w.name },
    ...w.projects.map((p) => ({ value: `p:${bare(p.id)}`, label: `${w.name} › ${p.name}` })),
  ])];
  if (checkedWhere && !whereOptions.some(item => item.value === checkedWhere.value)) whereOptions.push(checkedWhere);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <div class="portal-toolbar">
        <Select<KindFilter> label="Kind" width={200} value={kind} onChange={setKind} options={[{ value: "", label: "All" }, ...SNAPSHOT_KINDS.map((k) => ({ value: k, label: snapshotLabel(k) }))]} />
      </div>
      <Fold id="shared-snapshot-filters" title="More options" sub="Where it was shared, and only yours" autoOpen={where !== "" || mine}>
        <div class="portal-toolbar">
          {whereOptions.length > 1 && <Select label="Where" width={200} value={where} options={whereOptions} onChange={setWhere} />}
          <Checkbox checked={mine} onChange={setMine} label="Only mine" />
        </div>
      </Fold>
      <SnapshotList key={JSON.stringify([kind, where, mine])} kind={kind} where={where} mine={mine} projectEntry={!!initialWhere} defaultProject={!!initialWhere && where === initialWhere} takeLaunch={takeLaunch}
        returnRegion={where === initialWhere ? returnRegion : undefined} pinScope={pinScope} confirmedLocation={checkedWhere?.value === where ? checkedWhere.label : undefined} />
    </div>
  );
}

type PinRead = { entry: ProjectPinEntry; signal: AbortSignal; current: () => boolean; confirmed: () => void; unconfirmed: () => void };

function exactPinMeta(item: SnapshotMeta & { visibility?: string; revokedAt?: number | null }, { id, scope }: ProjectPinEntry) {
  return item.id === id && item.visibility === "org" && item.revokedAt == null &&
    typeof item.expiresAt === "number" && evidenceIsCurrent(item) &&
    bare(item.orgId) === scope.org && bare(item.workspaceId) === scope.workspace && bare(item.projectId) === scope.project;
}

function SnapshotList({ kind, where, mine, projectEntry, defaultProject, takeLaunch, confirmedLocation, returnRegion, pinScope }: { kind: KindFilter; where: string; mine: boolean; projectEntry: boolean; defaultProject: boolean; takeLaunch: () => string | undefined; confirmedLocation?: string; returnRegion?: RefObject<HTMLDivElement>; pinScope?: ProjectReadScope }) {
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
  const [pinRead, setPinRead] = useState<PinRead>();
  const [pinUnconfirmed, setPinUnconfirmed] = useState(false);
  const checkingPin = useRef<AbortController>();
  const pinLifetime = useRef<{ controller: AbortController; waiting: boolean }>();
  const livePinView = useRef({ params: s.nav.params, pinScope, portal: s.portalOrigin });
  livePinView.current = { params: s.nav.params, pinScope, portal: s.portalOrigin };
  const closeDeleteReview = () => { deletion.current?.abort(); deletion.current = undefined; };
  const cancelPinCheck = (notice = true) => {
    if (!checkingPin.current) return;
    checkingPin.current.abort();
    checkingPin.current = undefined;
    if (notice && mounted.current) setPinUnconfirmed(true);
  };
  const openSnapshot = (id: string | null, pin?: PinRead) => {
    closeDeleteReview();
    if (!pin) {
      cancelPinCheck(false);
      pinLifetime.current?.controller.abort();
      pinLifetime.current = undefined;
    }
    setPinRead(pin);
    setOpenId(id);
    if (id) setPinUnconfirmed(false);
  };
  const retirePendingPin = () => {
    cancelPinCheck();
    if (pinLifetime.current?.waiting) {
      openSnapshot(null);
      setPinUnconfirmed(true);
    }
  };
  useLive(["members", "tree"], retirePendingPin);
  useLayoutEffect(retirePendingPin, [s.nav.params, s.portalOrigin, pinScope?.account, pinScope?.viewer, pinScope?.org, pinScope?.workspace, pinScope?.project]);
  const rowTrigger = useRef<HTMLButtonElement>();
  const returnAfterClose = useRef(false);
  const closeSnapshot = () => {
    returnAfterClose.current = !!returnRegion && !!rowTrigger.current && !rowTrigger.current.isConnected;
    rowTrigger.current = undefined;
    openSnapshot(null);
  };
  useLayoutEffect(() => {
    if (openId || !returnAfterClose.current) return;
    returnAfterClose.current = false;
    const target = returnRegion?.current;
    const doc = target?.ownerDocument;
    // The sheet restores a surviving trigger. Only fill the gap left by a removed trigger in this project.
    if (target?.isConnected && doc?.hasFocus() && doc.activeElement === doc.body &&
        api.getAccount() === s.account) target.focus({ preventScroll: true });
  }, [openId, returnRegion, s.account]);
  useLayoutEffect(() => {
    const launched = takeLaunch();
    if (launched) { rowTrigger.current = undefined; openSnapshot(launched); }
  }, [takeLaunch]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current = undefined;
      closeDeleteReview();
      cancelPinCheck();
      pinLifetime.current?.controller.abort();
    };
  }, []);
  const filter = useMemo(() => ({
    kind: kind || undefined,
    workspace: where.startsWith("ws:") ? where.slice(3) : undefined,
    project: where.startsWith("p:") ? where.slice(2) : undefined,
    mine,
  }), [kind, where, mine]);
  const scopedProject = projectEntry ? filter.project : undefined;
  const readPage = async (before?: number) => {
    if (projectEntry && api.getAccount() !== s.account) throw new Error("This project is no longer available here.");
    const query = { ...filter, limit: PAGE, ...(before === undefined ? {} : { before }) };
    const params = s.nav.params;
    if (before === undefined) cancelPinCheck();
    const entry = before === undefined && pinScope ? takeProjectPin(params) : undefined;
    const sameView = () => {
      const now = livePinView.current, expect = entry?.scope, actual = now.pinScope;
      return !!entry && !!expect && !!actual && mounted.current && mini.visible !== false &&
        now.params === params && !!entry.portal && now.portal === entry.portal && api.getAccount() === expect.account &&
        actual.account === expect.account && actual.viewer === expect.viewer && actual.org === expect.org &&
        actual.workspace === expect.workspace && actual.project === expect.project;
    };
    if (!entry || !defaultProject || kind || mine || !sameView()) {
      if (entry) setPinUnconfirmed(true);
      const rows = await api.snapshots(org, query);
      // The snapshot endpoint may ignore the query and return all visible org metadata.
      return scopedProject ? ofProject(rows, scopedProject) : rows;
    }
    const read = new AbortController();
    checkingPin.current = read;
    const current = () => sameView() && !read.signal.aborted;
    const unconfirmed = () => {
      if (mounted.current && livePinView.current.params === params && !read.signal.aborted) {
        openSnapshot(null);
        setPinUnconfirmed(true);
      }
    };
    try {
      const rows = await api.snapshots(org, query, { account: entry.scope.account, signal: read.signal });
      const matches = rows.filter(row => row.id === entry.id);
      if (current() && matches.length === 1 && matches[0] && exactPinMeta(matches[0], entry)) {
        const lifetime = { controller: read, waiting: true };
        pinLifetime.current = lifetime;
        openSnapshot(entry.id, { entry, signal: read.signal, current, unconfirmed, confirmed: () => { lifetime.waiting = false; } });
      } else if (!read.signal.aborted) unconfirmed();
      return ofProject(rows, entry.scope.project);
    } catch (error) {
      unconfirmed();
      throw error;
    } finally {
      if (checkingPin.current === read) checkingPin.current = undefined;
    }
  };
  const res = useResource(() => readPage(), [org, filter], false, ["snapshots"]);
  useLive(["snapshots"], () => {
    pending.current = undefined;
    setBusy(false);
    setOlder([]);
    setEnd(false);
    setOlderFailed(false);
    setOlderReceipt(undefined);
  });
  const items = [...(res.data ?? []), ...older];
  const loadOlder = async () => {
    const last = items[items.length - 1];
    if (!last || res.loading || pending.current) return;
    const request = {};
    pending.current = request;
    setBusy(true);
    setOlderFailed(false);
    setOlderReceipt(undefined);
    try {
      const more = await readPage(last.createdAt);
      if (pending.current !== request) return;
      const added = more.filter(m => !items.some(i => i.id === m.id));
      setOlder(x => [...x, ...added]);
      setOlderReceipt(added.length ? "added" : "none");
      if (more.length < PAGE || (scopedProject && added.length === 0)) setEnd(true);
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
      if (!(await confirmDialog({ signal: review.signal, title: `Delete “${m.title}”?`, body: "Everyone it was shared with loses access to it. The board, run or note it came from is not changed. This cannot be undone.", confirmLabel: "Delete snapshot" })) || !current()) return false;
      await api.deleteSnapshot(org, m.id, s.account);
      if (!current()) return true;
      setOlder(x => x.filter(i => i.id !== m.id));
      setOpenId(id => id === m.id ? null : id);
      await res.reload();
      if (current()) toast(`Deleted “${m.title}”`, "ok");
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
        empty={defaultProject && !mine && !kind
          ? <>{res.loading ? <LoadingRows rows={4} /> : !res.error &&
            <EmptyState icon="link" title="No shared items to show for this project" sub="When a teammate shares a Browser packet, an agent result or other evidence with this project, it appears here if you have access." />}</>
          : <EmptyState icon="link" title={mine || kind || where ? "Nothing matches" : "Nothing shared yet"} sub={mine || kind || where ? "Clear the filters to see everything shared with you." : "When a teammate shares a board, an agent run, a note or a dashboard, it shows up here, read-only."} />}>
        {() => (
          <>
            <ul class="portal-list" aria-label="Shared snapshots">
              {items.map((m) => (
                <li key={m.id} class="portal-row">
                  <button type="button" class="portal-rowbtn" onClick={event => { rowTrigger.current = event.currentTarget; openSnapshot(m.id); }} aria-label={`${m.title}, ${snapshotLabel(m.kind)} shared by ${m.authorName ?? s.nameOf(m.authorId)}`}>
                    <Tile icon={snapshotIcon(m.kind)} size={28} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{m.title}</span>
                      <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {confirmedLocation ?? snapshotWhere(m, s.org)} · {ago(m.createdAt)}</span>
                    </span>
                    {m.size ? <span class="num muted portal-hide-narrow" style={{ fontSize: 11.5 }}>{fmtBytes(m.size)}</span> : null}
                  </button>
                  {canDeleteSnapshot(m, s.me.user.id, s.org) && <IconButton icon="trash" label={`Delete ${m.title}`} onClick={() => void remove(m)} />}
                </li>
              ))}
            </ul>
            <div class="muted" role="status">
              {olderReceipt === "added" ? "Older snapshots added to this list." : olderReceipt === "none" ? "No additional snapshots to show from this check." : null}
            </div>
            {(res.data?.length ?? 0) >= PAGE && !end && <div>
              {olderFailed && <p role="alert">Could not load older snapshots. The snapshots already loaded are still available.</p>}
              <Button disabled={busy || res.loading} onClick={loadOlder}>{olderFailed ? "Retry older snapshots" : "Show older snapshots"}</Button>
            </div>}
          </>
        )}
      </Async>
      {pinUnconfirmed && <div role="status" class="muted">Couldn’t confirm the pinned item in this view.</div>}
      {openId && <SnapshotSheet key={JSON.stringify([s.account, org, openId])} id={openId} project={scopedProject} confirmedLocation={confirmedLocation} pinRead={pinRead} onOpen={openSnapshot} onClose={closeSnapshot} onDelete={remove} />}
    </>
  );
}

type SnapshotSheetProps = { id: string; project?: string; confirmedLocation?: string; pinRead?: PinRead; onOpen: (id: string) => void; onClose: () => void; onDelete: (m: SnapshotMeta) => Promise<boolean> };
export function SnapshotSheet(props: SnapshotSheetProps) {
  const s = useSession();
  return <ScopedSnapshotSheet key={JSON.stringify([s.account, s.portalOrigin ?? s.portalHost, s.org.id, s.me.user.id, props.project, props.id])} {...props} />;
}
function ScopedSnapshotSheet({ id, project, confirmedLocation, pinRead, onOpen, onClose, onDelete }: SnapshotSheetProps) {
  const s = useSession();
  const res = useResource(async () => {
    const notConfirmed = () => {
      pinRead?.unconfirmed();
      throw new Error("Couldn’t confirm the pinned item in this view.");
    };
    if (pinRead && !pinRead.current()) return notConfirmed();
    const snap = pinRead
      ? await api.freshSnapshot(id, s.account, pinRead.signal).catch(notConfirmed)
      : await api.freshSnapshot(id, s.account);
    if (pinRead && (!pinRead.current() || !exactPinMeta(snap, pinRead.entry))) return notConfirmed();
    if (project && ofProject([snap], project).length === 0)
      throw new PortalError("not_found", "This snapshot is no longer shared with this project.", 404);
    return snap;
  }, [id, s.account, project, pinRead], false, ["snapshots"]);
  const retrying = useRef(false);
  const retryable = useRef(false);
  retryable.current = !!res.error && res.error.code !== "not_found";
  useLayoutEffect(() => { if (!res.loading) retrying.current = false; }, [res.loading, res.error, res.loadedAt]);
  useLayoutEffect(() => () => { retryable.current = false; }, []);
  const retry = () => {
    if (!retryable.current || retrying.current || api.getAccount() !== s.account) return;
    retrying.current = true;
    void res.reload();
  };
  const snap = res.error || (res.loading && retrying.current) || (pinRead && !pinRead.current()) ? undefined : res.data;
  useLayoutEffect(() => { if (snap) pinRead?.confirmed(); }, [snap, pinRead]);
  const packet = snap ? packetOf(snap.body) : null;
  const closing = useRef(false);
  const close = () => { closing.current = true; onClose(); };

  const [sharing, setSharing] = useState(false);
  // Partner review is for project snapshots, by whoever made one or an org admin; the portal checks again.
  const canShare = !!snap?.projectId && canDeleteSnapshot(snap, s.me.user.id, s.org);
  return (
    <Sheet title={snap?.title ?? "Shared snapshot"} sub={snap ? `${snapshotLabel(snap.kind)} · shared by ${snap.authorName ?? s.nameOf(snap.authorId)} · ${fmtTime(snap.createdAt)}` : undefined} width={520} onClose={close}
      footer={snap ? <>
        {canDeleteSnapshot(snap, s.me.user.id, s.org) && <Button kind="danger" icon="trash" onClick={() => void onDelete(snap)}>Delete</Button>}
        <span style={{ flex: 1 }} />
        {canShare && <Button icon="link" onClick={() => setSharing(true)}>Share with a partner</Button>}
        {sharing && <ShareWithPartner snap={snap} onClose={() => setSharing(false)} />}
        <CopyButton text={JSON.stringify(snap.body, null, 2)} label="Copy contents" />
      </> : undefined}>
      {res.error && !snap ? <ErrorState error={res.error.code === "not_found" ? "This snapshot is gone, has expired, or is not shared with you." : res.error} onRetry={res.error.code === "not_found" ? undefined : retry} />
        : !snap ? <LoadingRows rows={5} /> : (
          <>
            <KV keyWidth={110} rows={[
              ["Kind", snapshotLabel(snap.kind)],
              ["Shared with", confirmedLocation ?? snapshotWhere(snap, s.org)],
              ["Shared by", snap.authorName ?? s.nameOf(snap.authorId)],
              ...(snap.expiresAt ? [["Expires", fmtTime(snap.expiresAt)] as [string, string]] : []),
              ...(snap.size ? [["Size", <span class="num">{fmtBytes(snap.size)}</span>] as [string, any]] : []),
            ]} />
            <Note icon="eye">A read-only copy of what was shared. Changes to the original do not show here.</Note>
            {packet && snap.projectId && snap.orgId && bare(snap.orgId) === bare(s.org.id) && !res.loading
              ? <PacketReviewBody key={JSON.stringify([snap.id, snap.projectId, snap.packetLineage?.revision ?? packet.revision])}
                  account={s.account} org={bare(s.org.id)} project={bare(snap.projectId)} id={snap.id} packet={packet} current={() => !closing.current} />
              : <>
                  {packet && snap.projectId && !res.loading && <p role="status">Review history may be incomplete. Portal did not confirm the review scope.</p>}
                  <SnapshotBody view={viewOfSnapshot(snap.body)} reviewsUnavailable />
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
    {reviews.error && <p role="alert">Could not load teammate reviews. <Button size="sm" onClick={retry}>Retry teammate reviews</Button></p>}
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
              <div class="muted ell" style={{ fontSize: 11.5 }}>{e.url}</div>
              {e.note && <div style={{ marginTop: "var(--sp-05)" }}>{e.note}</div>}
              {e.excerpt && <blockquote class="muted" style={{ margin: "var(--sp-1) 0 0", fontSize: 12.5 }}>{e.excerpt}</blockquote>}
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
  const res = useResource(async () => (scope ? api.scopedSkills(org, scope) : []), [org, scopeKey]);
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
        <Segmented<ScopeKind> label="Skills for" value={kind} onChange={changeKind} items={SCOPE_ITEMS} />
        {kind !== "org" && targets.length > 0 && <Select label="" width={220} value={scopeId} options={targets} onChange={setScopeId} />}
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
              <ul class="portal-list" aria-label={`Team skills, ${where}`}>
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
              </ul>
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

  return (
    <Sheet title={<span class="mono">{skill.name}</span>} label={`Skill ${skill.name}`} sub={skill.description || undefined} width={540} onClose={close}
      footer={<>
        {canRetract && <Button kind="danger" onClick={retract}>Retract</Button>}
        <span style={{ flex: 1 }} />
        {shown && <CopyButton text={shown.body} label="Copy" />}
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
      <Field label="Name" mono value={name} disabled={!!existing} autoFocus={!existing} placeholder="release-notes" error={show ? errors.name : undefined}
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
        <TextArea label="Instructions (Markdown)" mono rows={14} value={body} onInput={v => editDraft("body", v, setBody)} placeholder={"# Release notes\n\nWrite in the past tense. Group changes under Added, Changed and Fixed."} />
        <div class="hint" style={{ display: "flex", gap: "var(--sp-2)" }}>
          {show && errors.body ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.body}</span> : <span>Never put passwords, tokens or keys in a skill.</span>}
          <span class="num" style={{ marginLeft: "auto", color: bytes > SKILL_MAX_BYTES ? "var(--danger-ink)" : undefined }}>{fmtBytes(bytes)} of 64 KB</span>
        </div>
      </div>
    </Dialog>
  );
}
