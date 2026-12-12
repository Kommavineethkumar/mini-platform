import type { ComponentChildren, ComponentType, RenderableProps } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import {
  CollabAvatarStack,
  CollabStatusPill,
  Section,
  Button,
  Chip,
  ChipGroup,
  Pill,
  useCollabRoom,
} from "@mini/kit";
import type { CollabRoom } from "@mini/sdk";
import { notificationWords, type OrgNotification } from "@mini/types";
import { isAssignedPlanNotice, notifications, openAssignedPlanNotice, readNotification, refreshExternalReview, type AssignedPlanNotice } from "../portal";
import { externalReviewWords } from "../externalReview";
import { useLive, useSession, type Session } from "../session";
import { bare } from "../util";
import { Async, toast, useResource, type Resource } from "../kitx";
import { FILTER_LABEL, KIND_PILL, applyFilter, filterCounts, inboxKind, mentionToast, newMentions, visibleFilters, type InboxFilter } from "../inboxFilter";
import { openBoard } from "./Projects";
import { BlockedEscalation } from "./BlockedEscalation";

export type InboxLayoutProps = { inbox: Resource<OrgNotification[]>; section: ComponentChildren };
type InboxProps = { layout?: ComponentType<InboxLayoutProps> | undefined };

/** Home renders its summary and inbox from one account-scoped notification read. */
export function CollaborationInbox({ layout }: RenderableProps<InboxProps>) {
  const s = useSession();
  const org = bare(s.org.id);
  // A reused account may now belong to a different person; retire the previous inbox while loading.
  return <ScopedInbox key={JSON.stringify([s.account, org, s.me.user.id])} s={s} org={org} layout={layout} />;
}

function ScopedInbox({ s, org, layout: Layout }: InboxProps & { s: Session; org: string }) {
  const rows = useResource(() => notifications(s.account, org), [], false, []);
  const section = <InboxRows s={s} org={org} rows={rows} />;
  return Layout ? <Layout inbox={rows} section={section} /> : section;
}

function InboxRows({ s, org, rows }: { s: Session; org: string; rows: Resource<OrgNotification[]> }) {
  const [readError, setReadError] = useState("");
  const [room, setRoom] = useState<CollabRoom<unknown, unknown> | null>(null);
  const state = useCollabRoom(room);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const refresh = () => { if (active.current) void rows.reload(); };
  const [filter, setFilter] = useState<InboxFilter>("all");
  // NTF-11: a mention that arrives while the inbox is open is announced once, with a way to open it. The rows waiting
  // when the inbox first loads are not announced.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const list = rows.data;
    if (!list) return;
    for (const item of newMentions(seen.current, list).slice(0, 3)) toast(mentionToast(item), "ok", { label: "Open", run: () => openRow(item) });
    seen.current = new Set(list.map((r) => r.id));
  }, [rows.data]);
  const marking = useRef(new Set<string>());
  const [reading, setReading] = useState<ReadonlySet<string>>(new Set());
  const mark = (id: string, failure: string) => {
    if (!active.current || marking.current.has(id)) return false;
    marking.current.add(id);
    setReading(new Set(marking.current));
    void (async () => {
      try {
        await readNotification(s.account, org, id);
        if (active.current) await rows.reload();
      } catch {
        if (active.current) setReadError(failure);
      } finally {
        marking.current.delete(id);
        if (active.current) setReading(new Set(marking.current));
      }
    })();
    return true;
  };
  function openRow(item: OrgNotification) {
    if (!active.current || isAssignedPlanNotice(item) || (!item.readAt && !mark(item.id, "Could not mark this item as read. Open it again to retry."))) return;
    setReadError("");
    // A mention in a message opens its thread at that message, here in Portal's Messages.
    if (item.kind === "message") s.go("messages", { conversation: item.conversationId, message: item.messageId });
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
    // Both events are only refresh signals. Portal's notification endpoint still decides what is readable.
    const off = mini.on?.("portal.event", (event) => {
      if ((event?.action !== "message.created" && event?.action !== "inbox.assigned_plan.changed") ||
          event.account !== s.account || typeof event.orgId !== "string" || bare(event.orgId) !== org) return;
      timer ??= setTimeout(() => { timer = undefined; refresh(); }, 400);
    });
    return () => { clearTimeout(timer); off?.(); };
  }, [s.account, org]);
  return (
    <Section
      title="Mentions inbox"
      sub="Mentions of you, and tasks assigned to you or your bots, across your organisation."
    >
      {room && (
        <div style={{ display: "flex", gap: "var(--sp-2)", marginBottom: "var(--sp-3)" }}>
          <CollabStatusPill
            scope={room.scope}
            peers={state.peers}
            status={state.status}
          />
          <CollabAvatarStack peers={state.peers} />
        </div>
      )}
      <BlockedEscalation org={org} routedToMe />
      {readError && <p role="alert">{readError}</p>}
      <Async res={rows} isEmpty={(items) => items.length === 0} empty={<p class="muted">You're all caught up. Mention a teammate with @ in a task comment.</p>}>
        {(all) => { const chips = visibleFilters(all); const shown = chips.includes(filter) ? filter : "all"; const counts = filterCounts(all); return <>
        {chips.length > 0 && (
          <ChipGroup label="Show" class="pt-inbox-filters">
            {chips.map((f) => <Chip key={f} pressed={shown === f} count={counts[f] || undefined} onClick={() => setFilter(f)}>{FILTER_LABEL[f]}</Chip>)}
          </ChipGroup>
        )}
        {applyFilter(all, shown).map((item) => (
          <div key={item.id} class="portal-row">
            <Pill kind={KIND_PILL[inboxKind(item)].tone}>{KIND_PILL[inboxKind(item)].label}</Pill>
            <div style={{ flex: 1 }}>
              <b>{notificationWords(item).who}</b> {notificationWords(item).action} <b>{item.title}</b>
              {(item.kind === "task" || item.kind === "message") && <p>{item.body}</p>}
              {item.externalReview && <ExternalReviewLine review={item.externalReview} onRefreshed={refresh} />}
              {isAssignedPlanNotice(item) && <AssignedPlanPreview
                key={JSON.stringify([s.account, s.me.user.id, org, item.id, item.taskId, item.workspaceId, item.projectId])}
                account={s.account} person={s.me.user.id} org={org} row={item} />}
            </div>
            {isAssignedPlanNotice(item) ? (
              !item.readAt && <Button size="sm" disabled={reading.has(item.id)} onClick={() => {
                if (mark(item.id, "Could not mark this item as read. Try again.")) setReadError("");
              }}>Mark as read</Button>
            ) : <Button
              size="sm"
              disabled={reading.has(item.id)}
              onClick={() => {
                openRow(item);
              }}
            >
              {item.kind === "message" ? "Open message" : "Open thread"}
            </Button>}
            {!item.readAt && <span role="img" aria-label="Unread">●</span>}
          </div>
        ))}
        </>; }}
      </Async>
    </Section>
  );
}

function AssignedPlanPreview({ account, person, org, row }: {
  account:string; person:string; org:string; row:AssignedPlanNotice;
}) {
  const [view,setView] = useState<{ kind:"loading" | "error" } | { kind:"feedback"; text:string }>();
  const request = useRef<object>();
  const revision = row.kind === "assigned_plan_revision_ready" || row.kind === "assigned_plan_successor_ready";
  const outcome = row.kind === "assigned_plan_revision_decided" || row.kind === "assigned_plan_successor_decided";
  const version = row.kind === "assigned_plan_successor_ready" || row.kind === "assigned_plan_successor_decided" ? 3 : 2;
  useLayoutEffect(() => () => { request.current = undefined; }, []);
  const open = async () => {
    const expected = {};
    request.current = expected;
    setView({kind:"loading"});
    try {
      const text = await openAssignedPlanNotice(account,org,person,row);
      if (request.current === expected) setView({kind:"feedback",text});
    } catch {
      if (request.current === expected) setView({kind:"error"});
    }
  };
  return <section aria-label={outcome ? `Version ${version} decision` : revision ? "Published Agent plan preview" : "Agent plan feedback"}>
    {!view || view.kind === "error" ? <Button size="sm" onClick={() => void open()}>{version === 3 ? (outcome ? "Open version 3 decision" : "Preview version 3") :
      (outcome ? "Open revised decision" : revision ? "Preview revised plan" : "Open feedback")}</Button> : null}
    {view?.kind === "loading" && <p role="status">Checking the exact review…</p>}
    {view?.kind === "error" && <p role="alert">{outcome ? "Mini could not open this exact revised decision. The review may have changed."
      : revision ? "Mini could not open this exact revised plan. The review may have changed."
      : "Mini could not open this exact feedback. The review may have changed."}</p>}
    {view?.kind === "feedback" && revision && <p>Version {version} · Read-only preview. Open the review in Team Board to record a decision.</p>}
    {view?.kind === "feedback" && <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{view.text}</p>}
    {view && <Button size="sm" onClick={() => { request.current = undefined; setView(undefined); }}>{outcome ? "Close decision" : revision ? "Close preview" : "Close feedback"}</Button>}
  </section>;
}

/** The linked external item on an inbox row: open it at the source, see whether Mini is current, and what is whose. */
function ExternalReviewLine({ review, onRefreshed }: { review: NonNullable<OrgNotification["externalReview"]>; onRefreshed: () => void }) {
  const w = externalReviewWords(review, Date.now());
  const [busy, setBusy] = useState(false);
  const color = w.tone === "ok" ? "var(--ok, #1a7f37)" : w.tone === "warn" ? "var(--warn, #9a6700)" : "var(--muted, #6e7781)";
  return (
    <section class="muted" style={{ marginTop: "var(--sp-1)", fontSize: "var(--fs-body)" }} aria-label="Linked external review">
      <div>
        {w.label} · {w.upstream} ·{" "}
        {w.href ? <a href={w.href} target="_blank" rel="noopener noreferrer">{w.open} ↗</a> : <span>{w.open}</span>}
      </div>
      <div style={{ color }} role="status">
        {w.status}{" "}
        {review.state !== "disconnected" && (
          <Button size="sm" disabled={busy} onClick={() => {
            setBusy(true);
            void refreshExternalReview(review.id).catch(() => undefined).finally(() => { setBusy(false); onRefreshed(); });
          }}>
            Check now
          </Button>
        )}
      </div>
      <div>{w.mirrored}. {w.miniOwned}.</div>
    </section>
  );
}
