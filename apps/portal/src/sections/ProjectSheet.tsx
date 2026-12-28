// One project in a sheet: overview (progress, open tasks, members), check-ins, milestones and linked external reviews, plus the header editor
// for project managers, workspace admins and org admins (PORTAL_API § Project management, migration 9).
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { PageText } from "../pageText";
import { Button, DateField, Dialog, Field, IconButton, KV, LinkButton, Pill, RadioGroup, Section, SegBar, Select, Sheet, Tabs, TextArea, Who, ago, useTeamWords } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import { NewerNote, SAVED_FIRST } from "../newer";
import * as api from "../portal";
import { looksLikeSecret } from "../approvalCard";
import { addHappened, foundAny, happenedWords, healthHint, wordingAsk, whatHappened } from "../checkinDraft";
import { mini, toPortalError } from "../host";
import { Async, confirmDialog, EmptyState, Failed, MoreMenu, Note, run, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { milestoneDay, milestoneEvent, targetDay, targetEvent } from "../projectDates";
import { projectDid, useSharedProject } from "../sharedProject";
import {
  HEALTH, HEALTH_FROM_LABEL, HEALTH_KIND, HEALTH_LABEL, PROJECT_STATUSES, STATUS_KIND, STATUS_LABEL, canDeleteUpdate, canEditProject, canPostUpdate, dueText, isClosed,
  isBotTask, isHealth, isOverdue, milestoneErrors, milestoneOverdue, milestonePct, placeWords, projectPatch, sortMilestones, updateErrors, UPDATE_MAX_BODY, type ProjectRow,
} from "../projects";
import { tellBody, type TellChannel } from "../checkinTell";
import { placesToStart } from "../projectLike";
import { byMe } from "../sinceLooked";
import { bare, fmtDate, fmtTime, plural } from "../util";
import { useAddToSchedule } from "./addToSchedule";
import { ProjectAccess } from "./ProjectAccess";
import { MembershipEditor } from "./Memberships";
import { ExportProjectDialog } from "./ProjectMove";
import { ExternalReviews } from "./ExternalReviews";
import { LinkedWork, ProjectHome } from "./ProjectHome";
import { ProjectSearch } from "./ProjectSearch";
import { SharedWith } from "./ProjectShares";
import { useLinkOnce } from "./linkOnce";
import { Progress, TargetDate, openBoard } from "./Projects";
import { SendTo, maySend } from "./SendTo";
import { StartProject } from "./StartLike";
import { NotSaid, TellLine, notSaid, saidWords, telling, useTellChannels, whyNot, type Unsaid } from "./TellChannel";
import { WorkspaceHome } from "./WorkspaceHome";
import type { Milestone, OrgTask, ProjectHealth, ProjectStatus, ProjectUpdate } from "../types";
import { Panel, Rows, List } from "../moves";
import { SEEN_AT_ONCE, SeenByLine } from "./SeenByLine";
import { SinceLooked, milestoneByMe } from "./SinceLooked";

type Tab = "home" | "overview" | "updates" | "milestones" | "search" | "reviews" | "access";
const TABS: readonly Tab[] = ["home", "overview", "updates", "milestones", "search", "reviews"];
const WORKSPACE_TABS: readonly Tab[] = ["home", "overview"];
/** Reviews from outside, and who has access, are under More: their tab is there while they are open, and a link still leads to the first. */
/** A project, and a workspace, opens on its shared home (Prompt 21) unless a link asks for another tab it has. */
const tabFrom = (t: string | undefined, tabs: readonly Tab[]): Tab | null => (tabs as readonly string[]).includes(t ?? "") ? t as Tab : null;
const day = (d: string) => fmtDate(Date.parse(`${d}T00:00:00`));

function assigneeName(t: OrgTask): string {
  if (!t.assignee && !t.assigneeLabel) return "Unassigned";
  if (!t.assignee) return `${t.assigneeLabel} (agent)`;
  return isBotTask(t) ? `${t.assigneeLabel ?? "A bot"} (bot)` : t.assigneeLabel || "Someone";
}

type ProjectSheetProps = { row: ProjectRow; tasks: OrgTask[] | undefined; today: string; /** False while the page still reads what the row and the tasks are made of. */ ready?: boolean; initialTab?: string; initialMilestone?: string; onClose: () => void; onChanged: () => Promise<void> };
export function ProjectSheet(props: ProjectSheetProps) {
  const s = useSession();
  return <ProjectView key={JSON.stringify([s.account, s.org.id, props.row.workspaceId, props.row.projectId])} {...props} />;
}

function ProjectView({ row, tasks, today, ready = true, initialTab, initialMilestone, onClose, onChanged }: ProjectSheetProps) {
  const s = useSession();
  const isProject = row.kind === "project" && !!row.projectId;
  useSharedProject(row, s);
  // The milestone a link names (the way back from an event), or a new check-in ("Check in…" in Mini's search). A press here that asked for a tab comes first.
  const link = useLinkOnce((p) => isProject && !initialTab && p.project === bare(row.projectId) && !!(p.milestone || p.checkin));
  const linkedMilestone = link?.milestone;
  const [checkIn, setCheckIn] = useState(!!link?.checkin);
  const tabs = isProject ? TABS : WORKSPACE_TABS;
  const [tab, setTab] = useState<Tab>(tabFrom(initialTab, tabs) ?? (linkedMilestone ? "milestones" : checkIn ? "updates" : "home"));
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);
  const places = isProject ? placesToStart(s.role, s.org.workspaces, row.workspaceId) : [];
  const item = isProject && row.projectId ? { kind: "project" as const, id: row.projectId, title: row.name, workspaceId: row.workspaceId, projectId: row.projectId } : undefined;
  useEffect(() => { const t = tabFrom(initialTab, tabs); if (t) setTab(t); }, [initialTab, row.key]);
  const visibleTab = tab === "access" && !row.manages ? "overview" : tab;
  useEffect(() => { if (visibleTab !== tab) setTab(visibleTab); }, [tab, visibleTab]);
  // Someone who looks elsewhere before the form is there does not get it on the way back.
  useEffect(() => { if (visibleTab !== "updates") setCheckIn(false); }, [visibleTab]);

  return (
    <Sheet title={isProject ? row.name : row.workspaceName} sub={isProject ? <>{placeWords(row)}{row.targetDate && <> · <TargetDate date={row.targetDate} today={today} closed={isClosed(row)} /></>} · {row.roleLabel}</> : row.roleLabel.startsWith("Workspace") ? row.roleLabel : `Workspace · ${row.roleLabel}`} width={520} onClose={onClose}
      footer={<>
        <MoreMenu label={`More for ${row.name}`} up items={[
          ...(item && maySend(s, item) ? [{ label: "Send to a teammate…", icon: "send", onClick: () => setSending(true) }] : []),
          ...(canEditProject(row) ? [{ label: "Edit project", icon: "edit", onClick: () => setEditing(true) }, { label: "Export…", icon: "download", onClick: () => setExporting(true) }] : []),
          ...(places.length ? [{ label: "Start another like this…", icon: "copy", onClick: () => setStarting(true) }] : []),
          ...(isProject ? [{ label: "External reviews", icon: "eye", onClick: () => setTab("reviews") }] : []),
          ...(isProject && row.manages ? [{ label: "Who has access", icon: "user", onClick: () => setTab("access") }] : []),
        ]} />
        <span style={{ flex: 1 }} />
        <Button onClick={onClose}>Close</Button>
        {/* The other pages have a first press of their own: one of the two is the main one. */}
        <Button kind={visibleTab === "home" || visibleTab === "overview" ? "primary" : undefined} icon="kanban" onClick={() => openBoard(s, row)}>Open board</Button>
      </>}>
      {/* A project's Home begins with how it stands. */}
      {(isProject ? visibleTab !== "home" : row.total > 0) && <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        {/* A workspace is linked to before its board has a task, and an empty board says nothing about health. */}
        {!isClosed(row) && (tasks !== undefined || row.countsFrom === "server" || row.healthFrom !== "tasks") && <>
          <Pill kind={HEALTH_KIND[row.health]} dot>{HEALTH_LABEL[row.health]}</Pill>
          <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{HEALTH_FROM_LABEL[row.healthFrom]}</span>
        </>}
        {/* A project is going on unless it says otherwise, as on its card. */}
        {row.status && row.status !== "active" && <Pill kind={STATUS_KIND[row.status]}>{STATUS_LABEL[row.status]}</Pill>}
      </div>}
      {isProject && <SinceLooked row={row} tasks={tasks} onTab={setTab} />}
      {isProject && <Tabs<Tab> label="Project" value={visibleTab} onChange={setTab} items={[{ value: "home", label: "Home" }, { value: "overview", label: "Overview" }, { value: "updates", label: "Check-ins" }, { value: "milestones", label: <>Milestones{row.milestonesOpen > 0 && <span class="num muted"> {row.milestonesOpen}</span>}</> }, { value: "search", label: "Search" }, ...(visibleTab === "reviews" ? [{ value: "reviews" as const, label: "Reviews" }] : []), ...(visibleTab === "access" ? [{ value: "access" as const, label: "Access" }] : [])]} />}
      {!isProject && <Tabs<Tab> label="Workspace" value={visibleTab} onChange={setTab} items={[{ value: "home", label: "Home" }, { value: "overview", label: "Overview" }]} />}
      <Panel shows={visibleTab}>
      {visibleTab === "overview" ? <Overview row={row} tasks={tasks} today={today} onChanged={onChanged} />
        : !isProject ? <WorkspaceHome row={row} tasks={tasks} today={today} />
        : visibleTab === "home" ? <ProjectHome row={row} tasks={tasks} today={today} ready={ready} onTab={setTab} onCheckIn={() => { setCheckIn(true); setTab("updates"); }} onRetry={() => void onChanged()} />
        : visibleTab === "search" ? <ProjectSearch projectId={row.projectId!} projectName={row.name} />
        : visibleTab === "reviews" && row.projectId ? <ExternalReviews projectId={row.projectId} projectName={row.name} manages={row.manages} />
        : visibleTab === "updates" ? <CheckIns row={row} tasks={tasks} today={today} start={checkIn} ready={ready} onStarted={() => setCheckIn(false)} onChanged={onChanged} />
        : visibleTab === "access" && row.projectId ? <ProjectAccess projectId={row.projectId} onChanged={onChanged} />
        : <Milestones row={row} today={today} fromRoadmap={initialMilestone} fromLink={linkedMilestone} onChanged={onChanged} />}
      </Panel>
      {editing && <EditProject row={row} onClose={() => setEditing(false)} onSaved={onChanged} />}
      {sending && item && <SendTo item={item} onClose={() => setSending(false)} />}
      {starting && <StartProject like={row} places={places} onClose={() => setStarting(false)} onChanged={onChanged} />}
      {exporting && row.projectId && <ExportProjectDialog projectId={row.projectId} onClose={() => setExporting(false)} />}
    </Sheet>
  );
}

function Overview({ row, tasks, today, onChanged }: { row: ProjectRow; tasks: OrgTask[] | undefined; today: string; onChanged: () => Promise<void> }) {
  const s = useSession();
  const addToSchedule = useAddToSchedule();
  const target = targetDay(row, today);
  const countsKnown = tasks !== undefined || row.countsFrom === "server";
  const open = [...(tasks ?? [])].filter((t) => !t.done).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title));
  return (
    <>
      {row.description && <p class="portal-prose">{row.description}</p>}
      {countsKnown && <Progress row={row} />}
      <KV keyWidth={130} rows={[
        ...(countsKnown ? [
          ["Open", <span class="num">{row.open}</span>],
          ["Overdue", <span class="num" style={{ color: row.overdue && !isClosed(row) ? "var(--danger-ink)" : undefined }}>{row.overdue}</span>],
        ] as [string, ComponentChildren][] : []),
        ...(tasks !== undefined ? [
          ...(row.countsFrom === "tasks" ? [["Due this week", <span class="num">{row.dueSoon}</span>] as [string, ComponentChildren]] : []),
          ["Assigned to you", <span class="num">{row.mineOpen}</span>] as [string, ComponentChildren],
        ] : []),
        ...(row.blocked ? [["Blocked", <span class="num">{row.blocked}</span>] as [string, any]] : []),
        ...(row.targetDate ? [["Target date", <span style={{ display: "inline-flex", flexWrap: "wrap", columnGap: "var(--sp-3)" }}>
          <span class="num" style={{ color: row.targetDate < today && row.open ? "var(--danger-ink)" : undefined }}>{day(row.targetDate)}</span>
          {target && <LinkButton tone="muted" icon="cal" onClick={() => void addToSchedule(targetEvent(row, target))}>Add to Schedule</LinkButton>}
        </span>] as [string, any]] : []),
        ...(row.leadName ? [["Lead", <Who name={row.leadName} size={18} />] as [string, any]] : []),
        ...(row.memberCount !== null ? [["Members", <span class="num">{row.memberCount}</span>] as [string, any]] : []),
      ]} />
      {row.latestUpdate && (
        <Section title="Latest check-in" sub={ago(row.latestUpdate.createdAt)}>
          <UpdateBody u={row.latestUpdate} at={row.workspaceId} />
        </Section>
      )}

      <Section title="Open tasks" sub={open.length ? `${open.length}` : undefined}>
        {tasks === undefined ? <div class="muted">Task list unavailable.</div>
          : open.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing open here.</div> : (
          <List class="portal-list" aria-label={`Open tasks in ${row.name}`}>
            {open.slice(0, 10).map((t) => (
              <li key={t.id} class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => openBoard(s, { ...row, task: t.id })} aria-label={`${t.title}. ${assigneeName(t)}${t.due ? `. ${dueText(t.due, today)}` : ""}. Open on the board`}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span class="ell" style={{ display: "block" }}>{t.title}</span>
                    <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{t.columnName ?? t.column ?? ""}{t.blockedBy?.length ? " · Blocked" : ""}</span>
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--sp-05)", flex: "none", fontSize: "var(--fs-meta)" }}>
                    {t.assignee || t.assigneeLabel ? <Who name={assigneeName(t)} size={18} /> : <span class="muted">Unassigned</span>}
                    {t.due && <span class="num" style={{ color: isOverdue(t, today) ? "var(--danger-ink)" : "var(--muted)" }}>{dueText(t.due, today)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </List>
        )}
        {open.length > 10 && <div class="hint">{open.length - 10} more on the board.</div>}
      </Section>

      {row.kind === "project" && <LinkedWork row={row} />}

      <Section title="Members" sub={row.manages ? "You can change who is here." : undefined}>
        {row.kind === "project" && row.projectId
          ? <MembershipEditor kind="project" id={row.projectId} workspace={row.workspaceName && !row.sharedFrom ? { id: row.workspaceId, name: row.workspaceName } : undefined} editable={row.manages} leadUserId={row.leadUserId} />
          : <MembershipEditor kind="workspace" id={row.workspaceId} editable={row.manages} />}
      </Section>
      {row.kind === "project" && row.projectId && <SharedWith row={row} onChanged={onChanged} />}
    </>
  );
}

// ---------------------------------------------------------------- header editor (owner decision 3)

const AUTO = "";
const NOW_WORDS = { description: "Description", status: "Status", health: "Health", targetDate: "Target date", leadUserId: "Lead" };
function EditProject({ row, onClose, onSaved }: { row: ProjectRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useSession();
  const directHealth = row.healthFrom === "portal" ? row.health : null;
  // Compare edits to what the editor opened with, not a refreshed row another teammate changed.
  // A teammate's value takes its place there once it was shown.
  const [before, setBefore] = useState({ description: row.description, status: row.status, health: directHealth, targetDate: row.targetDate, leadUserId: row.leadUserId });
  const [newer, setNewer] = useState<(keyof typeof before)[]>([]);
  const [draft, paintDraft] = useState({
    description: row.description ?? "", status: row.status ?? "" as ProjectStatus | "",
    health: directHealth ?? AUTO as ProjectHealth | "", targetDate: row.targetDate ?? "", leadUserId: row.leadUserId ?? "",
  });
  const openingDraft = useRef(draft).current;
  const currentDraft = useRef(draft);
  const live = useRef(true);
  const writing = useRef(false);
  const composingDescription = useRef<HTMLTextAreaElement>();
  const [descriptionUnfinished, showDescriptionUnfinished] = useState(false);
  const [dismissBlocked, setDismissBlocked] = useState(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const edit = (next: Partial<typeof draft>) => {
    if (!live.current || writing.current) return;
    currentDraft.current = { ...currentDraft.current, ...next };
    paintDraft(currentDraft.current);
  };
  const [busy, wrap] = useBusy();
  const changed = Object.keys(projectPatch(before, draft)).length > 0;
  const people = s.people.filter((p) => p.status === "active");
  const nowOf = (key: keyof typeof before) => key === "status" ? before.status ? STATUS_LABEL[before.status] : "Not set"
    : key === "health" ? before.health ? HEALTH_LABEL[before.health] : "Automatic"
    : key === "targetDate" ? before.targetDate ? day(before.targetDate) : "none"
    : key === "leadUserId" ? before.leadUserId ? s.nameOf(before.leadUserId) : "No lead" : before.description || "empty";
  const close = () => {
    if (!live.current || writing.current) return;
    live.current = false;
    onClose();
  };

  const dismiss = () => {
    if (!live.current || writing.current) return;
    if (composingDescription.current || JSON.stringify(currentDraft.current) !== JSON.stringify(openingDraft)) {
      setDismissBlocked(true);
      return;
    }
    close();
  };

  const save = async () => {
    if (!live.current || writing.current || composingDescription.current || !row.projectId) return;
    const patch = projectPatch(before, currentDraft.current);
    if (!Object.keys(patch).length) return;
    writing.current = true;
    const project = row.projectId;
    try {
      const base = Object.fromEntries((Object.keys(patch) as (keyof typeof before)[]).map(key => [key, before[key]]));
      const ok = await wrap(() => run({ done: `Saved ${row.name}`, fail: e => {
        const now = newerValues(e) as Partial<typeof before> | null;
        if (!now || !live.current) return undefined;
        setBefore(was => ({ ...was, ...now, ...("description" in now ? { description: now.description || null } : {}) }));
        setNewer(Object.keys(now) as (keyof typeof before)[]);
        return SAVED_FIRST;
      } }, () => api.patchProject(project, patch, base),
        () => live.current ? onSaved() : undefined));
      if (ok && live.current) { live.current = false; onClose(); }
    } finally { writing.current = false; }
  };

  return (
    <Dialog title={`Edit ${row.name}`} sub="Everyone who can see the project sees these." width={500} onClose={dismiss}
      footer={<><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" disabled={busy || descriptionUnfinished || !changed} onClick={save}>Save project</Button></>}>
      <div role="status">{dismissBlocked && "Unsaved project changes. Choose Save project or Cancel."}</div>
      <NewerNote rows={newer.flatMap(key => NOW_WORDS[key] ? [{ label: NOW_WORDS[key], now: nowOf(key) }] : [])} />
      <div onCompositionStart={event => {
        if (!live.current || writing.current || !(event.target instanceof HTMLTextAreaElement)) return;
        composingDescription.current = event.target;
        showDescriptionUnfinished(true);
      }} onCompositionEnd={event => {
        if (!(event.target instanceof HTMLTextAreaElement) || composingDescription.current !== event.target) return;
        composingDescription.current = undefined;
        showDescriptionUnfinished(false);
        edit({ description: event.target.value });
      }}>
        <TextArea label="Description" rows={3} value={composingDescription.current?.value ?? draft.description} disabled={busy}
          onInput={description => { if (!composingDescription.current) edit({ description }); }}
          placeholder="What this project delivers and for whom" />
      </div>
      <div class="portal-formgrid">
        <Select<ProjectStatus | ""> label="Status" value={draft.status} disabled={busy} onChange={status => edit({ status })}
          options={[...(row.status ? [] : [{ value: "" as const, label: "Not set" }]), ...PROJECT_STATUSES.map((v) => ({ value: v, label: STATUS_LABEL[v] }))]} />
        <Select<ProjectHealth | ""> label="Health" value={draft.health} disabled={busy} onChange={health => edit({ health })}
          hint={draft.health ? "Shown instead of the check-ins and tasks until you set it back to automatic." : "From the latest check-in, or worked out from the tasks."}
          options={[{ value: AUTO, label: "Automatic" }, ...HEALTH.map((h) => ({ value: h, label: HEALTH_LABEL[h] }))]} />
        <DateField label="Target date" value={draft.targetDate} disabled={busy} onInput={targetDate => edit({ targetDate })} />
        <Select label="Lead" value={draft.leadUserId} disabled={busy} onChange={leadUserId => edit({ leadUserId })} options={[{ value: "", label: "No lead" }, ...people.map((p) => ({ value: p.userId, label: p.name || p.email }))]} />
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- check-ins

const inFront = (workspace: string): boolean => { try { return bare(mini.context?.workspace) === bare(workspace); } catch { return false; /* not hosted yet */ } };

function UpdateBody({ u, at }: { u: ProjectUpdate; /** The project's workspace: the words marked are those of the one in front, and another may mean something else by them. */ at: string }) {
  const words = useTeamWords(mini.words), seen = new Set<string>(), mark = inFront(at) ? (text: string) => words(text, seen) : undefined;
  const h = isHealth(u.health) ? u.health : "on_track";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
        <Pill kind={HEALTH_KIND[h]} dot>{HEALTH_LABEL[h]}</Pill>
        {u.title && <b style={{ fontWeight: "var(--fw-semibold)", minWidth: 0, overflowWrap: "anywhere" }}>{u.title}</b>}
      </div>
      {/* Check-ins writes its parts under "## Completed" and the like: those are drawn as headings and lists. Anything else shows as it was typed. */}
      {/^## \S/m.test(u.body) ? <PageText text={u.body} title="" mark={mark} /> : <p class="portal-prose">{mark ? mark(u.body) : u.body}</p>}
    </div>
  );
}

function useProjectConfirmationScope() {
  const [scope] = useState(() => new AbortController());
  useLayoutEffect(() => () => scope.abort(), [scope]);
  return scope.signal;
}

type CheckInsProps = { row: ProjectRow; tasks: OrgTask[] | undefined; today: string; /** A link asked for a new check-in: the form opens once, and `onStarted` says that it was seen to. */ start: boolean; ready: boolean; onStarted: () => void; onChanged: () => Promise<void> };
function CheckIns({ row, tasks, today, start, ready, onStarted, onChanged }: CheckInsProps) {
  const s = useSession();
  const res = useResource(() => api.projectUpdates(row.projectId!), [row.projectId], false, ["tasks", "tree"]);
  // A previous empty result does not confirm there are still no check-ins after a teammate update.
  const visible = res.data?.length === 0 && (res.loading || res.error) ? { ...res, data: undefined } : res;
  const [writing, setWriting] = useState(false);
  const [unsaid, setUnsaid] = useState<Unsaid | null>(null);
  const signal = useProjectConfirmationScope();
  const may = canPostUpdate(row, s.role);
  const missing = res.error && api.isMissingRoute(res.error);
  const lastPosted = Math.max(0, ...(res.data ?? (row.latestUpdate ? [row.latestUpdate] : [])).map((u) => u.createdAt));
  const write = () => { onStarted(); setWriting(true); };
  // The form starts from the health, the tasks and the last check-in as they are when it opens, so a link waits for them. After a
  // failed read, and for someone who may not post, the tab is all it opens.
  const known = ready && (visible.data !== undefined || !!res.error);
  useEffect(() => {
    if (!start || !known) return;
    onStarted();
    if (may && !res.error) setWriting(true);
  }, [start, known]);
  const own = (visible.data ?? []).filter((u) => byMe(u, s.me.user.id)).map((u) => u.id);
  // Showing a check-in here counts as seeing it (CR P34-1), so a recurring check's "seen by" includes Portal readers.
  // Each check-in is recorded once per open list; a failed record stays silent and is tried again on the next read,
  // unless this portal has no such route.
  const seenSent = useRef(new Set<string>());
  useEffect(() => {
    for (const u of visible.data ?? []) {
      if (!u.id || u.authorId === s.me.user.id || seenSent.current.has(u.id)) continue;
      seenSent.current.add(u.id);
      void api.markProjectUpdateSeen(u.id).catch((e) => { if (!api.isMissingRoute(e)) seenSent.current.delete(u.id); });
    }
  }, [visible.data, s.me.user.id]);

  const remove = async (u: ProjectUpdate) => {
    if (!(await confirmDialog({ title: "Delete this check-in?", body: `${u.title || "The update"} from ${fmtTime(u.createdAt)} is removed for everyone. This cannot be undone.`, confirmLabel: "Delete check-in", signal })) || signal.aborted) return;
    await run({ done: "Check-in deleted" }, () => api.deleteProjectUpdate(u.id), async () => { await res.reload(); await onChanged(); });
  };

  if (missing) return <Note icon="info">This portal does not keep project check-ins yet. Ask your operator to update it.</Note>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>A short status from the team: what moved, what is next, what is in the way.</span>
        {/* With no check-ins the empty state holds the button, so there is one, not two. */}
        {may && visible.data?.length !== 0 && <Button kind="primary" icon="plus" size="sm" onClick={write}>Post check-in</Button>}
      </div>
      <Async res={visible} rows={3} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="flag" title="No check-ins yet" sub="The latest check-in sets the project's health unless a manager set it directly." action={may ? <Button kind="primary" onClick={write}>Post the first check-in</Button> : undefined} />}>
        {(list) => (
          <Rows keys={list.map((u) => u.id)} class="portal-list" aria-label={`Check-ins for ${row.name}`}>
            {list.map((u) => (
              <li key={u.id} class="portal-row" style={{ alignItems: "flex-start", padding: "var(--sp-25) 0" }}>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
                  <UpdateBody u={u} at={row.workspaceId} />
                  <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{u.author?.name ?? s.nameOf(u.authorId)} · <time dateTime={new Date(u.createdAt).toISOString()}>{fmtTime(u.createdAt)}</time></span>
                  {own.includes(u.id) && <SeenByLine update={u.id} atOnce={own.indexOf(u.id) < SEEN_AT_ONCE} />}
                </div>
                {canDeleteUpdate(u, s.me.user.id, row) && <IconButton icon="trash" label={`Delete check-in from ${fmtTime(u.createdAt)}`} onClick={() => void remove(u)} />}
              </li>
            ))}
          </Rows>
        )}
      </Async>
      {writing && <CheckInDialog row={row} tasks={tasks} today={today} lastPosted={lastPosted} onClose={() => setWriting(false)} onPosted={async (left) => { setWriting(false); setUnsaid(left ?? null); await res.reload(); await onChanged(); }} />}
      {unsaid && <NotSaid {...unsaid} onClose={() => setUnsaid(null)} />}
    </div>
  );
}

/** A part of "what happened" once it is read: null when it could not be. A portal that does not keep such a thing has none. */
function partOf<T>(res: { data?: T[]; error: unknown }): T[] | null {
  return res.data ?? (res.error && api.isMissingRoute(res.error) ? [] : null);
}

type CheckInDialogProps = { row: ProjectRow; tasks: OrgTask[] | undefined; today: string; lastPosted: number; onClose: () => void; /** `unsaid`: the check-in is there, the message about it is not. */ onPosted: (unsaid?: Unsaid) => Promise<void> };
function CheckInDialog({ row, tasks, today, lastPosted, onClose, onPosted }: CheckInDialogProps) {
  const s = useSession(), { account, org } = s, project = row.projectId ?? "";
  const [now] = useState(() => Date.now());
  // Read when the dialog opens and not again: a reload would move the line while the person writes.
  const milestones = useResource(() => api.milestones(project), [project], false, []);
  const snapshots = useResource(() => api.snapshots(org.id, { project, limit: 100 }), [org.id, project], false, []);
  const item = project ? { kind: "project" as const, id: project, title: row.name, workspaceId: row.workspaceId, projectId: project } : null;
  const channels = useTellChannels(item);
  /** The channel that is ticked, or null. */
  const sayIn = useRef<TellChannel | null>(null);
  const looking = (milestones.loading && !milestones.data) || (snapshots.loading && !snapshots.data);
  const happened = useMemo(() => (looking ? null : whatHappened({
    projectId: project, tasks: tasks ?? null, milestones: partOf(milestones), snapshots: partOf(snapshots), lastPosted, today, now,
  })), [looking, tasks, milestones.data, milestones.error, snapshots.data, snapshots.error, lastPosted, today]);
  /** What the button put in the box. `undo` is what was there before, until the person types. */
  const [added, setAdded] = useState<{ undo?: string } | null>(null);
  const [draft, paintDraft] = useState({ health: row.health, title: "", body: "" });
  const latestDraft = useRef(draft);
  const openingHealth = useRef(draft.health).current;
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const edit = (next: Partial<typeof draft>) => {
    latestDraft.current = { ...latestDraft.current, ...next };
    paintDraft(latestDraft.current);
  };
  const { health, title, body } = draft;
  const [show, setShow] = useState(false);
  const [secret, setSecret] = useState(false);
  const [busy, wrap] = useBusy();
  const [confirmation, setConfirmation] = useState<{ recent?: ProjectUpdate[]; error?: boolean } | null>(null);
  const posting = useRef(false);
  const composition = useRef<"title" | "body">();
  const [unfinished, setUnfinished] = useState(false);
  const startText = (field: "title" | "body") => { composition.current = field; setUnfinished(true); };
  // Once typed in, the text is the person's: there is nothing to take back, and an emptied box can be started again.
  const typedBody = (text: string) => setAdded((a) => (a && text.trim() ? {} : null));
  const finishText = (field: "title" | "body", text: string) => {
    if (composition.current !== field) return;
    edit({ [field]: text });
    if (field === "body") { setSecret(false); typedBody(text); }
    composition.current = undefined;
    setUnfinished(false);
  };
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const errors = updateErrors({ health, title, body });
  const cancel = () => { if (!posting.current) onClose(); };
  const dismiss = () => {
    if (!active.current || posting.current || composition.current) return;
    const { health, title, body } = latestDraft.current;
    if (health !== openingHealth || title !== "" || body !== "") {
      setDismissBlocked(true);
      return;
    }
    cancel();
  };
  const foundId = useId();
  const mayFill = () => active.current && !posting.current && !composition.current;
  const start = () => {
    const before = latestDraft.current.body, next = happened && addHappened(before, happened);
    if (!mayFill() || !next) return;
    edit({ body: next });
    setSecret(false);
    setAdded({ undo: before });
  };
  const takeBack = () => {
    if (!mayFill() || added?.undo === undefined) return;
    edit({ body: added.undo });
    setSecret(false);
    setAdded(null);
  };
  // The Agent's panel opens beside this one (CONTRACT § 3.8), so the draft stays here, as it is, while the person is there.
  const asking = useRef(false);
  const askAgent = async () => {
    const text = latestDraft.current.body;
    if (!mayFill() || asking.current || !text.trim()) return;
    if (looksLikeSecret(text)) { setSecret(true); return; }
    asking.current = true;
    try {
      const sent = await mini.intents.send({ intent: "ask.agent", data: wordingAsk(row.name, text) });
      // Mini itself says why when no app took it, and nothing needs saying when the person chose none.
      if (sent.ok && active.current) toast("Opened the Agent. Your update is still here.");
    } catch {
      if (active.current) toast("The Agent could not be opened. Your update is still here.", "error");
    } finally { asking.current = false; }
  };
  const checkRecent = async () => {
    if (posting.current || !confirmation) return;
    posting.current = true;
    setConfirmation({});
    try {
      await wrap(async () => {
        try {
          const recent = await api.checkRecentProjectUpdates(account, row.projectId!);
          if (active.current) setConfirmation({ recent: recent.slice(0, 3) });
        } catch {
          if (active.current) setConfirmation({ error: true });
        }
      });
    } finally { posting.current = false; }
  };
  const post = async () => {
    if (!active.current || posting.current || composition.current || (confirmation && !confirmation.recent)) return;
    setShow(true);
    setSecret(false);
    const finished = latestDraft.current;
    if (Object.keys(updateErrors(finished)).length) return;
    const to = sayIn.current;
    // The Portal looks for secrets in a check-in; a message goes past that, so its words are looked at before either is sent.
    if (to && (looksLikeSecret(finished.title) || looksLikeSecret(finished.body))) { setSecret(true); return; }
    posting.current = true;
    setConfirmation(null);
    try {
      await wrap(async () => {
        try {
          await api.postProjectUpdate(row.projectId!, { health: finished.health, body: finished.body.trim(), ...(finished.title.trim() ? { title: finished.title.trim() } : {}) });
        } catch (e) {
          if (!active.current) return;
          const error = toPortalError(e);
          if (api.isSecretDetected(e)) setSecret(true);
          else if (!error.status || error.status === 408 || error.status >= 500 || error.code === "timeout") setConfirmation({});
          else toast(error.message, "error");
          return;
        }
        if (active.current) projectDid("posted a check-in");
        else if (!to) return;
        const done = `Posted a check-in for ${row.name}`;
        let unsaid: Unsaid | undefined;
        if (to && item) {
          // The tick asked for it, so it is also said for someone who has left the page since.
          const tell = telling(s, to, tellBody(item, finished));
          try {
            const waits = await tell.send();
            if (api.getAccount() === account) toast(waits ? `${done}. ${saidWords(tell, waits)}` : `${done} and said it in ${to.name}`);
          }
          catch (e) { unsaid = { tell, why: whyNot(e) }; if (!active.current) notSaid(tell, unsaid.why); }
        } else toast(done);
        if (active.current) await onPosted(unsaid).catch(() => {});
      });
    } finally { posting.current = false; }
  };

  const hint = healthHint(row, tasks !== undefined, health, today);
  const canUndo = added?.undo !== undefined;
  const fits = !happened || addHappened(body, happened) !== null;
  const offer = !!happened && foundAny(happened) && !added && fits;
  const line = !happened ? "Looking at what happened…"
    : canUndo ? "Added to your update. Read it before you post it."
    : `${happenedWords(happened, now)}${!added && foundAny(happened) && !fits ? " Your update has no room left for it." : ""}`;

  return (
    <Dialog title={`Check in on ${row.name}`} sub="Everyone in the project sees it. It sets the project's health unless a manager set it directly." width={540} onClose={dismiss}
      footer={<><Button disabled={busy} onClick={cancel}>Cancel</Button><Button kind="primary" disabled={busy || unfinished || (!!confirmation && !confirmation.recent)} onClick={() => void post()}>{confirmation?.recent ? "Post again" : busy && !confirmation ? "Posting…" : "Post check-in"}</Button></>}>
      {dismissBlocked && <p role="status">Unsaved check-in. Keep editing or use Cancel to discard it.</p>}
      {confirmation && <div class="portal-fieldset">
        <p role="status">Portal did not confirm this check-in. Your draft is still here. Check recent posts before trying again.</p>
        <Button disabled={busy} onClick={() => void checkRecent()}>{busy ? "Checking…" : "Check recent posts"}</Button>
        {confirmation.error && <Failed error="Could not load recent check-ins. Your draft has not been resent." />}
        {confirmation.recent && (confirmation.recent.length ? <>
          <p>These are recent posts, not a receipt. Posting again could create a duplicate.</p>
          <ul aria-label="Recent check-ins">{confirmation.recent.map((update) =>
            <li key={update.id}><UpdateBody u={update} at={row.workspaceId} /><small>{fmtTime(update.createdAt)}</small></li>)}</ul>
        </> : <p>No recent check-ins were returned. That doesn't prove this post wasn't recorded.</p>)}
      </div>}
      <fieldset class="portal-fieldset" disabled={busy}>
        <legend class="lbl">Health</legend>
        <RadioGroup class="portal-toolbar" label="Health">
          {HEALTH.map((h) => (
            <button key={h} type="button" role="radio" aria-checked={health === h} class="portal-choice" onClick={() => edit({ health: h })}>
              <Pill kind={HEALTH_KIND[h]} dot>{HEALTH_LABEL[h]}</Pill>
            </button>
          ))}
        </RadioGroup>
        {hint && <div class="hint">{hint}</div>}
      </fieldset>
      <Field label="Title" disabled={busy} value={title} onInput={title => edit({ title })} onCompositionStart={() => startText("title")} onCompositionEnd={text => finishText("title", text)} placeholder="Optional, for example Beta shipped" error={show ? errors.title : undefined} />
      <div onCompositionStart={event => { if (event.target instanceof HTMLTextAreaElement) startText("body"); }}
        onCompositionEnd={event => { if (event.target instanceof HTMLTextAreaElement) finishText("body", event.target.value); }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15) var(--sp-2)" }}>
          <span class="lbl" aria-hidden="true" style={{ flex: 1, margin: 0 }}>Update</span>
          {body.trim() && <Button size="sm" kind="ghost" icon="agent" disabled={busy || unfinished} onClick={() => void askAgent()}>Ask the Agent to word it</Button>}
          {/* One button for both, so the keyboard stays on it after a press. The second half of a double press is not an Undo. */}
          {(offer || canUndo) && <Button size="sm" disabled={busy || unfinished} describedBy={foundId} onClick={(e) => { if (e.detail < 2) (canUndo ? takeBack : start)(); }}>{canUndo ? "Undo" : "Start from what happened"}</Button>}
        </div>
        <div id={foundId} class="hint" role="status" style={{ margin: "var(--sp-1) 0 var(--sp-15)" }}>{line}</div>
        <TextArea ariaLabel="Update" required invalid={secret || (show && !!errors.body)} describedBy="checkin-body-e" disabled={busy} rows={Math.min(14, Math.max(7, body.split("\n").length + 1))} value={body} onInput={(v) => { edit({ body: v }); setSecret(false); typedBody(v); }} placeholder={"What moved this week\nWhat is next\nWhat is in the way"} />
        <div class="hint" style={{ display: "flex", gap: "var(--sp-2)" }}>
          {secret ? <span id="checkin-body-e" role="alert" style={{ color: "var(--danger-ink)" }}>This looks like it contains a password, token or key. Remove it, then post again.</span>
            : show && errors.body ? <span id="checkin-body-e" role="alert" style={{ color: "var(--danger-ink)" }}>{errors.body}</span>
            : <span>Never put passwords, tokens or keys in a check-in.</span>}
          <span class="num" style={{ marginLeft: "auto", flex: "none", color: body.length > UPDATE_MAX_BODY ? "var(--danger-ink)" : undefined }}>{body.length} of {UPDATE_MAX_BODY}</span>
        </div>
      </div>
      {item && channels.length > 0 && <TellLine project={item} channels={channels} disabled={busy} onChange={(to) => { sayIn.current = to; }} />}
    </Dialog>
  );
}

// ---------------------------------------------------------------- milestones

function MilestoneBar({ m }: { m: Milestone }) {
  const words = m.totalTasks ? `${m.doneTasks} of ${m.totalTasks} tasks done` : "No tasks linked yet";
  return (
    <div class="portal-meter">
      <div role="img" aria-label={words}>
        {m.totalTasks ? <SegBar height={5} parts={[[m.doneTasks, "var(--ok)"], [Math.max(0, m.totalTasks - m.doneTasks), "var(--fill2)"]]} /> : <div style={{ height: 5, borderRadius: 3, background: "var(--fill2)" }} />}
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", display: "flex", gap: "var(--sp-2)" }} aria-hidden="true">
        <span class="num">{words}</span>{m.totalTasks > 0 && <span class="num" style={{ marginLeft: "auto" }}>{milestonePct(m)}%</span>}
      </div>
    </div>
  );
}

function Milestones({ row, today, fromRoadmap, fromLink, onChanged }: { row: ProjectRow; today: string; fromRoadmap?: string; fromLink?: string; onChanged: () => Promise<void> }) {
  const res = useResource(() => api.milestones(row.projectId!), [row.projectId], false, ["tasks", "tree"]);
  const [unpinnedId, setUnpinnedId] = useState<string>();
  const wanted = fromRoadmap ?? fromLink;
  const linked = wanted ? res.data?.find(m => m.id === wanted) : undefined;
  const first = !!linked && linked.id !== unpinnedId;
  const latestListMissing = wanted && !res.loading && !res.error && res.data !== undefined && !linked;
  const [editing, setEditing] = useState<{ m?: Milestone } | null>(null);
  const [busy, wrap] = useBusy();
  const may = row.manages;
  const addToSchedule = useAddToSchedule();
  const signal = useProjectConfirmationScope();
  const missing = res.error && api.isMissingRoute(res.error);
  const after = async () => { await res.reload(); await onChanged(); };

  const toggling = useRef(false);
  const toggle = async (m: Milestone) => {
    if (signal.aborted || toggling.current) return;
    toggling.current = true;
    try {
      await wrap(() => run({ signal, done: m.status === "closed" ? `Reopened ${m.title}` : `Closed ${m.title}` },
        () => api.patchMilestone(m.id, { status: m.status === "closed" ? "open" : "closed" }).then(() => milestoneByMe(row.key, m.status === "closed" ? -1 : 1)), after));
    } finally { toggling.current = false; }
  };
  const remove = async (m: Milestone) => {
    if (!(await confirmDialog({ title: `Delete ${m.title}?`, body: `${m.totalTasks ? `Its ${plural(m.totalTasks, "task")} stay on the board without a milestone. ` : ""}This cannot be undone.`, confirmLabel: "Delete milestone", signal })) || signal.aborted) return;
    await run({ done: `Deleted ${m.title}` }, () => api.deleteMilestone(m.id), after);
  };

  if (missing) return <Note icon="info">This portal does not keep milestones yet. Ask your operator to update it.</Note>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>Checkpoints with a due date. Tasks are linked to a milestone on the board.</span>
        {/* As with check-ins: with none yet the empty state holds the button. */}
        {may && res.data?.length !== 0 && <Button kind="primary" icon="plus" size="sm" onClick={() => setEditing({})}>New milestone</Button>}
      </div>
      {latestListMissing && <Note icon="info">{fromRoadmap ? "The milestone you opened from the roadmap isn't in this list." : "The milestone you opened isn't in this list. It may have been deleted."}</Note>}
      {linked && <div><Button size="sm" kind="ghost" pressed={first}
        onClick={() => setUnpinnedId(first ? linked.id : undefined)}>Selected milestone first</Button></div>}
      <Async res={res} rows={3} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="flag" title="No milestones yet" sub={may ? "Add the first checkpoint this project is working towards." : "A project manager adds milestones."} action={may ? <Button kind="primary" onClick={() => setEditing({})}>New milestone</Button> : undefined} />}>
        {(list) => {
          const shown = first && linked ? [linked, ...sortMilestones(list.filter(m => m !== linked))] : sortMilestones(list);
          return (
          <Rows keys={shown.map((m) => m.id)} class="portal-list" aria-label={`Milestones for ${row.name}`}>
            {shown.map((m) => {
              const late = milestoneOverdue(m, today), due = milestoneDay(m, today);
              return (
                <li key={m.id} class="portal-row" style={{ alignItems: "flex-start", padding: "var(--sp-25) 0" }}>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", minWidth: 0, flexWrap: "wrap" }}>
                      <b style={{ fontWeight: "var(--fw-semibold)", minWidth: 0, overflowWrap: "anywhere", textDecoration: m.status === "closed" ? "line-through" : undefined }}>{m.title}</b>
                      {fromRoadmap && m === linked && <Pill kind="progress">From roadmap</Pill>}
                      {m.status === "closed" ? <Pill kind="ok" icon="check">Closed</Pill> : late ? <Pill kind="danger">Overdue</Pill> : null}
                      {m.dueDate && <span class="num muted" style={{ fontSize: "var(--fs-meta)", color: late ? "var(--danger-ink)" : undefined }}>{m.status === "closed" ? `Due ${day(m.dueDate)}` : dueText(m.dueDate, today)}</span>}
                    </div>
                    {m.description && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{m.description}</span>}
                    <MilestoneBar m={m} />
                  </div>
                  {may && (
                    <span style={{ display: "inline-flex", gap: "var(--sp-1)", flex: "none" }}>
                      <Button size="sm" disabled={busy} onClick={() => toggle(m)}>{m.status === "closed" ? "Reopen" : "Close"}</Button>
                      <MoreMenu label={`More for ${m.title}`} items={[
                        { label: "Edit", icon: "edit", onClick: () => setEditing({ m }) },
                        ...(due ? [{ label: "Add to Schedule", icon: "cal", onClick: () => void addToSchedule(milestoneEvent(m, due, row)) }] : []),
                        { label: "Delete", icon: "trash", danger: true, sep: true, onClick: () => void remove(m) },
                      ]} />
                    </span>
                  )}
                  {!may && due && <IconButton icon="cal" label={`Add ${m.title} to Schedule`} onClick={() => void addToSchedule(milestoneEvent(m, due, row))} />}
                </li>
              );
            })}
          </Rows>
          );
        }}
      </Async>
      {editing && <MilestoneDialog row={row} m={editing.m} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await after(); }} />}
    </div>
  );
}

function MilestoneDialog({ row, m, onClose, onSaved }: { row: ProjectRow; m?: Milestone; onClose: () => void; onSaved: () => Promise<void> }) {
  const [draft, paintDraft] = useState({ title: m?.title ?? "", description: m?.description ?? "", dueDate: m?.dueDate ?? "" });
  // What the edits are compared with: the milestone as it opened, or a teammate's newer value once it was shown.
  const [openingDraft, setOpeningDraft] = useState(draft);
  const [newer, setNewer] = useState<(keyof typeof draft)[]>([]);
  const currentDraft = useRef(draft);
  const changedFields = (next: typeof draft): Parameters<typeof api.patchMilestone>[1] => ({
    ...(next.title.trim() !== openingDraft.title.trim() ? { title: next.title.trim() } : {}),
    ...(next.description.trim() !== openingDraft.description.trim() ? { description: next.description.trim() || null } : {}),
    ...(next.dueDate !== openingDraft.dueDate ? { dueDate: next.dueDate || null } : {}),
  });
  const live = useRef(true);
  const writing = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const edit = (next: Partial<typeof draft>) => {
    if (!live.current || writing.current) return;
    currentDraft.current = { ...currentDraft.current, ...next };
    paintDraft(currentDraft.current);
  };
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const errors = milestoneErrors(draft);
  const close = () => {
    if (!live.current || writing.current) return;
    live.current = false;
    onClose();
  };
  const composingName = useRef(false);
  const composingDescription = useRef(false);
  const [descriptionUnfinished, showDescriptionUnfinished] = useState(false);
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const dismiss = () => {
    if (!live.current || writing.current) return;
    const { title, description, dueDate } = currentDraft.current;
    if (composingName.current || composingDescription.current ||
        title !== (m?.title ?? "") || description !== (m?.description ?? "") || dueDate !== (m?.dueDate ?? "")) {
      setDismissBlocked(true);
      return;
    }
    close();
  };
  const save = async () => {
    if (!live.current || writing.current || composingName.current || composingDescription.current || !row.projectId) return;
    setShow(true);
    const next = currentDraft.current;
    if (Object.keys(milestoneErrors(next)).length) return;
    const title = next.title.trim(), description = next.description.trim(), dueDate = next.dueDate;
    const patch = m ? changedFields(next) : undefined;
    if (patch && Object.keys(patch).length === 0) return;
    const project = row.projectId;
    writing.current = true;
    try {
      await wrap(() => run({ done: m ? `Saved ${title}` : `Added ${title}`, fail: e => {
        const now = newerValues(e);
        if (!now || !live.current) return undefined;
        const keys = (["title", "description", "dueDate"] as const).filter(key => key in now);
        setOpeningDraft(was => ({ ...was, ...Object.fromEntries(keys.map(key => [key, String(now[key] ?? "")])) }));
        setNewer(keys);
        return SAVED_FIRST;
      } },
        () => m && patch ? api.patchMilestone(m.id, patch, Object.fromEntries(Object.keys(patch).map(key => [key, openingDraft[key as keyof typeof draft] || null])))
                : api.createMilestone(project, { title, ...(description ? { description } : {}), ...(dueDate ? { dueDate } : {}) }),
        () => {
          if (!live.current) return;
          projectDid(m ? "changed a milestone" : "added a milestone");
          live.current = false;
          return onSaved();
        }));
    } finally { writing.current = false; }
  };
  return (
    <Dialog title={m ? `Edit ${m.title}` : `New milestone in ${row.name}`} width={460} onClose={dismiss}
      footer={<><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" disabled={busy || descriptionUnfinished || (!!m && !Object.keys(changedFields(draft)).length)} onClick={save}>{m ? "Save milestone" : "Add milestone"}</Button></>}>
      <div role="status">{dismissBlocked && `Unsaved milestone changes. Choose ${m ? "Save milestone" : "Add milestone"} or Cancel.`}</div>
      <NewerNote rows={newer.map(key => ({ label: { title: "Name", description: "Description", dueDate: "Due date" }[key],
        now: (key === "dueDate" && openingDraft.dueDate ? day(openingDraft.dueDate) : openingDraft[key]) || "empty" }))} />
      <Field label="Name" required value={draft.title} autoFocus disabled={busy} onInput={title => edit({ title })}
        onCompositionStart={() => { composingName.current = true; }}
        onCompositionEnd={title => { edit({ title }); composingName.current = false; }}
        onEnter={save} placeholder="Beta" error={show ? errors.title : undefined} />
      <DateField label="Due date" value={draft.dueDate} disabled={busy} onInput={dueDate => edit({ dueDate })} error={show ? errors.dueDate : undefined} hint="Optional. Shown on the roadmap." />
      <div onCompositionStart={event => {
        if (!live.current || writing.current || !(event.target instanceof HTMLTextAreaElement)) return;
        composingDescription.current = true;
        showDescriptionUnfinished(true);
      }} onCompositionEnd={event => {
        if (!composingDescription.current || !(event.target instanceof HTMLTextAreaElement)) return;
        composingDescription.current = false;
        showDescriptionUnfinished(false);
        edit({ description: event.target.value });
      }}>
        <TextArea label="Description" rows={3} value={draft.description} disabled={busy}
          onInput={description => { if (!composingDescription.current) edit({ description }); }}
          placeholder="Optional: what is done when this is done" />
      </div>
    </Dialog>
  );
}

