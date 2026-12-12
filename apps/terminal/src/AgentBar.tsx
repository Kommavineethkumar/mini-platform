// The agent bar (agentBar.ts): a slim row under the terminal while a coding agent runs in the focused pane, and a
// composer that opens above it on demand. The terminal keeps the keyboard until the person asks for the composer.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { statusText } from "./agents";
import { barActions, barPlaceholder, barStatus, canMessage, type BarAction } from "./agentBar";

/** The composer grows with its text up to this height, then scrolls. */
const COMPOSER_MAX_PX = 168;

export function AgentBar(props: {
  agent: AgentInfo;
  /** Bumped to open the composer and put the keyboard in it (the shortcut, or switching to the chat view). */
  focusTick: number;
  /** The shortcut that opens the composer, shown on its button. */
  shortcut: string;
  /** Types the message and presses Enter; false when the session could not take it. */
  onSend: (text: string) => boolean;
  onAction: (action: BarAction) => void;
  /** The composer closed: the keyboard goes back to the terminal. */
  onLeave: () => void;
  /** The chat view (agentChat.ts) is showing instead of the terminal: the composer stays open. */
  chat: boolean;
  /** A message to put in the composer for editing (the chat view's edit button); `tick` changes with each request. */
  draft?: { text: string; tick: number };
  onView: (chat: boolean) => void;
}) {
  const a = props.agent;
  const [text, setText] = useState("");
  const [asked, setAsked] = useState(false);
  const open = props.chat || asked;
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const wantFocus = useRef(false);
  const can = canMessage(a);
  const actions = barActions(a);
  const stop = actions.find((x) => x.id === "stop");

  useEffect(() => { if (props.focusTick > 0) { wantFocus.current = true; setAsked(true); field.current?.focus(); } }, [props.focusTick]);
  useEffect(() => { if (open && wantFocus.current && field.current) { wantFocus.current = false; field.current.focus(); } }, [open]);
  useEffect(() => { if (props.draft && props.draft.tick > 0) { setText(props.draft.text); setAsked(true); field.current?.focus(); } }, [props.draft?.tick]);
  // The field is as tall as its text: one line when empty, a few lines for a long prompt.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_PX)}px`;
  }, [text, open]);

  const send = () => {
    const value = field.current?.value ?? text;
    if (composing.current || !can || !value.trim()) return;
    if (props.onSend(value)) setText("");
  };
  const close = () => {
    if (!props.chat) setAsked(false);
    props.onLeave();
  };
  const toggle = () => {
    if (asked) { close(); return; }
    wantFocus.current = true;
    setAsked(true);
  };

  return (
    <div class={`agentbar ${a.status}${open ? " open" : ""}${props.chat ? " chat" : ""}`} data-agent={a.id}
      data-mini-region="agent-bar" data-mini-region-label="Agent bar">
      {open && (
        <form class="abcompose" aria-label={`Message ${a.label}`} onSubmit={(e) => { e.preventDefault(); send(); }}>
          <span class="abprompt" aria-hidden="true">&gt;</span>
          <textarea ref={field} class="abinp" rows={1} spellcheck={false} autocomplete="off" value={text} disabled={!can}
            aria-label={`Message ${a.label}`} placeholder={barPlaceholder(a)}
            onInput={(e) => setText(e.currentTarget.value)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.isComposing || composing.current || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); send(); }
              else if (e.key === "Escape") {
                e.preventDefault();
                // In the chat view Esc is the agent's own key: it interrupts the turn, as it would in the terminal.
                if (props.chat && stop && !text) props.onAction(stop); else close();
              }
            }} />
          <button type="submit" class="absend" disabled={!can || !text.trim()} aria-label="Send" title="Types your message into the terminal and presses Enter"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={props.chat && a.id === "claude" ? "M13 3.5v4.2a1.8 1.8 0 0 1-1.8 1.8H3.5M6.4 6.6 3.5 9.5l2.9 2.9" : "M8 13V3.5M3.5 8 8 3.5 12.5 8"} /></svg></button>
        </form>
      )}
      <div class="abrow">
        <span class="abmark" role="img" aria-label={a.label} title={a.label}>{a.mark}</span>
        {props.chat && <span class="abname">{a.label}</span>}
        <span class={`abstat ${a.status}`} role="status" title={statusText(a)}><span class="abdot" aria-hidden="true" />{barStatus(a)}</span>
        {a.title && <span class="abtitle" title={a.title}>{a.title}</span>}
        <span class="abgrow" />
        {open && can && <span class="abhint" aria-hidden="true"><Kbd>Enter</Kbd> send <Kbd>Shift+Enter</Kbd> new line</span>}
        {actions.map((act) => (
          <button key={act.id} type="button" class={`abbtn ${act.id}${act.primary ? " primary" : ""}`} title={act.hint} onClick={() => props.onAction(act)}>
            {act.id === "stop" && <Icon name="stop" size={11} />}{act.label}
          </button>
        ))}
        {!props.chat && (
          <button type="button" class="abbtn" aria-pressed={asked} onClick={toggle}
            title={asked ? "Close the message box. The keyboard goes back to the terminal." : `Write a message to ${a.label}. It is typed into the terminal for you.`}>
            <Icon name="edit" size={12} />Message{props.shortcut && <kbd class="abkey">{props.shortcut}</kbd>}
          </button>
        )}
        <span class="abview">
          <button type="button" aria-pressed={!props.chat} onClick={() => props.onView(false)} title="The terminal, as the agent draws it">Terminal</button>
          <button type="button" aria-pressed={props.chat} onClick={() => props.onView(true)} title={`${a.label} as a conversation. The session keeps running in the terminal.`}>Chat</button>
        </span>
      </div>
    </div>
  );
}
