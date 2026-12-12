// The chat view (agentChat.ts): a coding agent's session read as a conversation, laid over its terminal pane.
// Claude Code's is drawn the way Claude Code draws itself in a terminal (styles.css); the others share one plain look.
import { useEffect, useRef, useState } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { inline, paragraphs, replyBlocks, stepText, turnNote, workingWord, type ChatLog, type ChatStep, type ChatTurn, type ReplyBlock } from "./agentChat";

/** The star that turns while Claude Code works: these frames forward, then back. */
const STAR = ["·", "✢", "✳", "✶", "✻", "✽"];
const STAR_MS = 120;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Star() {
  const [i, setI] = useState(4);
  useEffect(() => {
    if (still()) return;
    const t = setInterval(() => setI((n) => (n + 1) % (STAR.length * 2 - 2)), STAR_MS);
    return () => clearInterval(t);
  }, []);
  return <span class="acstar" aria-hidden="true">{STAR[i < STAR.length ? i : STAR.length * 2 - 2 - i]}</span>;
}

/** Whole seconds since the turn began, when the turn's start is a believable time. */
function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.floor((now - from) / 1000);
  if (!(s >= 0 && s < 86_400)) return null;
  return <>{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`} · </>;
}

function Step({ step }: { step: ChatStep }) {
  if (step.kind === "tool") return <li class="tool"><span class="acverb">Used </span><b class="actool">{step.text}</b></li>;
  return <li class={step.kind}>{stepText(step)}</li>;
}

const Inline = ({ text }: { text: string }) => <>{inline(text).map((part, i) => (part.kind === "code" ? <code key={i}>{part.text}</code> : part.kind === "bold" ? <strong key={i}>{part.text}</strong> : part.text))}</>;

type ToolBlock = Extract<ReplyBlock, { kind: "tool" }>;
/** The tools of one stretch of work, as one card: each with what it was given and the first line of what came back. */
function Tools({ tools }: { tools: ToolBlock[] }) {
  return (
    <div class="actools">
      <div class="acthead">{tools.length === 1 ? "Used 1 tool" : `Used ${tools.length} tools`}</div>
      {tools.map((t, i) => (
        <div key={i} class="actrow" title={t.result || undefined}>
          <b class="actool">{t.name}</b>
          <code class="actargs">{t.args}</code>
          {t.result && <span class="actres">{t.result.split("\n")[0]}</span>}
        </div>
      ))}
    </div>
  );
}

/** What the agent printed, read as prose and tool cards (agentChat.ts `replyBlocks`). */
function Reply({ text }: { text: string }) {
  const groups: (ToolBlock[] | Extract<ReplyBlock, { kind: "text" }>)[] = [];
  for (const b of replyBlocks(text)) {
    const last = groups.at(-1);
    if (b.kind === "tool") { if (Array.isArray(last)) last.push(b); else groups.push([b]); }
    else groups.push(b);
  }
  return (
    <div class="acprose">
      {groups.map((g, i) => (Array.isArray(g)
        ? <Tools key={i} tools={g} />
        : paragraphs(g.text).map((para, k) => (para.kind === "list"
            ? <ul key={`${i}-${k}`}>{para.items.map((item, n) => <li key={n}><Inline text={item} /></li>)}</ul>
            : para.kind === "pre" ? <pre key={`${i}-${k}`}>{para.text}</pre>
            : <p key={`${i}-${k}`}><Inline text={para.text} /></p>))))}
    </div>
  );
}

function Turn({ turn, agent, canStop }: { turn: ChatTurn; agent: AgentInfo; canStop: boolean }) {
  const note = turnNote(turn, agent.label);
  // Claude Code prints its tools and words in a form that can be read back; any other agent's text is shown as printed.
  const rich = agent.id === "claude";
  return (
    <article class={`acturn ${turn.state}`}>
      <div class="acyou"><span class="acwho">You</span><p>{turn.you ?? "Typed in the terminal"}</p></div>
      <div class="acthem">
        <span class="acwho">{agent.label}</span>
        {turn.steps.length > 0 && !(rich && turn.reply) && <ul class="acsteps">{turn.steps.map((s, i) => <Step key={i} step={s} />)}</ul>}
        {turn.reply && (rich ? <Reply text={turn.reply} /> : <pre class="acreply">{turn.reply}</pre>)}
        {turn.state === "working"
          ? <p class="acnote working" role="status" aria-label={note ?? undefined}>
              <Star /><span class="acword">{workingWord(turn)}…</span>
              <span class="acdim"> (<Elapsed from={turn.key} />{canStop ? "esc to interrupt" : "working"})</span>
            </p>
          : note && <p class={`acnote ${turn.state}`} role={turn.state === "waiting" ? "status" : undefined}>{note}</p>}
      </div>
    </article>
  );
}

export function AgentChat(props: {
  agent: AgentInfo;
  log: ChatLog;
  /** Where the pane is, as CSS (the same box as its terminal). */
  style: Record<string, string>;
  /** Esc in the message box interrupts this agent. */
  canStop: boolean;
  /** Hand the conversation to Mini's own Agent; absent when that app is not installed. */
  onHandoff?: () => void;
  onTerminal: () => void;
}) {
  const a = props.agent;
  const turns = props.log.turns;
  const end = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  // Follow the conversation: the newest turn, and its reply when it lands, stay in view.
  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [turns.length, last?.state, last?.reply, last?.steps.length]);

  return (
    <section class="agentchat" data-agent={a.id} aria-label={`${a.label} as a chat`} style={props.style}
      data-mini-region="agent-chat" data-mini-region-label="Agent chat view">
      <header class="achead">
        <span class="acstar" aria-hidden="true">✻</span>
        <b class="actitle">{a.title ?? a.label}</b>
        <span class="acdim">{a.title ? `${a.label} · ` : ""}the session keeps running in the terminal</span>
        <span class="acgrow" />
        {props.onHandoff && turns.length > 0 && <LinkButton onClick={props.onHandoff}>Continue in Mini's Agent</LinkButton>}
      </header>
      <div class="aclog" role="log" aria-label="Conversation">
        {turns.length === 0 && (
          <p class="acempty">
            Nothing to show yet. This view fills in from your next message: type it below and it goes to {a.label}.
            Everything from before is in the terminal. <LinkButton onClick={props.onTerminal}>Show the terminal</LinkButton>
          </p>
        )}
        {turns.map((t) => <Turn key={t.key} turn={t} agent={a} canStop={props.canStop} />)}
        <div ref={end} />
      </div>
    </section>
  );
}
