import type { ComponentChildren, ComponentType, RenderableProps } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { appWords } from "@mini/types/itemDiscussion";
import type { ItemLink } from "@mini/types/itemLink";
import { openLinked, useItemDiscussions } from "../itemDiscussions";
import { linkAtEnd } from "../noticeLink";
import { helpOffer, progressRead, remindedWords, requestNote } from "@mini/briefs/handover";
import { mini } from "@mini/sdk";
import {
  CollabAvatarStack,
  CollabStatusPill,
  Section,
  Button,
  Chip,
  ChipGroup,
  Icon,
  Pill,
  useCollabRoom,
} from "@mini/kit";
import type { CollabRoom } from "@mini/sdk";
import { isThanks, notificationWords, type Conversation, type ExternalReview, type OrgNotification } from "@mini/types";
import { isAssignedPlanNotice, notifications, openAssignedPlanNotice, readNotification, refreshExternalReview, type AssignedPlanNotice } from "../portal";
import { externalReviewWords } from "../externalReview";
import { useLive, useSession, type Session } from "../session";
import { bare, workspaceDisplayNames } from "../util";
import { Async, Failed, toast, type Resource, useResource } from "../kitx";
import { mentionToast, newMentions, noticePill, noticeTitle, rowWords } from "../inboxFilter";
import { NEEDS_LIMIT, NEED_FILTERS, NEED_FILTER_LABEL, applyNeedFilter, needCounts, needFilters, whatNeedsMe, type NeedFilter, type NeedItem } from "../whatNeedsMe";
import { isoDay } from "../projects";
import { conversationsForHome } from "../messagesClient";
import { canOpenSection } from "../perms";
import type { MeWorkspace, OrgTask } from "../types";
import { openBoard } from "./Projects";
import { BlockedEscalation, type DecisionSummary } from "./BlockedEscalation";
import { ApprovalsRow, DocRow, DueLine, NEEDS_TITLE, NeedsEmpty, OfferRow, TalkLine, TaskRow, UnreadRow } from "./WhatNeedsMe";
import { moreWords } from "../unreadTalk";
import { useTalkRows, useWaiting } from "../waiting";
import { useDocNeeds } from "../docNeeds";
import { Rows } from "../moves";
import { readable } from "../answerHere";
import { asRead } from "../sendTo";
import { AnswerHere } from "./AnswerHere";
import { Below, Told, useKeptRows } from "./answerParts";
import { namesOf } from "./answerPorts";

/** What Home already has loaded and hands to the list, so one list shows it all: this person's tasks and the approvals count. */
export type NeedsExtra = {
  tasks?: readonly OrgTask[] | undefined;
  dueTaskCheck?: "checking" | "unavailable" | undefined;
  today?: string | undefined;
  /** Approvals waiting; leave undefined for someone who may not open Approvals. */
  approvals?: number | undefined;
  /** The same approvals in words, who and what, the longest waiting first. */
  approvalLines?: readonly string[] | undefined;
  onApprovals?: (() => void) | undefined;
};
export type InboxLayoutProps = { inbox: Resource<OrgNotification[]>; needs: (extra?: NeedsExtra) => ComponentChildren };
type InboxProps = { layout?: ComponentType<InboxLayoutProps> | undefined };

/** Home's "Needs you": one account-scoped notification read, merged with what the page hands in. */
export function CollaborationInbox({ layout }: RenderableProps<InboxProps>) {
  const s = useSession();
  const org = bare(s.org.id);
  // A reused account may now belong to a different person; retire the previous inbox while loading.
  return <ScopedInbox key={JSON.stringify([s.account, org, s.me.user.id])} s={s} org={org} layout={layout} />;
}

function ScopedInbox({ s, org, layout: Layout }: InboxProps & { s: Session; org: string }) {
  const rows = useResource(() => notifications(s.account, org), [], false, []);
  const mayRead = canOpenSection("messages", s.role, s.isOperator);
  const chats = useResource(() => conversationsForHome(s), [], !mayRead, []);
  const needs = (extra?: NeedsExtra) => <InboxRows s={s} org={org} rows={rows} chats={chats} extra={extra} />;
  return Layout ? <Layout inbox={rows} needs={needs} /> : needs();
}

/** Notification IDs are local to the current Portal; the current session tree may prefix its own IDs. */
function oneDestination<T extends { id: string; name: string }>(rows: readonly T[], id: string | null, account: string): T | undefined {
  if (typeof id !== "string" || !id.trim() || id.includes("/")) return undefined;
  const found = rows.filter(row => row.id === id || row.id === `${account}/${id}`);
  const row = found.length === 1 ? found[0] : undefined;
  return row && typeof row.name === "string" && row.name.trim() ? row : undefined;
}

function mentionDestination(item: OrgNotification, account: string, workspaces: readonly MeWorkspace[], names: ReadonlyMap<string, string>): string | undefined {
  if (item.kind !== "message") return undefined;
  const workspace = oneDestination(workspaces, item.workspaceId, account);
  if (!workspace) return undefined;
  const alias = names.get(workspace.id);
  if (!alias && workspaces.some(row => row !== workspace && row.name === workspace.name)) return undefined;
  const workspaceName = alias ?? workspace.name;
  if (item.projectId === null) return workspaceName;
  const project = oneDestination(workspace.projects, item.projectId, account);
  if (!project || workspace.projects.some(row => row !== project && row.name === project.name)) return undefined;
  return `${workspaceName} › ${project.name}`;
}

function InboxRows({ s, org, rows, chats, extra }: { s: Session; org: string; rows: Resource<OrgNotification[]>; chats: Resource<Conversation[]>; extra?: NeedsExtra | undefined }) {
  const destinationPrefix = useId();
  const workspaceNames = useMemo(() => workspaceDisplayNames(s.org.workspaces), [s.org.workspaces]);
  const [readError, setReadError] = useState("");
  const [room, setRoom] = useState<CollabRoom<unknown, unknown> | null>(null);
  const state = useCollabRoom(room);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const refresh = () => { if (active.current) void rows.reload(); };
  const [{ filter, lastFilter }, setFilter] = useState<{ filter: NeedFilter; lastFilter?: NeedFilter }>({ filter: "all" });
  const [showAll, setShowAll] = useState(false);
  const expandedMessage = useRef<HTMLLIElement>(null);
  const expandFrom = useRef<{ button: HTMLButtonElement; key: string; filter: NeedFilter }>();
  const [decisions, setDecisions] = useState<DecisionSummary>({ count: 0, check: "checking" });
  const today = extra?.today ?? isoDay();
  const { offers, talkFailed, sawAnswer, lookAtOffers } = useWaiting(), talks = useTalkRows(), docs = useDocNeeds(s);
  useEffect(() => lookAtOffers(), []);
  const merged = useMemo(() => whatNeedsMe({ tasks: extra?.tasks ?? [], meId: s.me.user.id, today, notifications: rows.data ?? [], approvals: extra?.approvals, talks, offers, docs: docs.items, conversations: chats.data }),
    [extra?.tasks, extra?.approvals, rows.data, chats.data, s.me.user.id, today, talks.map((t) => `${t.id}:${t.head}:${t.count}`).join(), offers, docs.items]);
  // The discussions the rows speak of, by the names of their items ("Budget for the quarter"), as Messages calls them.
  const spokenOf = useMemo(() => {
    const ids = new Set((rows.data ?? []).flatMap((r) => (r.kind === "message" ? [bare(r.conversationId)] : [])));
    return (chats.data ?? []).filter((c) => ids.has(bare(c.id)));
  }, [rows.data, chats.data]);
  const { describe } = useItemDiscussions(s, spokenOf, null);
  const itemOf = (r: OrgNotification): string | null => {
    const about = r.kind === "message" ? spokenOf.find((c) => bare(c.id) === bare(r.conversationId)) : undefined;
    return (about && describe(about)?.name) ?? null;
  };
  // NTF-11: a mention that arrives while the inbox is open is announced once, with a way to open it. The rows waiting
  // when the inbox first loads are not announced.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const list = rows.data;
    if (!list) return;
    for (const item of newMentions(seen.current, list).slice(0, 3)) toast(mentionToast(item, itemOf(item)), "ok", { label: "Open", run: () => openRow(item) });
    seen.current = new Set(list.map((r) => r.id));
  }, [rows.data]);
  const marking = useRef(new Set<string>());
  const [reading, setReading] = useState<ReadonlySet<string>>(new Set());
  // `also`: unread copies of the same notice (whatNeedsMe lists them as one row); they are read with it.
  const mark = (id: string, failure: string, also: readonly string[] = []) => {
    if (!active.current || marking.current.has(id)) return false;
    marking.current.add(id);
    setReading(new Set(marking.current));
    void (async () => {
      let confirmed = false;
      try {
        await readNotification(s.account, org, id);
        confirmed = true;
        for (const copy of also) await readNotification(s.account, org, copy);
      } catch {
        if (active.current) setReadError(confirmed ? "Could not confirm that every copy of this notice was marked as read." : failure);
      } finally {
        // A failed duplicate must not make the already confirmed primary look unread until the next open.
        if (confirmed && active.current) await rows.reload();
        marking.current.delete(id);
        if (active.current) setReading(new Set(marking.current));
      }
    })();
    return true;
  };
  /** What the message is about, in its own app. The message itself stays in Messages. */
  function openAbout(item: OrgNotification, link: ItemLink, also: readonly string[] = []) {
    const why = openLinked(s, link);
    if (why) { toast(why, "error"); return; }
    if (!item.readAt) mark(item.id, "Could not mark this item as read. Try again.", also);
  }
  function openRow(item: OrgNotification, also: readonly string[] = []) {
    if (!active.current || isAssignedPlanNotice(item) || (!item.readAt && !mark(item.id, "Could not mark this item as read. Open it again to retry.", also))) return;
    setReadError("");
    // A mention in a message opens its thread at that message, here in Portal's Messages.
    if (isThanks(item)) s.go("thanks", { thanks: item.id, at: String(Date.now()) });
    else if (item.kind === "message") s.go("messages", item.why === "unsent" ? { waiting: "1", at: String(Date.now()) } : { conversation: item.conversationId, message: item.messageId });
    else openBoard(s, { workspaceId: item.workspaceId ?? "", projectId: item.projectId, task: item.taskId });
  }
  useEffect(() => {
    if (!mini.collab) return;
    let generation = 0;
    let opened: CollabRoom<unknown, unknown> | null = null;
    const open = async () => {
      const current = ++generation;
      try {
        const next = await mini.collab.room("portal");
        if (current !== generation) {
          next.close();
          return;
        }
        opened?.close();
        opened = next;
        setRoom(next);
      } catch {
        /* Presence is optional. */
      }
    };
    const off = mini.collab.onScope(() => void open());
    void open();
    return () => {
      generation++;
      off();
      opened?.close();
    };
  }, [org]);
  useLive(["tasks"], refresh);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The events are only refresh signals. Portal's notification endpoint still decides what is readable.
    const off = mini.on?.("portal.event", (event) => {
      if ((event?.action !== "message.created" && event?.action !== "inbox.assigned_plan.changed" && event?.action !== "message.later" && event?.action !== "message.saved" && event?.action !== "thanks.changed") ||
          event.account !== s.account || typeof event.orgId !== "string" || bare(event.orgId) !== org) return;
      timer ??= setTimeout(() => { timer = undefined; refresh(); if (event.action === "message.created" && active.current) void chats.reload(); }, 400);
    });
    return () => { clearTimeout(timer); off?.(); };
  }, [s.account, org]);
  const placeOf = (project: string) => { for (const w of s.org.workspaces) for (const p of w.projects) if (bare(p.id) === bare(project)) return `${workspaceNames.get(w.id) ?? w.name} › ${p.name}`; };
  const openTask = (t: OrgTask) => openBoard(s, { workspaceId: bare(t.workspaceId), projectId: t.projectId ? bare(t.projectId) : null, task: t.id });
  const available = needFilters(merged.items);
  // Keep the chosen view keyboard-reachable even when a refreshed feed has no rows of that kind.
  const filtered = filter !== "all";
  const chips = lastFilter ? NEED_FILTERS.filter(f => f === "all" || f === lastFilter || available.includes(f)) : available;
  const counts = needCounts(merged.items);
  // A row being answered keeps its place until it is done, whatever the feed says meanwhile.
  const kept = useKeptRows(merged.items);
  const list = applyNeedFilter(kept.rows, filter);
  const taskCheck = filter === "task" ? extra?.dueTaskCheck : undefined;
  const visible = showAll ? list : list.slice(0, NEEDS_LIMIT);
  const firstExtra = list[NEEDS_LIMIT];
  const firstExtraMessage = firstExtra?.type === "notice" && firstExtra.notice.kind === "message" ? firstExtra.key : undefined;
  const toggleMore = (event: MouseEvent) => {
    const button = event.currentTarget;
    if (!showAll && firstExtraMessage && event.detail === 0 && button instanceof HTMLButtonElement &&
        button.ownerDocument.hasFocus() && button.ownerDocument.activeElement === button) {
      expandFrom.current = { button, key: firstExtraMessage, filter };
    } else expandFrom.current = undefined;
    setShowAll(!showAll);
  };
  useLayoutEffect(() => {
    const from = expandFrom.current, row = expandedMessage.current;
    expandFrom.current = undefined;
    if (!showAll || !active.current || !from || from.filter !== filter || from.key !== firstExtraMessage ||
        !from.button.isConnected || !row?.isConnected) return;
    const doc = row.ownerDocument;
    if (from.button.ownerDocument === doc && doc.hasFocus() && doc.activeElement === from.button) {
      // Announce the new row without focusing its Open action: held Enter must not open a message.
      row.focus();
    }
  }, [showAll, filter, firstExtraMessage]);
  const waiting = merged.waiting + decisions.count;
  // The inbox read may fail while the tasks and approvals Home handed in are fine: those rows still show.
  const loaded = rows.data !== undefined;
  const noticeRow = (it: Extract<NeedItem, { type: "notice" }>) => {
    const item = it.notice;
    // "I can help" names the holder in a comment: the row says it as what it is, and Reply answers it.
    const helps = item.kind === "task" && helpOffer(item.body) === bare(s.me.user.id);
    // "Ready for review" names whoever is asked for a look: the row says so, with what to look at beneath.
    const request = item.kind === "task" ? requestNote(item.body, bare(s.me.user.id)) : undefined, look = request?.asks === "review" ? request : undefined;
    const words = helps ? { who: item.sender, action: "can help with" } : look ? { who: item.sender, action: "asks you to look at" } : notificationWords(item);
    const pill = noticePill(item);
    const destination = mentionDestination(item, s.account, s.org.workspaces, workspaceNames);
    const destinationId = destination ? `${destinationPrefix}-${item.id}` : undefined;
    const opensTask = item.kind === "task_assigned" || item.kind === "task_work" || item.kind === "review_requested";
    const linked = item.kind === "message" && !isThanks(item) ? linkAtEnd(asRead(item).body) : null;
    const wrote = rowWords(item, item.kind === "message" ? linked?.text ?? asRead(item).body : look?.note ?? progressRead(item.body), bare(s.me.user.id));
    const openLabel = linked ? `Open in ${appWords(linked.link.app)}` : isThanks(item) ? "See the thanks" : item.kind === "message" ? "Open message" : opensTask ? "Open in Board" : "Open thread";
    const sender = item.kind === "message" && typeof words.who === "string" ? words.who.trim() : "";
    const title = noticeTitle(item, itemOf(item));
    const conversation = item.kind === "message" && typeof title === "string" ? title.trim() : "";
    const messageLabel = sender || conversation
      ? `${openLabel}${sender ? ` from ${sender}` : ""}${conversation ? ` in ${conversation}` : ""}`
      : undefined;
    return (
      <AnswerHere key={it.key} it={it} about={title} mark={mark} reading={reading.has(item.id)} keep={on => kept.keep(it.key, on)} refresh={refresh}
        done={item.kind === "task_assigned" && !!extra?.tasks?.some(t => t.done && bare(t.id) === bare(item.taskId))}>{answer =>
      <li class="portal-row pt-need" data-need={it.kind}
        tabIndex={item.kind === "message" ? -1 : undefined} ref={showAll && it.key === firstExtraMessage ? expandedMessage : undefined}>
        <Pill kind={pill.tone}>{pill.label}</Pill>
        <div class="pt-need-body">
          <b>{words.who}</b>{item.kind === "task_assigned" && item.via ? ` via ${item.via}` : ""} {words.action} {item.kind === "message" && !item.title?.trim() ? item.why === "unsent" || isThanks(item) ? "a conversation" : "a direct message" : <b>{title}</b>}
          {destination && <span class="pt-need-due" id={destinationId}>{destination}</span>}
          {((item.kind === "task" && !helps && look?.note !== "") || item.kind === "message") && <p>{readable(wrote.text, namesOf(s))}</p>}
          {wrote.answers.length > 0 && <span class="pt-need-due">{wrote.answers.join(" · ")}</span>}
          {!!it.more && !item.readAt && <span class="pt-need-due">{moreWords(it.more)}</span>}
          <Told lines={answer.lines} over={answer.over} />
          {!!it.remindedAt && !item.readAt && <span class="pt-need-due">{remindedWords(it.remindedAt, Date.now())}</span>}
          {it.due && <DueLine due={it.due} />}
          {item.externalReview && <ExternalReviewLine key={JSON.stringify([item.id, ...reviewIdentity(item.externalReview)])}
            account={s.account} review={item.externalReview} onRefreshed={refresh} />}
          {isAssignedPlanNotice(item) && <AssignedPlanPreview
            key={JSON.stringify([s.account, s.me.user.id, org, item.id, item.taskId, item.workspaceId, item.projectId])}
            account={s.account} person={s.me.user.id} org={org} row={item} />}
        </div>
        {isAssignedPlanNotice(item) ? (
          !item.readAt && <Button size="sm" disabled={reading.has(item.id)} onClick={() => {
            if (mark(item.id, "Could not mark this item as read. Try again.", it.also)) setReadError("");
          }}>Mark as read</Button>
        ) : <>{answer.actions}<Button size="sm" kind={answer.actions ? "ghost" : undefined} {...(messageLabel ? { label: messageLabel } : {})} {...(destinationId ? { describedBy: destinationId } : {})} disabled={reading.has(item.id)} onClick={() => { if (linked) openAbout(item, linked.link, it.also); else openRow(item, it.also); }}>
          {openLabel}
        </Button></>}
        {!item.readAt && <span role="img" aria-label="Unread" class="pt-need-dot" />}
        <Below panel={answer.panel} />
      </li>}</AnswerHere>
    );
  };
  return (
    <div data-testid="needs-you">
    <Section
      title={NEEDS_TITLE}
      sub={waiting > 0 ? <output class="num" aria-label={`${waiting} waiting`}>{waiting}</output> : undefined}
    >
      {/* Who else is here, once somebody is. How this place is shared is on the title bar's own button, so it is not said again. */}
      {room && state.status !== "closed" && (state.status === "access-removed" || state.peers.some((p) => bare(p.id) !== bare(s.me.user.id))) && (
        <div class="pt-need-presence">
          {state.status === "access-removed"
            ? <CollabStatusPill scope={room.scope} peers={state.peers} status={state.status} />
            : <><span class="muted">Here now</span><CollabAvatarStack peers={state.peers} /></>}
        </div>
      )}
      <BlockedEscalation org={org} routedToMe hideEmpty onSummary={setDecisions} />
      <Failed error={readError} />
      {(!loaded || rows.error) && <Async res={rows} rows={3}>{() => null}</Async>}
      {!filtered && loaded && !rows.loading && !rows.error && merged.items.length === 0 && decisions.count === 0 &&
        (extra?.dueTaskCheck === "checking" ? <p class="muted pt-need-empty" role="status">Checking for due tasks…</p>
          : extra?.dueTaskCheck === "unavailable" ? <p class="muted pt-need-empty" role="status">Could not check for due tasks.</p>
          : decisions.check === "checking" ? <p class="muted pt-need-empty" role="status">Checking for decisions…</p>
          : decisions.check !== "settled" ? null
          : talkFailed ? <p class="muted pt-need-empty" role="status">Could not check your messages. Open Messages to try again.</p>
          : docs.failed ? <p class="muted pt-need-empty" role="status">Could not check for documents to review. Open the project to see them.</p> : <NeedsEmpty />)}
      {chips.length > 0 && (
        <ChipGroup label="Show" class="pt-inbox-filters">
          {chips.map((f) => <Chip key={f} pressed={filter === f} count={counts[f] || undefined} onClick={() => setFilter(previous => f === "all" ? { ...previous, filter: f } : { filter: f, lastFilter: f })}>{NEED_FILTER_LABEL[f]}</Chip>)}
        </ChipGroup>
      )}
      {filtered && loaded && !rows.error && list.length === 0 && <p class="muted pt-need-empty" role="status">
        {rows.loading || taskCheck === "checking" ? "Checking this filter…"
          : taskCheck === "unavailable" ? "Could not check for due tasks."
          : "No items match this filter in the current list."}
      </p>}
      {visible.length > 0 && (
        <Rows keys={visible.map((it) => it.key)} view={filter} class="portal-list" aria-label="Items that need you">
          {visible.map((it) => it.type === "approvals" ? <ApprovalsRow key={it.key} count={it.count} lines={extra?.approvalLines} onOpen={extra?.onApprovals} />
            : it.type === "unread" ? <UnreadRow key={it.key} unread={it.unread} onOpen={() => s.go("messages", it.unread.conversation ? { conversation: it.unread.conversation } : {})} />
            : it.type === "task" ? <TaskRow key={it.key} item={it} onOpen={() => openTask(it.task)} />
            : it.type === "talk" ? <TalkLine key={it.key} item={it} onOpen={() => s.go("messages", { conversation: it.talk.id })} />
            : it.type === "doc" ? <DocRow key={it.key} item={it} place={placeOf(it.doc.project)} onOpen={() => s.go("projects", { project: it.doc.project, review: it.doc.id })} />
            : it.type === "offer" ? <OfferRow key={it.key} item={it} place={placeOf(it.offer.projectId)} onSeen={() => sawAnswer(it.offer.id)}
              onOpen={() => { if (it.answered) sawAnswer(it.offer.id); s.go("requests", { tab: "handoffs", handoff: it.offer.id }); }} />
            : noticeRow(it))}
        </Rows>
      )}
      {list.length > NEEDS_LIMIT && (
        <div><Button class="pt-flush" size="sm" kind="ghost" expanded={showAll} onClick={toggleMore}>{showAll ? "Show fewer" : `Show all (${list.length})`}</Button></div>
      )}
    </Section>
    </div>
  );
}

function AssignedPlanPreview({ account, person, org, row }: {
  account:string; person:string; org:string; row:AssignedPlanNotice;
}) {
  const [view,setView] = useState<{ kind:"loading" | "error" } | { kind:"feedback"; text:string }>();
  const request = useRef<object>();
  const active = useRef(false);
  const generation = useRef(0);
  const openedGeneration = generation.current;
  const revision = row.kind === "assigned_plan_revision_ready" || row.kind === "assigned_plan_successor_ready";
  const outcome = row.kind === "assigned_plan_revision_decided" || row.kind === "assigned_plan_successor_decided";
  const version = row.kind === "assigned_plan_successor_ready" || row.kind === "assigned_plan_successor_decided" ? 3 : 2;
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; request.current = undefined; };
  }, []);
  const close = () => {
    if (!active.current || generation.current !== openedGeneration) return;
    generation.current++;
    request.current = undefined;
    setView(undefined);
  };
  const open = async () => {
    if (!active.current || generation.current !== openedGeneration || request.current) return;
    const expected = {};
    request.current = expected;
    setView({kind:"loading"});
    try {
      const text = await openAssignedPlanNotice(account,org,person,row);
      if (request.current === expected) setView({kind:"feedback",text});
    } catch {
      if (request.current === expected) { request.current = undefined; setView({kind:"error"}); }
    }
  };
  // One name per thing, used on the button, the label and the error: the feedback, the revised plan (version 2), plan version 3.
  const plan = version === 3 ? "plan version 3" : "revised plan";
  const what = outcome ? `decision on ${plan}` : revision ? plan : "feedback";
  return <section aria-label={outcome ? `Decision on ${plan}` : revision ? `Agent plan preview: ${plan}` : "Feedback on the agent plan"}>
    {!view || view.kind === "error" ? <Button size="sm" onClick={() => void open()}>{outcome ? `Read ${what}` : revision ? `Preview ${plan}` : "Read feedback"}</Button> : null}
    {view?.kind === "loading" && <p role="status">Opening the {what}…</p>}
    {view?.kind === "error" && <Failed error={`Mini could not open the ${what}. The review may have changed. Try again, or open the task on the board.`} />}
    {view?.kind === "feedback" && revision && <p>Version {version} · Read-only preview. Open the review in Board to record a decision.</p>}
    {view?.kind === "feedback" && <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{view.text}</p>}
    {view && <Button size="sm" onClick={close}>{outcome ? "Close decision" : revision ? "Close preview" : "Close feedback"}</Button>}
  </section>;
}

const reviewIdentity = (row: ExternalReview) => [
  row.id, row.taskId, row.projectId, row.source?.id, row.source?.provider, row.source?.scope, row.item?.kind, row.item?.number,
];
const reviewCheckedAt = (row: ExternalReview) => Math.max(row.lastSyncedAt, row.lastCheckAt ?? 0);
const rowSupersedes = (row: ExternalReview, receipt: ExternalReview) =>
  row.state === "disconnected" || reviewCheckedAt(row) >= reviewCheckedAt(receipt) || row.item.updatedAt > receipt.item.updatedAt;

function savedMirror(before: ExternalReview, link: ExternalReview | undefined): ExternalReview | undefined {
  if (!link || JSON.stringify(reviewIdentity(link)) !== JSON.stringify(reviewIdentity(before)) ||
      !["current", "stale", "no_access", "disconnected"].includes(link.state) ||
      typeof link.item?.state !== "string" || !link.item.state.trim() ||
      !Number.isSafeInteger(link.item.updatedAt) || link.item.updatedAt < before.item.updatedAt ||
      !Number.isSafeInteger(link.lastSyncedAt) ||
      (link.lastCheckAt !== null && !Number.isSafeInteger(link.lastCheckAt)) || rowSupersedes(before, link)) return;
  // Only project the saved status. Links, ownership, and any other mirror fields still come from the inbox row.
  return { ...before, state: link.state, lastSyncedAt: link.lastSyncedAt, lastCheckAt: link.lastCheckAt,
    item: { ...before.item, state: link.item.state, updatedAt: link.item.updatedAt } };
}

/** The linked external item on an inbox row: open it at the source, see whether Mini is current, and what is whose. */
function ExternalReviewLine({ account, review, onRefreshed }: { account: string; review: ExternalReview; onRefreshed: () => void }) {
  const [receipt, setReceipt] = useState<ExternalReview>();
  const saved = receipt && !rowSupersedes(review, receipt) ? receipt : undefined;
  useLayoutEffect(() => { if (receipt && !saved) setReceipt(undefined); }, [receipt, saved]);
  const shown = saved ?? review;
  const w = externalReviewWords(shown, Date.now());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef(true);
  const checking = useRef(false);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const check = async () => {
    if (!active.current || checking.current || shown.state === "disconnected") return;
    checking.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const result = await refreshExternalReview(account, review.id);
      if (active.current) {
        const next = savedMirror(review, result?.link);
        if (next) setReceipt(previous => previous && rowSupersedes(previous, next) ? previous : next);
        onRefreshed();
      }
    } catch {
      if (active.current) setFailed(true);
    } finally {
      checking.current = false;
      if (active.current) setBusy(false);
    }
  };
  const color = w.tone === "ok" ? "var(--ok-ink)" : w.tone === "warn" ? "var(--warn-ink)" : "var(--muted, #6e7781)";
  return (
    <section class="muted" style={{ marginTop: "var(--sp-1)", fontSize: "var(--fs-body)" }} aria-label="Linked review outside Mini">
      <div>
        {w.label} · {w.upstream} ·{" "}
        {w.href ? <a href={w.href} target="_blank" rel="noopener noreferrer" class="pt-outlink">{w.open}<Icon name="popout" size={12} /></a> : <span>{w.open}</span>}
      </div>
      <div style={{ color }} role="status">
        {saved && <span>Portal saved this review status.{" "}</span>}
        {saved && saved.state === "current" ? "Showing the saved check, not live provider status." : w.status}{" "}
        {shown.state !== "disconnected" && (
          <Button size="sm" disabled={busy} onClick={() => void check()}>
            Check now
          </Button>
        )}
      </div>
      {failed && <Failed error="Could not confirm the linked review check. The last saved status is still shown." />}
      <div>{w.mirrored}. {w.miniOwned}.</div>
    </section>
  );
}
