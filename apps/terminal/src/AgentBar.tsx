// The agent bar (agentBar.ts): shown under the terminal while a coding agent runs in the focused pane.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { statusText } from "./agents";
import { barActions, barPlaceholder, barStatus, canMessage, type BarAction } from "./agentBar";

export function AgentBar(props: {
  agent: AgentInfo;
  /** Bumped to put the keyboard in the message field (the shortcut). */
  focusTick: number;
  /** The shortcut that focuses the field, for its tooltip. */
  shortcut: string;
  /** Types the message and presses Enter; false when the session could not take it. */
  onSend: (text: string) => boolean;
  onAction: (action: BarAction) => void;
  /** Esc in the field: the keyboard goes back to the terminal. */
  onLeave: () => void;
  /** The chat view (agentChat.ts) is showing instead of the terminal. */
  chat: boolean;
  onToggleChat: () => void;
}) {
  const a = props.agent;
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const open = canMessage(a);
  const actions = barActions(a);
  useEffect(() => { if (props.focusTick > 0) field.current?.focus(); }, [props.focusTick]);

  const send = () => {
    const value = field.current?.value ?? text;
    if (composing.current || !open || !value.trim()) return;
    if (props.onSend(value)) setText("");
  };

  return (
    <form class={`agentbar ${a.status}`} data-agent={a.id} aria-label={`${a.label} in this terminal`}
      data-mini-region="agent-bar" data-mini-region-label="Agent bar"
      onSubmit={(e) => { e.preventDefault(); send(); }}>
      <span class="abmark" role="img" aria-label={a.label} title={a.label}>{a.mark}</span>
      <span class={`abstat ${a.status}`} role="status" title={statusText(a)}><span class="abdot" aria-hidden="true" />{barStatus(a)}</span>
      <input ref={field} class="inp abinp" type="text" spellcheck={false} autocomplete="off" value={text} disabled={!open}
        aria-label={`Message ${a.label}`} placeholder={barPlaceholder(a)} title={props.shortcut ? `Message ${a.label} (${props.shortcut})` : undefined}
        onInput={(e) => setText(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); props.onLeave(); }
        }} />
      {actions.map((act) => (
        <Button key={act.id} size="sm" kind={act.primary ? "primary" : ""} title={act.hint} onClick={() => props.onAction(act)}>{act.label}</Button>
      ))}
      {open && <Button size="sm" type="submit" kind={actions.some((x) => x.primary) ? "" : "primary"} disabled={!text.trim()} title="Types your message into the terminal and presses Enter">Send</Button>}
      <Button size="sm" kind="ghost" icon={props.chat ? "term" : "agent"} pressed={props.chat} onClick={props.onToggleChat}
        title={props.chat ? "Go back to the terminal. Nothing in the session changes." : `Read ${a.label} as a conversation. The session keeps running in the terminal.`}>{props.chat ? "Terminal" : "Chat"}</Button>
    </form>
  );
}
