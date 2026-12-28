// A project's shared home (Prompt 21): how it stands, what the team is working on, what needs me, what was decided, who is on it and
// where the evidence is. Every row is a view over existing records — the project's board tasks, what the team
// keeps or discusses here (TeamItems.tsx), what is ahead (ComingUp.tsx), what was asked for (ProjectRequests.tsx) and settled
// (ProjectDecided.tsx), what people did lately (ProjectChanges.tsx) and the snapshots shared to it — and opens in the app that
// owns it: tasks and reviews in Team Board on the card, evidence in Shared. Personal boards, chats and
// files never reach this view: the tasks and the team's items are the project's own and the server
// only lists snapshots the caller may see in this project.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, LinkButton, Pill, Section, Select, Tile, ago } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { Async, LoadingRows, Note, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { dueText, isClosed, type ProjectRow } from "../projects";
import { isEmptyProject } from "../projectStand";
import { snapshotIcon, snapshotLabel } from "../collab";
import { HOME_LIMIT, canPin, evidenceIsCurrent, ofProject, pinCandidates, projectHome, type NextItem, type ReviewItem } from "../projectHome";
import type { OrgTask, SnapshotMeta } from "../types";
import { LINK_LIMIT, MAX_PORTFOLIOS_READ, linkLine, projectLinks, type LinkData, type LinkRow } from "../portfolioLinks";
import { openBoard } from "./Projects";
import { AppPins } from "./AppPins";
import { NeedHelp } from "./NeedHelp";
import { DocumentReviews } from "./DocumentReviews";
import { Rows, List } from "../moves";
import { mayDecideTask, mayWriteTasks } from "../answerHere";
import { Below, meOf, useKeptRows, type Slots } from "./answerParts";
import { TaskApproval } from "./TaskApproval";
import { ProjectComingUp } from "./ComingUp";
import { ProjectChanges } from "./ProjectChanges";
import { NotChecked, ProjectItems } from "./TeamItems";
import { ProjectApps } from "./ProjectApps";
import { ProjectDecided } from "./ProjectDecided";
import { ProjectPeople } from "./ProjectPeople";
import { ProjectRequests } from "./ProjectRequests";
import { HowItStands } from "./HowItStands";
import { MadeApps } from "./MadeApps";
import { ProjectTalk } from "./ProjectTalk";
import { WriteUp } from "./WriteUp";

interface HomeProps {
  row: ProjectRow; tasks: OrgTask[] | undefined; today: string;
  /** False while the page still reads its tasks. */
  ready?: boolean;
  onTab: (tab: "overview" | "updates" | "milestones") => void;
  /** Opens a new check-in. */
  onCheckIn?: () => void;
  /** Reads the tasks again. */
  onRetry?: () => void;
}
export function ProjectHome({ row, tasks, today, ready = true, onTab, onCheckIn, onRetry }: HomeProps) {
  const s = useSession();
  const org = bare(s.org.id);
  const pid = row.projectId ? bare(row.projectId) : "";
  // `null` when this portal has no snapshots route at all, so an older deployment explains itself.
  const shared = useResource(() => api.orMissing(api.snapshots(org, { project: pid, limit: 100 })), [org, pid], !pid, ["snapshots"]);
  const [evidenceTick, recheckEvidence] = useState(0);
  const evidence = useMemo(() => {
    const now = Date.now();
    const items = shared.data && ofProject(shared.data, pid).filter(item => evidenceIsCurrent(item, now));
    const nextExpiry = (items ?? []).reduce((soonest, item) => Math.min(soonest, item.expiresAt ?? Infinity), Infinity);
    return { items, nextExpiry };
  }, [pid, shared.data, evidenceTick]);
  useEffect(() => {
    if (!Number.isFinite(evidence.nextExpiry)) return;
    const delay = Math.min(2_147_483_647, Math.max(0, evidence.nextExpiry - Date.now()));
    const timer = setTimeout(() => recheckEvidence(n => n + 1), delay);
    return () => clearTimeout(timer);
  }, [evidence.nextExpiry, evidenceTick]);
  const home = useMemo(
    () => projectHome({ projectId: pid, tasks: tasks ?? [], snapshots: evidence.items === undefined ? [] : evidence.items, meId: s.me.user.id, today, manages: row.manages }),
    [pid, tasks, evidence.items, s.me.user.id, today, row.manages],
  );
  const where = { workspaceId: row.workspaceId, projectId: row.projectId };
  const openTask = (t: OrgTask) => openBoard(s, { ...where, task: t.id });
  // An approval is decided in its row (TaskApproval), by whoever may; the row stays until it is done.
  const reviews = useKeptRows(useMemo(() => home.reviews.map(r => ({ ...r, key: r.task.id })), [home.reviews]));
  const decides = reviews.rows.some(r => r.kind === "approval" || reviews.keeps(r.key)) && mayDecideTask(meOf(s), row.workspaceId, row.projectId);

  const pinsKnown = !shared.loading && !shared.error && home.pinned.every((p) => p.pinned);
  // With nothing pinned the section is only for whoever has something to pin.
  const mayPinHere = pinCandidates(evidence.items ?? []).some((m) => canPin(m, s.me.user.id, row.manages));
  const known = tasks !== undefined || row.countsFrom === "server", fresh = isEmptyProject(row, known) && !tasks?.length;
  // "Coming up" has the tasks that are due further on: the first ones are in "Next up" already.
  const later = useMemo(() => { const listed = new Set([...home.next.map((n) => n.task.id), ...home.reviews.map((r) => r.task.id)]); return (tasks ?? []).filter((t) => !listed.has(t.id)); }, [tasks, home.next, home.reviews]);

  return (
    <HomeParts>
      {pid && <HowItStands key={JSON.stringify([s.account, s.org.id, pid])} row={row} tasks={tasks} today={today} onTab={onTab} onCheckIn={onCheckIn ?? (() => onTab("updates"))} />}

      {home.missing.length > 0 && (
        <Note icon="info">{home.missing.map((m) => <div key={m}>{m}</div>)}</Note>
      )}

      <ProjectApps row={row} />

      {/* A project with nothing yet says so once, at the top. */}
      {!fresh && <Section title="Next up" sub={firstOf(home.nextTotal)} right={pid && !isClosed(row) && <WriteUp key={JSON.stringify([s.account, s.me.user.id, org, row.workspaceId, pid])} row={row} projectId={pid} tasks={tasks} today={today} />}>
        {tasks === undefined ? !ready ? <LoadingRows rows={3} /> : onRetry ? <NotChecked words="Task list unavailable." checking={false} onRetry={onRetry} /> : <div class="muted">Task list unavailable.</div> : home.next.length === 0
          ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No open tasks outside review. Add the next piece of work on the project board.</div>
          : <>
            <NextTasks items={home.next} today={today} label={`Next tasks in ${row.name}`} onOpen={openTask} />
            {home.nextTotal > HOME_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" onClick={() => openBoard(s, row)}>{`See all ${home.nextTotal} on the board`}</LinkButton></div>}
          </>}
      </Section>}

      <AppPins row={row} today={today} />

      <NeedHelp key={JSON.stringify([s.account, s.me.user.id, org, pid])} row={row} tasks={tasks} onOpen={openTask} />

      <ProjectRequests row={row} tasks={tasks} onOpen={openTask} />

      {/* Here while something waits: an empty queue is nothing to read past. */}
      {reviews.rows.length > 0 && <Section title="Waiting for review" sub={reviewSub(home.reviewTotal, home.reviewsForMe)}>
        <List class="portal-list" aria-label={`Reviews in ${row.name}`}>{reviews.rows.map((r) => decides && (r.kind === "approval" || reviews.keeps(r.key))
            ? <TaskApproval key={r.key} taskId={r.key} since={r.task.updatedAt} canTell={mayWriteTasks(meOf(s), row.workspaceId, row.projectId)} keep={on => reviews.keep(r.key, on)} onDecided={() => {}}>{answer => <ReviewRow r={r} onOpen={openTask} answer={answer} />}</TaskApproval>
            : <ReviewRow key={r.key} r={r} onOpen={openTask} />)}</List>
      </Section>}

      {/* The target date and its "Add to Schedule" are in Overview. */}
      <ProjectComingUp row={row} today={today} tasks={later} onTarget={() => onTab("overview")} />

      <ProjectDecided row={row} tasks={tasks} />

      <ProjectPeople row={row} />

      <ProjectTalk row={row} />

      <ProjectItems row={row} />

      <MadeApps row={row} />

      <ProjectChanges row={row} tasks={tasks} shared={evidence.items} onTab={onTab} />

      {pid && <DocumentReviews projectId={pid} wanted={s.nav?.params.review}
        team={{ account: s.account, org, workspace: bare(row.workspaceId), project: pid, me: { id: bare(s.me.user.id), name: s.me.user.name } }} />}

      {(home.pinned.length > 0 || mayPinHere || !!shared.error) && <Section title="Pinned evidence" right={<Button size="sm" kind="ghost" onClick={() => s.go("shared", { tab: "snapshots" })}>All shared</Button>}>
        <Async res={{ ...shared, data: evidence.items }} rows={2}>
          {(list) => <Pinned row={row} list={list} pinned={home.pinned.map((p) => p.snapshot)} pinsKnown={pinsKnown}
            checking={shared.loading} unavailable={!!shared.error} onChanged={shared.reload} />}
        </Async>
      </Section>}
    </HomeParts>
  );
}

/** The parts of a Home under each other, a project's and a workspace's alike. */
export const HomeParts = ({ children }: { children: ComponentChildren }) => <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>{children}</div>;

/** Work in other projects that is linked to this one, in Overview. Nothing where there is none. */
export function LinkedWork({ row }: { row: ProjectRow }) {
  const s = useSession(), org = bare(s.org.id), pid = bare(row.projectId ?? "");
  return pid ? <AcrossProjects key={JSON.stringify([s.account, s.portalOrigin ?? s.portalHost, s.me.user.id, org, row.workspaceId, pid])} account={s.account} org={org} project={pid} projectName={row.name} /> : null;
}

function AcrossProjects({ account, org, project, projectName }: { account: string; org: string; project: string; projectName: string }) {
  const [scope] = useState(() => new AbortController());
  useLayoutEffect(() => () => scope.abort(), [scope]);
  const current = () => !scope.signal.aborted && api.getAccount() === account;
  const links = useResource(async () => {
    if (!current()) return;
    const ids = await api.readProjectLinkPortfolios(account, org, scope.signal);
    if (!current()) return;
    const reads = await Promise.all(ids.slice(0, MAX_PORTFOLIOS_READ).map(id =>
      api.readProjectLinkPortfolio(account, id, scope.signal).catch(() => null)));
    if (!current()) return;
    return {
      data: reads.filter((d): d is LinkData => d !== null),
      incomplete: reads.some(d => d === null),
      bounded: ids.length > MAX_PORTFOLIOS_READ,
    };
  }, [account, org, project]);
  const retrying = useRef(false);
  const [checking, setChecking] = useState(false);
  const retry = async () => {
    if (!current() || retrying.current || links.loading) return;
    retrying.current = true;
    setChecking(true);
    try { await links.reload(); }
    finally { retrying.current = false; if (current()) setChecking(false); }
  };
  const data = !links.error && current() ? links.data : undefined;
  const rows = useMemo(() => projectLinks(project, data?.data ?? []), [project, data]);
  const [limit, setLimit] = useState(LINK_LIMIT);
  const shown = Math.min(limit, rows.length);
  const next = Math.min(LINK_LIMIT, rows.length - shown);
  const checkingLinkedWork = current() && checking;
  if (!rows.length && !data?.incomplete && !data?.bounded && !links.error && !checkingLinkedWork) return null;
  return <Section title="Across projects" sub={rows.length > LINK_LIMIT ? `${shown} of ${rows.length} loaded` : undefined}>
    {(data?.incomplete || links.error || checkingLinkedWork) && <Note icon="warn" action={<Button size="sm" disabled={links.loading || checkingLinkedWork} onClick={() => void retry()}>Retry linked work</Button>}>
      {checkingLinkedWork ? <span role="status">Checking linked work…</span> : "Some linked work could not be checked."}
    </Note>}
    {data?.bounded && <p class="muted">This view checks at most the first {MAX_PORTFOLIOS_READ} portfolios.</p>}
    {rows.length > 0 && <List class="portal-list" aria-label={`Work in other projects linked to ${projectName}`}>
      {rows.slice(0, shown).map(r => <LinkItemRow key={r.key} r={r} />)}
    </List>}
    {rows.length > LINK_LIMIT && <div><Button class="pt-flush" size="sm" kind="ghost"
      onClick={() => setLimit(next ? shown + next : LINK_LIMIT)}>
      {next ? `Show ${next} more linked ${next === 1 ? "item" : "items"}` : `Show first ${LINK_LIMIT} linked items`}
    </Button></div>}
  </Section>;
}

function LinkItemRow({ r }: { r: LinkRow }) {
  return (
    <li class="portal-row">
      <span style={{ flex: 1, minWidth: 0 }}>
        <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{linkLine(r)}</span>
        <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>
          {r.portfolioName}{r.reasons.length > 0 ? ` · ${r.reasons.join("; ")}` : ""}{r.owner ? ` · Decision: ${r.owner}` : ""}
        </span>
      </span>
      {r.direction === "waits_on" && !r.done && <Pill kind={r.late ? "danger" : "warn"}>{r.late ? "Late" : "Waiting"}</Pill>}
    </li>
  );
}

/** Beside the title of a list that shows only its first few: "5 of 12". */
export const firstOf = (total: number) => total > HOME_LIMIT ? `${HOME_LIMIT} of ${total}` : undefined;
function reviewSub(total: number, mine: number): string | undefined {
  if (total === 0) return undefined;
  const base = firstOf(total) ?? `${total}`;
  return mine > 0 ? `${base} · ${mine} need${mine === 1 ? "s" : ""} you` : base;
}

/** The rows of "Next up", here and on a workspace's Home. */
export function NextTasks({ items, today, label, onOpen }: { items: readonly NextItem[]; today: string; label: string; onOpen: (t: OrgTask) => void }) {
  return <List class="portal-list" aria-label={label}>{items.map((n) => <NextRow key={n.task.id} n={n} today={today} onOpen={onOpen} />)}</List>;
}

function NextRow({ n, today, onOpen }: { n: NextItem; today: string; onOpen: (t: OrgTask) => void }) {
  const t = n.task;
  const facts = [t.columnName ?? "To do", n.mine ? "Yours" : t.assigneeLabel || "Unassigned",
    t.blockedBy?.length ? `Waiting on ${plural(t.blockedBy.length, "task")}` : ""].filter(Boolean);
  return (
    <li class="portal-row">
      <button type="button" class="portal-rowbtn" onClick={() => onOpen(t)} aria-label={[t.title, ...facts, n.blocked ? "Blocked" : "", t.due ? dueText(t.due, today) : "", "Open in Board"].filter(Boolean).join(". ")}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{t.title}</span>
          <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>
            {facts.join(" · ")}
          </span>
        </span>
        {n.blocked && <Pill kind="warn">Blocked</Pill>}
        {t.due && <span class="muted num" style={{ fontSize: "var(--fs-meta)", color: n.overdue ? "var(--danger-ink)" : undefined }}>{dueText(t.due, today)}</span>}
      </button>
    </li>
  );
}

function ReviewRow({ r, onOpen, answer }: { r: ReviewItem; onOpen: (t: OrgTask) => void; answer?: Slots }) {
  const t = r.task;
  const facts = [r.kind === "approval" ? "Agent run approval" : (t.columnName ?? "In review"), t.assigneeLabel || "Unassigned", t.updatedAt ? ago(t.updatedAt) : ""].filter(Boolean);
  return (
    <li class={`portal-row${answer ? " pt-answer-row" : ""}`}>
      <button type="button" class="portal-rowbtn" onClick={() => onOpen(t)} aria-label={[t.title, ...facts, r.needsMe ? "Needs you" : "", "Open in Board to review"].filter(Boolean).join(". ")}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{t.title}</span>
          <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>
            {facts.join(" · ")}
          </span>
        </span>
        {r.needsMe && <Pill kind="progress">Needs you</Pill>}
      </button>
      {answer?.actions}<Below panel={answer?.panel} />
    </li>
  );
}

function Pinned({ row, list, pinned, pinsKnown, checking, unavailable, onChanged }: { row: ProjectRow; list: SnapshotMeta[] | null; pinned: SnapshotMeta[]; pinsKnown: boolean; checking: boolean; unavailable: boolean; onChanged: () => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [busy, wrap] = useBusy();
  const [pick, setPick] = useState("");
  const currentPick = useRef("");
  const writing = useRef(false);
  const pinsWritable = useRef(false);
  pinsWritable.current = pinsKnown && list !== null;
  useLayoutEffect(() => () => { pinsWritable.current = false; }, []);
  const choose = (id: string) => { currentPick.current = id; setPick(id); };
  if (list === null) return <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Shared items are not available on this portal.</div>;
  const mayPin = (m: SnapshotMeta) => pinsKnown && canPin(m, s.me.user.id, row.manages);
  const candidates = pinsKnown ? pinCandidates(ofProject(list, row.projectId ?? "")).filter(mayPin) : [];
  const validPick = candidates.some(item => item.id === pick);
  const setPin = async (id: string, on: boolean) => {
    if (!pinsWritable.current || writing.current || !(on ? candidates : pinned).some(m => m.id === id && evidenceIsCurrent(m) && mayPin(m))) return;
    writing.current = true;
    try {
      await wrap(() => run(
        { done: (r: { changed: boolean }) => on ? (r.changed ? "Pinned to the project home." : "Already pinned.") : (r.changed ? "Unpinned." : "Already unpinned.") },
        async () => {
          try { return await api.pinSnapshot(org, id, on, row.projectId ?? ""); }
          catch (error) {
            if (toPortalError(error).code === "pin_unconfirmed" && pinsWritable.current) await onChanged();
            throw error;
          }
        },
        () => { choose(""); return onChanged(); },
      ));
    } finally { writing.current = false; }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      {pinned.length === 0
        ? checking ? <p role="status" class="muted">Checking pinned evidence…</p>
          : unavailable ? null
          : <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{list.length === 0
            ? "Nothing has been shared to this project yet. Share a board, run, note or report to the project from its app."
            : "Nothing pinned yet. Pin the few items a teammate should read first."}</div>
        : (
          <Rows keys={pinned.map((m) => m.id)} class="portal-list" aria-label={`Pinned evidence in ${row.name}`}>
            {pinned.map((m) => (
              <li key={m.id} class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => { if (evidenceIsCurrent(m)) s.go("shared", { tab: "snapshots", snapshot: m.id }); }} aria-label={`Open ${m.title} in Shared`}>
                  <Tile icon={snapshotIcon(m.kind)} size={26} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{m.title}</span>
                    <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {ago(m.createdAt)}</span>
                  </span>
                </button>
                {mayPin(m) && <Button size="sm" kind="ghost" disabled={busy} label={`Unpin ${m.title}`} onClick={() => void setPin(m.id, false)}>Unpin</Button>}
              </li>
            ))}
          </Rows>
        )}
      {candidates.length > 0 && pinned.length < HOME_LIMIT && (
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-end" }}>
          <Select label="Pin a shared item" width={260} value={validPick ? pick : ""} options={[{ value: "", label: "Choose…" }, ...candidates.map((m) => ({ value: m.id, label: `${m.title} (${snapshotLabel(m.kind)})` }))]} disabled={busy} onChange={id => { if (!writing.current) choose(id); }} />
          <Button disabled={!validPick || busy} onClick={() => void setPin(currentPick.current, true)}>Pin</Button>
        </div>
      )}
    </div>
  );
}
