// The chat view (agentChat.ts): a coding agent's session read as a conversation, laid over its terminal pane.
// Claude Code's follows the design language of Claude's own app (styles.css); the others share one plain look.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, LinkButton } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { TOOLS_SHOWN, agoText, inline, isEdit, paragraphs, replyBlocks, stepText, toolDelta, toolsHeading, toolsTotal, turnNote, workingWord, type ChatLog, type ChatStep, type ChatTurn, type ReplyBlock, type ToolBlock } from "./agentChat";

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

/** What the chat can ask of the app: open a link the agent printed, copy a message, send it again, or put it back in the message box. */
interface ChatActions {
  onLink: (url: string) => void;
  onCopy: (text: string) => void;
  /** Sends the same message again; absent while the agent cannot take one. */
  onRetry?: (text: string) => void;
  onEdit: (text: string) => void;
  onTerminal: () => void;
}

/** The small line icons of the row under a message, drawn here so they match each other's weight. */
const GLYPH = {
  retry: "M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3 2.6v2.6h2.6",
  edit: "M10.9 2.6 13.4 5.1 5.6 12.9 2.7 13.3 3.1 10.4zM9.4 4.1l2.5 2.5",
  copy: "M5.6 5.6V3.4a.9.9 0 0 1 .9-.9h6.1a.9.9 0 0 1 .9.9v6.1a.9.9 0 0 1-.9.9h-2.2M3.4 5.6h6.1a.9.9 0 0 1 .9.9v6.1a.9.9 0 0 1-.9.9H3.4a.9.9 0 0 1-.9-.9V6.5a.9.9 0 0 1 .9-.9z",
  file: "M5.8 4.6 2.6 8l3.2 3.4M10.2 4.6 13.4 8l-3.2 3.4",
};
function Glyph({ name, size = 14 }: { name: keyof typeof GLYPH; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={GLYPH[name]} /></svg>;
}

function Inline({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  return <>{inline(text).map((part, i) => (
    part.kind === "code" ? <code key={i}>{part.text}</code>
    : part.kind === "bold" ? <strong key={i}>{part.text}</strong>
    : part.kind === "link" ? <a key={i} href={part.text} onClick={(e) => { e.preventDefault(); onLink(part.text); }}>{part.text}</a>
    : part.text))}</>;
}

/** Lines added and removed, the way a diff is summed up: green plus, red minus. */
function Delta({ d }: { d: { added: number; removed: number } }) {
  return <span class="acdelta"><span class="plus">+{d.added}</span>{d.removed > 0 && <> <span class="minus">−{d.removed}</span></>}</span>;
}

const TOOL_ICON: Record<string, string> = { Bash: "term", Read: "doc", Grep: "search", Glob: "search", WebFetch: "globe", WebSearch: "globe", Task: "agent" };
const baseName = (path: string) => path.trim().replace(/\/+$/, "").split("/").pop() || path.trim();

/**
 * The tools of one stretch of work, as one card: a heading that sums them up, a row each (a file by its name with the
 * lines it gained and lost, anything else with what it was given and the first line of what came back), the rest
 * behind "Show N more", and the total of the edits underneath.
 */
function Tools({ tools, onTerminal }: { tools: ToolBlock[]; onTerminal: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all || tools.length <= TOOLS_SHOWN + 1 ? tools : tools.slice(0, TOOLS_SHOWN);
  const total = toolsTotal(tools);
  return (
    <div class="actools">
      <div class="acthead">{toolsHeading(tools)}</div>
      {shown.map((t, i) => {
        const d = toolDelta(t);
        const edit = isEdit(t);
        return (
          <div key={i} class="actrow" title={[edit ? t.args : "", t.result].filter(Boolean).join("\n") || undefined}>
            <span class="acticon">{edit ? <Glyph name="file" size={13} /> : <Icon name={TOOL_ICON[t.name] ?? "zap"} size={13} />}</span>
            {edit ? <span class="actfile">{baseName(t.args)}</span> : <><b class="actool">{t.name}</b><code class="actargs">{t.args}</code></>}
            <span class="actgrow" />
            {d ? <Delta d={d} /> : t.result && <span class="actres">{t.result.split("\n")[0]}</span>}
          </div>
        );
      })}
      {shown.length < tools.length && <button type="button" class="actmore" onClick={() => setAll(true)}>Show {tools.length - shown.length} more</button>}
      {total && tools.length > 1 && (
        <button type="button" class="actfoot" title="Shows the terminal, where the changes are printed" onClick={onTerminal}><span>View changes</span><Delta d={total} /></button>
      )}
    </div>
  );
}

/** What the agent printed, read as prose and tool cards (agentChat.ts `replyBlocks`). */
function Reply({ text, onLink, onTerminal }: { text: string; onLink: (url: string) => void; onTerminal: () => void }) {
  const groups: (ToolBlock[] | Extract<ReplyBlock, { kind: "text" }>)[] = [];
  for (const b of replyBlocks(text)) {
    const last = groups.at(-1);
    if (b.kind === "tool") { if (Array.isArray(last)) last.push(b); else groups.push([b]); }
    else groups.push(b);
  }
  return (
    <div class="acprose">
      {groups.map((g, i) => (Array.isArray(g)
        ? <Tools key={i} tools={g} onTerminal={onTerminal} />
        : paragraphs(g.text).map((para, k) => (para.kind === "list"
            ? <ul key={`${i}-${k}`}>{para.items.map((item, n) => <li key={n}><Inline text={item} onLink={onLink} /></li>)}</ul>
            : para.kind === "pre" ? <pre key={`${i}-${k}`}>{para.text}</pre>
            : <p key={`${i}-${k}`}><Inline text={para.text} onLink={onLink} /></p>))))}
    </div>
  );
}

/** Under the person's message: how long ago it was sent, then send it again, edit it, copy it. */
function Meta({ turn, acts }: { turn: ChatTurn; acts: ChatActions }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const ago = agoText(turn.key, now);
  const you = turn.you;
  const retry = acts.onRetry;
  if (!ago && !you) return null;
  return (
    <div class="acmeta">
      {ago && <span>{ago}</span>}
      {you && retry && turn.state !== "working" && <button type="button" aria-label="Send this message again" title="Send this message again" onClick={() => retry(you)}><Glyph name="retry" /></button>}
      {you && <button type="button" aria-label="Edit and send as a new message" title="Edit and send as a new message" onClick={() => acts.onEdit(you)}><Glyph name="edit" /></button>}
      {you && <button type="button" aria-label="Copy your message" title="Copy your message" onClick={() => acts.onCopy(you)}><Glyph name="copy" /></button>}
    </div>
  );
}

function Turn({ turn, agent, canStop, acts }: { turn: ChatTurn; agent: AgentInfo; canStop: boolean; acts: ChatActions }) {
  const note = turnNote(turn, agent.label);
  // Claude Code prints its tools and words in a form that can be read back; any other agent's text is shown as printed.
  const rich = agent.id === "claude";
  return (
    <article class={`acturn ${turn.state}`}>
      <div class="acyou"><span class="acwho">You</span><p>{turn.you ?? "Typed in the terminal"}</p></div>
      <Meta turn={turn} acts={acts} />
      <div class="acthem">
        <span class="acwho">{agent.label}</span>
        {turn.steps.length > 0 && !(rich && turn.reply) && <ul class="acsteps">{turn.steps.map((s, i) => <Step key={i} step={s} />)}</ul>}
        {turn.reply && (rich ? <Reply text={turn.reply} onLink={acts.onLink} onTerminal={acts.onTerminal} /> : <pre class="acreply">{turn.reply}</pre>)}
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
} & ChatActions) {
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
        {turns.map((t) => <Turn key={t.key} turn={t} agent={a} canStop={props.canStop} acts={props} />)}
        <div ref={end} />
      </div>
    </section>
  );
}
