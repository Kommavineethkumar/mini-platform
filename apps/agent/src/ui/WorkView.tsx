// Bot work in the Agent view: Bot Studio's "Can take work", "May assign work" and its work rules (BotWorkSettings,
// WorkRulesEditor), and the Work page listing each bot's tasks on the team's boards with where their work is, and Start, Post
// or Turn down for what waits for the owner.
import { Button, Empty, Icon, Pill, Skeleton, ago } from "@mini/kit";
import { BotFaceOf } from "./BotFace";
import { HeldWorkReports } from "./HeldWorkReports";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ACCEPTS_FROM, MAX_AT_ONCE_LIMIT, REMOTE_SOURCES, RESULTS_RULES, START_RULES, WORK_SOURCES, appIdOf, normTag, resolveRules, taskHasTag, type AcceptsFrom, type ResolvedRules, type ResultsRule, type StartRule, type WorkRule, type WorkSourceId, type WorkTask } from "../core/work";
import { MAX_REPORT, workLine } from "../core/work-run";
import type { Conversation } from "../core/types";
import type { ScheduledRun } from "../core/schedule-queue";
import type { Controller, UiState } from "./controller";
import { heldWorkScope } from "./heldWorkReview";

const ACCEPTS_TEXT: Record<AcceptsFrom, string> = {
  owner: "Only me",
  team: "My teams (people in my workspaces)",
  org: "Anyone in the organization",
};

/** The rows of the rules table, in words (core/work.ts `WORK_SOURCES`). */
export const ROW_TEXT: Record<WorkSourceId, { label: string; hint?: string }> = {
  own: { label: "My own tasks and mail, my other bots, my personal board" },
  teammate: { label: "Tasks I gave it that a teammate wrote or edited" },
  colleague: { label: "Tasks from colleagues", hint: "Only while your organization shares bots." },
  app: { label: "Tasks and mail written by apps or agents", hint: "An app below follows its own row instead." },
  org_mail: { label: "Mail from people in my organization" },
  federated: { label: "Mail from other organizations or portals" },
  schedule: { label: "Schedules and triggers" },
};
const START_TEXT: Record<StartRule, string> = { start: "Starts on its own", ask: "Waits for my Start", never: "Never" };
const RESULTS_TEXT: Record<ResultsRule, string> = { post: "Results go out", hold: "Results wait for my yes" };
const errCode = (e: unknown) => (e && typeof e === "object" ? (e as { code?: unknown }).code : undefined);

function RuleCells({ id, rule, disabled, onChange }: { id: string; rule: WorkRule; disabled: boolean; onChange: (r: WorkRule) => void }) {
  return (
    <>
      <select id={`${id}-start`} class="inp" aria-label="Starts" value={rule.start} disabled={disabled} onChange={(e) => onChange({ ...rule, start: (e.target as HTMLSelectElement).value as StartRule })}>
        {START_RULES.map((s) => <option value={s} key={s}>{START_TEXT[s]}</option>)}
      </select>
      <select id={`${id}-results`} class="inp" aria-label="Results to anyone but me" value={rule.results} disabled={disabled || rule.start === "never"} onChange={(e) => onChange({ ...rule, results: (e.target as HTMLSelectElement).value as ResultsRule })}>
        {RESULTS_RULES.map((r) => <option value={r} key={r}>{RESULTS_TEXT[r]}</option>)}
      </select>
    </>
  );
}

/**
 * Bot Studio's work rules: for each source of work, whether it starts the bot on its own, waits for my Start, or is never
 * taken, and whether results to anyone but me go out or wait for my yes; apps may have rows of their own. Each change saves.
 * A change that would let mail from other organizations or portals run the bot with its answers going out asks first, and
 * says why. The portal's own notices are never work. Every run is held to Ask for actions that change things, whatever this says.
 */
type WorkRulesEditorProps = { c: Controller; conv: Conversation };
type RuleReview = { next: ResolvedRules; risk: string };

export function WorkRulesEditor(props: WorkRulesEditorProps) {
  return <ScopedWorkRulesEditor key={props.conv.id} {...props} />;
}

function ScopedWorkRulesEditor({ c, conv }: WorkRulesEditorProps) {
  const [draft, setDraft] = useState<ResolvedRules>(() => resolveRules(conv));
  const [pending, setPending] = useState<RuleReview | null>(null);
  const review = useRef<RuleReview | null>(null);
  const saving = useRef(false);
  const live = useRef(true);
  const revision = useRef(0);
  const updateReview = (next: RuleReview | null) => { review.current = next; setPending(next); };
  useLayoutEffect(() => () => { live.current = false; }, []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [newApp, setNewApp] = useState("");
  useLayoutEffect(() => {
    revision.current++;
    setDraft(resolveRules(conv));
    updateReview(null);
  }, [conv.botWorkRules, conv.botAcceptsFrom]);
  const save = async (next: ResolvedRules, confirm = false) => {
    if (!live.current || saving.current || (confirm ? review.current?.next !== next : !!review.current)) return;
    saving.current = true;
    const openedRevision = revision.current;
    setBusy(true);
    setNote("");
    setDraft(next);
    try {
      await c.setBotWorkRules(conv.id, { rows: next.rows, apps: next.apps, ...(next.tag ? { tag: next.tag } : {}), ...(next.maxAtOnce ? { maxAtOnce: next.maxAtOnce } : {}) }, { confirm });
      if (live.current) { updateReview(null); setNote("Saved."); }
    } catch (e) {
      if (!live.current || revision.current !== openedRevision) return;
      if (errCode(e) === "confirm_required") updateReview({ next, risk: e instanceof Error ? e.message : String(e) });
      else { setNote(`Not saved: ${e instanceof Error ? e.message : String(e)}`); setDraft(resolveRules(conv)); }
    } finally {
      saving.current = false;
      if (live.current) setBusy(false);
    }
  };
  const setRow = (k: WorkSourceId, r: WorkRule) => void save({ ...draft, rows: { ...draft.rows, [k]: r } });
  const setApp = (i: number, r: WorkRule | null) => void save({ ...draft, apps: r ? draft.apps.map((a, j) => (j === i ? { ...a, ...r } : a)) : draft.apps.filter((_, j) => j !== i) });
  const [tagText, setTagText] = useState(() => (draft.tag ? `#${draft.tag}` : ""));
  const composingTag = useRef(false);
  useLayoutEffect(() => { setTagText(conv.botWorkRules?.tag ? `#${normTag(conv.botWorkRules.tag) ?? ""}` : ""); }, [conv.botWorkRules?.tag]);
  const tagBad = !!tagText.trim() && !normTag(tagText);
  const saveTag = (value: string) => {
    if (composingTag.current) return;
    const tagNext = normTag(value);
    if ((value.trim() && !tagNext) || (tagNext ?? undefined) === draft.tag) return;
    const { tag: _old, ...rest } = draft;
    void save(tagNext ? { ...rest, tag: tagNext } : rest);
  };
  const setAtOnce = (v: string) => {
    const { maxAtOnce: _old, ...rest } = draft;
    const n = Number(v);
    void save(n ? { ...rest, maxAtOnce: n } : rest);
  };
  const app = appIdOf(newApp.trim());
  const addApp = () => { if (app && !draft.apps.some((a) => a.app === app)) { setNewApp(""); void save({ ...draft, apps: [...draft.apps, { app, ...draft.rows.app }] }); } };
  return (
    <section class="bs-card" aria-label="Work rules">
      <div class="bs-card-title">Work rules</div>
      <div class="hint">Who may start {conv.title} on their own, and whether what it sends to anyone but you waits for your yes. Every run still asks you before any action that changes something.</div>
      <table class="ag-rules">
        <tbody>
          {WORK_SOURCES.map((k) => (
            <tr key={k} data-row={k}>
              <th scope="row">{ROW_TEXT[k].label}{ROW_TEXT[k].hint ? <div class="hint">{ROW_TEXT[k].hint}</div> : null}{REMOTE_SOURCES.includes(k) ? <div class="hint">Starting on its own with results going out asks you to confirm.</div> : null}</th>
              <td><RuleCells id={`rule-${conv.id}-${k}`} rule={draft.rows[k]} disabled={busy || !!pending} onChange={(r) => setRow(k, r)} /></td>
            </tr>
          ))}
          <tr data-row="notice">
            <th scope="row">The portal's own notices ("not delivered")</th>
            <td><span class="muted">Never: they are not work.</span></td>
          </tr>
          {draft.apps.map((a, i) => (
            <tr key={a.app} data-app={a.app}>
              <th scope="row">App <span class="mono">{a.app}</span> <Button size="sm" kind="ghost" disabled={busy || !!pending} onClick={() => setApp(i, null)}>Remove</Button></th>
              <td><RuleCells id={`rule-${conv.id}-app-${i}`} rule={a} disabled={busy || !!pending} onChange={(r) => setApp(i, r)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <fieldset class="ag-board-limits" aria-describedby={`board-limits-${conv.id}`}>
        <legend class="lbl">Tasks from boards</legend>
        <div class="hint" id={`board-limits-${conv.id}`}>Limits that only hold work back: a task outside them waits for your Start on the Work page. Your own Start is never held.</div>
        <div class="bs-row">
          <label class="lbl" for={`board-tag-${conv.id}`}>Only tasks tagged</label>
          <input id={`board-tag-${conv.id}`} class="inp" style={{ width: 160 }} placeholder="#invoice" value={tagText} disabled={busy || !!pending} aria-invalid={tagBad || undefined}
            onInput={(e) => setTagText(e.currentTarget.value)}
            onCompositionStart={() => { composingTag.current = true; }}
            onCompositionEnd={(e) => { composingTag.current = false; setTagText(e.currentTarget.value); }}
            onBlur={(e) => saveTag(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.repeat) saveTag(e.currentTarget.value);
            }} />
          <label class="lbl" for={`board-max-${conv.id}`}>At most</label>
          <select id={`board-max-${conv.id}`} class="inp" value={String(draft.maxAtOnce ?? 0)} disabled={busy || !!pending} onChange={(e) => setAtOnce((e.target as HTMLSelectElement).value)}>
            <option value="0">Any number</option>
            {Array.from({ length: MAX_AT_ONCE_LIMIT }, (_, i) => i + 1).map((n) => <option value={String(n)} key={n}>{n} at once</option>)}
          </select>
        </div>
        {tagBad ? <div class="bs-error" role="alert">A tag is one word of letters, digits, _ or -, such as #invoice.</div>
          : <div class="hint">{draft.tag ? `Only a task with #${draft.tag} in its title or notes starts on its own; others wait for you.` : "Leave the tag empty to take any task."}{draft.maxAtOnce ? ` One more than ${draft.maxAtOnce} running goes back to the queue and is tried again a minute later.` : ""}</div>}
      </fieldset>
      <div class="bs-row">
        <input class="inp mono" aria-label="An app's id, such as dev.mini.capital" placeholder="dev.mini.capital" value={newApp} disabled={busy || !!pending} onInput={(e) => setNewApp((e.target as HTMLInputElement).value)} />
        <Button size="sm" disabled={busy || !!pending || !app} onClick={addApp}>Add a row for this app</Button>
      </div>
      {pending && (
        <div class="hint" role="alert">
          {pending.risk}
          <div class="bs-row">
            <Button size="sm" kind="primary" disabled={busy} onClick={() => void save(pending.next, true)}>Allow anyway</Button>
            <Button size="sm" disabled={busy} onClick={() => { if (!saving.current) { updateReview(null); setDraft(resolveRules(conv)); } }}>Keep it waiting</Button>
          </div>
        </div>
      )}
      {note && <div class="muted" role="status">{note}</div>}
    </section>
  );
}

/** Whether a bot takes team work, from whom it starts at once, and whether it may split work among my other bots. */
type BotWorkSettingsProps = { c: Controller; conv: Conversation };

export function BotWorkSettings(props: BotWorkSettingsProps) {
  return <ScopedBotWorkSettings key={props.conv.id} {...props} />;
}

function ScopedBotWorkSettings({ c, conv }: BotWorkSettingsProps) {
  const team = c.workTeam();
  const accepts = conv.botAcceptsFrom ?? "owner";
  const on = !!conv.botTakesWork;
  const mayAssign = !!conv.botMayAssign;
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [assignError, setAssignError] = useState("");
  const save = async (change: () => Promise<void>, reportError: (message: string) => void) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setNote("");
    setAssignError("");
    try {
      await change();
    } catch (e) {
      reportError(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const register = (next: boolean, from: AcceptsFrom) => save(async () => {
    await c.setBotTakesWork(conv.id, next, from);
    setNote(next ? "Registered: tasks can be assigned to it on the team's boards." : "Off: nobody can give it new tasks.");
  }, setNote);
  const id = `work-accepts-${conv.id}`;
  return (
    <section class="bs-card" aria-label="Work">
      <div class="bs-card-title">Work</div>
      {!team ? <div class="hint" role="status">Bots take tasks on team boards only in a team workspace you are signed in to.</div> : (
        <>
          <label class="bs-row">
            <input type="checkbox" checked={on} disabled={busy} onChange={({ currentTarget }) => { const next = currentTarget.checked; currentTarget.checked = on; void register(next, accepts); }} />
            <span>Can take work</span>
          </label>
          <div class="hint">You can assign tasks to {conv.title} on the team's boards; so can colleagues, if your organization shares bots. It runs them in the background, even with this window closed, in a chat of its own, held to Ask, and reports back on the task. Its work rules below say which start on their own; the rest wait for you on the Work page.</div>
          <label class="lbl" for={id}>Colleagues who can see it and give it work (while your organization shares bots)</label>
          <select id={id} class="inp" value={accepts} disabled={busy || !on} onChange={({ currentTarget }) => { const next = ACCEPTS_FROM.find(value => value === currentTarget.value); currentTarget.value = accepts; if (next && next !== accepts) void register(true, next); }}>
            {ACCEPTS_FROM.map((a) => <option value={a} key={a}>{ACCEPTS_TEXT[a]}</option>)}
          </select>
          <label class="bs-row">
            <input type="checkbox" checked={mayAssign} disabled={busy} onChange={({ currentTarget }) => { const next = currentTarget.checked; currentTarget.checked = mayAssign; void save(async () => { await c.setBotMayAssign(conv.id, next); }, setAssignError); }} />
            <span>May assign work</span>
          </label>
          <div class="hint">A lead bot: it may split a task it is given into subtasks for your other bots that take work, at most three levels deep.</div>
          {assignError && <div class="bs-error" role="alert">{assignError}</div>}
          {note && <div class="muted" role="status">{note}</div>}
        </>
      )}
    </section>
  );
}

function tone(t: WorkTask): "ok" | "warn" | "neutral" | "danger" | "agent" {
  switch (t.work?.state) {
    case "done": return "ok";
    case "failed": return "danger";
    case "waiting_owner": return "agent";
    case "running": case "claimed": return "warn";
    default: return "neutral";
  }
}

/**
 * What can be done with one task. A report waiting for the owner's yes is shown in full, as it will be posted, and can be edited:
 * Post report posts exactly what the box holds.
 */
function TaskActions({ c, t, held, current, ready }: { c: Controller; t: WorkTask; held?: string; current(): boolean; ready: boolean }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ report?: string; text: string } | null>(null);
  type ReportEdit = { key: string; text: string };
  const [editing, setEditing] = useState<ReportEdit | null>(null);
  const [priorDrafts, setPriorDrafts] = useState<ReportEdit[]>([]);
  const keep = (drafts: ReportEdit[], edit: ReportEdit) => [...drafts.filter(draft => draft.key !== edit.key), edit];
  const running = useRef(false);
  const composing = useRef<{ key: string; editor: HTMLTextAreaElement }>();
  const unfinished = useRef(new Set<string>());
  const [, paintCompositionReview] = useState(0);
  const reportBox = useRef<HTMLTextAreaElement>(null);
  const activePost = useRef<string>();
  useLayoutEffect(() => () => { activePost.current = undefined; }, []);
  const revision = t.work?.held;
  const key = revision ? JSON.stringify([revision.run, revision.hash]) : "";
  // Clearing the text is still an edit to this exact report, not a review of its replacement.
  const previousEdit = editing && editing.key !== key ? editing : undefined;
  const privateDrafts = previousEdit ? keep(priorDrafts, previousEdit) : priorDrafts;
  const draft = editing?.key === key ? editing.text : held ?? "";
  const heldDecision = t.work?.wait === "result";
  const cannotDecline = heldDecision && (!revision || held === undefined || !!previousEdit);
  const act = async (op: "start" | "post" | "decline" | "retry", text?: string) => {
    if (!current() || running.current || (op === "post" && (!revision || activePost.current !== key || composing.current?.key === key || unfinished.current.has(key) || !text?.trim())) || (op === "decline" && cannotDecline)) return;
    running.current = true;
    setBusy(true);
    setNote(null);
    const report = op === "post" || (op === "decline" && heldDecision) ? key : undefined;
    try {
      const out = await (report && revision
        ? c.workAct(op, t.id, text, { run: revision.run, hash: revision.hash })
        : c.workAct(op, t.id, text));
      if (out.outcome === "skipped") setNote({ report, text: out.reason });
      if (out.outcome === "failed") setNote({ report, text: out.error });
    } catch (e) {
      setNote({ report, text: e instanceof Error ? e.message : String(e) });
    } finally { running.current = false; setBusy(false); }
  };
  const w = t.work;
  const id = `work-report-${t.id}`;
  const currentHeldReport = w?.state === "waiting_owner" && heldDecision && !!revision;
  const showReport = currentHeldReport && held !== undefined;
  const unreadableDraft = w?.state === "waiting_owner" && heldDecision && revision && held === undefined && editing?.key === key ? editing : undefined;
  activePost.current = showReport && !previousEdit ? key : undefined;
  useLayoutEffect(() => {
    const writing = composing.current;
    if (!writing || (writing.editor === reportBox.current && writing.key === activePost.current)) return;
    composing.current = undefined;
    if (!unfinished.current.has(writing.key)) {
      unfinished.current.add(writing.key);
      paintCompositionReview(n => n + 1);
    }
  });
  const needsDraftReview = unfinished.current.has(key);
  const acceptFinishedText = (editor: HTMLTextAreaElement) => {
    if (editor === reportBox.current && activePost.current === key && !running.current &&
      composing.current?.editor !== editor && unfinished.current.delete(key)) paintCompositionReview(n => n + 1);
  };
  const editReport = (text: string) => {
    if (activePost.current === key && !running.current) setEditing(text === held ? null : { key, text });
  };
  return (
    <span class="ag-mail-acts">
      {showReport && (
        <span class="ag-work-report">
          <label class="lbl" for={id}>The report, as it will be posted on the task (you can edit it)</label>
          <textarea id={id} ref={reportBox} class="inp" rows={6} maxLength={MAX_REPORT} value={draft} disabled={busy} readOnly={!!previousEdit}
            onInput={e => {
              if (e.currentTarget !== reportBox.current) return;
              editReport(e.currentTarget.value);
              if (!e.isComposing) acceptFinishedText(e.currentTarget);
            }}
            onCompositionStart={e => {
              if (e.currentTarget === reportBox.current && activePost.current === key && !running.current) {
                composing.current = { key, editor: e.currentTarget };
              }
            }}
            onCompositionEnd={e => {
              if (composing.current?.key !== key || composing.current.editor !== e.currentTarget || e.currentTarget !== reportBox.current) return;
              composing.current = undefined;
              editReport(e.currentTarget.value);
              acceptFinishedText(e.currentTarget);
            }} />
          {needsDraftReview && !previousEdit && <>
            <span class="muted" role="status">Typing was interrupted. Review the draft before posting.</span>
            <Button size="sm" disabled={busy || !ready} onClick={() => {
              const editor = reportBox.current;
              if (!editor || !current() || !unfinished.current.has(key)) return;
              acceptFinishedText(editor);
            }}>Keep this draft</Button>
          </>}
        </span>
      )}
      {unreadableDraft && <span class="ag-work-report">
        <label for={`${id}-private-unavailable`}>Your unsent edits (saved report unavailable)</label>
        <textarea id={`${id}-private-unavailable`} class="inp" rows={3} readOnly value={unreadableDraft.text} />
      </span>}
      {privateDrafts.map((old, i) => {
        const label = i === 0 ? `${id}-private` : `${id}-private-${i}`;
        return <span class="ag-work-report" key={old.key}>
          <label for={label}>Your unsent edits to an earlier report{privateDrafts.length > 1 ? ` (${i + 1} of ${privateDrafts.length})` : ""}</label>
          <textarea id={label} class="inp" rows={3} readOnly value={old.text} />
          {!old.text.trim() && <span class="muted">You left this draft blank.</span>}
        </span>;
      })}
      {showReport && previousEdit && <Button size="sm" disabled={busy || !ready} onClick={event => {
        if (!current() || running.current) return;
        const target = reportBox.current;
        const from = event.currentTarget;
        setPriorDrafts((saved) => keep(saved, previousEdit));
        setEditing(null);
        if (target?.isConnected && !target.disabled && from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from) {
          target.focus({ preventScroll: true });
        }
      }}>Review current report</Button>}
      {w?.state === "waiting_owner" && w.wait !== "result" && <Button size="sm" kind="primary" disabled={busy || !ready} onClick={() => void act("start")}>{busy ? "Working…" : "Start"}</Button>}
      {showReport && <Button size="sm" kind="primary" disabled={busy || !ready || !!previousEdit || needsDraftReview || !draft.trim()} onClick={() => void act("post", reportBox.current?.value)}>Post report</Button>}
      {w?.state === "waiting_owner" && <Button size="sm" disabled={busy || !ready || cannotDecline} onClick={() => void act("decline")}>Turn down</Button>}
      {w?.state === "waiting_owner" && heldDecision && !showReport && <span class="muted">Review the current report before turning it down.</span>}
      {w?.state === "failed" && <Button size="sm" disabled={busy || !ready} onClick={() => void act("retry")}>Try again</Button>}
      {note && (note.report === undefined || (currentHeldReport && note.report === key)) && <span class="muted" role="status">{note.text}</span>}
    </span>
  );
}

/** The Work page: each bot's tasks, oldest first, and what waits for me. */
/**
 * Runs that wait for the owner's Start, kept on this device: a bot's schedule whose rules ask first (Mini's host fired it, window
 * or not), or a trigger an app or an agent fired that the rules say waits. Start runs it now through the bot's gate as that
 * firing (its results rule applies); Dismiss drops it. Shown in any workspace, team or personal.
 */
export function ScheduledRunsList({ c, bots }: { c: Controller; bots: number }) {
  const [{ runs, loadedRevision, incomplete }, setQueue] = useState<{ runs: ScheduledRun[]; loadedRevision: number; incomplete: boolean }>({ runs: [], loadedRevision: 0, incomplete: false });
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const [failure, setFailure] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [checking, setChecking] = useState(true);
  const readRevision = useRef(0);
  const live = useRef(true);
  const scheduledList = useRef<HTMLElement>(null);
  const retryFocus = useRef<{ trigger: HTMLButtonElement; revision: number }>();
  useLayoutEffect(() => () => { live.current = false; retryFocus.current = undefined; }, []);
  useLayoutEffect(() => {
    if (checking) return;
    const focus = retryFocus.current;
    retryFocus.current = undefined;
    if (!focus || loadFailed || incomplete || focus.revision !== loadedRevision) return;
    const active = focus.trigger.ownerDocument.activeElement;
    if (active === focus.trigger || (!focus.trigger.isConnected && active === focus.trigger.ownerDocument.body)) {
      scheduledList.current?.querySelector<HTMLButtonElement>("header button:not(:disabled)")?.focus({ preventScroll: true });
    }
  }, [checking, loadedRevision, loadFailed, incomplete]);
  const load = async (trigger?: HTMLButtonElement) => {
    if (!live.current) return;
    const revision = ++readRevision.current;
    setChecking(true);
    try {
      const latest = await c.scheduledRuns();
      if (!live.current || revision !== readRevision.current) return;
      if (trigger && trigger.ownerDocument.activeElement === trigger) retryFocus.current = { trigger, revision };
      setQueue({ ...latest, loadedRevision: revision });
      setLoadFailed(false);
    } catch {
      if (!live.current || revision !== readRevision.current) return;
      setQueue({ runs: [], loadedRevision: revision, incomplete: false });
      setLoadFailed(true);
    } finally {
      if (live.current && revision === readRevision.current) setChecking(false);
    }
  };
  useEffect(() => { void load(); return () => { readRevision.current++; }; }, [bots]);
  const check = (from?: EventTarget | null) => {
    if (acting.current || loadedRevision !== readRevision.current) return;
    const trigger = from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from ? from : undefined;
    void load(trigger);
  };
  const retryQueue = loadFailed || incomplete;
  if (!bots && !runs.length && !failure && !retryQueue) return null;
  const act = async (r: ScheduledRun, start: boolean) => {
    if (!live.current || acting.current || loadFailed || checking || loadedRevision !== readRevision.current) return;
    acting.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      const confirmed = await (start ? c.startScheduledRun(r.botId, r.id) : c.dismissScheduledRun(r.botId, r.id));
      if (live.current && !confirmed) setFailure(`Could not confirm ${start ? "start" : "dismiss"} for “${r.label}”.`);
    } catch (e) {
      setFailure(`${start ? "Could not start" : "Could not dismiss"} “${r.label}”: ${e instanceof Error ? e.message : String(e)}`);
    } finally { await load(); acting.current = false; if (live.current) setBusy(false); }
  };
  return (
    <section ref={scheduledList} class="ag-mail-bot" aria-label="Scheduled runs waiting for you">
      <header>
        <h3><Icon name="clock" size={14} /> Scheduled runs waiting for you</h3>
        {!retryQueue && !checking && <Pill kind="agent">{runs.length}</Pill>}
        {!retryQueue && <Button size="sm" disabled={busy || checking} onClick={() => check()}>Check scheduled runs</Button>}
      </header>
      {checking && <p role="status">Checking scheduled runs…</p>}
      {!checking && !retryQueue && !runs.length && <p>No scheduled runs are waiting.</p>}
      {failure && <p class="bs-error" role="alert">{failure}</p>}
      {retryQueue && <div class="bs-row">
        <p class="bs-error" role="alert">{incomplete
          ? "Some scheduled runs could not be checked. Only checked runs are shown."
          : "Could not load scheduled runs."}</p>
        <Button size="sm" disabled={busy} busy={checking} onClick={event => check(event.currentTarget)}>Retry scheduled runs</Button>
      </div>}
      {!!runs.length && <ul class="ag-mail-list">
        {runs.map((r) => (
          <li key={`${r.botId}:${r.id}`}>
            <span class="ag-mail-from">{c.state.convs.find((x) => x.id === r.botId)?.title ?? "A bot"}</span>
            <span class="ag-mail-subject">{r.label}</span>
            {r.source === "app" || r.source === "heartbeat" ? <span class="muted">{r.app ? `from ${r.app}` : "from an agent"}{r.results === "ask" ? " · its answer stays with you" : ""}</span> : null}
            <span class="muted">due {ago(r.scheduledAt)}</span>
            <Button size="sm" kind="primary" disabled={busy || checking} onClick={() => void act(r, true)}>Start</Button>
            <Button size="sm" kind="ghost" disabled={busy || checking} onClick={() => void act(r, false)}>Dismiss</Button>
          </li>
        ))}
      </ul>}
    </section>
  );
}

/** AGT-50 · The bot's tag, when this task waits for the owner's Start without it (the reason the rules held it). */
function untagged(tag: string | undefined, t: WorkTask): string | null {
  if (t.work?.state !== "waiting_owner" || t.work.wait !== "start") return null;
  return tag && !taskHasTag(t, tag) ? tag : null;
}

export function WorkView({ c, s, onNewBot }: { c: Controller; s: UiState; onNewBot?: () => void }) {
  const roster = s.convs.filter(x => x.bot);
  const botIds = roster.map(x => x.id).sort();
  const rosterKey = JSON.stringify(roster.map(b => [b.id, b.title]).sort());
  const [opening, setOpening] = useState<{ failed: boolean; checking: boolean }>({ failed: false, checking: false });
  const checkWork = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true, flight = false;
    const load = async () => {
      if (!live || flight) return;
      flight = true;
      setOpening(previous => ({ ...previous, checking: true }));
      try {
        await c.loadWork();
        if (live) setOpening({ checking: false, failed: false });
      } catch {
        if (live) setOpening({ checking: false, failed: true });
      } finally { flight = false; }
    };
    checkWork.current = () => void load();
    void load();
    return () => { live = false; checkWork.current = () => {}; };
  }, [c, rosterKey]);
  const work = s.work;
  const freshWork = useRef<UiState["work"]>();
  const fresh = !!work && !work.loading && !work.error && !opening.failed;
  freshWork.current = fresh ? work : undefined;
  useLayoutEffect(() => () => { freshWork.current = undefined; }, []);
  const checkLatest = () => {
    freshWork.current = undefined;
    void c.loadWork().catch(() => undefined);
  };
  const rows = work?.bots.filter(b => botIds.includes(b.id)) ?? [];
  const reportScope = work?.team ? heldWorkScope(c.mini) : undefined;
  const reportList = reportScope && (work?.reports?.scopeKey === reportScope.key ? work.reports
    : { at: "unavailable" as const, scopeKey: reportScope.key });
  const reports = reportList && (
    <HeldWorkReports list={reportList} localBots={botIds} check={(row, signal) => c.checkHeldWorkReport(row, signal)} refresh={checkLatest} />
  );
  const scheduled = <ScheduledRunsList key={JSON.stringify(botIds)} c={c} bots={botIds.length} />;
  // Making a bot is offered wherever the page is empty for want of one.
  const make = onNewBot && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onNewBot}>New bot</Button>;
  const noBots = !s.convs.some((x) => x.bot);
  if (opening.failed) return <div class="ag-scroll"><div class="ag-mail">
    {scheduled}
    <p role="alert">Could not open Agent Work. Checking again will not move any assignment.</p>
    <Button size="sm" disabled={opening.checking} onClick={() => checkWork.current()}>Retry Agent Work</Button>
  </div></div>;
  if (!work || (work.loading && !rows.length && !reports)) return <div class="ag-scroll"><div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /></div></div>;
  if (!work.team) return <div class="ag-scroll"><div class="ag-mail">{scheduled}</div><Empty icon="kanban" title="Team work only" sub="Bots take tasks on team boards in a team workspace. On a personal board, assign a task to a bot from Board." action={noBots ? make : undefined} /></div>;
  if (!rows.length && !work.error) return <div class="ag-scroll"><div class="ag-mail">{scheduled}{reports}</div><Empty icon="kanban" title="No bots yet" sub="This is where the tasks bots took from team boards show. Make a bot and turn on Can take work." action={make} /></div>;
  const lastConfirmed = work.loading || !!work.error;
  return (
    <div class="ag-scroll">
      <div class="ag-mail">
        {scheduled}
        {reports}
        <div class="ag-mail-bar">
          <span class="muted">Tasks your bots were given on the team's boards. They run in the background; a task from someone your bot does not start for, or a report to someone else, waits for you here.</span>
          <Button size="sm" icon="refresh" disabled={work.loading} onClick={checkLatest}>{work.loading ? "Checking…" : "Check now"}</Button>
        </div>
        {work.loading ? <div class="hint" role="status">Checking team work…</div>
          : work.error && <div class="hint" role="alert">{work.error}{rows.length ? " Last confirmed work is shown. Check again before acting." : ""}</div>}
        {rows.map((b) => {
          const waiting = b.tasks.filter((t) => t.work?.state === "waiting_owner").length;
          return (
            <section class="ag-mail-bot" key={b.id} aria-label={`${b.title}: work`}>
              <header>
                <h3><BotFaceOf s={s} id={b.id} size="sm" otherwise={<Icon name="kanban" size={14} />} /> {b.title}</h3>
                {b.registered === undefined ? <Pill kind="neutral">Work registration not confirmed</Pill>
                  : b.registered ? <Pill kind="ok">Takes work</Pill> : <Pill kind="neutral">Does not take work</Pill>}
                {waiting > 0 && <Pill kind={lastConfirmed ? "neutral" : "agent"}>{lastConfirmed ? "Last confirmed: " : ""}{waiting} waiting for you</Pill>}
              </header>
              {b.tasks.length ? (
                <ul class="ag-mail-list">
                  {b.tasks.map((t) => (
                    <li key={t.id}>
                      <span class="ag-mail-from">{t.assignedByName ?? t.assignedBy ?? "Someone"}</span>
                      <span class="ag-mail-subject">{t.title}</span>
                      {t.work?.claimedAt ? <span class="muted">{ago(t.work.claimedAt)}</span> : null}
                      <Pill kind={tone(t)}>{workLine(t)}</Pill>
                      {b.details?.[t.id] ? <span class="muted" title="Only you see this: the board shows the reason above">{b.details[t.id]}</span> : null}
                      {untagged(b.tag, t) ? <span class="muted">Not tagged #{b.tag}, so it waits for your Start.</span> : null}
                      <TaskActions c={c} t={t} ready={fresh} current={() => !!work && freshWork.current === work} {...(b.held?.[t.id] !== undefined ? { held: b.held[t.id] } : {})} />
                    </li>
                  ))}
                </ul>
              ) : <div class="muted">{b.registered === false ? "Turn on Can take work in Bot Studio to give it tasks." : lastConfirmed ? "Last confirmed: no open tasks." : "No open tasks."}</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
