// Small shared pieces of the Agent UI with no other UI imports: the state hook, opening views, formatting, the checklist.
// `parts.tsx`, `Composer.tsx` and `AskCard.tsx` build on these (and `parts.tsx` re-exports them for older imports).
import { Avatar, Icon, LinkButton, Pill, SETTLE_SM, useUnfold } from "@mini/kit";
import { createContext } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ChangeSet } from "../core/change-set";
import { REF_ICON } from "../core/sources";
import type { Helper } from "../core/team/parts";
import type { ContextAttachment, Conversation, Run, Step, TodoItem, TodoStatus } from "../core/types";
import { newlyDone, useActedSettle } from "./motion";
import type { Controller, UiState } from "./controller";
import { tookWords } from "./agents/family";
import { useScrollStop } from "./keyFocus";
import type { PlanActual, PlanRow } from "./planActualModel";
import { spoken } from "./timeSplitModel";

export function useCtl(c: Controller): UiState {
  const [, force] = useState(0);
  const seen = c.state;
  useEffect(() => {
    const bump = () => force((x) => x + 1);
    // A change between this render and the subscription would otherwise never be drawn.
    if (c.state !== seen) bump();
    return c.subscribe(bump);
  }, [c]);
  return c.state;
}

/** Whether this view runs in a frame of Mini's shell. The shell then shows the app's name, the view's title and the chats itself. */
export { inShell } from "@mini/kit";

/** `context`: the workspace and project the thing is in, when that is not where the person is. The shell goes there first. */
export function openView(c: Pick<Controller, "mini">, spec: { app?: string; view: string; params?: unknown; slot?: "pane" | "full-page"; undoName?: string; context?: { workspace: string; project?: string } }) {
  try {
    c.mini.ui.openView(spec as never);
  } catch {
    // outside the shell
  }
}

/**
 * Open another app's view after checking whether it is installed and turned on. Because `openView` does not say when an app
 * is absent or switched off, checking the app list first gives the person a plain sentence instead of silence; when the list
 * cannot be read the view is still opened as before.
 */
export async function openAppView(
  c: Pick<Controller, "mini">,
  target: { id: string; name: string },
  spec: { view: string; params?: unknown; slot?: "pane" | "full-page"; undoName?: string; context?: { workspace: string; project?: string } },
): Promise<boolean> {
  try {
    const req = (c.mini as { request?: (method: string, path: string) => Promise<unknown> }).request;
    if (typeof req === "function") {
      const apps = await req("GET", "/api/v1/apps?context=current").catch(() => null);
      if (Array.isArray(apps)) {
        const found = apps.find((a) => a && typeof a === "object" && (a as { id?: unknown }).id === target.id) as { enabled?: unknown } | undefined;
        if (!found) { toastError(c, `${target.name} is not installed here. Install it from the Library, then try again.`); return false; }
        if (found.enabled === false) { toastError(c, `${target.name} is turned off. Turn it on in the Library, then try again.`); return false; }
      }
    }
    c.mini.ui.openView({ app: target.id, ...spec } as never);
    return true;
  } catch {
    toastError(c, `${target.name} could not be opened. Try again.`);
    return false;
  }
}

/** A toast through the shell for something that did not work: the failure icon and colour, not the neutral check mark. */
export function toastError(c: Pick<Controller, "mini">, text: string) {
  try {
    const ui = c.mini.ui;
    if (typeof ui.toastError === "function") ui.toastError(text); else ui.toast(text);
  } catch {
    // outside the shell
  }
}

/** A toast whose Open button shows a run in a pane (the shell's `notify/toast` with a `view`); a plain toast where the shell cannot do that. */
export function toastOpenRun(c: Pick<Controller, "mini">, text: string, runId: string, error: boolean) {
  try {
    const notify = c.mini.notify;
    if (typeof notify?.toast === "function") {
      void Promise.resolve(notify.toast({ text, action: "Open", view: { viewId: "run", slot: "pane", params: { runId } }, deliver: true, ...(error ? { tone: "error" as const } : {}) })).catch(() => {});
      return;
    }
  } catch {
    // outside the shell
  }
  if (error) toastError(c, text); else toast(c, text);
}

export const openRun = (c: Controller, runId: string) => openView(c, { view: "run", params: { runId }, slot: "pane" });
/**
 * Open a task's run in a pane from the Tasks page (AGT-11). `undoName` asks the shell to say "Opened “name” in a pane",
 * with Undo while the panes are as that open left them (CONTRACT § 5 `openView`); an older shell ignores it.
 */
export const openRunInPane = (c: Controller, runId: string, name: string) => openView(c, { view: "run", params: { runId }, slot: "pane", undoName: name });
export const openRequests = (c: Controller, id?: string) => openView(c, { app: "core", view: "requests", params: id ? { id } : undefined });
export const openModelSettings = (c: Controller) => openView(c, { app: "core", view: "settings", params: { section: "models" } });

export const EDITOR_APP = "dev.mini.editor";
const posInt = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined);

/**
 * Open a file in the Editor, at a line (and column) when one is given. The shell opens the Editor's view; where there
 * is no shell (or it refuses), the Editor's own open action is asked instead. False when neither took it. `kinFrom` is
 * this app's own sidebar row it was opened from (a chat, `chatKinFrom`): the shell adds that the Agent sent it (Kin).
 * `place`: the workspace the file is in when it is not this one (core/worksIn.ts). Mini goes there first, where that row is
 * not, and nothing else is tried: the Editor's own action would open a file of the same name in this one.
 */
export function openInEditor(c: Pick<Controller, "mini">, path: string, line?: number, column?: number, kinFrom?: string, place?: { workspace: string; project?: string }): boolean {
  if (!path) return false;
  const at = { ...(posInt(line) ? { line: posInt(line) } : {}), ...(posInt(column) ? { column: posInt(column) } : {}) };
  try {
    c.mini.ui.openView({ app: EDITOR_APP, view: "main", params: { path, ...at, ...(kinFrom && !place ? { kinFrom } : {}) }, ...(place ? { context: place } : {}) } as never);
    return true;
  } catch {
    // no shell: ask the Editor itself
  }
  if (place) return false;
  try {
    void Promise.resolve(c.mini.invoke("editor.open.v1", { path, ...at })).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * A proposed change handed to the Editor for review (the `review` input of `editor.open.v1`). Editor shows it read-only
 * and applies nothing; approving or denying stays in the Agent's request card. `id` identifies the review for deduplication.
 */
export interface EditorReview {
  id: string;
  stepId?: string;
  runId: string;
  path: string;
  diff: string;
  sourceUrl?: string;
  excerpt?: string;
  project?: string;
  workspace?: string;
  /** Replay (labs): "rewind" shows what a rewind would do to the file, not a change waiting for approval (core/replay-ghost.ts). */
  kind?: "rewind";
  /** For a rewind, the point it goes back to ("after turn 2"). */
  where?: string;
}

/** The review for a step's proposed change, with the provenance of the hand-off that started the chat (if any). */
export function reviewFor(
  step: Pick<Step, "id" | "diff">,
  runId: string | undefined,
  conv: Pick<Conversation, "items" | "projectId" | "projectWorkspace"> | undefined,
  ctx: { workspace?: string; project?: string } | undefined,
): EditorReview | undefined {
  if (!step.diff?.unified || !step.diff.path || !runId) return undefined;
  // The newest hand-off the person sent in this chat: its source URL and the excerpt they chose.
  let sourceUrl: string | undefined;
  let excerpt: string | undefined;
  for (const it of [...(conv?.items ?? [])].reverse()) {
    const a = it.kind === "user" ? it.attachments?.find((x) => x.url) : undefined;
    if (a) { sourceUrl = a.url; excerpt = a.excerpt; break; }
  }
  const project = conv?.projectId ?? ctx?.project;
  const workspace = conv?.projectWorkspace ?? ctx?.workspace;
  return {
    id: step.id, stepId: step.id, runId, path: step.diff.path, diff: step.diff.unified,
    ...(sourceUrl ? { sourceUrl } : {}), ...(excerpt ? { excerpt } : {}),
    ...(project ? { project } : {}), ...(workspace ? { workspace } : {}),
  };
}

export type ReviewSent = { ok: true; status: "shown" | "duplicate" } | { ok: false; error: string };

const NO_EDITOR = "The Editor isn't installed, so the change can't be reviewed there.";

/**
 * Ask the Editor to show a proposed change. Through the Editor's action (not the shell's openView) so a refusal is
 * seen here: no Editor installed (the host answers `not_found`), a denied permission, another project or a malformed
 * review all come back as `{ ok: false }`. Nothing is retried and nothing else is sent.
 */
export async function sendReviewToEditor(c: Pick<Controller, "mini">, review: EditorReview): Promise<ReviewSent> {
  try {
    const res = (await c.mini.invoke("editor.open.v1", { path: review.path, review })) as
      | { status?: string; output?: { review?: unknown }; error?: { code?: string; message?: string } }
      | undefined;
    if (res?.status === "ok") {
      const status = res.output?.review;
      if (status === "shown" || status === "duplicate") return { ok: true, status };
      return { ok: false, error: "The Editor did not confirm that the change is visible." };
    }
    if (res?.status === "pending") return { ok: false, error: "Waiting for permission to open the Editor. Approve it in Requests, then send again." };
    if (res?.error?.code === "not_found") return { ok: false, error: NO_EDITOR };
    return { ok: false, error: res?.error?.message || "The Editor did not take the change." };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { ok: false, error: code === "not_found" ? NO_EDITOR : e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Show a whole change set through the Editor's review: one review per file (the Editor draws one file's diff at a time),
 * ids `<changeSetId>:<n>` in write order, so the reviewer sees every file the proposal would write before it is decided.
 * Stops at the first refusal; the result says which files were shown.
 */
export async function sendChangeSetToEditor(
  c: Pick<Controller, "mini">,
  cs: Pick<ChangeSet, "id" | "runId" | "files">,
  ctx: { workspace?: string; project?: string } = {},
): Promise<{ ok: boolean; shown: string[]; error?: string }> {
  const shown: string[] = [];
  for (const [i, f] of cs.files.entries()) {
    const sent = await sendReviewToEditor(c, {
      id: `${cs.id}:${i + 1}`, runId: cs.runId, path: f.path, diff: f.diff.unified,
      ...(ctx.project ? { project: ctx.project } : {}), ...(ctx.workspace ? { workspace: ctx.workspace } : {}),
    });
    if (!sent.ok) return { ok: false, shown, error: `${f.path}: ${sent.error}` };
    shown.push(f.path);
  }
  return { ok: true, shown };
}

/** A toast through the shell; nothing outside it. */
export function toast(c: Pick<Controller, "mini">, text: string) {
  try {
    c.mini.ui.toast(text);
  } catch {
    // outside the shell
  }
}

/**
 * How long something took, in the one family every duration in the chat, the panel and the inspector reads in: "under 1s",
 * "9s", "1m 05s", "1h 02m". The same words as the Agents list (`tookWords`), so a run and its sub-agents never disagree.
 * Nothing for a length that is not one.
 */
export function dur(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  return tookWords(ms);
}

/**
 * A length of time to the tenth of a second ("340 ms", "9.5 s", "2 min 3 s"), for a trace or timing table where the
 * difference between steps inside a second matters. Not for the conversation: there durations read as `dur`.
 */
export function preciseDur(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/**
 * A token count as people read it everywhere in the Agent: "850", "1.2k", "18k". One helper, always a lowercase "k", so
 * a sub-agent's card, the run's foot, the Agents list, the context review and the night crew never disagree ("3.2K"
 * beside "7.7k", "12.4k" beside "12k"): a tenth of a thousand under 10k, whole thousands from there, and a whole
 * thousand drops its ".0" ("1k", not "1.0k"). An average or an estimate is rounded to a whole token first; anything
 * below zero, or not a number, is 0.
 */
export function kTokens(n: number): string {
  const t = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (t < 1000) return String(t);
  return `${(t / 1000).toFixed(t >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k`;
}

export const attIcon = (kind: string) => (kind === "page" ? "doc" : kind === "terminal" ? "term" : kind === "skill" ? "wand" : kind === "image" ? "eye" : "file");
/** The same for a chip: a picked task, event, app or session shows as its own app does. */
export const chipIcon = (a: Pick<ContextAttachment, "from"> & { kind: string }): string => (a.from?.kind === "task" || a.from?.kind === "event" || a.from?.kind === "app" || a.from?.kind === "session" ? REF_ICON[a.from.kind] : attIcon(a.kind));
/** The small lock at the end of a chip whose words only the person can see, as props for its `Chip`. */
export const chipLock = (a: Pick<ContextAttachment, "private">) => (a.private ? { count: <span class="ag-chip-lock" role="img" aria-label="Private"><Icon name="lock" size={11} /></span> } : {});
/** Its line in the tooltip. A chat is shared with a team only when every run in it may share (`shareRefusal`), and one given this may not. */
export const PRIVATE_CHIP = "Private: a chat that carries this can't be shared with a team";

// ---------------------------------------------------------------- the checklist

const TODO_SPOKEN: Record<TodoStatus, string> = { done: "done", in_progress: "in progress", blocked: "blocked", pending: "to do" };

export interface TodoProgress { total: number; done: number; blocked: number; active?: TodoItem }

/** Where a checklist stands: how many are done or blocked, and the item being worked on. */
export function todoProgress(items: readonly TodoItem[]): TodoProgress {
  return {
    total: items.length,
    done: items.filter((i) => i.status === "done").length,
    blocked: items.filter((i) => i.status === "blocked").length,
    active: items.find((i) => i.status === "in_progress"),
  };
}

/** "2 of 5 done · 1 blocked". */
export function todoSummary(p: TodoProgress): string {
  return `${p.done} of ${p.total} done${p.blocked ? ` · ${p.blocked} blocked` : ""}`;
}

/**
 * How the checklist stands over the message box. While its run works, and while any item is left, it shows as it is. Once
 * every item is done and that run has ended it folds to its one line (`folded`), and once a later message started another
 * run it is not shown there any more (`undefined`): the inspector and the run's own page still have it.
 * `run`: the chat's run at work, or else its last one.
 */
export function checklistOverBox(items: readonly TodoItem[], run: Pick<Run, "todo" | "status"> | undefined): { folded: boolean } | undefined {
  if (!items.length) return undefined;
  if (items.some((i) => i.status !== "done")) return { folded: false };
  if (!run?.todo?.length) return undefined;
  return { folded: run.status !== "running" && run.status !== "waiting" };
}

export interface ChecklistHelp { on: ReadonlyMap<string, Helper>; /** Puts words for the agent in the message box. */ tell: (text: string, name: string) => void; /** Opens the shared chat, where someone else can be asked. */ see: (chat: string) => void }
/** The same, for the steps of the open chat's plan. */
export const PlanHelp = createContext<ChecklistHelp | undefined>(undefined);
export function HelpLine({ item, help }: { item: Pick<TodoItem, "text" | "status">; help: ChecklistHelp }) {
  const who = item.status === "done" ? undefined : help.on.get(item.text);
  if (!who) return null;
  return <span class="todo-help">
    <Avatar name={who.name} size={16} /><span>{who.is === "asked" ? `You asked ${who.name}` : `${who.name} ${who.is === "done" ? "did this" : who.is === "no" ? "can't do this" : "is on this"}`}</span>
    {who.is === "on" && <LinkButton size="sm" label={`Tell my agent that ${who.name} is on this: ${item.text}`} title="Puts it in your message box. You send it." onClick={() => help.tell(item.text, who.name)}>Tell my agent</LinkButton>}
    {who.is === "no" && <LinkButton size="sm" label={`Ask someone else to do this: ${item.text}`} title="Opens the shared chat, where you pick someone" onClick={() => help.see(who.chat)}>Ask someone else…</LinkButton>}
  </span>;
}

/**
 * The checklist the model keeps for the task. Shown above the composer (where it can be folded) and, `expanded`, in the
 * inspector and the run view with every note and owner in full.
 */
/**
 * The checklist. `plan` (How the plan went, labs; ui/planActualModel.ts) adds what each item took, marks the items added
 * along the way and puts one line under the list; one row of `plan.rows` per item, in order.
 */
/** `folded`: shown as its one line (Chat and Vibe, core/chat-mode.ts; a finished one, `checklistOverBox`); the person's own click wins from then on. */
/** `help`: the lines teammates took on or were asked for, in a chat its owner shared (team/TipLine.tsx). */
export function TodoList({ items, expanded, folded, plan, help }: { items: TodoItem[]; expanded?: boolean; folded?: boolean; plan?: PlanActual | null; help?: ChecklistHelp }) {
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  const open = chosen ?? !folded;
  const box = useRef<HTMLElement>(null);
  // Among other things it is a fold like any. Over the message box it grows upwards, so its heading would cross its own rows: there the card settles as a whole.
  const fold = useUnfold(box, open);
  useActedSettle(box, expanded ? undefined : chosen, { ...SETTLE_SM, opacity: 0.4 });
  // An item done while the list is on screen: its tick pops in its own box. Ticks that were already there do not.
  const before = useRef<Map<string, string>>();
  const ticked = useRef(new Set<string>());
  const now = new Map(items.map((i, n) => [i.id ?? `${n}:${i.text}`, i.status as string]));
  for (const k of newlyDone(before.current, now)) ticked.current.add(k);
  for (const k of ticked.current) if (now.get(k) !== "done") ticked.current.delete(k);
  useLayoutEffect(() => { before.current = now; });
  const list = useRef<HTMLUListElement>(null);
  useScrollStop(list, { label: "Checklist" }, open ? items : undefined);
  if (!items.length) return null;
  const p = todoProgress(items);
  return (
    <section ref={box} class={`todo${expanded ? " expanded" : ""}`} aria-label="Task checklist">
      <button type="button" class="todo-head" aria-expanded={open} onClick={() => { ticked.current.clear(); if (expanded) fold(); setChosen(!open); }}>
        <Icon name="check" size={12} />
        <b>Checklist</b>
        <span class="muted">{p.done} of {p.total} done</span>
        {p.blocked > 0 && <span class="todo-blocked-count"><Icon name="warn" size={12} />{p.blocked} blocked</span>}
        {!open && p.active ? <span class="todo-now muted" title={p.active.text}>{p.active.text}</span> : <span style={{ flex: 1 }} />}
        <Icon name={open ? "down" : "up"} size={12} />
      </button>
      {open && (
        <ul ref={list}>
          {items.map((i, n) => (
            <li key={i.id ?? n} class={i.status} data-status={i.status} data-ticked={ticked.current.has(i.id ?? `${n}:${i.text}`) ? "" : undefined}>
              <span class="box" aria-hidden="true">{i.status === "done" ? <Icon name="check" size={10} /> : i.status === "in_progress" ? <span class="dot" /> : i.status === "blocked" ? <Icon name="warn" size={10} /> : null}</span>
              <span class="todo-main">
                <span class="t">{i.text}</span>
                {i.owner && <span class="todo-owner" title={`Owner: ${i.owner}`}><Icon name="user" size={12} />{i.owner}</span>}
                {i.status === "blocked" && <span class="todo-reason"><Pill kind="warn">Blocked</Pill>{i.blockedReason && <span class="r">{i.blockedReason}</span>}</span>}
                {i.note && <span class="todo-note">{i.note}</span>}
                {help && <HelpLine item={i} help={help} />}
              </span>
              <span class="visually-hidden">{TODO_SPOKEN[i.status] ?? "to do"}</span>
              {plan?.rows[n] && <PlanMarks row={plan.rows[n]} />}
            </li>
          ))}
        </ul>
      )}
      {open && plan?.words && <p class="todo-plan">{plan.words}</p>}
    </section>
  );
}

/** What one checklist item took, and whether it was added along the way (How the plan went, labs). */
function PlanMarks({ row }: { row: PlanRow }) {
  if (row.took === undefined && !row.added) return null;
  return (
    <span class="todo-took" data-longest={row.longest ? "" : undefined}>
      {row.added && <span class="todo-added">added</span>}
      {row.took !== undefined && <span class="num">{spoken(row.took)}{row.going ? " so far" : ""}</span>}
      {row.added && <span class="visually-hidden"> along the way</span>}
    </span>
  );
}

/** The checklist as one line: a progress bar, the count, what is blocked and what is being done now. */
export function TodoStrip({ items, onOpen }: { items: readonly TodoItem[]; onOpen?: () => void }) {
  if (!items.length) return null;
  const p = todoProgress(items);
  const blocked = items.find((i) => i.status === "blocked");
  const body = (
    <>
      <span class="todo-bar" aria-hidden="true"><span style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} /></span>
      <span class="num">{todoSummary(p)}</span>
      {p.active ? <span class="todo-now" title={p.active.text}>{p.active.text}</span> : blocked ? <span class="todo-now warn" title={blocked.blockedReason ?? blocked.text}>{blocked.blockedReason ?? blocked.text}</span> : null}
    </>
  );
  const label = `Checklist: ${todoSummary(p)}${p.active ? `; now: ${p.active.text}` : ""}`;
  return onOpen
    ? <button type="button" class={`todo-strip${p.blocked ? " has-blocked" : ""}`} aria-label={`${label}. Open the plan`} onClick={onOpen}>{body}</button>
    : <div class={`todo-strip${p.blocked ? " has-blocked" : ""}`} role="status" aria-label={label}>{body}</div>;
}
