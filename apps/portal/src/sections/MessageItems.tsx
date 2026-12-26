// A task or a project put in a message (docs/design/collaboration-framework.md, "A task or project in a message"). What travels is
// its id (`withItems`, @mini/sdk/conversations): never its name, nor anything about it. Each reader's own Portal asks for it as
// them, so a card shows what that person may open, as it stands now, and says nothing about the rest.
import { useMemo, useRef, useState } from "preact/hooks";
import { Dialog, Icon, Pill, useBump } from "@mini/kit";
import { MAX_ITEMS, type MessageItem } from "@mini/sdk/conversations";
import * as api from "../portal";
import type { PortalError } from "../host";
import { ErrorState, LoadingRows, useResource } from "../kitx";
import { dueText, isBotTask, isMine, isOverdue, isoDay } from "../projects";
import { useSession } from "../session";
import type { OrgTask, ProjectSummary } from "../types";
import { bare } from "../util";
import { Rows } from "../moves";
import { openBoard } from "./Projects";

/** An item as its sender picked it: the name stays in their composer. */
export type PickedItem = MessageItem & { label: string };
export const sameItem = (a: MessageItem, b: MessageItem): boolean => a.kind === b.kind && a.id === b.id;
export const ITEM_ICON: Record<MessageItem["kind"], string> = { task: "kanban", project: "folder" };

// ---------------------------------------------------------------- what the readers see

/** Refused and gone look the same: which of the two it is would already say something about the item. */
const notForThem = (e: PortalError): boolean => ["forbidden", "not_found"].includes(e.code) || e.status === 403 || e.status === 404;

/** Refused stays refused until a read succeeds, so asking again never shows for a moment what the reader could once open. */
function useClosed(res: { error: PortalError | null; loading: boolean }): boolean {
  const closed = useRef(false);
  if (res.error) closed.current = notForThem(res.error);
  else if (!res.loading) closed.current = false;
  return closed.current;
}

export function MessageCards({ items }: { items: readonly MessageItem[] }) {
  if (!items.length) return null;
  return <ul class="msg-cards">{items.map((i) => <li key={`${i.kind}:${i.id}`}>{i.kind === "task" ? <TaskCard id={i.id} /> : <ProjectCard id={i.id} />}</li>)}</ul>;
}

const whose = (t: OrgTask, meId: string): string | null =>
  !t.assignee && !t.assigneeLabel ? null : isMine(t, meId) ? "Yours" : isBotTask(t) ? `${t.assigneeLabel ?? "A bot"} (bot)` : t.assigneeLabel || "Someone";

function TaskCard({ id }: { id: string }) {
  const s = useSession();
  const res = useResource(() => api.task(id), [id], false, ["tasks"]);
  const t = res.data, today = isoDay(), closed = useClosed(res);
  if (!t || closed) return <CardNote kind="task" closed={closed} failed={!!res.error} retry={res.reload} />;
  const state = t.done ? "Done" : t.blocked ? "Blocked" : t.columnName;
  const who = whose(t, s.me.user.id), late = isOverdue(t, today);
  const due = t.due && !t.done ? dueText(t.due, today) : null;
  return <Card kind="task" title={t.title || "Untitled task"} state={state} tone={t.done ? "ok" : t.blocked ? "warn" : "neutral"} late={late ? due : null}
    parts={[who, late ? null : due, t.scope?.project?.name ?? t.scope?.workspace.name]} opens="Open on the board"
    onOpen={() => openBoard(s, { workspaceId: t.workspaceId, projectId: t.projectId, task: t.id })} />;
}

const count = (n: number, word: string) => `${n} ${word}`;
function ProjectCard({ id }: { id: string }) {
  const s = useSession();
  const res = useResource(() => api.projectSummary(id), [id], false, ["tasks", "tree"]);
  const p: ProjectSummary | undefined = res.data, closed = useClosed(res);
  if (!p || closed) return <CardNote kind="project" closed={closed} failed={!!res.error} retry={res.reload} />;
  const { open, done, total, overdue } = p.tasks, next = p.milestones.nextDue;
  return <Card kind="project" title={p.project.name || "Untitled project"} state={!total ? "No tasks yet" : open ? `${done} of ${total} done` : "All done"} tone={total > 0 && !open ? "ok" : "neutral"}
    late={overdue ? count(overdue, "overdue") : null} parts={[open ? count(open, "open") : null, next ? `Next milestone: ${dueText(next, isoDay()).replace(/^Due /, "")}` : null]} opens="Open the project"
    onOpen={() => s.go("projects", { project: bare(id) })} />;
}

function Card({ kind, title, state, tone, late, parts, opens, onOpen }: {
  kind: MessageItem["kind"]; title: string; state?: string; tone: "ok" | "warn" | "neutral"; late: string | null; parts: (string | null | undefined)[]; opens: string; onOpen: () => void;
}) {
  // What changed while the message is on screen shows itself once; a card that is simply there does not move.
  const mark = useRef<HTMLSpanElement>(null);
  useBump(mark, state);
  const facts = parts.filter((x): x is string => !!x);
  return (
    <button type="button" class="msg-card" onClick={onOpen} aria-label={`${[title, state, late, ...facts].filter(Boolean).join(". ")}. ${opens}`}>
      <span class="msg-card-icon" aria-hidden="true"><Icon name={ITEM_ICON[kind]} size={14} /></span>
      <span class="msg-card-main">
        <span class="msg-card-title">{title}</span>
        <span class="msg-card-facts">
          {state && <span ref={mark} class="msg-card-state"><Pill kind={tone} dot>{state}</Pill></span>}
          {late && <span class="msg-card-late">{late}</span>}
          {facts.map((f, i) => <span key={i}>{f}</span>)}
        </span>
      </span>
    </button>
  );
}

/** A card with nothing to show: still loading, not this reader's to open, or the portal out of reach. */
function CardNote({ kind, closed, failed, retry }: { kind: MessageItem["kind"]; closed: boolean; failed: boolean; retry: () => unknown }) {
  return (
    <div class="msg-card" data-note="">
      <span class="msg-card-icon" aria-hidden="true"><Icon name={closed ? "lock" : ITEM_ICON[kind]} size={14} /></span>
      <span class="msg-card-main"><span class="msg-card-facts">
        {closed ? `You can’t open this ${kind}. It is somewhere you don’t have access to, or it was deleted.`
          : failed ? <>This {kind} could not be loaded. <button type="button" class="portal-linkbtn" onClick={() => void retry()}>Try again</button></>
          : `Loading a ${kind}`}
      </span></span>
    </div>
  );
}

// ---------------------------------------------------------------- picking one

const SHOWN = 8;
interface Option { item: PickedItem; sub: string }

const hits = (words: string[], ...text: (string | null | undefined)[]): boolean => {
  const hay = text.filter(Boolean).join(" ").toLocaleLowerCase();
  return words.every((w) => hay.includes(w));
};
/** With nothing typed: the person's own open work, newest change first. Typing looks through everything they can read, open before done. */
export function taskOptions(tasks: readonly OrgTask[], q: string, meId: string, taken: readonly MessageItem[] = []): OrgTask[] {
  const words = q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const rank = (t: OrgTask) => (t.done ? 2 : 0) + (isMine(t, meId) ? 0 : 1);
  return tasks.filter((t) => t.id && !taken.some((x) => sameItem(x, { kind: "task", id: t.id })) && (words.length ? hits(words, t.title, t.scope?.project?.name, t.assigneeLabel) : !t.done))
    .sort((a, b) => rank(a) - rank(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, SHOWN);
}

export function ItemPicker({ taken, onPick, onClose }: { taken: readonly PickedItem[]; onPick: (i: PickedItem) => void; onClose: () => void }) {
  const s = useSession();
  const [q, setQ] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const org = bare(s.org.id), today = isoDay();
  const res = useResource(() => api.orgTasks(org), [org], false, ["tasks"]);
  const many = s.org.workspaces.length > 1;
  const tasks: Option[] = useMemo(() => taskOptions(res.data ?? [], q, s.me.user.id, taken).map((t) => ({
    item: { kind: "task", id: t.id, workspace: bare(t.workspaceId), ...(t.projectId ? { project: bare(t.projectId) } : {}), label: t.title || "Untitled task" },
    sub: [t.done ? "Done" : t.columnName, whose(t, s.me.user.id), t.due && !t.done ? dueText(t.due, today) : null, t.scope?.project?.name ?? t.scope?.workspace.name].filter(Boolean).join(" · "),
  })), [res.data, q, taken, today]);
  const words = q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const projects: Option[] = s.org.workspaces.flatMap((w) => w.projects.filter((p) => hits(words, p.name, w.name)).map((p): Option => ({ item: { kind: "project", id: bare(p.id), workspace: bare(w.id), label: p.name }, sub: many ? w.name : "" })))
    .filter((o) => !taken.some((x) => sameItem(x, o.item))).slice(0, words.length ? SHOWN : 4);
  const move = (e: KeyboardEvent) => {
    const first = tasks[0] ?? projects[0];
    // Enter after typing takes the first match, as a search anywhere in Mini does.
    if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.isComposing && !e.repeat && words.length && first) { e.preventDefault(); onPick(first.item); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" || e.isComposing) return;
    const rows = [...(list.current?.querySelectorAll<HTMLButtonElement>("button[data-item]") ?? [])];
    const at = rows.indexOf(e.target as HTMLButtonElement);
    const next = at < 0 ? (e.key === "ArrowDown" ? rows[0] : undefined) : rows[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next && at !== 0) return;
    e.preventDefault();
    if (next) next.focus(); else list.current?.querySelector("input")?.focus();
  };
  const group = (title: string, options: Option[]) => options.length > 0 && (
    <section class="msg-pick-group" aria-label={title}>
      <h3 class="msg-pick-head">{title}</h3>
      <ul class="portal-list">{options.map(({ item, sub }) => (
        <li key={item.id}><button type="button" class="portal-rowbtn msg-pick" data-item="" onClick={() => onPick(item)}>
          <Icon name={ITEM_ICON[item.kind]} size={14} color="var(--muted)" />
          <span class="msg-pick-main"><span class="msg-pick-title">{item.label}</span>{sub && <span class="muted msg-pick-sub">{sub}</span>}</span>
        </button></li>))}
      </ul>
    </section>
  );
  return (
    <Dialog title="Add a task or project" sub="People who can open it see how it stands. Anyone else sees only that something is here." width={480} onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the buttons inside it; each works by itself */}
      <div ref={list} class="msg-picker" onKeyDown={move}>
        <span class="msg-search"><Icon name="search" size={14} /><input class="inp" type="search" aria-label="Search tasks and projects" placeholder="Search tasks and projects" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></span>
        {group("Tasks", tasks)}
        {res.data === undefined && (res.error ? <ErrorState error={res.error} onRetry={res.reload} read /> : <LoadingRows rows={3} />)}
        {group("Projects", projects)}
        {res.data !== undefined && !tasks.length && !projects.length && <p class="muted msg-pick-none" role="status">{words.length ? "Nothing you can open matches this." : "No open tasks or projects yet."}</p>}
      </div>
    </Dialog>
  );
}

/** What the draft carries, each with a way to take it out. */
export function DraftItems({ items, onRemove }: { items: readonly PickedItem[]; onRemove: (i: PickedItem) => void }) {
  if (!items.length) return null;
  return (
    <Rows keys={items.map((i) => `${i.kind}:${i.id}`)} class="msg-draft-items" aria-label="In this message">
      {items.map((i) => <li key={`${i.kind}:${i.id}`} class="msg-chip">
        <Icon name={ITEM_ICON[i.kind]} size={12} /><span class="msg-draft-name">{i.label}</span>
        <button type="button" class="msg-chip-x" aria-label={`Take out ${i.label}`} title={`Take out ${i.label}`} onClick={() => onRemove(i)}><Icon name="x" size={12} /></button>
      </li>)}
    </Rows>
  );
}
export const itemsFull = (items: readonly MessageItem[]): boolean => items.length >= MAX_ITEMS;
