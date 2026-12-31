// H3 · Tasks: every run the agent has going (several at once), those waiting for a free slot, recent runs and 7-day usage.
// AGT-11: the header's "7-day use", Remove (with Undo) on a queued row, opening a run in a pane with the shell's Undo
// toast, and the section titles of the flow (In progress, Queued for a slot, Last 7 days).
// AGT-09: a going run's Pause, Take over, Hand back and Stop sit in one row menu with a help sentence each (`RunMenu`).
import { agoInline } from "./agoInline";
import { Button, Card, Empty, Icon, LinkButton, Pill, Popover, Segmented, Skeleton, ago, Waiting, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RunSummary } from "../core/types";
import type { UsageTip } from "../core/usage-advice";
import type { Controller, UiState } from "./controller";
import { runStartedBy } from "./bot";
import { inShell, openRunInPane } from "./common";
import { firstControl, useKeepFocus } from "./keyFocus";
import { runErrorShown, runTitleShown } from "./numbersShown";
import { runFailure } from "./runFailure";
import { InterruptedRunActions, StatusPill, dur, kTokens, useCtl } from "./parts";
import { runControls, type RunControlId } from "./runControls";
import { sevenDayUse, type QueuedTask } from "./uiState";
import { layOnBoard, Together, worthShowing } from "./work/Together";

const live = (r: RunSummary) => r.status === "running" || r.status === "waiting";
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });

/** One part of the page under a small capitals label, as the flow draws them (the words stay sentence case for readers). */
/** Which finished runs the Recent list shows: all of them, the ones that finished, or the ones stopped or failed. */
export type RecentPick = "all" | "done" | "unfinished";
export function recentOf<T extends { status: string }>(runs: readonly T[], pick: RecentPick): T[] {
  return pick === "all" ? [...runs] : runs.filter((r) => (pick === "done" ? r.status === "done" : r.status === "stopped" || r.status === "error"));
}

function Group({ title, sub, label, count, tools, children }: { title: string; sub?: string; label: string; count?: number; tools?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <section class="tasks-group" aria-labelledby={label}>
      <div class="tasks-group-head">
        <h2 id={label} class="cap" style={{ margin: 0 }}>{title}</h2>
        {count !== undefined && count > 0 && <span class="tasks-count" aria-label={`${count} in ${title}`}>{count}</span>}
        {sub && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{sub}</span>}
        {tools}
      </div>
      {children}
    </section>
  );
}

/** Where the week went, and up to three things that would use fewer tokens. Each opens the place; none changes it. */
function Advice({ c, s, onOpenChat }: { c: Controller; s: UiState; onOpenChat: () => void }) {
  const a = s.tasks.advice;
  if (!a) return null;
  const go = async ({ id, target: t }: UsageTip) => {
    if (t.kind === "issues") { c.toggleInspector(true, "issues"); onOpenChat(); return; }
    await c.open(t.id);
    if (c.state.conv?.id !== t.id) return; // it could not be opened, or the person moved on; the reason is on screen
    if (t.kind === "bot") c.openBotStudio(t.id);
    // A long chat opens where its memory and the ways to save in it are.
    else if (id === "long_chat") c.toggleInspector(true, "context");
    onOpenChat();
  };
  const small = { fontSize: "var(--fs-sm)" };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div style={small}>
        {a.growth ? <b style={{ fontWeight: "var(--fw-semibold)" }}>{a.growth} times the week before. </b> : null}
        Most went to {a.parts.map((p) => `${p.name} (${Math.round(p.share * 100)}%)`).join(", ")}.
      </div>
      {a.tips.length > 0 && (
        <ul aria-label="Ways to use fewer tokens" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          {a.tips.map((t) => (
            <li key={`${t.id}:${t.title}`} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                <div>{t.title}</div>
                <div class="muted" style={small}>{t.why}</div>
              </div>
              <Button size="sm" label={`${t.action}: ${t.title}`} onClick={() => void go(t)}>{t.action}</Button>
            </li>
          ))}
        </ul>
      )}
      <div><Button size="sm" kind="ghost" icon="agent" onClick={() => { c.askAboutUsage(); onOpenChat(); }}>Ask the Agent about this…</Button></div>
    </div>
  );
}

function Usage({ c, s, onOpenChat }: { c: Controller; s: UiState; onOpenChat: () => void }) {
  const { days, totals, readError } = s.tasks;
  const today = days.length - 1;
  const most = Math.max(1, ...days.map((d) => d.runs));
  // A week with no runs has nothing to draw: a line says so, not an empty chart. A failed read is not a quiet week.
  if (!readError && totals.runs === 0 && totals.input + totals.output === 0 && days.every((d) => d.runs === 0 && d.tokens === 0)) return (
    <Group title="Last 7 days" label="tasks-last-7">
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing ran in this time. What the agent does each day shows here.</div>
    </Group>
  );
  return (
    <Group title={readError ? "Last loaded 7-day usage" : "Last 7 days"} label="tasks-last-7" sub={`${totals.runs} run${totals.runs === 1 ? "" : "s"} · ${kTokens(totals.input + totals.output)} tokens (${kTokens(totals.input)} in, ${kTokens(totals.output)} out)`}>
    <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <div class="tasks-days" aria-hidden="true">
        {days.map((d, i) => (
          <span key={d.day} class={i === today ? "today" : undefined} title={`${dayLabel(d.day)}: ${d.runs} run${d.runs === 1 ? "" : "s"}`}>
            <i style={{ height: `${d.runs ? Math.max(8, Math.round((d.runs / most) * 100)) : 0}%` }} />
            <small>{dayLabel(d.day)}</small>
          </span>
        ))}
      </div>
      <table class="visually-hidden">
        <caption>Runs and tokens per day</caption>
        <tbody>{days.map((d) => <tr><th>{d.day}</th><td>{d.runs} runs</td><td>{d.tokens} tokens</td></tr>)}</tbody>
      </table>
      <Advice c={c} s={s} onOpenChat={onOpenChat} />
    </Card>
    </Group>
  );
}

/** A row waiting for a free slot. Remove takes it out of the queue before it starts (only one that waits in this view). */
function QueuedRow({ c, q, onRemove }: { c: Controller; q: QueuedTask; onRemove: (q: QueuedTask) => void }) {
  const mine = c.ownsWaiting(q);
  const removable = mine && c.canRemoveWaiting(q);
  return (
    <div class="trow" data-flip-key={`queued-${q.id}`} style={{ flexWrap: "wrap", rowGap: "var(--sp-15)" }}>
      <div style={{ flex: "1 1 180px", minWidth: 0 }}>
        <div class="t" title={q.title}>{q.title}</div>
        <div class="s muted">{mine ? `Waits for a free slot. Queued ${agoInline(q.at)}.` : `Waits for a free slot in another Agent pane: remove it there. Queued ${agoInline(q.at)}.`}</div>
      </div>
      <Pill kind="neutral" icon="clock">Queued</Pill>
      {removable && (
        <div class="acts">
          <Button size="sm" kind="ghost" label={`Remove ${q.title} from the queue`} title="Take it out of the queue before it starts. Its message stays in its chat, unsent." onClick={() => onRemove(q)}>Remove</Button>
        </div>
      )}
    </div>
  );
}

/** A run just taken out of the queue, with Undo while its message is still held unsent in its chat. */
function RemovedRow({ c, id, title }: { c: Controller; id: string; title: string }) {
  return (
    <div class="trow" data-flip-key={`removed-${id}`} role="status" style={{ flexWrap: "wrap", rowGap: "var(--sp-15)" }}>
      <div style={{ flex: "1 1 180px", minWidth: 0 }}>
        <div class="t" title={title}>{title}</div>
        <div class="s muted">Removed from the queue. It never started; its message waits in its chat, unsent.</div>
      </div>
      <div class="acts">
        <Button size="sm" kind="primary" label={`Undo removing ${title}`} title="Put it back in line for a free slot" onClick={() => c.undoRemoveWaiting(id)}>Undo</Button>
        <Button size="sm" kind="ghost" label={`Dismiss ${title}`} onClick={() => c.forgetRemovedWaiting(id)}>Dismiss</Button>
      </div>
    </div>
  );
}

/**
 * AGT-09 · The row menu of a run that is going: Pause (Resume, Cancel pause), Take over (Hand back) and Stop, each with
 * the sentence that says what it does (`runControls`). Each item calls the control the row always had; Stop also stays on
 * the row itself, as the Tasks flow draws it. Arrow keys, Home, End and Escape work as in every menu (kit `Popover`).
 */
function RunMenu({ c, r, name, pausing, onOpenChat }: { c: Controller; r: RunSummary; name: string; pausing: boolean; onOpenChat: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const items = runControls(r, pausing);
  const run = (id: RunControlId) => {
    setAt(null);
    if (id === "pause") void c.requestPause(r.id);
    else if (id === "resume" || id === "cancel-pause") void c.requestResume(r.id);
    else if (id === "take-over") void c.takeOver(r.id, r.conversationId).then(onOpenChat);
    else if (id === "hand-back") void c.handBack(r.id);
    else void c.requestStop(r.id);
  };
  const word = r.takenOver ? "Hand back" : r.paused ? "Resume" : "Control";
  return (
    <>
      <Button size="sm" icon={r.takenOver ? "hand" : r.paused ? "pause" : "more"} haspopup="menu" expanded={!!at} label={`${word} ${name}`} title="Pause, take over or stop this run"
        onClick={(e) => {
          const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? null : { x: b.right - RUN_MENU_WIDTH, y: b.bottom + 4 });
        }}>{word === "Control" ? word : `${word}…`}</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={RUN_MENU_WIDTH} label={`Controls for ${name}`} onClose={() => setAt(null)}>
          {items.map((it) => (
            <button key={it.id} type="button" role="menuitem" class={`mi run-menu-item${it.id === "stop" ? " danger" : ""}`} onClick={() => run(it.id)}>
              <span class="mi-ic"><Icon name={it.icon} size={14} /></span>
              <span class="run-menu-text"><span class="run-menu-label">{it.label}</span><span class="run-menu-help">{it.help}</span></span>
            </button>
          ))}
        </Popover>
      )}
    </>
  );
}

const RUN_MENU_WIDTH = 300;

type TaskChatTarget = Pick<RunSummary, "id" | "conversationId">;
type TaskChatStatus = "opening" | "failed";
const sameTaskChat = (a: TaskChatTarget | undefined, b: TaskChatTarget) => a?.id === b.id && a.conversationId === b.conversationId;

function taskChatScope(c: Controller) {
  const view = c.mini.context;
  return JSON.stringify([view?.account, view?.org, view?.workspace, view?.project]);
}

function RunRow({ c, r, onOpenChat, openTaskChat, chatStatus, recoveryOpening, currentRecovery }: {
  c: Controller; r: RunSummary; onOpenChat: () => void; openTaskChat: (r: RunSummary) => void; chatStatus?: TaskChatStatus;
  recoveryOpening: number; currentRecovery: (r: RunSummary) => boolean;
}) {
  const going = live(r);
  const pausing = going && !r.paused && c.state.tasks.pausing.includes(r.id);
  const bot = c.state.convs?.find((x) => x.id === r.conversationId && x.bot);
  const open = () => openTaskChat(r);
  // Round two hundred and seventy-five: a run a mail, a task, a hand-off or another app started is named with a card or
  // routing number masked, read against its prompt where this view holds its run; a failed run's error is masked too. Only
  // what is shown: every control still acts on the run by its id.
  const held = c.state.runs[r.id];
  const mayRecover = () => {
    if (!currentRecovery(r)) return false;
    const latest = c.state.runs[r.id];
    return !latest || (latest.status === "interrupted" && latest.conversationId === r.conversationId &&
      latest.resume?.ownerId === held?.resume?.ownerId && latest.resume?.generation === held?.resume?.generation);
  };
  const name = runTitleShown(r, held?.prompt);
  const error = r.error ? runFailure({ error: r.error })?.text ?? runErrorShown(r.error, held?.error) : undefined;
  // For interrupted runs endedAt can be the last saved heartbeat, not a finish time.
  const timing = r.status === "interrupted"
    ? r.endedAt !== undefined && Number.isFinite(r.endedAt) && r.endedAt > r.startedAt
      ? `last recorded ${agoInline(r.endedAt)}` : `started ${agoInline(r.startedAt)}`
    : going ? `started ${agoInline(r.startedAt)}`
    : r.endedAt ? `took ${dur(r.endedAt - r.startedAt)}, ${agoInline(r.endedAt)}` : ago(r.startedAt);
  return (
    <div class="trow" data-flip-key={r.id} style={{ flexWrap: "wrap", rowGap: "var(--sp-15)" }}>
      <div style={{ flex: "1 1 180px", minWidth: 0 }}>
        <div class="t" title={name}>{name}</div>
        {(bot || (r.interactionMode && r.interactionMode !== "act") || r.dryRun || r.triggerSource) && (
          <div class="chips" style={{ margin: "var(--sp-05) 0", alignItems: "center" }}>
            {bot && <LinkButton label={`Open bot ${bot.title}`} disabled={chatStatus === "opening"} onClick={open}>{bot.title}</LinkButton>}
            {r.interactionMode && r.interactionMode !== "act" && <Pill kind="agent">{r.interactionMode === "plan" ? "Plan" : "Review"}</Pill>}
            {r.dryRun && <Pill kind="warn">Dry run</Pill>}
            {r.triggerSource && <Pill kind="neutral" icon="zap">{runStartedBy(r, { convs: c.state.convs })}</Pill>}
          </div>
        )}
        <div class="s muted" style={{ overflowWrap: "anywhere" }}>
          {r.steps} step{r.steps === 1 ? "" : "s"} · {kTokens(r.tokens.inputTokens + r.tokens.outputTokens)} tokens · {timing}
          {r.origin === "worker" ? " · started by another app" : ""}
        </div>
        {r.status === "error" && error && <div class="s" style={{ color: "var(--danger-ink)", overflowWrap: "anywhere" }}>{error}</div>}
        {chatStatus === "failed" && <div class="s" role="alert">Could not open this run’s chat. Try again.</div>}
      </div>
      {r.paused ? <Pill kind="neutral" icon="pause">{r.takenOver ? "Taken over" : "Paused"}</Pill> : pausing ? <Pill kind="neutral" icon="clock">{r.takenOver ? "Taking over…" : "Pausing…"}</Pill> : <StatusPill status={r.status} />}
      <div class="acts" style={{ flexWrap: "wrap" }}>
        {r.status === "interrupted" && <InterruptedRunActions
          key={JSON.stringify([recoveryOpening, r.id, r.conversationId, held?.resume?.ownerId, held?.resume?.generation])}
          c={c} runId={r.id} current={mayRecover} size="sm" />}
        {going && <RunMenu c={c} r={r} name={name} pausing={pausing} onOpenChat={onOpenChat} />}
        {going && <Button size="sm" icon="stop" label={`Stop ${name}`} onClick={() => void c.requestStop(r.id)}>Stop</Button>}
        {!going && <Button size="sm" kind="ghost" disabled={chatStatus === "opening"} onClick={open}>{chatStatus === "opening" ? "Opening chat…" : "Open chat"}</Button>}
        <Button size="sm" kind="ghost" title="Open this run in a pane" onClick={() => openRunInPane(c, r.id, name)}>See steps</Button>
      </div>
    </div>
  );
}

let nextTasksOpening = 0;
type Look = "list" | "setup";
/** Kept with the Agent's own things: a page in Mini has no storage of its own. */
const LOOK_KEY = "ui:tasks-look";
let lastLook: Look | undefined;

export function Tasks({ c, onOpenChat }: { c: Controller; onOpenChat: () => void }) {
  const s = useCtl(c);
  const scope = taskChatScope(c);
  const navigation = useMemo(() => ({ active: false, id: ++nextTasksOpening, target: undefined as TaskChatTarget | undefined, refreshing: false }), [c, scope]);
  const [refreshOrigin, setRefreshOrigin] = useState<typeof navigation>();
  const refreshing = refreshOrigin === navigation;
  async function retryTasks(kind: "tasks" | "queue") {
    if (!navigation.active || taskChatScope(c) !== scope || navigation.refreshing) return;
    const current = c.state.tasks;
    if (kind === "tasks" ? !current.readError : current.readError || !current.queueReadError) return;
    // A deliberate retry is one request; the controller still queues a follow-up for real background events.
    navigation.refreshing = true;
    setRefreshOrigin(navigation);
    try {
      await c.refreshTasks();
    } finally {
      navigation.refreshing = false;
      if (navigation.active) setRefreshOrigin(owner => owner === navigation ? undefined : owner);
    }
  }
  const [chatOpen, setChatOpen] = useState<{ owner: typeof navigation; target: TaskChatTarget; status: TaskChatStatus }>();
  useLayoutEffect(() => {
    navigation.active = true;
    return () => { navigation.active = false; };
  }, [navigation]);
  const openTaskChat = async (r: RunSummary) => {
    const target = { id: r.id, conversationId: r.conversationId };
    const onPage = () => navigation.active && taskChatScope(c) === scope;
    const hasRow = () => c.state.tasks.runs.some((row) => sameTaskChat(row, target));
    if (!onPage() || !hasRow() || sameTaskChat(navigation.target, target)) return;
    navigation.target = target;
    setChatOpen({ owner: navigation, target, status: "opening" });
    // The controller checks this before replacing the selected chat, not just before navigating the page.
    const current = () => onPage() && navigation.target === target && hasRow();
    let opened = false;
    try { opened = await c.open(target.conversationId, current); } catch { /* The chat could not be read. */ }
    if (navigation.target !== target) return;
    const wanted = current();
    navigation.target = undefined;
    if (!onPage()) return;
    setChatOpen(wanted && !opened ? { owner: navigation, target, status: "failed" } : undefined);
    if (wanted && opened) onOpenChat();
  };
  const currentRecovery = (r: RunSummary) => navigation.active && taskChatScope(c) === scope &&
    c.state.tasks.runs.some(row => row.status === "interrupted" && sameTaskChat(row, r));
  const runRow = (r: RunSummary) => <RunRow key={r.id} recoveryOpening={navigation.id} currentRecovery={currentRecovery} c={c} r={r} onOpenChat={onOpenChat} openTaskChat={(row) => void openTaskChat(row)}
    chatStatus={chatOpen?.owner === navigation && sameTaskChat(chatOpen.target, r) ? chatOpen.status : undefined} />;
  // Undo belongs to the Tasks page that removed the message, even when its receipt arrives after that page closes.
  const removals = useMemo(() => ({ active: false, started: new Set<string>(), pending: new Set<string>() }), [c]);
  useLayoutEffect(() => {
    removals.active = true;
    return () => { removals.active = false; };
  }, [removals]);
  const remove = async (q: QueuedTask) => {
    if (!removals.active || removals.pending.has(q.id) || !c.canRemoveWaiting(q)) return;
    removals.started.add(q.id);
    removals.pending.add(q.id);
    try {
      if (!await c.removeWaiting(q)) removals.started.delete(q.id);
    } finally {
      removals.pending.delete(q.id);
    }
  };
  // Loaded when it opens, then kept in step by events (no timer of its own while nothing changes).
  useEffect(() => c.watchTasks(), [c]);
  const t = s.tasks;
  const totalsStatus = t.readError && !refreshing ? "Current task totals unavailable" : !t.loaded || t.readError ? "Checking task totals…" : undefined;
  const queueChecking = refreshing && t.queueReadError && !t.readError;
  const going = t.runs.filter(live);
  const interrupted = t.runs.filter((r) => r.status === "interrupted");
  const recent = t.runs.filter((r) => !live(r) && r.status !== "interrupted").slice(0, 20);
  const [recentPick, setRecentPick] = useState<RecentPick>("all");
  const recentShown = recentOf(recent, recentPick);
  const { limit, running, queued } = s.slots;
  // A local slot can be occupied before a run appears in the stored list.
  const slotsWithoutRow = running > 0 && going.length === 0;
  // This view's own waiting runs are counted by its slots; the published list adds those of other Agent panes.
  const waiting = queued + t.queued.filter((q) => !c.ownsWaiting(q)).length;
  const use = sevenDayUse(t.days);
  // Only what there is something to say about: a quiet Tasks page has no line of zeros.
  const totals = [
    slotsWithoutRow ? `${running} local run slot${running === 1 ? "" : "s"} in use` : going.length > 0 && `Running ${going.length}`,
    t.queueReadError ? `queued ${queueChecking ? `${queued} here, checking shared count…` : `${queued} here, shared count unavailable`}` : waiting > 0 && `queued ${waiting}`,
    use > 0 && `7-day use ${use}%`,
  ].filter((x): x is string => !!x).map((x, i) => (i ? x : x[0].toUpperCase() + x.slice(1)));
  const removed = (s.queueRemoved ?? []).filter((r) => removals.started.has(r.id) && c.canUndoRemoveWaiting(r.id));
  // A row of this view's own that no longer waits (it started, or was just removed) is a stale copy of the published list.
  const shownQueued = t.queued.filter((q) => !c.ownsWaiting(q) || c.canRemoveWaiting(q));
  // Remove, Undo, Dismiss, Stop and Resume take their row away or move it. Remove and Undo stay with the task (its other
  // button); the rest go on to the row that follows, else the one before, else New chat.
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page, ({ gone, row, at }) => {
    const name = gone.getAttribute("aria-label") ?? "";
    const other = /^Remove (.*) from the queue$/.exec(name)?.[1] ?? /^Undo removing (.*)$/.exec(name)?.[1];
    const want = other === undefined ? "" : name.startsWith("Undo") ? `Remove ${other} from the queue` : `Undo removing ${other}`;
    const same = want && [...page.current?.querySelectorAll<HTMLElement>("button") ?? []].find((b) => b.getAttribute("aria-label") === want);
    const rows = [...page.current?.querySelectorAll<HTMLElement>(".trow") ?? []];
    if (gone.matches(".ag-look-reset")) return page.current?.querySelector<HTMLElement>(".tasks-picks .pick");
    return same || firstControl([row, ...rows.slice(Math.max(0, at)), rows[at - 1], page.current]);
  }, { rows: ".trow" });
  // Remove, Undo, Dismiss and Stop: the row goes, and what is under it closes up. Recent runs are a list of their own, so another choice of them settles that list alone.
  useListMotion(page, [...going.map((r) => r.id), ...shownQueued.map((q) => `queued-${q.id}`), ...removed.map((r) => `removed-${r.id}`), ...interrupted.map((r) => r.id)],
    { ready: t.loaded, selector: ":not(.tasks-recent) > .trow[data-flip-key]" });
  const recentBox = useRef<HTMLDivElement>(null);
  useListMotion(recentBox, recentShown.map((r) => r.id), { ready: t.loaded, view: recentPick });
  // With nothing going on, the empty page itself offers the one next step, and the head does not say it twice.
  const idle = t.loaded && !t.readError && !t.queueReadError && !slotsWithoutRow && going.length === 0 && shownQueued.length === 0;
  const newChat = (kind?: "primary") => <Button {...(kind ? { kind } : { size: "sm" as const })} icon="plus" onClick={() => { c.newChat(); onOpenChat(); }}>New chat</Button>;
  // Hosted, the shell's top band already reads "Tasks" (Chat sets the title): the heading stays for screen readers only.
  const hosted = inShell();
  // Side by side by setup, once there is a chat that works by one. Which of the two was looked at last is kept for next time.
  const can = worthShowing(s), [look, setLook] = useState<Look>(lastLook ?? "list"), bySetup = can && look === "setup";
  useEffect(() => { if (can && lastLook === undefined) void c.store.kv.get<unknown>(LOOK_KEY).then((v) => { lastLook ??= v === "setup" ? "setup" : "list"; setLook(lastLook); }).catch(() => { /* the list */ }); }, [c, can]);
  const pick = (v: Look) => { lastLook = v; setLook(v); void Promise.resolve(c.store.kv.set(LOOK_KEY, v)).catch(() => { /* kept until the page closes */ }); };
  return (
    <div ref={page} class="ag-scroll" data-mini-region="tasks" data-mini-region-label="Tasks">
      <div class="ag-thread" style={{ maxWidth: bySetup ? 1180 : 820 }}>
        <div class="tasks-head">
          {!hosted && <Icon name="list" size={18} color="var(--agent)" />}
          <h1 class={hosted ? "visually-hidden" : "t-head"} style={{ margin: 0 }}>Tasks</h1>
          {can && <Segmented kind="choice" label="Show tasks" value={look} onChange={pick} items={[{ value: "list", label: "List" }, { value: "setup", label: "By setup" }]} />}
          {!bySetup && (totalsStatus || totals.length > 0) && (
            <span class="muted" style={{ fontSize: "var(--fs-sm)" }} title={totalsStatus ? undefined : `Up to ${limit} runs at once.${use > 0 ? " 7-day use: the last seven days' bars against the busiest day." : ""}`}>
              {totalsStatus ?? totals.join(" · ")}
            </span>
          )}
          <span style={{ flex: 1 }} />
          {bySetup && hosted && <Button size="sm" icon="columns" title="As live cards on a board of your own in Canvas, to arrange and add to" onClick={() => layOnBoard(c)}>Lay out on a board</Button>}
          {(!idle || bySetup) && newChat()}
        </div>
        {t.readError && (
          <div class="trow">
            <span role="status">{refreshing ? "Checking task totals…" : "Couldn’t load tasks."}{t.loaded ? " Showing the last loaded list." : ""}</span>
            <Button size="sm" disabled={refreshing} onClick={() => void retryTasks("tasks")}>Retry</Button>
          </div>
        )}
        {t.queueReadError && !t.readError && (
          <div class="trow">
            <span role="status">{queueChecking ? "Checking the shared queue…" : "Couldn’t read the shared queue."}{shownQueued.some(q => !c.ownsWaiting(q)) ? " Showing its last loaded entries." : ""}</span>
            <Button size="sm" disabled={refreshing} onClick={() => void retryTasks("queue")}>Retry shared queue</Button>
          </div>
        )}
        {bySetup ? <Together c={c} s={s} onOpenChat={onOpenChat} /> : !t.loaded ? (
          !t.readError && <Waiting style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}><Skeleton width="70%" /><Skeleton width="50%" /></Waiting>
        ) : (
          <>
            <Group title="In progress" label="tasks-in-progress" count={going.length} sub={`up to ${limit} at once`}>
              {!t.readError && (slotsWithoutRow
                ? <p class="muted" role="status">A local run slot is in use. No active run is listed here yet.</p>
                : going.length === 0 && shownQueued.length === 0 && (
                  t.queueReadError ? <p class="muted">No active runs are listed. {queueChecking ? "Checking the shared queue…" : "The shared queue couldn’t be checked."}</p>
                    : <Empty icon="agent" title="Nothing is running" sub="A task is something you ask the agent to do in a chat. It shows here while it works, and several can run side by side." action={newChat("primary")} />
                ))}
              {going.map(runRow)}
            </Group>
            {(shownQueued.length > 0 || removed.length > 0) && (
              <Group title="Queued for a slot" label="tasks-queued" sub={`${running} of ${limit} slots in use`}>
                {shownQueued.map((q) => <QueuedRow key={q.id} c={c} q={q} onRemove={q => void remove(q)} />)}
                {removed.map((r) => <RemovedRow key={`removed-${r.id}`} c={c} id={r.id} title={r.title} />)}
              </Group>
            )}
            {interrupted.length > 0 && (
              <Group title="Needs attention" label="tasks-needs-attention" count={interrupted.length} sub="Interrupted runs you can resume or discard">
                {interrupted.map(runRow)}
              </Group>
            )}
            <Usage c={c} s={s} onOpenChat={onOpenChat} />
            {recent.length > 0 && (
              <Group title="Recent" label="tasks-recent" count={recent.length} tools={recent.some((r) => r.status !== "done") && (
                <span class="tasks-picks" role="group" aria-label="Show recent runs">
                  {([["all", "All"], ["done", "Done"], ["unfinished", "Stopped or failed"]] as const).map(([v, l]) => (
                    <button key={v} type="button" class="pick" aria-pressed={recentPick === v} onClick={() => setRecentPick(v)}>{l}</button>
                  ))}
                </span>
              )}>
                <div ref={recentBox} class="tasks-group tasks-recent">{recentShown.length ? recentShown.map(runRow) : <p class="muted">No runs here. <button type="button" class="ag-look-reset" onClick={() => setRecentPick("all")}>Show all</button></p>}</div>
              </Group>
            )}
          </>
        )}
      </div>
    </div>
  );
}
