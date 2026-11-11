// Shared pieces of the Agent UI: run bodies (steps, requests, streaming text, sources) and the composer.
import { Button, Empty, ErrorNote, Icon, IconButton, IconSwapButton, ModelEffortSelector, Pill, Spinner, type EffortLevel, type ModelOption } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { slashMatches } from "../core/skills";
import type { Mode, ModelInfo, Run, Source, Step, TodoItem } from "../core/types";
import { modelKey } from "../platform/common";
import type { AttachSource, Controller, UiState } from "./controller";
import { copyText, replyText } from "./copy";
import { EFFORT_INFO, effortFor } from "./effort";
import { Markdown } from "./markdown";

export function useCtl(c: Controller): UiState {
  const [, force] = useState(0);
  useEffect(() => c.subscribe(() => force((x) => x + 1)), [c]);
  return c.state;
}

export function openView(c: Controller, spec: { app?: string; view: string; params?: unknown; slot?: "pane" | "full-page" }) {
  try {
    c.mini.ui.openView(spec as never);
  } catch {
    // outside the shell
  }
}

export const openRun = (c: Controller, runId: string) => openView(c, { view: "run", params: { runId }, slot: "pane" });
export const openRequests = (c: Controller, id?: string) => openView(c, { app: "core", view: "requests", params: id ? { id } : undefined });
export const openModelSettings = (c: Controller) => openView(c, { app: "core", view: "settings", params: { section: "models" } });

// ---------------------------------------------------------------- formatting

export function dur(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function kTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n);
}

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
  if (typeof v === "string" && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(v)) return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["screenshot", "image", "dataUrl"]) if (typeof o[k] === "string" && /^data:image\//.test(o[k] as string)) return o[k] as string;
  }
  return undefined;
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

function expiresIn(at?: number): string {
  if (!at) return "";
  const m = Math.round((at - Date.now()) / 60_000);
  return m <= 0 ? "Expires soon." : `Expires in ${m} min.`;
}

function inputHint(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = o.text ?? o.url ?? o.path ?? o.title ?? o.query ?? o.id;
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > 90 ? `“${t.slice(0, 89)}…”` : `“${t}”`;
}

export function RequestCard({ step, c }: { step: Step; c: Controller }) {
  return (
    <div class="req" role="alert">
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--agent)", marginTop: 6, flex: "none" }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">Allow {step.title.split(" · ")[0].replace(/^./, (x) => x.toLowerCase())}?</div>
        <div class="sub">{[inputHint(step.input), `Mini asked you in Requests and the island. ${expiresIn(step.requestExpiresAt)}`].filter(Boolean).join(" ")}</div>
      </div>
      <Button kind="primary" size="sm" onClick={() => openRequests(c, step.request)}>Review</Button>
    </div>
  );
}

const WAIT_LABEL: Record<string, string> = { "sign-in": "Sign in", mfa: "Finish the second factor", captcha: "Solve the captcha", other: "Do what it asks" };

/** The model asked you something (ask_user): the question, what it waits for, and a way to answer in Requests. */
export function AskCard({ step, c }: { step: Step; c: Controller }) {
  const kind = step.ask?.waitFor?.kind;
  return (
    <div class="req" role="alert">
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--agent)", marginTop: 6, flex: "none" }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">{step.ask?.prompt ?? "The agent has a question"}</div>
        <div class="sub">{[kind ? `${WAIT_LABEL[kind] ?? "Needs you"}, then answer to let it carry on.` : "", `Answer in Requests. ${expiresIn(step.requestExpiresAt)}`].filter(Boolean).join(" ")}</div>
      </div>
      <Button kind="primary" size="sm" onClick={() => openRequests(c, step.request)}>Answer</Button>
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

/** The checklist the model keeps for the task. Shown above the composer. */
export function TodoList({ items }: { items: TodoItem[] }) {
  const [open, setOpen] = useState(true);
  if (!items.length) return null;
  const done = items.filter((i) => i.status === "done").length;
  return (
    <section class="todo" aria-label="Task checklist">
      <button type="button" class="todo-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="check" size={12} />
        <b>Checklist</b>
        <span class="muted">{done} of {items.length} done</span>
        <span style={{ flex: 1 }} />
        <Icon name={open ? "down" : "up"} size={11} />
      </button>
      {open && (
        <ul>
          {items.map((i, n) => (
            <li key={n} class={i.status}>
              <span class="box" aria-hidden="true">{i.status === "done" ? <Icon name="check" size={10} /> : i.status === "in_progress" ? <span class="dot" /> : null}</span>
              <span class="t">{i.text}</span>
              <span class="visually-hidden">{i.status === "done" ? "done" : i.status === "in_progress" ? "in progress" : "to do"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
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

/** One run as it appears in the thread: steps blocks, request card, streamed text, sources. */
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
            {waiting && g.steps.includes(waiting) && (waiting.virtual === "ask" ? <AskCard step={waiting} c={c} /> : <RequestCard step={waiting} c={c} />)}
          </>
        ),
      )}
      {run.status === "running" && !lastIsText && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--muted)", fontSize: 13 }}><Spinner /> {groups.length ? "Working…" : "Thinking…"}</div>
      )}
      {run.status === "error" && <ErrorNote error={`The run failed: ${run.error ?? "unknown error"}`} />}
      {run.status === "stopped" && run.reason !== "max_steps" && run.reason !== "budget" && <div class="muted" style={{ fontSize: 12.5 }}>Stopped.</div>}
      {reply && (
        <div class="msg-actions">
          <IconSwapButton icon="copy" activeIcon="check" label="Copy reply" activeLabel="Copied" size={14} onClick={() => copyText(reply)} />
        </div>
      )}
      {!compact && <Sources sources={run.sources} />}
    </>
  );
}

// ---------------------------------------------------------------- menus

function Menu({ children, onClose, label, align = "left", width = 280 }: { children: ComponentChildren; onClose: () => void; label: string; align?: "left" | "right"; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    (el?.querySelector("button") as HTMLButtonElement | null)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} />
      <div ref={ref} role="menu" aria-label={label} style={{ position: "absolute", bottom: "calc(100% + 6px)", [align]: 0, width, maxHeight: 360, overflow: "auto", borderRadius: 12, background: "var(--pop)", boxShadow: "var(--pop-shadow)", padding: 6, zIndex: 35, display: "flex", flexDirection: "column", gap: 2 }}>
        {children}
      </div>
    </>
  );
}

const MODE_INFO: Record<Mode, { label: string; sub: string; icon: string }> = {
  ask: { label: "Ask", sub: "Asks before changing anything", icon: "hand" },
  full: { label: "Full", sub: "Changes Mini data; asks for external and destructive", icon: "shield" },
  read: { label: "Read", sub: "Only reads; never changes anything", icon: "eye" },
};

function ModePicker({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${MODE_INFO[s.mode].label}`} onClick={() => setOpen(!open)}>
        <Icon name={MODE_INFO[s.mode].icon} size={12} />{MODE_INFO[s.mode].label}<Icon name="down" size={11} />
      </button>
      {open && (
        <Menu label="Mode" onClose={() => setOpen(false)}>
          <div class="menu-head">Mode</div>
          {(["ask", "full", "read"] as Mode[]).map((m) => (
            <button type="button" role="menuitemradio" aria-checked={s.mode === m} class="mrow" onClick={() => { c.setMode(m); setOpen(false); }}>
              <span class="l">{MODE_INFO[m].label}<span style={{ flex: 1 }} />{s.mode === m && <Icon name="check" size={13} />}</span>
              <span class="s">{MODE_INFO[m].sub}</span>
            </button>
          ))}
          <div class="s muted" style={{ fontSize: 11.5, padding: "6px 8px" }}>Mini's agent mode setting and your rules decide what is enforced.</div>
        </Menu>
      )}
    </span>
  );
}

function modelLabel(m: ModelInfo): string {
  return m.name ?? m.id;
}

/** A popover that is not a menu (it holds a radio group and a slider): Escape or a click outside closes it and focus goes back. */
function Pop({ children, onClose, label, width = 300 }: { children: ComponentChildren; onClose: () => void; label: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const back = document.activeElement as HTMLElement | null;
    (el?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="slider"], button') ?? el)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      back?.focus?.();
    };
    // Outside the popover and its trigger (the wrapping element): the trigger toggles on its own.
    const away = (e: Event) => { if (!el?.parentElement?.contains(e.target as Node)) onClose(); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away, true); };
  }, []);
  return (
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} class="effort-pop" style={{ width }}>
      {children}
    </div>
  );
}

const modelSub = (m: ModelInfo) =>
  [m.provider, m.providerKind && m.providerKind !== m.provider ? m.providerKind : "", m.contextWindow ? `${kTokens(m.contextWindow)} context` : "", m.default ? "default" : ""].filter(Boolean).join(" · ");

/** Model and reasoning effort in one place: the kit's selector (model chips, effort detents) plus a way to Settings › Models. */
function ModelPicker({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  const cur = s.models.find((m) => modelKey(m) === s.model);
  // Older states (and tests) may carry only `thinking`; the effort shown follows it.
  const effort: EffortLevel = s.effort ?? effortFor(s.thinking);
  const info = EFFORT_INFO[effort];
  const options: ModelOption[] = s.models.map((m) => ({ id: modelKey(m), label: modelLabel(m), sub: modelSub(m) || undefined }));
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="dialog" aria-expanded={open} aria-label={`Model: ${cur ? modelLabel(cur) : "none"}, effort ${info.label}`} onClick={() => setOpen(!open)}>
        {cur ? modelLabel(cur) : s.models.length ? "Model" : "No model"}
        <span class="pick-sep" aria-hidden="true" />
        <Icon name="zap" size={12} />{info.label}<Icon name="down" size={11} />
      </button>
      {open && (
        <Pop label="Model and effort" onClose={() => setOpen(false)} width={300}>
          <ModelEffortSelector models={options} model={s.model} onModelChange={(id) => c.setModel(id)} effort={effort} onEffortChange={(e) => c.setEffort(e)} label="Model and effort" />
          {!s.models.length && <div class="muted" style={{ fontSize: 12.5, padding: "2px 4px" }}>No models yet. Effort applies once you add one.</div>}
          <div class="s muted" style={{ fontSize: 11.5, padding: "2px 4px", lineHeight: 1.45 }}>{info.sub} Models without reasoning ignore effort; reasoning shows collapsed in the thread.</div>
          <div style={{ height: 1, background: "var(--hair)", margin: "2px 0" }} />
          <button type="button" class="mrow" onClick={() => { setOpen(false); openModelSettings(c); }}>
            <span class="l"><Icon name="gear" size={13} />Model settings…</span>
          </button>
        </Pop>
      )}
    </span>
  );
}

/** How full the model's context is. Click to summarize older messages now. */
export function ContextMeter({ c, s }: { c: Controller; s: UiState }) {
  const m = c.contextMeter();
  if (!m) return null;
  const pct = Math.min(100, Math.round(m.ratio * 100));
  const label = `Context ${m.estimated ? "about " : ""}${pct}% full (${kTokens(m.used)} of ${kTokens(m.window)} tokens)`;
  return (
    <button type="button" class={`meter${m.near ? " near" : ""}`} title={`${label}. ${m.near ? "Older messages are summarized automatically when you send." : "Click to summarize older messages now."}`} aria-label={`${label}. Summarize older messages`} disabled={s.session.running || s.compacting} onClick={() => void c.compact()}>
      {s.compacting ? <Spinner size={10} /> : <span class="meter-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>}
      <span>{pct}%</span>
    </button>
  );
}

/** A run reached its token budget: continue for another budget's worth, or stop. */
export function BudgetCard({ c, s }: { c: Controller; s: UiState }) {
  const q = s.budgetAsk;
  if (!q) return null;
  return (
    <div class="req" role="alertdialog" aria-label="Token budget reached">
      <Icon name="warn" size={16} color="var(--agent-ink)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">This run has used {kTokens(q.used)} tokens</div>
        <div class="sub">Its budget is {kTokens(q.limit)}. Continue for another {kTokens(Math.max(1, c.budgetStep()))}, or stop here and keep what it found.</div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <Button size="sm" kind="primary" onClick={() => c.answerBudget("continue")}>Continue</Button>
          <Button size="sm" onClick={() => c.answerBudget("stop")}>Stop</Button>
        </div>
      </div>
    </div>
  );
}

function SlashMenu({ items, onPick }: { items: ReturnType<typeof slashMatches>; onPick: (name: string) => void }) {
  return (
    <div class="slash" role="listbox" aria-label="Skills and commands">
      {items.map((it, i) => (
        <button type="button" role="option" aria-selected={i === 0} class="mrow" onMouseDown={(e) => { e.preventDefault(); onPick(it.name); }}>
          <span class="l"><Icon name={it.kind === "command" ? "layers" : "wand"} size={12} />/{it.name}</span>
          {it.description && <span class="s">{it.description}</span>}
        </button>
      ))}
    </div>
  );
}

function AttachPicker({ c, s, sources }: { c: Controller; s: UiState; sources: AttachSource[] }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [askPath, setAskPath] = useState<AttachSource | null>(null);
  if (!sources.length) return null;
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!!s.attaching}>
        {s.attaching ? <Spinner size={10} /> : <Icon name="plus" size={12} />}Add
      </button>
      {open && (
        <Menu label="Add context" onClose={() => { setOpen(false); setAskPath(null); }} width={260}>
          <div class="menu-head">Add context</div>
          {askPath ? (
            <form style={{ display: "flex", gap: 6, padding: 6 }} onSubmit={(e) => { e.preventDefault(); if (path.trim()) { void c.attach(askPath, path.trim()); setOpen(false); setAskPath(null); setPath(""); } }}>
              <input class="inp" aria-label="File path" placeholder="~/project/README.md" value={path} onInput={(e) => setPath((e.target as HTMLInputElement).value)} autoFocus />
              <Button type="submit" size="sm" kind="primary">Add</Button>
            </form>
          ) : (
            sources.map((src) => (
              <button type="button" role="menuitem" class="mrow" onClick={() => { if (src.needsPath) setAskPath(src); else { void c.attach(src); setOpen(false); } }}>
                <span class="l"><Icon name={src.icon} size={13} />{src.label}</span>
                <span class="s">{src.action}</span>
              </button>
            ))
          )}
        </Menu>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- composer

/** Ensemble (2×2 verify): what the chip says, and the `team:` prefix the core understands. */
export const ENSEMBLE_INFO = "Two teams of two answer independently, then the answers are compared. No host tools; up to 12 model calls; answers are unverified.";
/** The text to send with Ensemble on: `team:` once, never twice, and never in front of a command or skill. */
export function ensembleText(text: string, on: boolean): string {
  const t = text.trim();
  if (!on || !t || t.startsWith("/") || /^team(-verify)?:/i.test(t)) return text;
  return `team: ${t}`;
}

/** The composer's Ensemble chip: one click turns the next message into a 2×2 verify, with the badge saying so. */
function EnsembleChip({ c, s, compact }: { c: Controller; s: UiState; compact?: boolean }) {
  const on = !!s.ensemble;
  return (
    <button type="button" class={`pick ensemble${on ? " on" : ""}`} aria-pressed={on} aria-label={compact ? "Ensemble (2×2 verify)" : undefined}
      title={`Ensemble (2×2 verify): ${ENSEMBLE_INFO}${s.session.running ? " Applies to a message that starts a new turn, not to steering this one." : ""}`}
      onClick={() => c.setEnsemble?.(!on)}>
      <Icon name="users" size={12} />{compact ? "2×2" : "Ensemble"}
    </button>
  );
}

export const attIcon = (kind: string) => (kind === "page" ? "doc" : kind === "terminal" ? "term" : kind === "skill" ? "wand" : "file");

export function Queue({ c, s }: { c: Controller; s: UiState }) {
  const st = s.session;
  const note = st.waiting ? (
    <div class="queue" role="status">
      <Spinner size={11} />
      <span class="muted">Waiting for a free slot: {s.slots.running} of {s.slots.limit} runs are going.</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => c.stop()}>Cancel</Button>
    </div>
  ) : st.pauseRequested && st.running ? (
    <div class="queue" role="status">
      <Icon name="clock" size={13} color="var(--muted)" />
      <span class="muted">{st.runId && s.runs[st.runId]?.takenOver ? "You took this run over. It holds until you hand it back." : st.runId && s.runs[st.runId]?.paused ? "Paused. The run holds at its next step." : "Pausing… the run holds at its next step."}</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => st.runId && void (s.runs[st.runId]?.takenOver ? c.handBack(st.runId) : c.requestResume(st.runId))}>{st.runId && s.runs[st.runId]?.takenOver ? "Hand back" : "Resume"}</Button>
    </div>
  ) : null;
  if (!st.queue.length && !note) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {note}
      {s.session.queue.map((q) => (
        <div class="queue">
          <Icon name="clock" size={13} color="var(--muted)" />
          <span class="muted">Queued:</span>
          <span class="t">{q.text}</span>
          {!s.session.running && <Button size="sm" kind="ghost" onClick={() => c.session.resume()}>Send now</Button>}
          {!s.conv?.bot && <IconButton icon="x" label={`Remove queued message: ${q.text}`} size={13} onClick={() => c.removeQueued(q.id)} />}
        </div>
      ))}
    </div>
  );
}

export function Composer({ c, s, compact, placeholder }: { c: Controller; s: UiState; compact?: boolean; placeholder?: string }) {
  const [text, setText] = useState("");
  const ta = useRef<HTMLTextAreaElement>(null);
  const running = s.session.running;
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [text]);
  const pre = s.prefill;
  useEffect(() => {
    // Another view (Browser, Terminal, the palette) handed us a prompt: put it in the composer for the person to read and send.
    if (!pre) return;
    setText(pre.text);
    c.saveDraft(s.conv?.id, pre.text);
    const el = ta.current;
    if (el) {
      el.focus();
      el.setSelectionRange(pre.text.length, pre.text.length);
    }
    c.consumePrefill(pre.n);
  }, [pre?.n]);
  const convId = s.conv?.id;
  const followUp = c.followUpDefault();
  // What Enter does while a run is going, and what Alt+Enter does instead.
  const submit = (flip = false) => {
    if (!text.trim() || s.failedSend) return;
    const how = running ? (flip ? (followUp === "steer" ? "queue" : "steer") : followUp) : undefined;
    const submitted = text;
    // A queued follow-up starts its own turn, so Ensemble applies; a message that steers the running turn stays plain.
    const ensemble = !!s.ensemble && how !== "steer";
    void c.send(ensembleText(submitted, ensemble), how ? { how } : {}).then((sent) => {
      if (!sent || ta.current?.value !== submitted) return;
      setText("");
      c.saveDraft(convId, "");
      // Ensemble is for one message: the next one is an ordinary turn again unless the chip is pressed again.
      if (ensemble) c.setEnsemble?.(false);
    });
  };
  // The unsent text of a chat is kept (and thrown away with the chat).
  useEffect(() => {
    let live = true;
    void c.draftOf(convId).then((d) => {
      if (live && d && !ta.current?.value) setText(d);
    });
    return () => {
      live = false;
    };
  }, [convId]);
  const slash = slashMatches(text, s.skills);
  const wasSlash = useRef(false);
  useEffect(() => {
    // Typing "/" is the cue to refresh the list (an app may have been installed since the view opened).
    if (text === "/" && !wasSlash.current) void c.loadSkills();
    wasSlash.current = text.startsWith("/");
  }, [text]);
  const pick = (name: string) => {
    const value = `/${name} `;
    setText(value);
    c.saveDraft(convId, value);
    ta.current?.focus();
  };
  const sources = c.attachSources();
  const noModels = s.modelsLoaded && !s.models.length;
  return (
    <div class="composer-wrap">
      <div class="composer-inner">
        <TodoList items={c.todoItems()} />
        {s.ensemble && (
          <div class="ensemble-badge" role="status">
            <Icon name="users" size={12} />
            <span><b>Ensemble on</b> for your next message. {ENSEMBLE_INFO}</span>
            <IconButton icon="x" size={12} label="Turn Ensemble off" onClick={() => c.setEnsemble?.(false)} />
          </div>
        )}
        {s.failedSend && !s.conv?.bot && <div class="queue" role="alert">
          <span>Saved message (not retried; outcome may be unknown): {s.failedSend.text} ({s.failedSend.attachments?.length ?? 0} attachments)</span>
          <Button size="sm" onClick={() => void c.restoreFailedSend(text)}>Restore to composer</Button>
          <Button size="sm" onClick={() => void c.discardFailedSend()}>Clear saved copy</Button>
        </div>}
        <Queue c={c} s={s} />
        <BudgetCard c={c} s={s} />
        {s.error && <ErrorNote error={s.error} />}
        {s.info && <div class="muted" role="status" style={{ fontSize: 12.5 }}>{s.info}</div>}
        <div class="composer">
          {(s.attachments.length > 0 || (compact && sources.length > 0)) && (
            <div class="chips">
              {s.attachments.map((a, i) => (
                <span class="chip" title={`${a.label} · ${a.text.length.toLocaleString()} characters, sent with your next message`}><Icon name={attIcon(a.kind)} size={12} />{a.label}<button type="button" aria-label={`Remove ${a.label}`} onClick={() => c.detach(i)}><Icon name="x" size={11} /></button></span>
              ))}
              {compact && <AttachPicker c={c} s={s} sources={sources} />}
            </div>
          )}
          {slash.length > 0 && <SlashMenu items={slash} onPick={pick} />}
          <label class="visually-hidden" for="ag-input">Message the agent</label>
          <textarea
            id="ag-input"
            ref={ta}
            rows={1}
            value={text}
            disabled={noModels}
            placeholder={noModels ? "Add a model in Settings › Models to start" : placeholder ?? (running ? (followUp === "steer" ? "Steer the run: it stops what it is saying and takes this in (Alt+Enter queues instead)" : "Reply, or ask something else (sent when this run is done; Alt+Enter steers instead)") : "Ask the agent to do something")}
            onInput={(e) => {
              const v = (e.target as HTMLTextAreaElement).value;
              setText(v);
              c.saveDraft(convId, v);
            }}
            onKeyDown={(e) => {
              if (e.key === "Tab" && slash.length && !e.shiftKey) {
                e.preventDefault();
                pick(slash[0].name);
              } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                // "/tri" + Enter completes the name; "/triage" + Enter sends.
                if (slash.length && text.trim() !== `/${slash[0].name}`) pick(slash[0].name);
                else submit(e.altKey);
              }
            }}
          />
          <div class="bar">
            {!compact && <AttachPicker c={c} s={s} sources={sources} />}
            <ModePicker c={c} s={s} />
            <ModelPicker c={c} s={s} />
            <button type="button" class="pick" aria-pressed={s.research} onClick={() => c.setResearch(!s.research)} title="Research: read more sources, cite them, allow more steps">
              <Icon name="book" size={12} />Research
            </button>
            <EnsembleChip c={c} s={s} compact={compact} />
            <span style={{ flex: 1 }} />
            <ContextMeter c={c} s={s} />
            {running && (
              <button type="button" class="send stop" aria-label="Stop" title="Stop" onClick={() => c.stop()}>
                <Icon name="stop" size={13} />
              </button>
            )}
            <button type="button" class="send" aria-label={running ? (followUp === "steer" ? "Steer the run" : "Queue message") : "Send"} title={running ? (followUp === "steer" ? "Steer the run now (Alt+Enter queues)" : "Queue message (Alt+Enter steers)") : "Send"} disabled={!text.trim() || noModels || !!s.failedSend} onClick={() => submit()}>
              <Icon name="up" size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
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
