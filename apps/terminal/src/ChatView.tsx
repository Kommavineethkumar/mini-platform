// Chat view: the same agent session, drawn as a conversation instead of a terminal screen. It reads the pane's own
// scrollback (chatView.ts turns it into messages) and types what the person writes into the same shell, so nothing runs
// that the terminal would not run. Switching back shows the terminal exactly as it is.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { statusText } from "./agents";
import { composeInput, parseTranscript, type ChatItem } from "./chatView";

export interface ChatSource {
  /** The pane's recent scrollback as plain text. */
  read: () => string;
  /** Type into the pane's shell. */
  type: (data: string) => void;
}

const sameItems = (a: ChatItem[], b: ChatItem[]) => a.length === b.length && a.every((x, i) => x.kind === b[i].kind && x.text === b[i].text && x.detail === b[i].detail);

export function ChatView(p: { source: ChatSource; agent: AgentInfo | null; ended: boolean; style: Record<string, string | number>; onTerminal: () => void }) {
  const [items, setItems] = useState<ChatItem[]>(() => parseTranscript(p.source.read()));
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const source = useRef(p.source);
  source.current = p.source;

  useEffect(() => {
    const tick = () => { const next = parseTranscript(source.current.read()); setItems((prev) => (sameItems(prev, next) ? prev : next)); };
    tick();
    const t = setInterval(tick, 600);
    return () => clearInterval(t);
  }, []);
  // Follow new messages unless the person scrolled up to read.
  useLayoutEffect(() => { const el = list.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [items]);
  useEffect(() => { box.current?.focus(); }, []);

  const send = () => {
    const parts = composeInput(draft);
    if (!parts.length || p.ended) return;
    p.source.type(parts[0]);
    // Enter goes a moment later, so the agent takes it as "send" and not as part of the pasted text.
    for (const part of parts.slice(1)) setTimeout(() => source.current.type(part), 60);
    setDraft("");
    stick.current = true;
  };
  const name = p.agent?.label ?? "the agent";
  const working = p.agent?.status === "working";
  const asks = p.agent?.status === "waiting" && p.agent.reason === "permission";

  return (
    <section class="chatview" style={p.style} aria-label={`Chat with ${name}`} data-chat-view>
      <div class="chat-list" ref={list} role="log" aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        <div class="chat-col">
          {items.length === 0 && (
            <div class="chat-empty">
              <span class="chat-mark" aria-hidden="true"><Icon name="agent" size={20} /></span>
              <h2>{p.agent ? `Chat with ${name}` : "No agent here yet"}</h2>
              <p>{p.agent ? "Write a message below. It goes to the same session you see in the terminal." : "Start Claude Code in this terminal (type claude and press Enter), then chat with it here."}</p>
            </div>
          )}
          {items.map((it, i) => it.kind === "user"
            ? <div key={i} class="chat-msg user"><div class="chat-bubble">{it.text}</div></div>
            : it.kind === "tool"
              ? (
                <details key={i} class="chat-tool">
                  <summary><Icon name="term" size={12} /><span>{it.text}</span></summary>
                  {it.detail && <pre>{it.detail}</pre>}
                </details>
              )
              : <div key={i} class={`chat-msg ${it.kind}`}><div class="chat-text">{it.text}</div></div>)}
          {p.agent && (working || p.agent.status === "waiting" || p.agent.status === "failed") && (
            <div class={`chat-status ${p.agent.status}`} role="status">
              {working && <span class="chat-dots" aria-hidden="true"><i /><i /><i /></span>}
              <span>{statusText(p.agent)}</span>
            </div>
          )}
          {asks && (
            <div class="chat-ask">
              <Button kind="primary" size="sm" onClick={() => p.source.type("\r")}>Allow</Button>
              <Button size="sm" onClick={() => p.source.type("\x1b")}>Don’t allow</Button>
              <Button size="sm" onClick={p.onTerminal}>See it in the terminal</Button>
            </div>
          )}
        </div>
      </div>
      <form class="chat-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div class="chat-field">
          <textarea ref={box} rows={1} value={draft} disabled={p.ended} aria-label={`Message ${name}`}
            placeholder={p.ended ? "This session has ended" : p.agent ? `Reply to ${name}…` : "Type a command or a message…"}
            onInput={(e) => { const el = e.currentTarget; setDraft(el.value); el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); e.currentTarget.style.height = "auto"; }
              else if (e.key === "Escape" && !draft && working) { e.preventDefault(); p.source.type("\x1b"); }
            }} />
          {working && !draft.trim()
            ? <IconButton icon="stop" label="Stop" onClick={() => p.source.type("\x1b")} />
            : <IconButton icon="up" label="Send" disabled={p.ended || !draft.trim()} onClick={send} />}
        </div>
        <p class="chat-hint">Enter to send · Shift+Enter for a new line</p>
      </form>
    </section>
  );
}
