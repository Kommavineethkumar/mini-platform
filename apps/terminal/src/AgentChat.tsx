// The chat view (agentChat.ts): a coding agent's session read as a conversation, laid over its terminal pane.
import { useEffect, useRef } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { stepText, turnNote, type ChatLog } from "./agentChat";

export function AgentChat(props: {
  agent: AgentInfo;
  log: ChatLog;
  /** Where the pane is, as CSS (the same box as its terminal). */
  style: Record<string, string>;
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
        <span class="abmark" role="img" aria-label={a.label}>{a.mark}</span>
        <b>{a.label}</b>
        <span class="muted">Chat view. The session keeps running in the terminal.</span>
        <span style={{ flex: 1 }} />
        {props.onHandoff && turns.length > 0 && <LinkButton onClick={props.onHandoff}>Continue in Mini's Agent</LinkButton>}
      </header>
      <div class="aclog" role="log" aria-label="Conversation">
        {turns.length === 0 && (
          <p class="acempty">
            Nothing to show yet. This view fills in from your next message: type it below and it goes to {a.label}.
            Everything from before is in the terminal. <LinkButton onClick={props.onTerminal}>Show the terminal</LinkButton>
          </p>
        )}
        {turns.map((t) => {
          const note = turnNote(t, a.label);
          return (
            <article key={t.key} class={`acturn ${t.state}`}>
              <div class="acyou"><span class="acwho">You</span><p>{t.you ?? "Typed in the terminal"}</p></div>
              <div class="acthem">
                <span class="acwho">{a.label}</span>
                {t.steps.length > 0 && <ul class="acsteps">{t.steps.map((s, i) => <li key={i} class={s.kind}>{stepText(s)}</li>)}</ul>}
                {t.reply && <pre class="acreply">{t.reply}</pre>}
                {note && <p class={`acnote ${t.state}`} role={t.state === "working" || t.state === "waiting" ? "status" : undefined}>{note}</p>}
              </div>
            </article>
          );
        })}
        <div ref={end} />
      </div>
    </section>
  );
}
