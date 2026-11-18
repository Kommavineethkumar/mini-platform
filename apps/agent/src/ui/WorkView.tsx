// Bot work in the Agent view: Bot Studio's "Can take work" and "May assign work" (BotWorkSettings), and the Work page listing
// each bot's tasks on the team's boards with where their work is, and Start, Post or Turn down for what waits for the owner.
import { Button, Empty, Icon, Pill, Skeleton, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { ACCEPTS_FROM, type AcceptsFrom, type WorkTask } from "../core/work";
import { MAX_REPORT, workLine } from "../core/work-run";
import type { Conversation } from "../core/types";
import type { Controller, UiState } from "./controller";

const ACCEPTS_TEXT: Record<AcceptsFrom, string> = {
  owner: "Only me",
  team: "My teams (people in my workspaces)",
  org: "Anyone in the organization",
};

/** Whether a bot takes team work, from whom it starts at once, and whether it may split work among my other bots. */
export function BotWorkSettings({ c, conv }: { c: Controller; conv: Conversation }) {
  const team = c.workTeam();
  const [accepts, setAccepts] = useState<AcceptsFrom>(conv.botAcceptsFrom ?? "owner");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => { setAccepts(conv.botAcceptsFrom ?? "owner"); }, [conv.botAcceptsFrom]);
  const save = async (on: boolean, from: AcceptsFrom) => {
    setBusy(true);
    setNote("");
    try {
      await c.setBotTakesWork(conv.id, on, from);
      setNote(on ? "Registered: tasks can be assigned to it on the team's boards." : "Off: nobody can give it new tasks.");
    } catch (e) {
      setNote(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };
  const on = !!conv.botTakesWork;
  const id = `work-accepts-${conv.id}`;
  return (
    <section class="bs-card" aria-label="Work">
      <div class="bs-card-title">Work</div>
      {!team ? <div class="hint" role="status">Bots take tasks on team boards only in a team workspace you are signed in to.</div> : (
        <>
          <label class="bs-row">
            <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void save((e.target as HTMLInputElement).checked, accepts)} />
            <span>Can take work</span>
          </label>
          <div class="hint">People can assign tasks to {conv.title} on the team's boards. It runs them in the background, even with this window closed, in a chat of its own, held to Ask, and reports back on the task. A task from anyone outside the people below waits for you to start it on the Work page.</div>
          <label class="lbl" for={id}>Starts on its own for</label>
          <select id={id} class="inp" value={accepts} disabled={busy || !on} onChange={(e) => { const v = (e.target as HTMLSelectElement).value as AcceptsFrom; setAccepts(v); void save(true, v); }}>
            {ACCEPTS_FROM.map((a) => <option value={a} key={a}>{ACCEPTS_TEXT[a]}</option>)}
          </select>
          <div class="hint">Its report to anyone but you waits for your yes either way.</div>
          <label class="bs-row">
            <input type="checkbox" checked={!!conv.botMayAssign} disabled={busy} onChange={(e) => void c.setBotMayAssign(conv.id, (e.target as HTMLInputElement).checked)} />
            <span>May assign work</span>
          </label>
          <div class="hint">A lead bot: it may split a task it is given into subtasks for your other bots that take work, at most three levels deep.</div>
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
function TaskActions({ c, t, held }: { c: Controller; t: WorkTask; held?: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState(held ?? "");
  useEffect(() => { setDraft(held ?? ""); }, [held]);
  const act = async (op: "start" | "post" | "decline" | "retry", text?: string) => {
    setBusy(true);
    setNote("");
    try {
      const out = await c.workAct(op, t.id, text);
      if (out.outcome === "skipped") setNote(out.reason);
      if (out.outcome === "failed") setNote(out.error);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const w = t.work;
  const id = `work-report-${t.id}`;
  const showReport = w?.state === "waiting_owner" && w.wait === "result" && held !== undefined;
  return (
    <span class="ag-mail-acts">
      {showReport && (
        <span class="ag-work-report">
          <label class="lbl" for={id}>The report, as it will be posted on the task (you can edit it)</label>
          <textarea id={id} class="inp" rows={6} maxLength={MAX_REPORT} value={draft} disabled={busy} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} />
        </span>
      )}
      {w?.state === "waiting_owner" && w.wait !== "result" && <Button size="sm" kind="primary" disabled={busy} onClick={() => void act("start")}>{busy ? "Working…" : "Start"}</Button>}
      {showReport && <Button size="sm" kind="primary" disabled={busy || !draft.trim()} onClick={() => void act("post", draft)}>Post report</Button>}
      {w?.state === "waiting_owner" && <Button size="sm" disabled={busy} onClick={() => void act("decline")}>Turn down</Button>}
      {w?.state === "failed" && <Button size="sm" disabled={busy} onClick={() => void act("retry")}>Try again</Button>}
      {note && <span class="muted" role="status">{note}</span>}
    </span>
  );
}

/** The Work page: each bot's tasks, oldest first, and what waits for me. */
export function WorkView({ c, s }: { c: Controller; s: UiState }) {
  useEffect(() => { void c.loadWork().catch(() => undefined); }, [s.convs.filter((x) => x.bot).length]);
  const work = s.work;
  if (!work || (work.loading && !work.bots.length)) return <div class="ag-scroll"><div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /></div></div>;
  if (!work.team) return <div class="ag-scroll"><Empty icon="kanban" title="Team work only" sub="Bots take tasks on team boards in a team workspace. On a personal board, assign a task to a bot from Team board." /></div>;
  if (!work.bots.length) return <div class="ag-scroll"><Empty icon="kanban" title="No bots yet" sub="Make a bot in Bot Studio and turn on Can take work." /></div>;
  return (
    <div class="ag-scroll">
      <div class="ag-mail">
        <div class="ag-mail-bar">
          <span class="muted">Tasks your bots were given on the team's boards. They run in the background; a task from someone your bot does not start for, or a report to someone else, waits for you here.</span>
          <Button size="sm" icon="refresh" disabled={work.loading} onClick={() => void c.loadWork().catch(() => undefined)}>{work.loading ? "Checking…" : "Check now"}</Button>
        </div>
        {work.error && <div class="hint" role="alert">{work.error}</div>}
        {work.bots.map((b) => {
          const waiting = b.tasks.filter((t) => t.work?.state === "waiting_owner").length;
          return (
            <section class="ag-mail-bot" key={b.id} aria-label={`${b.title}: work`}>
              <header>
                <h3><Icon name="kanban" size={14} /> {b.title}</h3>
                {b.registered ? <Pill kind="ok">Takes work</Pill> : <Pill kind="neutral">Does not take work</Pill>}
                {waiting > 0 && <Pill kind="agent">{waiting} waiting for you</Pill>}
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
                      <TaskActions c={c} t={t} {...(b.held?.[t.id] !== undefined ? { held: b.held[t.id] } : {})} />
                    </li>
                  ))}
                </ul>
              ) : <div class="muted">{b.registered ? "No open tasks." : "Turn on Can take work in Bot Studio to give it tasks."}</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
