// Shared pieces of the Agent UI: run bodies (steps, requests, streaming text, sources, retry and continue). The composer
// lives in Composer.tsx, the question and request cards in AskCard.tsx, the small helpers in common.tsx; all are
// re-exported here so older imports keep working.
import { Button, Empty, ErrorNote, Icon, IconButton, IconSwapButton, Pill, Spinner } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Run, Source, Step } from "../core/types";
import { AskCard, RequestCard } from "./AskCard";
import { dur, openModelSettings, openRun } from "./common";
import type { Controller } from "./controller";
import { copyText, replyText } from "./copy";
import { imageFromOutput } from "./images";
import { Markdown } from "./markdown";

export { TodoList, attIcon, dur, kTokens, openModelSettings, openRequests, openRun, openView, toast, useCtl } from "./common";
export { AskCard, RequestCard } from "./AskCard";
export { BudgetCard, Composer, ContextMeter, ENSEMBLE_INFO, Queue, ensembleText } from "./Composer";

// ---------------------------------------------------------------- formatting

export const STATUS_LABEL: Record<string, string> = { running: "Working", waiting: "Waiting for you", done: "Done", stopped: "Stopped", error: "Failed" };
export const STATUS_KIND: Record<string, "agent" | "ok" | "neutral" | "danger"> = { running: "agent", waiting: "agent", done: "ok", stopped: "neutral", error: "danger" };

export function StatusPill({ status }: { status: string }) {
  return <Pill kind={STATUS_KIND[status] ?? "neutral"} dot={status === "running" || status === "waiting"}>{STATUS_LABEL[status] ?? status}</Pill>;
}

export function StepIcon({ s }: { s: Step["status"] }) {
  if (s === "running") return <span class="sicon"><Spinner size={11} /></span>;
  if (s === "waiting") return <span class="sicon"><span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--agent)" }} /></span>;
  if (s === "ok") return <span class="sicon" style={{ color: "var(--ok)" }}><Icon name="check" size={13} /></span>;
  if (s === "denied") return <span class="sicon" style={{ color: "var(--danger)" }}><Icon name="x" size={13} /></span>;
  if (s === "error") return <span class="sicon" style={{ color: "var(--danger)" }}><Icon name="warn" size={13} /></span>;
  return <span class="sicon" style={{ color: "var(--muted)" }}><Icon name="minus" size={13} /></span>;
}

const shortAction = (id = "") => id.replace(/\.v\d+$/, "");

// ---------------------------------------------------------------- results

function isImage(v: unknown): string | undefined {
  const img = imageFromOutput(v, true);
  return img ? `data:${img.mediaType};base64,${img.data}` : undefined;
}

export function ResultView({ value }: { value: unknown }) {
  if (value === undefined || value === null) return null;
  const img = isImage(value);
  if (img) return <img src={img} alt="Result" style={{ maxWidth: 240, maxHeight: 140, borderRadius: 8, boxShadow: "var(--canvas-shadow)" }} />;
  if (typeof value === "string") return <div class="result"><pre>{value.length > 2000 ? value.slice(0, 2000) + "…" : value}</pre></div>;
  const o = value as Record<string, unknown>;
  const url = typeof o.url === "string" && /^https?:/.test(o.url) ? o.url : undefined;
  let json = "";
  try {
    json = JSON.stringify(value, null, 2);
  } catch {
    json = String(value);
  }
  return (
    <div class="result">
      {url && <div style={{ marginBottom: 4 }}><a href={url} target="_blank" rel="noopener noreferrer">{typeof o.title === "string" ? o.title : url}</a></div>}
      <pre>{json.length > 3000 ? json.slice(0, 3000) + "\n…" : json}</pre>
    </div>
  );
}

// ---------------------------------------------------------------- steps

function StepRow({ step, compact, c }: { step: Step; compact?: boolean; c?: Controller }) {
  const [open, setOpen] = useState(false);
  const hasDetail = !compact && (step.input !== undefined || step.output !== undefined || step.error);
  const asking = step.virtual === "ask";
  const title = step.status === "waiting" ? (asking ? `Asking you: ${step.title}` : `Wants to: ${step.title}`) : step.title;
  const sub = step.subRunId ? c?.state.runs[step.subRunId] : undefined;
  useEffect(() => {
    // The sub-agent's steps are grouped under this one; load them when the run is not in memory.
    if (step.subRunId && c && !sub) void c.loadRun(step.subRunId);
  }, [step.subRunId, !!sub]);
  return (
    <>
      <button type="button" class={`step ${step.status}`} aria-expanded={hasDetail ? open : undefined} onClick={() => hasDetail && setOpen(!open)}>
        <StepIcon s={step.status} />
        <span class="t">{title}{!compact && step.summary && step.status === "ok" && <span class="muted"> · {step.summary}</span>}</span>
        <span class="a">{compact ? shortAction(step.action).split(".").pop() : step.virtual === "delegate" ? "sub-task" : step.virtual === "ask" ? "question" : step.action}</span>
      </button>
      {sub && sub.steps.length > 0 && (
        <div class="sub-steps" role="group" aria-label={`Steps of the sub-task: ${sub.title}`}>
          {sub.steps.map((x) => <StepRow key={x.id} step={x} compact c={c} />)}
        </div>
      )}
      {open && (
        <div class="step-detail">
          {step.error && <div style={{ color: "var(--danger-ink)", fontSize: 12.5 }}>{step.error}</div>}
          {step.input !== undefined && Object.keys((step.input as object) ?? {}).length > 0 && (
            <div><div class="cap" style={{ marginBottom: 3 }}>Input</div><ResultView value={step.input} /></div>
          )}
          {step.output !== undefined && <div><div class="cap" style={{ marginBottom: 3 }}>Result</div><ResultView value={step.output} /></div>}
        </div>
      )}
      {!open && !compact && step.status === "ok" && isImage(step.output) && <div class="step-detail"><ResultView value={step.output} /></div>}
    </>
  );
}

export function StepsBlock({ steps, run, c, compact }: { steps: Step[]; run: Run; c: Controller; compact?: boolean }) {
  const t0 = Math.min(...steps.map((s) => s.startedAt));
  const t1 = Math.max(...steps.map((s) => s.endedAt ?? Date.now()));
  const tools = new Set(steps.map((s) => s.action)).size;
  return (
    <div class="steps" role="group" aria-label={`${steps.length} steps`}>
      {!compact && (
        <div class="steps-head">
          <b>{steps.length} step{steps.length === 1 ? "" : "s"}</b>
          <span>· {dur(t1 - t0)} · {tools} tool{tools === 1 ? "" : "s"}</span>
          <span style={{ flex: 1 }} />
          <button type="button" class="lnk" onClick={() => openRun(c, run.id)}>Open run</button>
        </div>
      )}
      {steps.map((s) => <StepRow key={s.id} step={s} compact={compact} c={c} />)}
    </div>
  );
}

/** What Mini says in the thread: the person's steering messages and notices (a page tried to instruct the agent). */
export function ThreadNote({ kind, text }: { kind: "steer" | "guard" | "info"; text: string }) {
  if (kind === "steer") {
    return (
      <div class="steer-note" role="note">
        <Icon name="up" size={12} />
        <span class="muted">You steered the run:</span>
        <span class="t">{text}</span>
      </div>
    );
  }
  return (
    <div class={`notice ${kind}`} role={kind === "guard" ? "alert" : "note"}>
      <Icon name={kind === "guard" ? "shield" : "info"} size={13} />
      <span>{text}</span>
    </div>
  );
}

export function Sources({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <div class="chips" aria-label="Sources">
      <span class="chip"><Icon name="book" size={12} />Sources · {sources.length}</span>
      {sources.slice(0, 8).map((s) => {
        let host = s.url;
        try {
          host = new URL(s.url).hostname.replace(/^www\./, "");
        } catch {
          // keep url
        }
        return (
          <a class="chip" href={s.url} target="_blank" rel="noopener noreferrer" title={s.title ?? s.url}>
            <Icon name="globe" size={12} />{s.title ? (s.title.length > 28 ? s.title.slice(0, 27) + "…" : s.title) : host}
          </a>
        );
      })}
    </div>
  );
}

/** The model's reasoning, collapsed: a line to open, plain text inside (it is a summary, not an answer). */
export function Reasoning({ text, live }: { text: string; live?: boolean }) {
  return (
    <details class="think">
      <summary>
        {live ? <Spinner size={10} /> : <Icon name="zap" size={12} />}
        <span>{live ? "Thinking…" : "Reasoning"}</span>
        <span class="muted">{text.length > 400 ? `${Math.round(text.length / 100) / 10}k characters` : "short"}</span>
      </summary>
      <div class="think-body">{text}</div>
    </details>
  );
}

/**
 * What can be done with a finished run here: it is the chat's last one (Continue and the msg-actions Retry apply to it),
 * nothing runs in its chat, and the controller can retry (views built on a stand-in controller show none of this).
 */
function runActions(run: Run, c: Controller) {
  const st = c.state as Controller["state"] | undefined;
  const chat = st?.conv && st.conv.id === run.conversationId ? st.conv : undefined;
  const busy = !!st?.sessions?.[run.conversationId]?.running || chat?.lastStatus === "running" || chat?.lastStatus === "waiting";
  const can = typeof c.retryRun === "function" && !!chat && !busy && !run.parentRunId && !!run.prompt;
  return { can, latest: can && chat?.lastRunId === run.id };
}

/** One run as it appears in the thread: steps blocks, request card, streamed text, sources, and Retry / Continue when it ended. */
export function RunBody({ run, c, compact }: { run: Run; c: Controller; compact?: boolean }) {
  const stepById = new Map(run.steps.map((s) => [s.id, s]));
  const groups: ({ kind: "text"; text: string } | { kind: "thinking"; text: string } | { kind: "steps"; steps: Step[] } | { kind: "note"; note: "steer" | "guard" | "info"; text: string })[] = [];
  for (const seg of run.segments) {
    if (seg.type === "steer") {
      groups.push({ kind: "note", note: "steer", text: seg.text });
    } else if (seg.type === "notice") {
      groups.push({ kind: "note", note: seg.kind, text: seg.text });
    } else if (seg.type === "text") {
      if (!seg.text.trim()) continue;
      groups.push({ kind: "text", text: seg.text.trim() });
    } else if (seg.type === "thinking") {
      if (!seg.text.trim()) continue;
      groups.push({ kind: "thinking", text: seg.text.trim() });
    } else {
      const st = stepById.get(seg.stepId);
      if (!st) continue;
      const last = groups[groups.length - 1];
      if (last && last.kind === "steps") last.steps.push(st);
      else groups.push({ kind: "steps", steps: [st] });
    }
  }
  const live = run.status === "running" || run.status === "waiting";
  const lastIsText = groups.length > 0 && groups[groups.length - 1].kind === "text";
  const waiting = run.steps.find((s) => s.status === "waiting");
  const reply = live ? "" : replyText(run);
  const acts = live ? { can: false, latest: false } : runActions(run, c);
  const retry = () => void c.retryRun(run.id);
  const maxSteps = run.reason === "max_steps";
  return (
    <>
      {groups.map((g, i) =>
        g.kind === "note" ? (
          <ThreadNote key={i} kind={g.note} text={g.text} />
        ) : g.kind === "thinking" ? (
          <Reasoning key={i} text={g.text} live={live && run.status === "running" && i === groups.length - 1} />
        ) : g.kind === "text" ? (
          <div class="msg-agent" key={i}><Markdown text={g.text} caret={live && run.status === "running" && i === groups.length - 1} /></div>
        ) : (
          <>
            <StepsBlock key={i} steps={g.steps} run={run} c={c} compact={compact} />
            {waiting && g.steps.includes(waiting) && (waiting.virtual === "ask" ? <AskCard key={waiting.id} step={waiting} c={c} /> : <RequestCard key={waiting.id} step={waiting} c={c} />)}
          </>
        ),
      )}
      {run.status === "running" && !lastIsText && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--muted)", fontSize: 13 }}><Spinner /> {groups.length ? "Working…" : "Thinking…"}</div>
      )}
      {maxSteps && !live && (
        <div class="run-limit" role="status">
          <Icon name="clock" size={13} />
          <span>Reached the step limit ({run.maxSteps} steps).</span>
          <span style={{ flex: 1 }} />
          {acts.latest && <Button size="sm" kind="primary" icon="play" onClick={() => void c.continueAfterMaxSteps(run.id)}>Continue</Button>}
        </div>
      )}
      {run.status === "error" && (
        <div class="run-failed">
          <ErrorNote error={`The run failed: ${run.error ?? "unknown error"}`} />
          {acts.can && <Button size="sm" icon="refresh" onClick={retry}>Retry</Button>}
        </div>
      )}
      {run.status === "stopped" && !maxSteps && run.reason !== "budget" && (
        <div class="run-stopped"><span class="muted">Stopped.</span>{acts.can && <Button size="sm" kind="ghost" icon="refresh" onClick={retry}>Retry</Button>}</div>
      )}
      {run.status === "stopped" && run.reason === "budget" && (
        <div class="run-stopped"><span class="muted">Stopped at the token budget.</span>{acts.can && <Button size="sm" kind="ghost" icon="refresh" onClick={retry}>Retry</Button>}</div>
      )}
      {(reply || (acts.latest && run.status === "done")) && (
        <div class="msg-actions">
          {reply && <IconSwapButton icon="copy" activeIcon="check" label="Copy reply" activeLabel="Copied" size={14} onClick={() => copyText(reply)} />}
          {acts.latest && run.status === "done" && <IconButton icon="refresh" size={14} label="Retry: send this message again" onClick={retry} />}
        </div>
      )}
      {!compact && <Sources sources={run.sources} />}
    </>
  );
}

export function NoModels({ c }: { c: Controller }) {
  return (
    <Empty
      icon="cpu"
      title="Choose a model to start"
      sub="The agent talks to a model you set up in Settings › Models. Keys stay in Mini's vault and never reach the agent."
      action={<Button kind="primary" icon="gear" onClick={() => openModelSettings(c)}>Open Settings › Models</Button>}
    />
  );
}
