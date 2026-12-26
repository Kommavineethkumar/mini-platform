// Chat view: the same agent session, drawn as a conversation instead of a terminal screen. It reads the pane's own
// scrollback (chatView.ts turns it into messages) and types what the person writes into the same shell, so nothing runs
// that the terminal would not run. Switching back shows the terminal exactly as it is.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, IconSwapButton, useLeaving } from "@mini/kit";
import type { AgentInfo } from "./agents";
import { statusText } from "./agents";
import { copyToClipboard } from "./live";
import { composeInput, parseTranscript, type ChatItem } from "./chat-view";
import { parseClaudeJsonl } from "./chatTranscript";
import { choiceQuestion, parseChoices, type Choice } from "./chatChoices";
import type { FileRef } from "@mini/kit/src/fileRefs";
import { Markdown } from "./chatMarkdown";
import { useChatShown } from "./motion";

/** What starts Claude Code, as a person would type it. */
const START_CLAUDE = "claude\r";
/** How long "Starting" is shown for an agent that has not reported itself. */
const START_WAIT_MS = 12_000;
/** The shell's own way of saying the `claude` command is not there (bash, zsh, fish, PowerShell and cmd). */
export const claudeMissing = (text: string): boolean =>
  /claude['"]?: (?:command )?not found|not found: claude|unknown command:? ['"]?claude|['"]?claude['"]? (?:is not recognized|: The term)|The term ['"]claude['"] is not/i.test(text.trimEnd().split("\n").slice(-6).join("\n"));

export interface ChatSource {
  /** The pane's recent scrollback as plain text. */
  read: () => string;
  /** Type into the pane's shell. */
  type: (data: string) => void;
  /** The agent's own record of the conversation (Claude Code's file), when the host can give it; `null` when it cannot. */
  transcript?: () => Promise<string | null>;
}

const sameItems = (a: ChatItem[], b: ChatItem[]) => a.length === b.length && a.every((x, i) => x.kind === b[i].kind && x.text === b[i].text && x.detail === b[i].detail);

export function ChatView(p: { source: ChatSource; agent: AgentInfo | null; ended: boolean; busy?: boolean; style: Record<string, string | number>; onTerminal: () => void; /** Open a file a reply names. */ onFile?: (file: FileRef) => void }) {
  const [screen, setScreen] = useState<ChatItem[]>(() => parseTranscript(p.source.read()));
  // The agent's own record is exact and complete; the screen is the fallback (an older host, another agent, no file yet).
  const [record, setRecord] = useState<ChatItem[] | null>(null);
  const [choices, setChoices] = useState<{ list: Choice[]; question: string | null }>({ list: [], question: null });
  const items = record?.length ? record : screen;
  const root = useRef<HTMLElement>(null), pill = useLeaving<HTMLSpanElement>();
  useChatShown(root);
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  // Scrolled up to read: new messages no longer pull the view down, and a button offers the way back.
  const [away, setAway] = useState(false);
  const toLatest = () => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; stick.current = true; setAway(false); };
  const [start, setStart] = useState<"no" | "starting" | "missing">("no");
  const source = useRef(p.source);
  source.current = p.source;

  useEffect(() => {
    let dead = false, asking = false, n = 0;
    const tick = () => {
      const text = source.current.read();
      const next = parseTranscript(text);
      setScreen((prev) => (sameItems(prev, next) ? prev : next));
      const tail = text.split("\n").slice(-40).join("\n");
      const list = parseChoices(tail);
      setChoices((prev) => (prev.list.length === list.length && prev.list.every((c, i) => c.key === list[i].key && c.label === list[i].label && c.selected === list[i].selected) ? prev : { list, question: list.length ? choiceQuestion(tail) : null }));
      const ask = source.current.transcript;
      if (!ask || asking || n++ % 3) return;
      asking = true;
      ask().then((lines) => {
        if (dead) return;
        const got = lines ? parseClaudeJsonl(lines) : null;
        setRecord((prev) => (got && prev && sameItems(prev, got) ? prev : got));
      }, () => { if (!dead) setRecord(null); }).finally(() => { asking = false; });
    };
    tick();
    const t = setInterval(tick, 600);
    return () => { dead = true; clearInterval(t); };
  }, []);
  // Start Claude Code was pressed: the agent shows up by itself, or the shell says it has no such command.
  const running = !!p.agent;
  useEffect(() => {
    if (start !== "starting") return;
    if (running) { setStart("no"); return; }
    const look = setInterval(() => { if (claudeMissing(source.current.read())) setStart("missing"); }, 300);
    const stop = setTimeout(() => setStart("no"), START_WAIT_MS);
    return () => { clearInterval(look); clearTimeout(stop); };
  }, [start, running]);
  // Follow new messages unless the person scrolled up to read.
  useLayoutEffect(() => { const el = list.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [items]);
  useEffect(() => { box.current?.focus(); }, []);
  // The field is as tall as what is in it, however that got there: typed, brought back with Up, or gone after Send.
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = "auto"; if (draft) el.style.height = `${Math.min(el.scrollHeight, 180)}px`; }, [draft]);

  // An answer, Latest, Send and Stop go away (or turn off) once pressed: from the keyboard, the message field is next.
  const thenWrite = (e: MouseEvent) => { if (e.detail === 0) box.current?.focus(); };
  const send = () => {
    const parts = composeInput(draft);
    if (!parts.length || p.ended) return;
    p.source.type(parts[0]);
    // Enter goes a moment later, so the agent takes it as "send" and not as part of the pasted text.
    for (const part of parts.slice(1)) setTimeout(() => source.current.type(part), 60);
    setDraft("");
    toLatest();
  };
  const lastMine = () => { for (let i = shown.length - 1; i >= 0; i--) if (shown[i].kind === "user") return shown[i].text; return ""; };
  const name = p.agent?.label ?? "the agent";
  const working = p.agent?.status === "working";
  const waiting = p.agent?.status === "waiting";
  // The agent's own numbered choices, read off the screen; without them, a plain yes or no for a permission question.
  const options = waiting ? choices.list : [];
  // The numbered choices also read as a last message from the person (the CLI's pointer looks like its prompt): they are the buttons below.
  const last = items[items.length - 1];
  const shown = options.length && last?.kind === "user" && last.text.startsWith(`${options[0].key}. `) ? items.slice(0, -1) : items;
  const asks = waiting && (options.length > 0 || p.agent?.reason === "permission");

  return (
    <section ref={root} class="chatview" style={p.style} aria-label={`Chat with ${name}`} data-chat-view>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the conversation scrolls, so a keyboard user must be able to reach it */}
      <div class="chat-list" ref={list} role="log" aria-live="polite" aria-label="Conversation" tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; setAway(!stick.current); }}>
        <div class="chat-col">
          {items.length === 0 && (
            <div class="chat-empty">
              <span class="chat-mark" aria-hidden="true"><Icon name="agent" size={20} /></span>
              <h2>{p.agent ? `Chat with ${name}` : "No agent here yet"}</h2>
              <p>{p.agent ? "Write a message below. It goes to the same session you see in the terminal." : start === "missing" ? "Claude Code is not installed on this computer yet. Install it, then start it here." : p.busy && start !== "starting" ? "A command is running in this terminal. When it ends, you can start Claude Code here." : "Start Claude Code in this terminal, then chat with it here."}</p>
              {!p.agent && !p.ended && (!p.busy || start === "starting") && (
                <div class="chat-start">
                  <Button kind="primary" icon={start === "starting" ? undefined : "play"} disabled={start === "starting"} onClick={(e) => { p.source.type(START_CLAUDE); setStart("starting"); thenWrite(e); }}>
                    {start === "starting" ? "Starting Claude Code…" : start === "missing" ? "Try again" : "Start Claude Code"}</Button>
                  {start === "missing" && <Button onClick={p.onTerminal}>See it in the terminal</Button>}
                </div>
              )}
            </div>
          )}
          {shown.map((it, i) => it.kind === "user"
            ? <div key={i} class="chat-msg user"><div class="chat-bubble">{it.text}</div></div>
            : it.kind === "tool"
              ? it.detail
                ? (
                  <details key={i} class="chat-tool">
                    <summary class="chat-toolrow"><Icon name="term" size={12} /><span class="chat-toolname">{it.text}</span><span class="chat-toolopen"><Icon name="right" size={12} /></span></summary>
                    <pre>{it.detail}</pre>
                  </details>
                )
                // Nothing came back to show, so there is nothing to open.
                : <div key={i} class="chat-tool"><div class="chat-toolrow"><Icon name="term" size={12} /><span class="chat-toolname">{it.text}</span></div></div>
              : it.kind === "assistant"
                ? (
                  <div key={i} class="chat-msg assistant">
                    <div class="chat-text"><Markdown text={it.text} onFile={p.onFile} /></div>
                    <span class="chat-copy"><IconSwapButton icon="copy" activeIcon="check" label="Copy this reply" activeLabel="Copied" size={14} onClick={() => copyToClipboard(it.text)} /></span>
                  </div>
                )
                : <div key={i} class={`chat-msg ${it.kind}`}><div class="chat-text">{it.text}</div></div>)}
          {p.agent && (working || p.agent.status === "waiting" || p.agent.status === "failed") && (
            <div class={`chat-status ${p.agent.status}`} role="status">
              {working && <span class="chat-dots" aria-hidden="true"><i /><i /><i /></span>}
              <span class={working ? "chat-shimmer" : undefined}>{statusText(p.agent)}</span>
            </div>
          )}
          {asks && (
            <div class="chat-ask" role="group" aria-label={choices.question ?? "The agent is asking"}>
              {options.length > 0 && choices.question && <p class="chat-q">{choices.question}</p>}
              {options.length > 0
                ? options.map((c, i) => <Button key={c.key} kind={i === 0 ? "primary" : undefined} size="sm" title={`Press ${c.key} in the terminal`} onClick={(e) => { p.source.type(c.key); thenWrite(e); }}>{c.label}</Button>)
                : <>
                    <Button kind="primary" size="sm" onClick={(e) => { p.source.type("\r"); thenWrite(e); }}>Allow</Button>
                    <Button size="sm" onClick={(e) => { p.source.type("\x1b"); thenWrite(e); }}>Don’t allow</Button>
                  </>}
              <Button size="sm" onClick={p.onTerminal}>See it in the terminal</Button>
            </div>
          )}
        </div>
      </div>
      <form class="chat-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {away && <span ref={pill} class="chat-latest"><Button size="sm" icon="down" onClick={(e) => { toLatest(); thenWrite(e); }}>Latest</Button></span>}
        <div class="chat-field">
          <textarea ref={box} rows={1} value={draft} disabled={p.ended} aria-label={`Message ${name}`}
            placeholder={p.ended ? "This session has ended" : p.agent ? `Reply to ${name}…` : "Type a command or a message…"}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
              else if (e.key === "Escape" && !draft && working) { e.preventDefault(); p.source.type("\x1b"); }
              // Up in an empty box brings back your last message, to send again or change.
              else if (e.key === "ArrowUp" && !draft && lastMine()) { e.preventDefault(); setDraft(lastMine()); }
            }} />
          {working && !draft.trim()
            ? <span class="chat-go" data-stop><IconButton icon="stop" size={10} label="Stop" onClick={(e) => { p.source.type("\x1b"); thenWrite(e); }} /></span>
            : <span class="chat-go"><IconButton icon="send" label="Send" disabled={p.ended || !draft.trim()} onClick={(e) => { send(); thenWrite(e); }} /></span>}
        </div>
        {!p.ended && <p class="chat-hint"><kbd>Enter</kbd> to send · <kbd>Shift</kbd> <kbd>Enter</kbd> for a new line</p>}
      </form>
    </section>
  );
}
