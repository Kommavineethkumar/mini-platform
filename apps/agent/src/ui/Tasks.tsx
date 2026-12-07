// H3 · Tasks: every run the agent has going (several at once), those waiting for a free slot, recent runs and 7-day usage.
import { Bars, Button, Card, Empty, Icon, Pill, Section, Skeleton, ago } from "@mini/kit";
import { useEffect } from "preact/hooks";
import type { RunSummary } from "../core/types";
import type { Controller, UiState } from "./controller";
import { inShell } from "./common";
import { StatusPill, dur, kTokens, openRun, useCtl } from "./parts";

const live = (r: RunSummary) => r.status === "running" || r.status === "waiting";
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });

function Usage({ s }: { s: UiState }) {
  const { days, totals } = s.tasks;
  const today = days.length - 1;
  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-25)" }}>
        <b style={{ fontSize: "var(--fs-body)" }}>Last 7 days</b>
        <span class="muted" style={{ fontSize: 12.5 }}>
          {totals.runs} run{totals.runs === 1 ? "" : "s"} · {kTokens(totals.input + totals.output)} tokens ({kTokens(totals.input)} in, {kTokens(totals.output)} out)
        </span>
      </div>
      <Bars values={days.map((d) => d.runs)} width={280} height={54} highlight={today} />
      <div style={{ display: "flex", gap: "var(--sp-05)", width: 280 }} aria-hidden="true">
        {days.map((d) => <span class="muted" style={{ flex: 1, textAlign: "center", fontSize: "var(--fs-micro)" }}>{dayLabel(d.day)}</span>)}
      </div>
      <table class="visually-hidden">
        <caption>Runs and tokens per day</caption>
        <tbody>{days.map((d) => <tr><th>{d.day}</th><td>{d.runs} runs</td><td>{d.tokens} tokens</td></tr>)}</tbody>
      </table>
    </Card>
  );
}

function RunRow({ c, r, onOpenChat }: { c: Controller; r: RunSummary; onOpenChat: () => void }) {
  const going = live(r);
  const pausing = going && !r.paused && c.state.tasks.pausing.includes(r.id);
  const bot = c.state.convs?.find((x) => x.id === r.conversationId && x.bot);
  const open = async () => {
    await c.open(r.conversationId);
    onOpenChat();
  };
  return (
    <div class="trow" style={{ flexWrap: "wrap", rowGap: "var(--sp-15)" }}>
      <div style={{ flex: "1 1 180px", minWidth: 0 }}>
        <div class="t" title={r.title}>{r.title}</div>
        {(bot || (r.interactionMode && r.interactionMode !== "act") || r.dryRun || r.triggerSource) && (
          <div class="chips" style={{ margin: "var(--sp-05) 0", alignItems: "center" }}>
            {bot && <button type="button" class="lnk" aria-label={`Open bot ${bot.title}`} onClick={() => void open()}>{bot.title}</button>}
            {r.interactionMode && r.interactionMode !== "act" && <Pill kind="agent">{r.interactionMode === "plan" ? "Plan" : "Review"}</Pill>}
            {r.dryRun && <Pill kind="warn">Dry run</Pill>}
            {r.triggerSource && <Pill kind="neutral" icon="zap">{r.triggerSource}</Pill>}
          </div>
        )}
        <div class="s muted" style={{ overflowWrap: "anywhere" }}>
          {r.steps} step{r.steps === 1 ? "" : "s"} · {kTokens(r.tokens.inputTokens + r.tokens.outputTokens)} tokens · {going ? `started ${ago(r.startedAt)}` : r.endedAt ? `took ${dur(r.endedAt - r.startedAt)}, ${ago(r.endedAt)}` : ago(r.startedAt)}
          {r.origin === "worker" ? " · started by another app" : ""}
        </div>
        {r.status === "error" && r.error && <div class="s" style={{ color: "var(--danger-ink)", overflowWrap: "anywhere" }}>{r.error}</div>}
      </div>
      {r.paused ? <Pill kind="neutral" icon="pause">{r.takenOver ? "Taken over" : "Paused"}</Pill> : pausing ? <Pill kind="neutral" icon="clock">{r.takenOver ? "Taking over…" : "Pausing…"}</Pill> : <StatusPill status={r.status} />}
      <div class="acts" style={{ flexWrap: "wrap" }}>
        {r.status === "interrupted" && <><Button size="sm" icon="play" kind="primary" onClick={() => void c.resumeInterrupted(r.id)}>Resume</Button><Button size="sm" kind="ghost" onClick={() => void c.discardInterrupted(r.id)}>Discard</Button></>}
        {going && !r.paused && !pausing && <Button size="sm" icon="pause" onClick={() => void c.requestPause(r.id)}>Pause</Button>}
        {going && (r.paused || pausing) && !r.takenOver && <Button size="sm" icon="play" kind="primary" onClick={() => void c.requestResume(r.id)}>{pausing ? "Cancel pause" : "Resume"}</Button>}
        {going && r.takenOver && <Button size="sm" icon="play" kind="primary" onClick={() => void c.handBack(r.id)} title="Give the run back: it carries on from where it paused">Hand back</Button>}
        {going && !r.takenOver && <Button size="sm" onClick={() => void c.takeOver(r.id, r.conversationId).then(onOpenChat)} title="Pause the run, open its chat and bring its browser tab to the front so you can steer it yourself">Take over</Button>}
        {going && <Button size="sm" icon="stop" onClick={() => void c.requestStop(r.id)}>Stop</Button>}
        {!going && <Button size="sm" kind="ghost" onClick={() => void open()}>Open chat</Button>}
        <Button size="sm" kind="ghost" onClick={() => openRun(c, r.id)}>Trace</Button>
      </div>
    </div>
  );
}

export function Tasks({ c, onOpenChat }: { c: Controller; onOpenChat: () => void }) {
  const s = useCtl(c);
  // Loaded when it opens, then kept in step by events (no timer of its own while nothing changes).
  useEffect(() => c.watchTasks(), [c]);
  const t = s.tasks;
  const going = t.runs.filter(live);
  const recent = t.runs.filter((r) => !live(r)).slice(0, 20);
  const { limit, running, queued } = s.slots;
  // Hosted, the shell's top band already reads "Tasks" (Chat sets the title): the heading stays for screen readers only.
  const hosted = inShell();
  return (
    <div class="ag-scroll" data-mini-region="tasks" data-mini-region-label="Tasks">
      <div class="ag-thread" style={{ maxWidth: 820 }}>
        <div class="tasks-head">
          {!hosted && <Icon name="list" size={18} color="var(--agent)" />}
          <h1 class={hosted ? "visually-hidden" : "t-head"} style={{ margin: 0 }}>Tasks</h1>
          <span class="muted" style={{ fontSize: 12.5 }}>
            {going.length} running · up to {limit} at once{queued + t.queued.length > 0 ? ` · ${queued + t.queued.length} waiting for a slot` : ""}
          </span>
          <span style={{ flex: 1 }} />
          <Button size="sm" icon="plus" onClick={() => { c.newChat(); onOpenChat(); }}>New chat</Button>
        </div>
        {!t.loaded ? (
          <><Skeleton width="70%" /><Skeleton width="50%" /></>
        ) : (
          <>
            <Usage s={s} />
            <Section title="Running" sub={going.length ? undefined : "nothing right now"}>
              {going.length === 0 && t.queued.length === 0 && <Empty icon="agent" title="Nothing is running" sub="Start a task in a chat; several can run side by side, each in its own tabs." />}
              {going.map((r) => <RunRow key={r.id} c={c} r={r} onOpenChat={onOpenChat} />)}
            </Section>
            {t.queued.length > 0 && (
              <Section title="Waiting for a free slot" sub={`${running} of ${limit} slots in use`}>
                {t.queued.map((q) => (
                  <div class="trow" key={q.id} style={{ flexWrap: "wrap", rowGap: "var(--sp-15)" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div class="t" title={q.title}>{q.title}</div>
                      <div class="s muted">Starts when a run ends. Queued {ago(q.at)}.</div>
                    </div>
                    <Pill kind="neutral" icon="clock">Queued</Pill>
                  </div>
                ))}
              </Section>
            )}
            {recent.length > 0 && (
              <Section title="Recent">
                {recent.map((r) => <RunRow key={r.id} c={c} r={r} onOpenChat={onOpenChat} />)}
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
